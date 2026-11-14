/**
 * Finding Blender on the user's computer, without asking them anything.
 *
 * 1. Gather candidate executables from every place Blender is usually
 *    installed (per platform, see `candidates`).
 * 2. Verify each one by running it with `--version` (prints and exits; no
 *    window, no Python, no user add-ons), reading the version.
 * 3. Pick the newest supported release (`pickBest`).
 *
 * Everything that touches the computer goes through `DetectSystem`, so the
 * logic is tested with fake registries and file systems for all platforms.
 * Nothing is ever downloaded or installed.
 */
import type { BlenderInstall, BlenderSource } from '../../shared/blender'
import { BLENDER_MIN_VERSION_LABEL } from '../../shared/blender'
import { isSupportedVersion, parseBlenderVersion, pickBest, type ParsedVersion } from './version'

export interface DetectSystem {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  home: string
  /** True when `path` exists and can be run (a file, or an app alias on Windows). */
  isFile(path: string): Promise<boolean>
  /** Entry names in a folder; [] when it cannot be read. */
  listDir(path: string): Promise<string[]>
  readText(path: string): Promise<string | null>
  /** Runs a program without a shell. Never throws. */
  run(path: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }>
  /** Real path for de-duplicating (symlinks, 8.3 names); the input when it cannot be resolved. */
  realpath(path: string): Promise<string>
}

export interface Candidate { path: string; source: BlenderSource }

export interface VerifiedCandidate extends Candidate {
  version: ParsedVersion | null
  usable: boolean
  problem: string | null
}

const VERSION_TIMEOUT_MS = 20_000

// --- path helpers (platform-aware without depending on the host OS) ---------

function joinFor(platform: NodeJS.Platform, ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/'
  return parts.filter(Boolean).map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep)
}
function dirnameOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index > 0 ? path.slice(0, index) : path
}
function unquote(text: string): string {
  return text.trim().replace(/^"(.*)"$/, '$1')
}

/** Windows' GUI launcher hides output; its blender.exe sibling is the one to run. */
function windowsExecutable(path: string): string {
  return /blender-launcher\.exe$/i.test(path) ? path.replace(/blender-launcher\.exe$/i, 'blender.exe') : path
}

/** "/Applications/Blender.app" -> its executable; other paths unchanged. */
export function macExecutable(path: string): string {
  return /\.app\/?$/i.test(path) ? `${path.replace(/\/$/, '')}/Contents/MacOS/Blender` : path
}

// --- Windows registry --------------------------------------------------------

/** Parses `reg query <key> /s` output into subkey -> values. */
export function parseRegQuery(output: string): Map<string, Record<string, string>> {
  const keys = new Map<string, Record<string, string>>()
  let current: Record<string, string> | null = null
  for (const raw of output.split(/\r?\n/)) {
    if (!raw.trim()) continue
    if (/^HKEY_/i.test(raw)) { current = {}; keys.set(raw.trim(), current); continue }
    const value = /^\s+(.+?)\s{4}(REG_\w+)\s{4}(.*)$/.exec(raw) ?? /^\s+(.+?)\s{4}(REG_\w+)\s*$/.exec(raw)
    if (value?.[1] && current) current[value[1] === '(Default)' ? '' : value[1]] = value[3] ?? ''
  }
  return keys
}

async function reg(system: DetectSystem, args: string[]): Promise<Map<string, Record<string, string>>> {
  const root = system.env.SystemRoot ?? system.env.SYSTEMROOT ?? 'C:\\Windows'
  const result = await system.run(joinFor('win32', root, 'System32', 'reg.exe'), ['query', ...args], 10_000)
  return result.ok ? parseRegQuery(result.stdout) : new Map()
}

const UNINSTALL_KEYS = [
  'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
]

async function windowsCandidates(system: DetectSystem): Promise<Candidate[]> {
  const out: Candidate[] = []
  const add = (path: string, source: BlenderSource) => out.push({ path: windowsExecutable(path), source })

  // Uninstall entries (MSI and the Steam/Store-free installers write these).
  const uninstall = await Promise.all(UNINSTALL_KEYS.map((key) => reg(system, [key, '/s'])))
  for (const keys of uninstall) {
    for (const values of keys.values()) {
      if (!/blender/i.test(values.DisplayName ?? '')) continue
      if (values.InstallLocation) add(joinFor('win32', unquote(values.InstallLocation), 'blender.exe'), 'registry')
      if (values.DisplayIcon) add(unquote(values.DisplayIcon).replace(/,\s*\d+$/, ''), 'registry')
    }
  }

  // Default install folders, every version: Program Files\Blender Foundation\Blender 4.5\blender.exe.
  const roots = [system.env.ProgramFiles, system.env.ProgramW6432, system.env['ProgramFiles(x86)'],
    system.env.LOCALAPPDATA ? joinFor('win32', system.env.LOCALAPPDATA, 'Programs') : undefined]
  for (const root of [...new Set(roots.filter((r): r is string => !!r))]) {
    const foundation = joinFor('win32', root, 'Blender Foundation')
    for (const name of await system.listDir(foundation)) add(joinFor('win32', foundation, name, 'blender.exe'), 'program-files')
  }

  // Steam: the default library and every library listed in libraryfolders.vdf.
  const steamRoots = new Set<string>()
  const steamKey = await reg(system, ['HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'])
  for (const values of steamKey.values()) if (values.SteamPath) steamRoots.add(values.SteamPath.replace(/\//g, '\\'))
  if (system.env['ProgramFiles(x86)']) steamRoots.add(joinFor('win32', system.env['ProgramFiles(x86)'], 'Steam'))
  for (const lib of await steamLibraries(system, [...steamRoots], 'win32')) {
    add(joinFor('win32', lib, 'steamapps', 'common', 'Blender', 'blender.exe'), 'steam')
  }

  // Microsoft Store: the app execution alias.
  if (system.env.LOCALAPPDATA) {
    const apps = joinFor('win32', system.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps')
    out.push({ path: joinFor('win32', apps, 'blender.exe'), source: 'store' })
    out.push({ path: joinFor('win32', apps, 'blender-launcher.exe'), source: 'store' })
  }

  // The .blend file association ("blender.4.5" -> its open command).
  const assoc = await reg(system, ['HKCR\\.blend', '/ve'])
  const progId = [...assoc.values()][0]?.['']
  if (progId) {
    const command = await reg(system, [`HKCR\\${progId}\\shell\\open\\command`, '/ve'])
    const line = [...command.values()][0]?.[''] ?? ''
    const exe = /^"([^"]+)"/.exec(line)?.[1] ?? line.split(/\s+/)[0]
    if (exe) add(exe, 'association')
  }
  return out
}

/** Steam library folders: each root plus the "path" entries of its libraryfolders.vdf. */
export async function steamLibraries(system: DetectSystem, roots: string[], platform: NodeJS.Platform): Promise<string[]> {
  const libs = new Set<string>()
  for (const root of roots) {
    libs.add(root)
    const vdf = await system.readText(joinFor(platform, root, 'steamapps', 'libraryfolders.vdf'))
    for (const match of vdf?.matchAll(/"path"\s+"([^"]+)"/g) ?? []) libs.add((match[1] ?? '').replace(/\\\\/g, '\\'))
  }
  return [...libs]
}

async function macCandidates(system: DetectSystem): Promise<Candidate[]> {
  const out: Candidate[] = []
  for (const folder of ['/Applications', `${system.home}/Applications`]) {
    for (const name of await system.listDir(folder)) {
      if (/^blender.*\.app$/i.test(name)) out.push({ path: macExecutable(`${folder}/${name}`), source: 'applications' })
    }
  }
  const spotlight = await system.run('/usr/bin/mdfind', ["kMDItemCFBundleIdentifier == 'org.blenderfoundation.blender'"], 8000)
  if (spotlight.ok) {
    for (const line of spotlight.stdout.split('\n')) if (line.trim().endsWith('.app')) out.push({ path: macExecutable(line.trim()), source: 'spotlight' })
  }
  const steam = await steamLibraries(system, [`${system.home}/Library/Application Support/Steam`], 'darwin')
  for (const lib of steam) out.push({ path: macExecutable(`${lib}/steamapps/common/Blender/Blender.app`), source: 'steam' })
  return out
}

async function linuxCandidates(system: DetectSystem): Promise<Candidate[]> {
  const out: Candidate[] = []
  out.push({ path: '/snap/bin/blender', source: 'snap' })
  out.push({ path: '/var/lib/flatpak/exports/bin/org.blender.Blender', source: 'flatpak' })
  out.push({ path: `${system.home}/.local/share/flatpak/exports/bin/org.blender.Blender`, source: 'flatpak' })
  for (const path of ['/usr/bin/blender', '/usr/local/bin/blender']) out.push({ path, source: 'common' })
  // Extracted release archives: /opt/blender-4.5.3-linux-x64/blender, ~/blender-4.2.0-linux-x64/blender.
  for (const folder of ['/opt', system.home, `${system.home}/Applications`, `${system.home}/.local/opt`]) {
    for (const name of await system.listDir(folder)) {
      if (/^blender/i.test(name)) out.push({ path: `${folder}/${name}/blender`, source: 'common' })
    }
  }
  const steam = await steamLibraries(system, [`${system.home}/.steam/steam`, `${system.home}/.local/share/Steam`], 'linux')
  for (const lib of steam) out.push({ path: `${lib}/steamapps/common/Blender/blender`, source: 'steam' })
  return out
}

function pathCandidates(system: DetectSystem): Candidate[] {
  const delimiter = system.platform === 'win32' ? ';' : ':'
  const names = system.platform === 'win32' ? ['blender.exe'] : ['blender']
  const raw = system.env.PATH ?? system.env.Path ?? ''
  return raw.split(delimiter).filter(Boolean).flatMap((dir) => names.map((name) => ({ path: joinFor(system.platform, unquote(dir), name), source: 'path' as const })))
}

/** Every place Blender may be, best sources first, duplicates removed; only paths that exist. */
export async function candidates(system: DetectSystem): Promise<Candidate[]> {
  const platformList = system.platform === 'win32' ? await windowsCandidates(system)
    : system.platform === 'darwin' ? await macCandidates(system)
    : await linuxCandidates(system)
  const all = [...platformList, ...pathCandidates(system)]
  const seen = new Set<string>()
  const out: Candidate[] = []
  for (const candidate of all) {
    if (!await system.isFile(candidate.path)) continue
    const real = await system.realpath(candidate.path)
    const key = system.platform === 'win32' || system.platform === 'darwin' ? real.toLowerCase() : real
    if (seen.has(key)) continue
    seen.add(key)
    out.push(candidate)
  }
  return out
}

/** Runs `blender --version` and reads the answer. */
export async function verify(system: DetectSystem, candidate: Candidate): Promise<VerifiedCandidate> {
  const result = await system.run(candidate.path, ['--version'], VERSION_TIMEOUT_MS)
  const version = parseBlenderVersion(result.stdout)
  if (!version) {
    const why = result.error ?? (result.stderr.trim().split(/\r?\n/).pop() || 'it did not report a version')
    return { ...candidate, version: null, usable: false, problem: `Blender did not start: ${why.slice(0, 200)}` }
  }
  if (!isSupportedVersion(version.parts)) {
    return { ...candidate, version, usable: false, problem: `Blender ${version.label} is older than ${BLENDER_MIN_VERSION_LABEL}, the oldest version the engine supports.` }
  }
  return { ...candidate, version, usable: true, problem: null }
}

export interface DetectionResult {
  best: BlenderInstall | null
  checked: VerifiedCandidate[]
}

/** Full detection: gather, verify (a few at a time), choose. */
export async function detect(system: DetectSystem): Promise<DetectionResult> {
  const list = await candidates(system)
  const checked: VerifiedCandidate[] = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const index = next++
      checked[index] = await verify(system, list[index]!)
    }
  }
  await Promise.all([worker(), worker(), worker()])
  const usable = checked.filter((c) => c.usable && c.version).map((c) => ({ ...c, parts: c.version!.parts, stable: c.version!.stable }))
  const best = pickBest(usable)
  return { best: best ? toInstall(best) : null, checked }
}

export function toInstall(c: VerifiedCandidate): BlenderInstall {
  return { path: c.path, version: c.version!.label, parts: c.version!.parts, source: c.source }
}

/** The user's own pick: a Blender executable, its folder, or a macOS app bundle. */
export async function resolveChoice(system: DetectSystem, picked: string): Promise<string> {
  let path = picked.trim()
  if (system.platform === 'darwin') path = macExecutable(path)
  if (system.platform === 'win32') path = windowsExecutable(path)
  if (await system.isFile(path)) return path
  const inside = joinFor(system.platform, path, system.platform === 'win32' ? 'blender.exe' : 'blender')
  if (await system.isFile(inside)) return inside
  return path
}

export { dirnameOf }

/**
 * Programs on this computer for splats: Brush (trains splats from photos) and
 * COLMAP (finds where photos were taken). Found by themselves, like Blender
 * (src/main/blender/detect.ts): the usual install and unpack places, PATH, or
 * the user's own pick; verified by asking the program for its help text (no
 * window, nothing trained). Shown in Settings › Connections with a "Get …"
 * link to their own pages; the app downloads nothing.
 *
 * Per-user settings in user data (`<id>.json`): the user's pick, "Let the AI
 * use it", and the last detection (trusted while the file is unchanged).
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProgramCandidate, ProgramId, ProgramOptions, ProgramStatus } from '../../shared/connections'
import type { Result } from '../../shared/project'
import type { DetectSystem } from '../blender/detect'

export interface LocalProgramSpec {
  id: Extract<ProgramId, 'brush' | 'colmap'>
  name: string
  names: Partial<Record<NodeJS.Platform, string[]>>
  /** Folder names (regex, case-insensitive) it is unpacked or installed into. */
  folders: RegExp
  probeArgs: string[]
  /** Run first when the probe does not print the version (Brush: --version). */
  versionArgs?: string[]
  probeTimeoutMs?: number
  /** Null when the output is not from this program. `extra` is kept with the install (e.g. Brush's flags). */
  parse(stdout: string, stderr: string): { version: string | null; extra?: unknown } | null
}

export interface LocalInstall {
  path: string
  version: string
  parts: [number, number, number]
  source: string
  extra?: unknown
}

function joinFor(platform: NodeJS.Platform, ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/'
  return parts.filter(Boolean).map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep)
}

function partsOf(version: string | null): [number, number, number] {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(version ?? '')
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : [0, 0, 0]
}

/** Every place the program may be, existing files only, duplicates removed. */
export async function programCandidates(system: DetectSystem, spec: LocalProgramSpec): Promise<{ path: string; source: string }[]> {
  const p = system.platform
  const names = spec.names[p] ?? spec.names.linux ?? []
  const home = system.home
  const env = system.env
  const roots: { dir: string; source: string }[] = []
  const add = (dir: string | undefined, source: string) => { if (dir) roots.push({ dir, source }) }
  if (p === 'win32') {
    add(env.LOCALAPPDATA ? joinFor(p, env.LOCALAPPDATA, 'Programs') : undefined, 'programs')
    add(env.ProgramFiles, 'program-files')
    add(env.ProgramW6432, 'program-files')
    add(env['ProgramFiles(x86)'], 'program-files')
    add(env.USERPROFILE ?? home, 'home')
    add(joinFor(p, env.USERPROFILE ?? home, 'Downloads'), 'downloads')
    add(joinFor(p, env.USERPROFILE ?? home, 'Desktop'), 'desktop')
    add(joinFor(p, env.USERPROFILE ?? home, 'Documents'), 'documents')
    add('C:\\Tools', 'tools')
    add(joinFor(p, env.USERPROFILE ?? home, '.cargo', 'bin'), 'cargo')
  } else if (p === 'darwin') {
    add('/Applications', 'applications')
    add(`${home}/Applications`, 'applications')
    add(`${home}/Downloads`, 'downloads')
    add('/opt/homebrew/bin', 'homebrew')
    add('/usr/local/bin', 'common')
    add(`${home}/.cargo/bin`, 'cargo')
  } else {
    add('/usr/bin', 'common')
    add('/usr/local/bin', 'common')
    add('/opt', 'common')
    add(`${home}/.local/bin`, 'common')
    add(`${home}/Downloads`, 'downloads')
    add(`${home}/Applications`, 'common')
    add(`${home}/.cargo/bin`, 'cargo')
    add('/snap/bin', 'snap')
  }
  const out: { path: string; source: string }[] = []
  for (const { dir, source } of roots) {
    for (const name of names) out.push({ path: joinFor(p, dir, name), source })
    for (const entry of await system.listDir(dir)) {
      if (!spec.folders.test(entry)) continue
      const folder = joinFor(p, dir, entry)
      if (p === 'darwin' && /\.app$/i.test(entry)) {
        for (const name of names) out.push({ path: `${folder}/Contents/MacOS/${name}`, source })
        continue
      }
      for (const name of names) {
        out.push({ path: joinFor(p, folder, name), source })
        out.push({ path: joinFor(p, folder, 'bin', name), source })
      }
      // One level deeper: unpacked archives often hold a folder of the same name.
      for (const inner of await system.listDir(folder)) {
        if (spec.folders.test(inner)) for (const name of names) out.push({ path: joinFor(p, folder, inner, name), source })
      }
    }
  }
  const delimiter = p === 'win32' ? ';' : ':'
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) for (const name of names) out.push({ path: joinFor(p, dir.replace(/^"|"$/g, ''), name), source: 'path' })
  const seen = new Set<string>()
  const found: { path: string; source: string }[] = []
  for (const c of out) {
    // Windows' COLMAP.bat needs a shell: its bin\colmap.exe is used instead.
    if (/\.bat$/i.test(c.path)) continue
    if (!await system.isFile(c.path)) continue
    const real = await system.realpath(c.path)
    const key = p === 'win32' || p === 'darwin' ? real.toLowerCase() : real
    if (seen.has(key)) continue
    seen.add(key)
    found.push(c)
  }
  return found
}

export async function verifyProgram(system: DetectSystem, spec: LocalProgramSpec, candidate: { path: string; source: string }): Promise<ProgramCandidate & { install: LocalInstall | null }> {
  const v = spec.versionArgs ? await system.run(candidate.path, spec.versionArgs, spec.probeTimeoutMs ?? 20_000) : null
  const r = await system.run(candidate.path, spec.probeArgs, spec.probeTimeoutMs ?? 20_000)
  const parsed = spec.parse(`${v?.stdout ?? ''}
${r.stdout}`, r.stderr)
  if (!parsed) {
    const why = r.error ?? (r.stderr.trim().split(/\r?\n/).pop() || 'it did not answer like ' + spec.name)
    return { path: candidate.path, version: null, source: candidate.source, usable: false, problem: `${spec.name} did not start: ${why.slice(0, 200)}`, install: null }
  }
  const version = parsed.version ?? 'unknown version'
  return {
    path: candidate.path, version, source: candidate.source, usable: true, problem: null,
    install: { path: candidate.path, version, parts: partsOf(parsed.version), source: candidate.source, extra: parsed.extra },
  }
}

interface Settings {
  version: 1
  choice: string | null
  enabled: boolean
  cache: (LocalInstall & { size: number; mtimeMs: number; checkedAt: number }) | null
}

export interface LocalProgramServiceDeps {
  system: DetectSystem
  dir: string
  onChange?: (status: ProgramStatus) => void
  now?: () => number
  /** The copy Foliage manages (managed.ts), used before any other. */
  managed?: () => Promise<string | null>
}

/** One program's settings, detection and cache (the Blender service's pattern, smaller). */
export class LocalProgramService {
  private settings: Settings | null = null
  private current: ProgramStatus | null = null
  private detecting: Promise<ProgramStatus> | null = null
  private lastScan = 0
  private installExtra: unknown = undefined

  constructor(readonly spec: LocalProgramSpec, private readonly deps: LocalProgramServiceDeps) {}

  private get file(): string { return join(this.deps.dir, `${this.spec.id}.json`) }
  private now(): number { return (this.deps.now ?? Date.now)() }

  private async load(): Promise<Settings> {
    if (this.settings) return this.settings
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Partial<Settings>
      this.settings = { version: 1, choice: typeof raw.choice === 'string' && raw.choice ? raw.choice : null, enabled: raw.enabled !== false, cache: raw.cache && typeof raw.cache.path === 'string' ? raw.cache : null }
    } catch { this.settings = { version: 1, choice: null, enabled: true, cache: null } }
    return this.settings
  }

  private async save(patch: Partial<Settings>): Promise<void> {
    this.settings = { ...await this.load(), ...patch }
    try {
      await mkdir(this.deps.dir, { recursive: true })
      const temp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`
      await writeFile(temp, JSON.stringify(this.settings, null, 2), 'utf8')
      try { await rename(temp, this.file) } catch { await rm(temp, { force: true }) }
    } catch { /* settings stay in memory */ }
  }

  private publish(status: ProgramStatus): ProgramStatus {
    this.current = status
    try { this.deps.onChange?.(status) } catch { /* closing */ }
    return status
  }

  private base(s: Settings) { return { id: this.spec.id, choice: s.choice, enabled: s.enabled, askBeforeRunning: false } as const }

  /** Extra facts the probe found (Brush's flag names). */
  extra(): unknown { return this.installExtra }

  async status(): Promise<ProgramStatus> {
    if (this.current && this.current.state !== 'checking') return this.current
    if (this.detecting) return this.detecting
    const s = await this.load()
    if (s.cache && (!s.choice || s.choice === s.cache.path)) {
      try {
        const st = await stat(s.cache.path)
        if (st.size === s.cache.size && st.mtimeMs === s.cache.mtimeMs) {
          this.installExtra = s.cache.extra
          return this.publish({ ...this.base(s), state: 'found', install: s.cache, problem: null, candidates: [], checkedAt: s.cache.checkedAt })
        }
      } catch { /* look again */ }
    }
    return this.check()
  }

  check(): Promise<ProgramStatus> {
    if (this.detecting) return this.detecting
    this.detecting = (async () => {
      try { return await this.detectNow(await this.load()) } finally { this.detecting = null }
    })()
    return this.detecting
  }

  private async detectNow(s: Settings): Promise<ProgramStatus> {
    this.lastScan = this.now()
    const managed = s.choice ? null : await this.deps.managed?.().catch(() => null)
    const list = s.choice ? [{ path: s.choice, source: 'choice' }] : [...(managed ? [{ path: managed, source: 'managed' }] : []), ...await programCandidates(this.deps.system, this.spec)]
    const checked = []
    for (const c of list) checked.push(await verifyProgram(this.deps.system, this.spec, c))
    // The managed copy first, then the newest.
    const best = checked.filter((c) => c.install).sort((a, b) => {
      if ((a.source === 'managed') !== (b.source === 'managed')) return a.source === 'managed' ? -1 : 1
      const pa = a.install!.parts, pb = b.install!.parts
      return pb[0] - pa[0] || pb[1] - pa[1] || pb[2] - pa[2]
    })[0]
    const candidates = checked.map(({ install: _i, ...c }) => c)
    let problem: string | null = null
    let state: ProgramStatus['state'] = 'not-found'
    if (best?.install) state = 'found'
    else if (checked.length) {
      state = 'broken'
      problem = s.choice
        ? `The ${this.spec.name} you chose (${s.choice}) doesn’t start. Choose another one, or go back to finding it automatically.`
        : `${this.spec.name} was found but doesn’t start: ${checked[0]!.problem?.replace(/^.*did not start: /, '') ?? 'no answer'}.`
    } else problem = `${this.spec.name} isn’t installed (or not where the engine looks). Get it from its own page; the engine finds it by itself, or use Choose installation….`
    this.installExtra = best?.install?.extra
    if (best?.install) {
      try {
        const st = await stat(best.install.path)
        await this.save({ cache: { ...best.install, size: st.size, mtimeMs: st.mtimeMs, checkedAt: this.now() } })
      } catch { await this.save({ cache: null }) }
    } else if (s.cache) await this.save({ cache: null })
    return this.publish({ ...this.base(await this.load()), state, install: best?.install ?? null, problem, candidates, checkedAt: this.now() })
  }

  /** For a job: the install, looking again when it was missing more than 30 s ago. */
  async ready(): Promise<ProgramStatus> {
    const status = await this.status()
    if (status.state !== 'found' && status.state !== 'checking' && this.now() - this.lastScan > 30_000) return this.check()
    return status
  }

  async choose(path: string | null): Promise<Result<ProgramStatus>> {
    if (path !== null && (typeof path !== 'string' || !path.trim())) return { ok: false, error: `Choose the ${this.spec.name} program file.` }
    if (path) {
      const v = await verifyProgram(this.deps.system, this.spec, { path, source: 'choice' })
      if (!v.install) return { ok: false, error: `That doesn’t look like a working ${this.spec.name}: ${v.problem?.replace(/^.*did not start: /, '') ?? 'no answer'}.` }
    }
    await this.save({ choice: path, cache: null })
    return { ok: true, value: await this.check() }
  }

  async setOptions(options: ProgramOptions): Promise<ProgramStatus> {
    if (typeof options?.enabled === 'boolean') await this.save({ enabled: options.enabled })
    const s = await this.load()
    const status = this.current ?? await this.status()
    return this.publish({ ...status, ...this.base(s) })
  }
}

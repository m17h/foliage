/**
 * Blender: what Foliage's 3D tools are made of. Claude drives it headlessly
 * through one engine tool to make 3D models, and FBX / OBJ files become .glb
 * files through it.
 *
 * Which Blender runs (per user, never in a project):
 * - automatic (the default): a usable Blender already installed on this
 *   computer, found by itself; otherwise Foliage's own copy;
 * - Foliage's own copy (`BUILT_IN_CHOICE`): the official portable build pinned
 *   below, downloaded once into the app's user data after the user says yes
 *   (never silently, never in the installer), shared by every project;
 * - an installation the user picked (a path).
 *
 * Also per user: whether Claude may use it and whether it asks before running
 * scripts (it doesn't by default).
 */
import type { ProgramInstall, ProgramStatus } from './connections'

/**
 * Oldest supported Blender. 4.2 LTS is the first release with everything the
 * helper relies on unchanged since: `--offline-mode`, the 4.1+ mesh smoothing
 * API (no `use_auto_smooth`), bone collections (4.0) and the glTF exporter's
 * per-action clips (`export_animation_mode`). Older versions need code paths
 * nobody tests.
 */
export const BLENDER_MIN_VERSION: readonly [number, number] = [4, 2]
export const BLENDER_MIN_VERSION_LABEL = `${BLENDER_MIN_VERSION[0]}.${BLENDER_MIN_VERSION[1]}`

/** Where an installation was found, in the order detection tries them. */
export type BlenderSource =
  | 'choice' // picked by the user
  | 'registry' // Windows uninstall entries
  | 'program-files' // Windows default install folders
  | 'steam'
  | 'store' // Microsoft Store app alias
  | 'association' // .blend file association
  | 'path'
  | 'applications' // macOS /Applications, ~/Applications
  | 'spotlight' // macOS
  | 'snap'
  | 'flatpak'
  | 'common' // other well-known folders
  | 'built-in' // Foliage's own copy (downloaded on first use)

export interface BlenderInstall extends ProgramInstall {
  source: BlenderSource
}

/** Blender's entry in Connections (see `ProgramStatus`). */
export type BlenderStatus = ProgramStatus

/** Engine tool names (as the agent sees them). */
export const BLENDER_TOOL = 'mcp__engine__run_blender'
export const BLENDER_REFERENCE_TOOL = 'mcp__engine__blender_reference'

export function isBlenderTool(name: string): boolean {
  return name === BLENDER_TOOL
}

/** Scripts live next to what they make: `assets/models/sword.blender.py` makes `assets/models/sword.glb`. */
export const BLENDER_SCRIPT_SUFFIX = '.blender.py'

/** "assets/models/sword.blender.py" -> "sword". */
export function blenderScriptStem(path: string): string {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? path
  return file.toLowerCase().endsWith(BLENDER_SCRIPT_SUFFIX) ? file.slice(0, -BLENDER_SCRIPT_SUFFIX.length) : file.replace(/\.py$/i, '')
}

/** Chat row title: "3D model · Make sword.glb", from the call's purpose or its script (the product says "3D", not "Blender"). */
export function blenderToolTitle(input: unknown): string {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const purpose = typeof p.purpose === 'string' ? p.purpose.trim().replace(/\s+/g, ' ') : ''
  if (purpose) return `3D model · ${purpose.charAt(0).toUpperCase()}${purpose.slice(1)}`.slice(0, 120)
  const script = typeof p.script_path === 'string' ? p.script_path : ''
  return script ? `3D model · Make ${blenderScriptStem(script)}.glb` : '3D model · Run script'
}

/** `run_blender` input, as the agent sends it. */
export interface BlenderRunParams {
  purpose: string
  script_path: string
  script?: string
  open?: string
  imports?: string[]
  timeout_seconds?: number
  previews?: boolean
}

/**
 * Engine RPC methods (main process): the agent tool's path without an agent,
 * for development automation and tests. `previews` are temporary PNG files.
 */
export interface BlenderRpcMethods {
  'blender.run': {
    params: BlenderRunParams
    result: {
      ok: boolean
      /** Exactly the text the agent gets. */
      text: string
      previews: string[]
      files: { created: string[]; replaced: string[]; removed: string[]; unexpected: string[] }
      timing: { totalMs: number; startupMs: number | null; scriptMs: number | null; previewMs: number | null }
    }
  }
  'blender.status': { params: { check?: boolean }; result: ProgramStatus }
}

// --- Foliage's own copy (downloaded on first use) --------------------------------------

/** `ProgramStatus.choice` for "always use Foliage's own copy" (otherwise null = automatic, or a path). */
export const BUILT_IN_CHOICE = 'built-in'

/** One official portable Blender build, pinned with its checksum (never trusted from the server). */
export interface BlenderBuild {
  platform: 'win32' | 'darwin'
  arch: 'x64' | 'arm64'
  /** "5.2.5" (the install folder's name). */
  version: string
  /** As Blender reports it: "5.2.5 LTS". */
  label: string
  /** Folder on the release mirrors: "Blender5.2". */
  series: string
  file: string
  /** Exact size of `file` in bytes. */
  bytes: number
  /** SHA-256 of `file` (from the release's own .sha256, checked when pinning). */
  sha256: string
  archive: 'zip' | 'dmg'
  /** The program inside the unpacked folder (forward slashes). */
  exe: string
  /** Space it takes while installing (archive + unpacked), checked before downloading. */
  installBytes: number
  /** About this much stays on disk afterwards (shown before downloading). */
  diskBytes: number
  /**
   * Removed after unpacking (forward slashes, relative to the unpacked folder): debug symbols,
   * GPU-only kernels, translations, Python packaging tools. Never `cycles_kernel_oneapi_aot.dll`:
   * blender.exe doesn't start without it. Empty on macOS: deleting files from the signed app
   * breaks its signature.
   */
  trim: readonly string[]
}

const WIN_TRIM_52 = [
  'blender.pdb',
  'blender.crt/blender.pdb',
  '5.2/scripts/addons_core/cycles/lib',
  '5.2/datafiles/locale',
  'blender.shared/OpenImageDenoise_device_hip.dll',
  'blender.shared/OpenImageDenoise_device_cuda.dll',
  'blender.shared/OpenImageDenoise_device_sycl.dll',
  '5.2/python/lib/site-packages/pip',
  '5.2/python/lib/site-packages/Cython',
] as const

/**
 * Blender 5.2 LTS (supported to July 2028) everywhere it is built; Intel Macs get 4.5 LTS, the
 * last release for them. Checked against the research matrix (docs/research/2026-12-10-
 * blender-for-everyone.md) before changing a version: every demo and template script must
 * give the same models up to float noise.
 */
export const BLENDER_BUILDS: readonly BlenderBuild[] = [
  {
    platform: 'win32', arch: 'x64', version: '5.2.5', label: '5.2.5 LTS', series: 'Blender5.2',
    file: 'blender-5.2.5-windows-x64.zip', bytes: 405_726_688,
    sha256: '1fad54a676c3bb08fdcb5a2ae1eaaf02f8c492af02bd5ca292bcdbb28b6bb29a',
    archive: 'zip', exe: 'blender.exe', installBytes: 1_450_000_000, diskBytes: 675_000_000, trim: WIN_TRIM_52,
  },
  {
    platform: 'darwin', arch: 'arm64', version: '5.2.5', label: '5.2.5 LTS', series: 'Blender5.2',
    file: 'blender-5.2.5-macos-arm64.dmg', bytes: 346_321_744,
    sha256: '3703b832f5cb04c404a96bcb3da192b20e26a78d619abc46a6ac4578e76fbdf4',
    archive: 'dmg', exe: 'Blender.app/Contents/MacOS/Blender', installBytes: 1_500_000_000, diskBytes: 1_000_000_000, trim: [],
  },
  {
    platform: 'darwin', arch: 'x64', version: '4.5.17', label: '4.5.17 LTS', series: 'Blender4.5',
    file: 'blender-4.5.17-macos-x64.dmg', bytes: 339_778_015,
    sha256: '52aacbe2adcde47d49634e48ae8097eab740a5522fb2c5ab76721753cb92cbba',
    archive: 'dmg', exe: 'Blender.app/Contents/MacOS/Blender', installBytes: 1_500_000_000, diskBytes: 1_000_000_000, trim: [],
  },
]

/**
 * Official Blender release mirrors, tried in order (all serve byte ranges, so a stopped download
 * picks up where it was). download.blender.org is last: it often answers programs with a
 * browser check instead of the file.
 */
export const BLENDER_MIRRORS: readonly string[] = [
  'https://ftp.nluug.nl/pub/graphics/blender/release/',
  'https://ftp.halifax.rwth-aachen.de/blender/release/',
  'https://mirrors.dotsrc.org/blender/blender-release/',
  'https://mirrors.ocf.berkeley.edu/blender/release/',
  'https://mirror.clarkson.edu/blender/release/',
  'https://mirror.freedif.org/blender/release/',
  'https://download.blender.org/release/',
]

/** The pinned build for this computer; null where Foliage has none (Linux, Windows on Arm). */
export function builtInBuild(platform: string, arch: string): BlenderBuild | null {
  return BLENDER_BUILDS.find((b) => b.platform === platform && b.arch === arch) ?? null
}

export function buildUrls(build: BlenderBuild, mirrors: readonly string[] = BLENDER_MIRRORS): string[] {
  return mirrors.map((m) => `${m.replace(/\/?$/, '/')}${build.series}/${build.file}`)
}

/** Blender's license and source (shown in Settings → 3D tools). */
export const BLENDER_LICENSE_URL = 'https://www.blender.org/about/license/'
export const BLENDER_SOURCE_URL = 'https://www.blender.org/download/source/'

/**
 * Foliage's own copy on this computer:
 * unavailable (no pinned build for this computer), absent (not downloaded; a stopped download
 * may be waiting to resume), downloading, installing (checking, unpacking, trimming, test run),
 * ready, failed (the last attempt stopped; `error` says why in plain words).
 */
export type BuiltInState = 'unavailable' | 'absent' | 'downloading' | 'installing' | 'ready' | 'failed'

export interface BuiltInStatus {
  state: BuiltInState
  /** "5.2.5 LTS"; null when unavailable. */
  version: string | null
  /** Size of the download in bytes (0 when unavailable). */
  downloadBytes: number
  /** Bytes downloaded so far (also a stopped download's, kept to resume). */
  receivedBytes: number
  /** Space used on disk once installed (measured), or the expected size before. */
  diskBytes: number
  error: string | null
}

const MB = 1024 * 1024
const GB = 1024 * MB

/** "387 MB", "1.3 GB": sizes as Windows Explorer and the Settings of most systems show them (1 MB = 1024 KB). */
export function formatBytes(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1).replace(/\.0$/, '')} GB`
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** "about 390 MB": a size rounded for a sentence (to 10 MB, or 0.1 GB). */
export function aboutBytes(bytes: number): string {
  if (bytes >= GB) return `about ${(bytes / GB).toFixed(1).replace(/\.0$/, '')} GB`
  if (bytes >= 100 * MB) return `about ${Math.round(bytes / MB / 10) * 10} MB`
  return `about ${formatBytes(bytes)}`
}

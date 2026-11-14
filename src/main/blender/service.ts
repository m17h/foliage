/**
 * Blender on this computer: settings, detection and its cache. No Electron.
 *
 * - Settings live per user in the app's user-data folder (`blender.json`):
 *   the installation the user picked (if any), "Let the agent use Blender",
 *   "Ask before running Blender scripts" (off by default), and the last
 *   detection result. Version 1 files had "allowWithoutAsking" (off by
 *   default); it is not carried over, so every user starts without asking.
 * - The first status runs full detection (or trusts the cached result when the
 *   executable is unchanged: same size and modification time).
 * - Every use re-checks cheaply (does the file still look the same?); a run
 *   that fails to start, or a changed file, triggers full detection.
 * - While Blender is missing, detection is repeated at most every 30 seconds
 *   when the agent starts a turn, so a fresh install is picked up by itself.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProgramCandidate, ProgramOptions, ProgramStatus } from '../../shared/connections'
import { BLENDER_MIN_VERSION_LABEL, type BlenderInstall } from '../../shared/blender'
import type { Result } from '../../shared/project'
import { detect, resolveChoice, toInstall, verify, type DetectSystem, type VerifiedCandidate } from './detect'

export const BLENDER_SETTINGS_FILE = 'blender.json'
const RESCAN_MISSING_MS = 30_000

interface Settings {
  version: 2
  choice: string | null
  enabled: boolean
  askBeforeRunning: boolean
  cache: (BlenderInstall & { size: number; mtimeMs: number; checkedAt: number }) | null
}

const DEFAULTS: Settings = { version: 2, choice: null, enabled: true, askBeforeRunning: false, cache: null }

export interface BlenderServiceDeps {
  system: DetectSystem
  /** Folder for `blender.json` (the app's user data). */
  dir: string
  /** Called whenever the status changes (pushes it to the renderer). */
  onChange?: (status: ProgramStatus) => void
  now?: () => number
  stamp?: (path: string) => Promise<{ size: number; mtimeMs: number } | null>
}

const defaultStamp = async (path: string) => {
  try { const s = await stat(path); return { size: s.size, mtimeMs: s.mtimeMs } } catch { return null }
}

function candidateView(c: VerifiedCandidate): ProgramCandidate {
  return { path: c.path, version: c.version?.label ?? null, source: c.source, usable: c.usable, problem: c.problem }
}

export class BlenderService {
  private settings: Settings | null = null
  private current: ProgramStatus | null = null
  private detecting: Promise<ProgramStatus> | null = null
  private lastScan = 0
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: BlenderServiceDeps) {}

  private now(): number { return (this.deps.now ?? Date.now)() }
  private stamp(path: string) { return (this.deps.stamp ?? defaultStamp)(path) }

  private async load(): Promise<Settings> {
    if (this.settings) return this.settings
    try {
      const raw = JSON.parse(await readFile(join(this.deps.dir, BLENDER_SETTINGS_FILE), 'utf8')) as Partial<Omit<Settings, 'version'>> & { version?: number }
      this.settings = {
        version: 2,
        choice: typeof raw.choice === 'string' && raw.choice ? raw.choice : null,
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
        // Only a choice made with this setting counts (version 1's "allowWithoutAsking" is dropped).
        askBeforeRunning: raw.version === 2 && raw.askBeforeRunning === true,
        cache: raw.cache && typeof raw.cache.path === 'string' && Array.isArray(raw.cache.parts) ? raw.cache : null,
      }
    } catch { this.settings = { ...DEFAULTS } }
    return this.settings
  }

  private async save(patch: Partial<Settings>): Promise<void> {
    const next = { ...await this.load(), ...patch }
    this.settings = next
    this.writing = this.writing.then(async () => {
      await mkdir(this.deps.dir, { recursive: true })
      const target = join(this.deps.dir, BLENDER_SETTINGS_FILE)
      const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
      await writeFile(temp, JSON.stringify(this.settings, null, 2), 'utf8')
      try { await rename(temp, target) } catch { await rm(temp, { force: true }) }
    }).catch(() => undefined)
    await this.writing
  }

  private publish(status: ProgramStatus): ProgramStatus {
    this.current = status
    try { this.deps.onChange?.(status) } catch { /* window closing */ }
    return status
  }

  private base(settings: Settings): Omit<ProgramStatus, 'state' | 'install' | 'problem' | 'candidates' | 'checkedAt'> {
    return { id: 'blender', choice: settings.choice, enabled: settings.enabled, askBeforeRunning: settings.askBeforeRunning }
  }

  /** The status, detecting on first use (or trusting an unchanged cached result). */
  async status(): Promise<ProgramStatus> {
    if (this.current && this.current.state !== 'checking') return this.current
    if (this.detecting) return this.detecting
    const settings = await this.load()
    const cache = settings.cache
    if (cache && (!settings.choice || settings.choice === cache.path)) {
      const now = await this.stamp(cache.path)
      if (now && now.size === cache.size && now.mtimeMs === cache.mtimeMs) {
        return this.publish({ ...this.base(settings), state: 'found', install: cache, problem: null, candidates: [], checkedAt: cache.checkedAt })
      }
    }
    return this.check()
  }

  /** Full detection now ("Check again"). Concurrent calls share one check. */
  check(): Promise<ProgramStatus> {
    if (this.detecting) return this.detecting
    this.detecting = (async () => {
      const settings = await this.load()
      if (this.current) this.publish({ ...this.current, ...this.base(settings), state: 'checking' })
      try { return await this.detectNow(settings) } finally { this.detecting = null }
    })()
    return this.detecting
  }

  private async detectNow(settings: Settings): Promise<ProgramStatus> {
    this.lastScan = this.now()
    const at = this.now()
    let install: BlenderInstall | null = null
    let candidates: ProgramCandidate[] = []
    let state: ProgramStatus['state'] = 'not-found'
    let problem: string | null = null
    if (settings.choice) {
      const path = await resolveChoice(this.deps.system, settings.choice)
      const checked = await verify(this.deps.system, { path, source: 'choice' })
      candidates = [candidateView(checked)]
      if (checked.usable) { install = toInstall(checked); state = 'found' }
      else {
        state = checked.version ? 'too-old' : 'broken'
        problem = `The Blender you chose (${settings.choice}) ${checked.version ? `is version ${checked.version.label}; the engine needs ${BLENDER_MIN_VERSION_LABEL} or newer` : 'doesn’t start'}. Choose another installation, or go back to finding it automatically.`
      }
    } else {
      const found = await detect(this.deps.system)
      candidates = found.checked.map(candidateView)
      if (found.best) {
        install = found.best
        state = 'found'
        // The chosen one first, then the rest as found.
        candidates.sort((a, b) => Number(b.path === install!.path) - Number(a.path === install!.path))
      } else if (found.checked.some((c) => c.version)) {
        state = 'too-old'
        const newest = found.checked.find((c) => c.version)!
        problem = `Blender ${newest.version!.label} is installed, but the engine needs ${BLENDER_MIN_VERSION_LABEL} or newer. Install a newer Blender from blender.org; the engine will find it by itself.`
      } else if (found.checked.length) {
        state = 'broken'
        problem = `Blender was found but doesn’t start: ${found.checked[0]!.problem?.replace(/^Blender did not start: /, '') ?? 'no answer'}. Reinstall Blender, or choose a working installation.`
      } else {
        problem = `Blender isn’t installed (or not where the engine looks). Install Blender ${BLENDER_MIN_VERSION_LABEL} or newer from blender.org; the engine finds it by itself.`
      }
    }
    if (install) {
      const s = await this.stamp(install.path)
      await this.save({ cache: s ? { ...install, ...s, checkedAt: at } : null })
    } else if (settings.cache) {
      await this.save({ cache: null })
    }
    return this.publish({ ...this.base(await this.load()), state, install, problem, candidates, checkedAt: at })
  }

  /**
   * For a run or a turn: the installation, checked cheaply (the file is still
   * the same). A changed or vanished executable means full detection; so does a
   * missing Blender when the last look is older than 30 seconds.
   */
  async ready(): Promise<ProgramStatus> {
    const status = await this.status()
    if (status.state === 'found' && status.install) {
      const settings = await this.load()
      const now = await this.stamp(status.install.path)
      const cache = settings.cache
      if (now && (!cache || (cache.size === now.size && cache.mtimeMs === now.mtimeMs))) return status
      return this.check()
    }
    if (status.state !== 'checking' && this.now() - this.lastScan > RESCAN_MISSING_MS) return this.check()
    return status
  }

  /** A run could not start Blender: forget the cache and look again. */
  async launchFailed(): Promise<ProgramStatus> {
    await this.save({ cache: null })
    return this.check()
  }

  /** The user picked an installation (an executable, its folder or a macOS app); null goes back to automatic. */
  async choose(path: string | null): Promise<Result<ProgramStatus>> {
    if (path !== null && (typeof path !== 'string' || !path.trim() || path.length > 4096)) return { ok: false, error: 'Choose the Blender program file.' }
    if (path) {
      const resolved = await resolveChoice(this.deps.system, path)
      const checked = await verify(this.deps.system, { path: resolved, source: 'choice' })
      if (!checked.version) return { ok: false, error: `That doesn’t look like a working Blender: ${checked.problem?.replace(/^Blender did not start: /, '') ?? 'it didn’t report a version'}.` }
      await this.save({ choice: resolved, cache: null })
    } else {
      await this.save({ choice: null, cache: null })
    }
    return { ok: true, value: await this.check() }
  }

  async setOptions(options: ProgramOptions): Promise<ProgramStatus> {
    const patch: Partial<Settings> = {}
    if (typeof options?.enabled === 'boolean') patch.enabled = options.enabled
    if (typeof options?.askBeforeRunning === 'boolean') patch.askBeforeRunning = options.askBeforeRunning
    await this.save(patch)
    const settings = await this.load()
    const status = this.current ?? await this.status()
    return this.publish({ ...status, ...this.base(settings) })
  }
}

/**
 * Which Blender runs, its settings and detection cache. No Electron.
 *
 * - Settings live per user in the app's user-data folder (`blender.json`):
 *   the choice (null = automatic, `BUILT_IN_CHOICE` = Foliage's own copy, or
 *   a path the user picked), "Let Claude make 3D models", "Ask before running
 *   3D scripts" (off by default), and the last detection result.
 *   Version 1 files had "allowWithoutAsking" (off by default); it is not
 *   carried over, so every user starts without asking. Version 2 files (before
 *   Foliage's own copy) keep their meaning: a picked path stays picked,
 *   automatic stays automatic (and still prefers the installed Blender).
 * - Automatic: a usable installed Blender first (nothing is downloaded when
 *   one is there); otherwise Foliage's own copy, once downloaded (`managed.ts`).
 * - The first status runs full detection (or trusts the cached result when the
 *   executable is unchanged: same size and modification time).
 * - Every use re-checks cheaply (does the file still look the same?); a run
 *   that fails to start, or a changed file, triggers full detection.
 * - While no Blender is usable, detection is repeated at most every 30 seconds
 *   when the agent starts a turn, so a fresh install is picked up by itself.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProgramCandidate, ProgramOptions, ProgramStatus } from '../../shared/connections'
import { BLENDER_MIN_VERSION_LABEL, BUILT_IN_CHOICE, aboutBytes, type BlenderInstall, type BuiltInStatus } from '../../shared/blender'
import type { Result } from '../../shared/project'
import { detect, resolveChoice, toInstall, verify, type DetectSystem, type VerifiedCandidate } from './detect'
import type { BuiltInBlender, InstallOutcome } from './managed'
import { parseBlenderVersion } from './version'

export const BLENDER_SETTINGS_FILE = 'blender.json'
const RESCAN_MISSING_MS = 30_000

interface Settings {
  version: 3
  choice: string | null
  enabled: boolean
  askBeforeRunning: boolean
  cache: (BlenderInstall & { size: number; mtimeMs: number; checkedAt: number }) | null
}

const DEFAULTS: Settings = { version: 3, choice: null, enabled: true, askBeforeRunning: false, cache: null }

export interface BlenderServiceDeps {
  system: DetectSystem
  /** Folder for `blender.json` (the app's user data). */
  dir: string
  /** Foliage's own copy; absent where it isn't offered (tests of the installed path). */
  builtIn?: BuiltInBlender
  /** Called whenever the status changes (pushes it to the renderer). */
  onChange?: (status: ProgramStatus) => void
  /** Runs `fn` while no Blender runs (removing Foliage's copy waits for a run to end). */
  exclusive?: <T>(fn: () => Promise<T>) => Promise<T>
  now?: () => number
  stamp?: (path: string) => Promise<{ size: number; mtimeMs: number } | null>
}

const defaultStamp = async (path: string) => {
  try { const s = await stat(path); return { size: s.size, mtimeMs: s.mtimeMs } } catch { return null }
}

function candidateView(c: VerifiedCandidate): ProgramCandidate {
  return { path: c.path, version: c.version?.label ?? null, source: c.source, usable: c.usable, problem: c.problem }
}

/** Reads `blender.json` of any version into today's settings. */
export function migrateSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULTS }
  const r = raw as Partial<Omit<Settings, 'version'>> & { version?: number }
  return {
    version: 3,
    choice: typeof r.choice === 'string' && r.choice ? r.choice : null,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
    // Only a choice made with this setting counts (version 1's "allowWithoutAsking" is dropped).
    askBeforeRunning: (r.version === 2 || r.version === 3) && r.askBeforeRunning === true,
    cache: r.cache && typeof r.cache.path === 'string' && Array.isArray(r.cache.parts) ? r.cache : null,
  }
}

export class BlenderService {
  private settings: Settings | null = null
  private current: ProgramStatus | null = null
  private detecting: Promise<ProgramStatus> | null = null
  private lastScan = 0
  private writing: Promise<void> = Promise.resolve()
  private job: Promise<InstallOutcome> | null = null

  constructor(private readonly deps: BlenderServiceDeps) {}

  private now(): number { return (this.deps.now ?? Date.now)() }
  private stamp(path: string) { return (this.deps.stamp ?? defaultStamp)(path) }

  private async load(): Promise<Settings> {
    if (this.settings) return this.settings
    try {
      this.settings = migrateSettings(JSON.parse(await readFile(join(this.deps.dir, BLENDER_SETTINGS_FILE), 'utf8')))
    } catch { this.settings = { ...DEFAULTS } }
    await this.deps.builtIn?.load().catch(() => undefined)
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

  private builtInStatus(): BuiltInStatus | undefined {
    return this.deps.builtIn?.status()
  }

  /** Foliage's own copy can be downloaded on this computer (not yet there). */
  private canDownload(): boolean {
    const b = this.builtInStatus()
    return !!b && b.state !== 'unavailable' && b.state !== 'ready'
  }

  private base(settings: Settings): Omit<ProgramStatus, 'state' | 'install' | 'problem' | 'candidates' | 'checkedAt'> {
    const builtIn = this.builtInStatus()
    return { id: 'blender', choice: settings.choice, enabled: settings.enabled, askBeforeRunning: settings.askBeforeRunning, ...(builtIn ? { builtIn } : {}) }
  }

  /** The last status without looking again (null before the first). */
  snapshot(): ProgramStatus | null {
    return this.current
  }

  /** The status, detecting on first use (or trusting an unchanged cached result). */
  async status(): Promise<ProgramStatus> {
    if (this.current && this.current.state !== 'checking') return this.current
    if (this.detecting) return this.detecting
    const settings = await this.load()
    const cache = settings.cache
    const fits = cache && (settings.choice === BUILT_IN_CHOICE ? cache.source === 'built-in' : !settings.choice || settings.choice === cache.path)
    if (cache && fits && (cache.source !== 'built-in' || this.deps.builtIn?.exe() === cache.path)) {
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

  /** Foliage's own copy as an installation, when it is ready (checked like any other). */
  private async builtInInstall(): Promise<BlenderInstall | null> {
    const exe = this.deps.builtIn?.exe()
    if (!exe) return null
    const label = this.deps.builtIn!.status().version ?? ''
    const parsed = parseBlenderVersion(`Blender ${label}`)
    if (!parsed) return null
    return { path: exe, version: parsed.label, parts: parsed.parts, source: 'built-in' }
  }

  private notDownloaded(): string {
    const b = this.builtInStatus()!
    return `Foliage’s 3D tools aren’t downloaded yet (${aboutBytes(b.downloadBytes)}, once).`
  }

  private async detectNow(settings: Settings): Promise<ProgramStatus> {
    this.lastScan = this.now()
    const at = this.now()
    let install: BlenderInstall | null = null
    let candidates: ProgramCandidate[] = []
    let state: ProgramStatus['state'] = 'not-found'
    let problem: string | null = null
    if (settings.choice === BUILT_IN_CHOICE) {
      install = await this.builtInInstall()
      // Installed ones are still listed, so "Use my own Blender" can offer them.
      candidates = (await detect(this.deps.system)).checked.map(candidateView)
      if (install) state = 'found'
      else problem = this.canDownload() ? this.notDownloaded() : 'Foliage has no 3D tools of its own for this computer. Choose your own Blender in Settings → 3D tools.'
    } else if (settings.choice) {
      const path = await resolveChoice(this.deps.system, settings.choice)
      const checked = await verify(this.deps.system, { path, source: 'choice' })
      candidates = [candidateView(checked)]
      if (checked.usable) { install = toInstall(checked); state = 'found' }
      else {
        state = checked.version ? 'too-old' : 'broken'
        problem = `The Blender you chose (${settings.choice}) ${checked.version ? `is version ${checked.version.label}; Foliage needs ${BLENDER_MIN_VERSION_LABEL} or newer` : 'doesn’t start'}. Choose another one in Settings → 3D tools, or go back to automatic.`
      }
    } else {
      const found = await detect(this.deps.system)
      candidates = found.checked.map(candidateView)
      const own = found.best ? null : await this.builtInInstall()
      if (found.best) {
        install = found.best
        state = 'found'
        // The chosen one first, then the rest as found.
        candidates.sort((a, b) => Number(b.path === install!.path) - Number(a.path === install!.path))
      } else if (own) {
        install = own
        state = 'found'
      } else if (this.canDownload()) {
        // Whatever else is installed doesn't work; Foliage's own copy is the way.
        problem = this.notDownloaded()
      } else if (found.checked.some((c) => c.version)) {
        state = 'too-old'
        const newest = found.checked.find((c) => c.version)!
        problem = `Blender ${newest.version!.label} is installed, but Foliage needs ${BLENDER_MIN_VERSION_LABEL} or newer. Install a newer Blender from blender.org; Foliage finds it by itself.`
      } else if (found.checked.length) {
        state = 'broken'
        problem = `Blender was found but doesn’t start: ${found.checked[0]!.problem?.replace(/^Blender did not start: /, '') ?? 'no answer'}. Reinstall Blender, or choose a working installation.`
      } else {
        problem = `Blender isn’t installed (or not where Foliage looks). Install Blender ${BLENDER_MIN_VERSION_LABEL} or newer from blender.org; Foliage finds it by itself.`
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
    // Downloading: nothing new to find until it is done.
    if (!this.job && status.state !== 'checking' && this.now() - this.lastScan > RESCAN_MISSING_MS) return this.check()
    return { ...status, ...this.base(await this.load()) }
  }

  /** A run could not start Blender: forget the cache and look again. */
  async launchFailed(): Promise<ProgramStatus> {
    await this.save({ cache: null })
    return this.check()
  }

  /**
   * The user picked an installation (an executable, its folder or a macOS app), `BUILT_IN_CHOICE`
   * for Foliage's own copy, or null to go back to automatic.
   */
  async choose(path: string | null): Promise<Result<ProgramStatus>> {
    if (path !== null && (typeof path !== 'string' || !path.trim() || path.length > 4096)) return { ok: false, error: 'Choose the Blender program file.' }
    if (path === BUILT_IN_CHOICE) {
      if (!this.deps.builtIn || this.deps.builtIn.status().state === 'unavailable') return { ok: false, error: 'Foliage has no 3D tools of its own for this computer.' }
      await this.save({ choice: BUILT_IN_CHOICE, cache: null })
    } else if (path) {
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

  // --- Foliage's own copy -------------------------------------------------------------

  /** Progress or a state change of the download: pushed with the rest of the status. */
  builtInChanged(): void {
    if (!this.current || !this.settings) return
    this.publish({ ...this.current, ...this.base(this.settings) })
  }

  /**
   * Starts the download and install (or joins the one running). When it is done, the
   * status is looked at again, so everything waiting for Blender goes on by itself.
   */
  download(): Promise<InstallOutcome> {
    const builtIn = this.deps.builtIn
    if (!builtIn) return Promise.resolve({ ok: false, cancelled: false, error: 'Foliage has no 3D tools of its own for this computer.' })
    if (this.job) return this.job
    const install = builtIn.install()
    this.builtInChanged()
    const job = install.then(async (outcome) => {
      if (outcome.ok) {
        await builtIn.pruneOld().catch(() => undefined)
        await this.save({ cache: null })
        // Waiters go on once the new status is out (conversions, runs).
        await this.check()
      } else this.builtInChanged()
      return outcome
    }).finally(() => { if (this.job === job) this.job = null })
    this.job = job
    return job
  }

  /** A download of Foliage's own copy is under way. */
  downloading(): boolean {
    return this.job !== null
  }

  cancelDownload(): void {
    this.deps.builtIn?.cancel()
  }

  /** Deletes Foliage's own copy (after any Blender run in progress). */
  async removeBuiltIn(): Promise<ProgramStatus> {
    const builtIn = this.deps.builtIn
    if (!builtIn) return this.status()
    const exclusive = this.deps.exclusive ?? (<T>(fn: () => Promise<T>) => fn())
    await exclusive(() => builtIn.remove())
    await this.save({ cache: null })
    return this.check()
  }

  /**
   * For a run that needs Blender now: the usable status, waiting for a download in progress
   * (the user said yes to it). Never starts a download itself. `signal` stops the waiting, not
   * the download (another conversation may be waiting for it too).
   */
  async whenReady(signal?: AbortSignal): Promise<ProgramStatus> {
    const status = await this.ready()
    if (status.state === 'found') return status
    const job = this.job
    if (!job) return status
    const outcome = await new Promise<InstallOutcome | null>((resolve) => {
      if (signal?.aborted) { resolve(null); return }
      const stop = () => resolve(null)
      signal?.addEventListener('abort', stop, { once: true })
      void job.then((o) => { signal?.removeEventListener('abort', stop); resolve(o) })
    })
    if (!outcome) return status
    if (!outcome.ok) return { ...status, ...this.base(await this.load()), problem: outcome.error }
    return this.status()
  }
}

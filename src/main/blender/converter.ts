/**
 * Background conversion of FBX / OBJ / Collada files in the open project to
 * .glb through Blender (Foliage's own copy, or the user's):
 *
 * - automatic: when a project opens (files not converted yet, or changed
 *   since), and when such a file is added or changed (dropped into Assets,
 *   imported, written by Claude or another program); a .glb the user deleted
 *   is not made again by itself;
 * - on request ("Convert to glTF" in Assets, `describe_model` on the file):
 *   `convert(path)` resolves when it is done, `force` converts again even when
 *   up to date (and replaces a .glb that was changed by hand);
 * - Blender missing: every such file says so in plain words; once a Blender is
 *   ready (Foliage's own 3D tools downloaded, or one installed) the waiting
 *   files convert by themselves.
 *
 * Files are planned by `convert-plan.ts`, converted in batches by
 * `convert.ts`, one Blender at a time (`lock.ts`). No Electron imports: all
 * file and process access is injected, so it is tested with fakes.
 */
import { aboutBytes, type BlenderInstall, type BuiltInStatus } from '../../shared/blender'
import type { ProgramStatus } from '../../shared/connections'
import {
  isConvertibleModelPath, modelFormatLabel,
  type ModelConversion, type ModelConversionsState, type ModelConversionState,
} from '../../shared/model-convert'
import { emptyConversions, parseConversions, planConversion, type ConversionManifest, type ConversionPlan, type PlanFs } from './convert-plan'
import { CONVERT_LIMITS, type ConvertJob, type ConvertRunResult } from './convert'

export interface ConverterDeps {
  /** Blender's status, checked cheaply (`BlenderService.ready`). */
  blender(): Promise<ProgramStatus>
  run(jobs: ConvertJob[], projectDir: string, install: BlenderInstall, signal: AbortSignal): Promise<ConvertRunResult>
  /** Moves a finished file into the project (`placeConverted`). */
  place(file: string, projectDir: string, glb: string, replace: boolean): Promise<void>
  planFs(projectDir: string): PlanFs
  readManifest(projectDir: string): Promise<string | null>
  writeManifest(projectDir: string, text: string): Promise<void>
  /** Every .fbx / .obj / .dae in the project (project-relative). */
  listSources(projectDir: string): Promise<string[]>
  disposeRun(runDir: string): Promise<void>
  onChange(state: ModelConversionsState): void
  /** Blender would not start: detection should look again. */
  launchFailed?(): Promise<void>
  /** Runs Blender and moves the results in without another Blender run in between (`oneBlenderAtATime`). */
  exclusive?<T>(fn: () => Promise<T>): Promise<T>
  /** Why a file waits for Blender, in plain words (default: `needsBlenderMessage`). */
  needsBlenderMessage?(source: string): string
  /** Waits this long after a file event before converting (writers finishing). Default 400 ms. */
  debounceMs?: number
  now?: () => number
}

interface Pending { force: boolean; auto: boolean }
interface Job { job: ConvertJob; plan: Extract<ConversionPlan, { action: 'convert' }>; pending: Pending }

const fileName = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
/** A project-relative POSIX path: no absolute paths, drive letters, backslashes or "..". */
export function isProjectRelative(path: string): boolean {
  return !!path && !path.includes('\0') && !path.includes('\\') && !path.startsWith('/') && !/^[a-z]:/i.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

const FINAL: ReadonlySet<ModelConversionState> = new Set(['done', 'failed', 'needs-blender', 'kept', 'not-converted'])

/** Why a file waits: Foliage's own 3D tools aren't downloaded (where they exist), or no Blender at all. */
export function needsBlenderMessage(source: string, builtIn?: BuiltInStatus): string {
  if (builtIn && builtIn.state !== 'unavailable' && builtIn.state !== 'ready') {
    if (builtIn.state === 'downloading' || builtIn.state === 'installing') return 'Waits for Foliage’s 3D tools (downloading); it converts by itself once they’re ready.'
    return `Needs Foliage’s 3D tools to become a .glb (one download, ${aboutBytes(builtIn.downloadBytes)}); it converts by itself once they’re ready.`
  }
  return `${modelFormatLabel(source)} models need Blender (free) to become a .glb the engine can show. Install it, or choose one in Settings → 3D tools; waiting files convert by themselves once it is found.`
}

export class ModelConverter {
  private project: string | null = null
  private manifest: ConversionManifest = emptyConversions()
  private items = new Map<string, ModelConversion>()
  private pending = new Map<string, Pending>()
  private waiters = new Map<string, ((c: ModelConversion) => void)[]>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private working: Promise<void> | null = null
  private abort: AbortController | null = null
  private generation = 0
  private blenderReady = false

  constructor(private readonly deps: ConverterDeps) {}

  state(): ModelConversionsState {
    return { project: this.project, items: [...this.items.values()].sort((a, b) => a.source.localeCompare(b.source)), blenderReady: this.blenderReady }
  }

  get(source: string): ModelConversion | null {
    return this.items.get(source) ?? null
  }

  /** A project opened (or closed, with null): look at its convertible files. */
  async open(projectDir: string | null): Promise<void> {
    const generation = ++this.generation
    this.abort?.abort()
    this.abort = null
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    this.pending.clear()
    this.items.clear()
    for (const [source, list] of this.waiters) for (const w of list) w(this.item(source, 'failed', null, 'The project was closed.'))
    this.waiters.clear()
    this.project = projectDir
    this.manifest = emptyConversions()
    if (!projectDir) { this.emit(); return }
    this.manifest = parseConversions(await this.deps.readManifest(projectDir).catch(() => null))
    const sources = await this.deps.listSources(projectDir).catch(() => [] as string[])
    if (generation !== this.generation) return
    for (const source of sources) {
      this.items.set(source, this.item(source, 'queued', this.manifest.files[source]?.glb ?? null))
      this.pending.set(source, { force: false, auto: true })
    }
    this.emit()
    this.kick()
  }

  /** A project file was added, changed or removed (the project watcher). */
  fileChanged(event: { path: string; kind: 'added' | 'changed' | 'removed'; isDirectory: boolean }): void {
    if (!this.project) return
    const path = event.path
    if (event.isDirectory) {
      if (event.kind === 'removed') for (const source of [...this.items.keys()]) if (source.startsWith(`${path}/`)) this.forget(source)
      return
    }
    if (isConvertibleModelPath(path)) {
      if (event.kind === 'removed') this.forget(path)
      else this.later(path)
      return
    }
    const lower = path.toLowerCase()
    // An .obj's materials changed: its .glb is out of date.
    if (lower.endsWith('.mtl')) {
      for (const [source, rec] of Object.entries(this.manifest.files)) if (path in rec.deps) this.later(source)
      return
    }
    // A converted .glb was removed or changed by someone: show it (nothing is converted by itself).
    if (lower.endsWith('.glb')) {
      for (const [source, rec] of Object.entries(this.manifest.files)) {
        if (rec.glb === path && this.items.has(source) && !this.pending.has(source) && this.items.get(source)!.state !== 'converting') this.later(source)
      }
    }
  }

  /** Blender's status may have changed (found, removed, another installation). */
  async blenderChanged(): Promise<void> {
    const was = this.blenderReady
    const ready = await this.ready()
    if (ready && !was) {
      for (const item of this.items.values()) if (item.state === 'needs-blender') this.pending.set(item.source, { force: false, auto: true })
      this.kick()
    }
    if (ready !== was) this.emit()
  }

  /** Converts one file now (or reports why not); resolves when it is finished. */
  convert(source: string, options: { force?: boolean } = {}): Promise<ModelConversion> {
    if (!this.project) return Promise.resolve(this.item(source, 'failed', null, 'Open a project first.'))
    source = String(source ?? '').replace(/^\.\//, '')
    if (!isProjectRelative(source)) return Promise.resolve(this.item(source, 'failed', null, `"${source}" must be a path inside the project, like "assets/hero.fbx".`))
    if (!isConvertibleModelPath(source)) return Promise.resolve(this.item(source, 'failed', null, `${fileName(source)} is not an FBX, OBJ or Collada (.dae) file.`))
    return new Promise((resolve) => {
      this.waiters.set(source, [...(this.waiters.get(source) ?? []), resolve])
      const prev = this.pending.get(source)
      this.pending.set(source, { force: !!options.force || !!prev?.force, auto: false })
      const t = this.timers.get(source)
      if (t) { clearTimeout(t); this.timers.delete(source) }
      if (!this.items.has(source) || FINAL.has(this.items.get(source)!.state)) this.set(this.item(source, 'queued', this.items.get(source)?.glb ?? this.manifest.files[source]?.glb ?? null))
      this.kick()
    })
  }

  /** Stops the running conversion (app closing). */
  dispose(): void {
    void this.open(null)
  }

  /** Resolves once nothing is queued or running (tests). */
  async idle(): Promise<void> {
    while (this.working || this.timers.size) {
      if (this.working) await this.working
      else await new Promise((r) => setTimeout(r, (this.deps.debounceMs ?? 400) + 5))
    }
  }

  // --- internals ---------------------------------------------------------------

  private later(source: string): void {
    const t = this.timers.get(source)
    if (t) clearTimeout(t)
    this.timers.set(source, setTimeout(() => {
      this.timers.delete(source)
      if (!this.pending.has(source)) this.pending.set(source, { force: false, auto: true })
      this.kick()
    }, this.deps.debounceMs ?? 400))
  }

  private forget(source: string): void {
    const t = this.timers.get(source)
    if (t) clearTimeout(t)
    this.timers.delete(source)
    this.pending.delete(source)
    if (this.items.delete(source)) this.emit()
    if (this.manifest.files[source]) {
      // The .glb stays: it is an ordinary model now.
      delete this.manifest.files[source]
      void this.save()
    }
    this.settle(source, this.item(source, 'failed', null, `${fileName(source)} was removed.`))
  }

  private async ready(): Promise<boolean> {
    const status = await this.deps.blender().catch(() => null)
    this.blenderReady = !!status && status.state === 'found' && !!status.install
    return this.blenderReady
  }

  private kick(): void {
    // Nothing to do: no job (one with nothing to await would finish before it is stored, and
    // `working` would then never be cleared: nothing would convert again).
    if (this.working || !this.pending.size) return
    const generation = this.generation
    this.working = (async () => {
      await Promise.resolve()
      try {
        while (this.pending.size && generation === this.generation) await this.step(generation)
      } catch (error) {
        console.warn('Model conversion failed:', error)
      } finally {
        this.working = null
        if (this.pending.size && generation === this.generation) this.kick()
      }
    })()
  }

  private async step(generation: number): Promise<void> {
    const project = this.project!
    const fs = this.deps.planFs(project)
    const status = await this.deps.blender().catch(() => null)
    const install = status?.state === 'found' ? (status.install as BlenderInstall | null) : null
    const wasReady = this.blenderReady
    this.blenderReady = !!install
    if (wasReady !== this.blenderReady) this.emit()

    const batch = [...this.pending.entries()].slice(0, install ? CONVERT_LIMITS.batch : Infinity)
    for (const [source] of batch) this.pending.delete(source)
    const claimed = new Set<string>()
    const jobs: Job[] = []
    let dirty = false
    for (const [source, pending] of batch) {
      const plan = await planConversion(source, this.manifest, fs, { force: pending.force, claimed })
      if (generation !== this.generation) return
      if (plan.action === 'missing') { this.items.delete(source); this.settle(source, this.item(source, 'failed', null, `${fileName(source)} can't be found.`)); dirty = true; continue }
      if (plan.action === 'up-to-date') {
        if (plan.refreshed) { this.manifest.files[source] = plan.record; void this.save() }
        this.finish(this.done(source, plan.record.glb))
        continue
      }
      if (plan.action === 'kept') {
        this.finish(this.item(source, 'kept', plan.glb, `${fileName(plan.glb)} was changed after it was made, so it was left as it is. Convert again to replace it.`))
        continue
      }
      if (pending.auto && plan.reason === 'missing-output') {
        this.finish(this.item(source, 'not-converted', null, `${fileName(plan.glb)} was removed, so it isn't shown. Convert to glTF to make it again.`))
        continue
      }
      if (!install) {
        this.finish(this.item(source, 'needs-blender', plan.glb, (this.deps.needsBlenderMessage ?? needsBlenderMessage)(source)))
        continue
      }
      claimed.add(plan.glb)
      jobs.push({ job: { id: source, source, glb: plan.glb }, plan, pending })
      this.set(this.item(source, 'converting', plan.glb, 'Converting to glTF with Blender…'))
    }
    if (dirty) this.emit()
    if (!jobs.length || !install) return
    // Running and moving the results in hold the one-Blender lock together (lock.ts).
    const exclusive = this.deps.exclusive ?? (<T>(fn: () => Promise<T>) => fn())
    await exclusive(() => this.runAndPlace(jobs, project, install, fs, generation))
  }

  private async runAndPlace(jobs: Job[], project: string, install: BlenderInstall, fs: PlanFs, generation: number): Promise<void> {
    if (generation !== this.generation) return
    const abort = new AbortController()
    this.abort = abort
    let result: ConvertRunResult
    try {
      result = await this.deps.run(jobs.map((j) => j.job), project, install, abort.signal)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      for (const { job } of jobs) this.finish(this.item(job.source, 'failed', job.glb, `Couldn't convert it: ${message}`))
      return
    } finally {
      if (this.abort === abort) this.abort = null
    }
    try {
      if (generation !== this.generation) return
      if (result.launchFailed) await this.deps.launchFailed?.().catch(() => undefined)
      for (const { job, plan } of jobs) {
        const r = result.results.find((x) => x.id === job.id)
        if (!r || !r.ok || !r.file) {
          this.finish(this.item(job.source, 'failed', job.glb, `Couldn't convert it: ${r?.error ?? 'Blender gave no answer.'}`))
          continue
        }
        // Changed again while converting: convert the new version instead.
        const now = await fs.stat(job.source)
        if (!now) { this.forget(job.source); continue }
        if (now.size !== plan.stat.size || now.mtimeMs !== plan.stat.mtimeMs) { this.pending.set(job.source, { force: false, auto: true }); continue }
        const replace = plan.reason === 'forced' || plan.reason === 'changed'
        try {
          await this.deps.place(r.file, project, job.glb, replace)
        } catch (error) {
          this.finish(this.item(job.source, 'failed', job.glb, `Couldn't save ${fileName(job.glb)}: ${error instanceof Error ? error.message : String(error)}`))
          continue
        }
        const out = await fs.stat(job.glb)
        this.manifest.files[job.source] = {
          glb: job.glb, size: plan.stat.size, mtimeMs: plan.stat.mtimeMs, hash: plan.hash, deps: plan.deps,
          glbSize: out?.size ?? 0, glbMtimeMs: out?.mtimeMs ?? 0, glbHash: (await fs.hash(job.glb)) ?? '',
          convertedAt: (this.deps.now ?? Date.now)(), notes: r.notes, facts: r.facts,
        }
        this.finish(this.done(job.source, job.glb))
      }
      await this.save()
    } finally {
      await this.deps.disposeRun(result.runDir).catch(() => undefined)
    }
  }

  private done(source: string, glb: string): ModelConversion {
    const rec = this.manifest.files[source]
    const clips = rec?.facts?.clips.length ?? 0
    const item = this.item(source, 'done', glb, `Converted to ${fileName(glb)}${clips ? ` (${plural(clips, 'animation')})` : ''}.`)
    return { ...item, notes: rec?.notes ?? [], facts: rec?.facts ?? null }
  }

  private item(source: string, state: ModelConversionState, glb: string | null, message?: string): ModelConversion {
    return { source, glb, state, message: message ?? (state === 'queued' ? 'Waiting to convert…' : ''), notes: [], facts: null }
  }

  private set(item: ModelConversion): void {
    this.items.set(item.source, item)
    this.emit()
  }

  private finish(item: ModelConversion): void {
    this.set(item)
    this.settle(item.source, item)
  }

  private settle(source: string, item: ModelConversion): void {
    const list = this.waiters.get(source)
    if (!list) return
    this.waiters.delete(source)
    for (const w of list) w(item)
  }

  private async save(): Promise<void> {
    if (!this.project) return
    await this.deps.writeManifest(this.project, `${JSON.stringify(this.manifest, null, 2)}\n`).catch(() => undefined)
  }

  private emit(): void {
    try { this.deps.onChange(this.state()) } catch { /* the window may be gone */ }
  }
}

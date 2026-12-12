/**
 * Builds project code in memory with source maps. Play can serve separate
 * engine modules to avoid recompiling them when only project code changes.
 *
 * `createEsbuildRunner` does a single (incremental) esbuild pass.
 * `BuildQueue` decides when to run it: builds never overlap, results are
 * delivered in order, file changes are debounced, and callers that ask for a
 * build get the result of a build that started after their request.
 */
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import type { BuildContext, BuildFailure, BuildOptions, Message, Metafile } from 'esbuild'
import type { BuildMessage, BuildResult } from '@shared/play'
import type { FileChangeEvent } from '@shared/project'
import type { EnginePaths } from './engine-paths'
import { ENTRY_SPECIFIER, generateEntrySource, pickEntryFile, scanBehaviorFiles } from './entry'
import { scanDataFiles, scanFilterFiles, scanObjectFiles } from './object-files'
import { toBuildMessages, type MessageContext } from './messages'
import { gamePlugin, gameTsconfig, isInside } from './resolve'
import type { LiveBuildInfo } from '@shared/live-numbers/format'
import type { PlayRuntimeCache } from './play-cache'
import { compilePlayRuntime, type PlayRuntime, type RuntimeFile } from './play-runtime'
import { createLivePlugin } from '../live-numbers/transform'

export type BuildTrigger = 'open' | 'change' | 'request'

/** What one pass of the bundler produced. */
export interface RawBuild {
  ok: boolean
  errors: BuildMessage[]
  warnings: BuildMessage[]
  behaviorFiles: string[]
  js: Uint8Array | null
  map: Uint8Array | null
  /** Project-relative paths of every project file in the bundle (forward slashes). */
  inputs: string[]
  /** The live numbers the bundle reads from its table (null: none, or not a Play build). */
  live?: LiveBuildInfo | null
  runtime?: ReadonlyMap<string, RuntimeFile>
}

export interface BuildRunner {
  run(): Promise<RawBuild>
  dispose(): Promise<void>
}

export interface BuildOutput {
  id: number
  js: Blob
  /** Keep UTF-8 until a stack needs mapping. Most builds never do. */
  map: Uint8Array
  /** Content hash of `js`; equal hashes mean the game did not change. */
  hash: string
  /** Live numbers of this bundle (Play builds): its shape, the files' hashes and the values as built. */
  live: LiveBuildInfo | null
  runtime?: ReadonlyMap<string, RuntimeFile>
}

export interface RunnerOptions {
  projectRoot: string
  projectName: string
  mainScene: string
  engine: EnginePaths
  /** Play in the editor (default): project literals become live numbers (main/live-numbers). Never for exported games. */
  liveNumbers?: boolean
  /** Initialized by createPlayRunner for the current project only. */
  runtime?: PlayRuntime
}

const toPosix = (path: string) => path.split(sep).join('/')

/** Names shown for engine files in messages and stack traces. */
export function engineFolderLabels(engine: EnginePaths): Record<string, string> {
  return { 'engine/runtime': engine.runtimeDir, 'engine/shared': engine.sharedDir, 'engine/packages': engine.nodeModulesDir }
}

function isBuildFailure(error: unknown): error is BuildFailure {
  return !!error && typeof error === 'object' && Array.isArray((error as BuildFailure).errors)
}

/** Each project has its own compiler, with optional reuse of engine files.
 * Keep the single graph as a fallback for incompatible runtime packages. */
export function createPlayRunner(options: RunnerOptions, cache?: PlayRuntimeCache): BuildRunner {
  if (options.liveNumbers === false) return createEsbuildRunner(options)
  let disposed = false
  let runner: BuildRunner | null = null
  let runtime: PlayRuntime | null = null
  return {
    async run() {
      if (disposed) throw new Error('The build was cancelled because the project closed.')
      if (!runner) {
        const compile = () => compilePlayRuntime(options.engine, engineFolderLabels(options.engine))
        const factory = await (cache ? cache.get(options.engine, compile) : compile()).catch(() => null)
        runtime = factory?.() ?? null
        if (disposed) throw new Error('The build was cancelled because the project closed.')
        runner = createEsbuildRunner({ ...options, runtime: runtime ?? undefined })
      }
      const result = await runner.run()
      if (!runtime?.fallback || disposed) return result
      await runner.dispose()
      if (disposed) throw new Error('The build was cancelled because the project closed.')
      runtime = null
      runner = createEsbuildRunner(options)
      return runner.run()
    },
    async dispose() {
      disposed = true
      await runner?.dispose()
    },
  }
}

export function createEsbuildRunner(options: RunnerOptions, load: () => Promise<typeof import('esbuild')> = () => import('esbuild')): BuildRunner {
  const { projectRoot, engine } = options
  const context: MessageContext = { projectRoot, engineFolders: engineFolderLabels(engine) }
  let entrySource = ''
  let entryFiles: string[] = []
  let ctx: BuildContext<BuildOptions & { write: false; metafile: true }> | null = null
  let disposed = false
  // The live numbers table ships with the runtime; an engine without it (tests' stand-ins) builds as before.
  const live = options.liveNumbers === false || !existsSync(join(engine.runtimeDir, 'live.ts'))
    ? null
    : createLivePlugin({ projectRoot, isProjectFile: (path) => isInside(projectRoot, path) && !isInside(join(projectRoot, 'node_modules'), path) })

  const projectInputs = (metafile: Metafile | undefined): string[] => {
    if (!metafile) return []
    const out: string[] = []
    for (const input of Object.keys(metafile.inputs)) {
      if (input.startsWith('foliage:') || input.startsWith('play-runtime:')) continue
      const absolute = resolve(projectRoot, input)
      if (isInside(projectRoot, absolute) && !isInside(join(projectRoot, 'node_modules'), absolute)) {
        out.push(toPosix(relative(projectRoot, absolute)))
      }
    }
    return out
  }

  return {
    async run() {
      if (disposed) throw new Error('The build was cancelled because the project closed.')
      const behaviorFiles = await scanBehaviorFiles(projectRoot)
      const entryFile = pickEntryFile((name) => {
        try {
          return statSync(join(projectRoot, name)).isFile()
        } catch {
          return false
        }
      })
      entryFiles = entryFile ? [...behaviorFiles, entryFile] : behaviorFiles
      entrySource = generateEntrySource({
        projectName: options.projectName,
        mainScene: options.mainScene,
        behaviorFiles,
        entryFile,
        objectFiles: await scanObjectFiles(projectRoot),
        // Play in the editor: the paused game can be changed by hand (exports leave this code out).
        editHost: true,
        liveNumbers: live !== null,
        filterFiles: await scanFilterFiles(projectRoot),
        dataFiles: await scanDataFiles(projectRoot),
      })
      const esbuild = await load()
      if (!ctx) {
        ctx = await esbuild.context({
          entryPoints: [ENTRY_SPECIFIER],
          absWorkingDir: projectRoot,
          // Never written: only used so source map paths are relative to the project.
          outfile: join(projectRoot, '__foliage_game__.js'),
          bundle: true,
          write: false,
          metafile: true,
          format: 'esm',
          platform: 'browser',
          target: 'es2022',
          sourcemap: 'external',
          sourcesContent: true,
          logLevel: 'silent',
          charset: 'utf8',
          // Ignore tsconfig files found on disk (including any above the project).
          tsconfigRaw: gameTsconfig(engine),
          define: { 'process.env.NODE_ENV': '"development"' },
          plugins: [
            ...(options.runtime ? [options.runtime.plugin] : []),
            gamePlugin({ projectRoot, engine, entrySource: () => entrySource, entryFiles: () => entryFiles }),
            ...(live ? [live.plugin] : []),
          ],
        })
      }
      if (disposed) throw new Error('The build was cancelled because the project closed.')
      try {
        const result = await ctx.rebuild()
        const script = result.outputFiles.find((file) => file.path.endsWith('.js'))
        const js = script?.contents ?? null
        const map = result.outputFiles.find((file) => file.path.endsWith('.js.map'))?.contents ?? null
        const inputs = projectInputs(result.metafile)
        return {
          ok: js !== null,
          errors: js === null ? [{ text: 'The bundler produced no output.' }] : [],
          warnings: [...(options.runtime?.warnings ?? []), ...toBuildMessages(result.warnings, context)],
          runtime: options.runtime?.files,
          behaviorFiles,
          js,
          map,
          inputs,
          live: live && js ? live.info(js, inputs) : null,
        }
      } catch (error) {
        if (!isBuildFailure(error)) throw error
        return {
          ok: false,
          errors: toBuildMessages(error.errors as Message[], context),
          warnings: toBuildMessages((error.warnings ?? []) as Message[], context),
          behaviorFiles,
          js: null,
          map: null,
          inputs: [],
        }
      }
    },
    async dispose() {
      disposed = true
      const active = ctx
      ctx = null
      await active?.dispose().catch(() => undefined)
    },
  }
}

// --- change filter ----------------------------------------------------------

export const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'] as const

/**
 * Whether a file change can affect the game bundle. Scene files and assets
 * never do; code files and anything the last bundle included do.
 */
export function isCodeChange(event: FileChangeEvent, inputs: ReadonlySet<string> | null): boolean {
  const path = event.path.replaceAll('\\', '/')
  const lower = path.toLowerCase()
  if (!path || path.split('/').some((part) => part.startsWith('.') || part === 'node_modules')) return false
  if (lower.endsWith('.scene.json')) return false
  // Reusable objects: the build lists them (object-files.ts) and the game reads them when it starts,
  // so a new or removed one needs a new list; an edited one does not.
  if (!event.isDirectory && lower.endsWith('.object.json')) return event.kind !== 'changed'
  if (event.isDirectory) {
    if (lower === 'behaviors' || lower.startsWith('behaviors/')) return true
    if (event.kind !== 'removed' || !inputs) return false
    for (const input of inputs) if (input.startsWith(`${path}/`)) return true
    return false
  }
  if (inputs?.has(path)) return true
  if (/\.d\.[cm]?ts$/.test(lower)) return false
  return CODE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

// --- queue ------------------------------------------------------------------

interface Waiter {
  resolve: (result: BuildResult) => void
  reject: (error: Error) => void
}

export interface BuildQueueOptions {
  debounceMs?: number
  /** Allocates build ids; must increase across projects. */
  nextId: () => number
  onStart?: (trigger: BuildTrigger) => void
  onEnd?: (result: BuildResult, output: BuildOutput | null, trigger: BuildTrigger) => void
  now?: () => number
}

export class BuildQueue {
  private dirty = true
  private disposed = false
  private running = false
  /** Waiters satisfied by the build that is running now. */
  private current: Waiter[] = []
  /** Waiters that need a build that starts after their request. */
  private next: Waiter[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstRun = true
  private requested = false
  private lastResult: BuildResult | null = null
  private inputs: Set<string> | null = null
  private readonly debounceMs: number

  constructor(private readonly runner: BuildRunner, private readonly options: BuildQueueOptions) {
    this.debounceMs = options.debounceMs ?? 150
  }

  get last(): BuildResult | null {
    return this.lastResult
  }

  /** True while a build is running or one is due (changes are waiting for the debounce). */
  get busy(): boolean {
    return this.running || this.timer !== null
  }

  /**
   * Resolves with a build that reflects the files as they are now. Without
   * `force`, returns the last result immediately when nothing changed since.
   */
  request(options: { force?: boolean; trigger?: BuildTrigger } = {}): Promise<BuildResult> {
    if (this.disposed) return Promise.reject(new Error('The project was closed.'))
    if (!options.force && !this.dirty && !this.busy && this.lastResult) return Promise.resolve(this.lastResult)
    return new Promise<BuildResult>((resolve, reject) => {
      const waiter = { resolve, reject }
      if (this.running && !options.force && !this.dirty) this.current.push(waiter)
      else {
        this.dirty = true
        this.next.push(waiter)
        if (options.trigger !== 'open') this.requested = true
        this.kick()
      }
    })
  }

  /** Reports a project file change; returns true when it will cause a rebuild. */
  notifyChange(event: FileChangeEvent): boolean {
    if (this.disposed || !isCodeChange(event, this.inputs)) return false
    this.dirty = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.kick()
    }, this.debounceMs)
    return true
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const error = new Error('The project was closed.')
    for (const waiter of [...this.current, ...this.next]) waiter.reject(error)
    this.current = []
    this.next = []
    await this.runner.dispose()
  }

  private kick(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.running || this.disposed) return
    this.running = true
    void this.drain()
  }

  private async drain(): Promise<void> {
    try {
      // Keep going while someone waits, or while changes arrived that are not still being debounced.
      while (!this.disposed && (this.next.length > 0 || (this.dirty && !this.timer))) {
        this.dirty = false
        this.current = this.next
        this.next = []
        const trigger: BuildTrigger = this.firstRun ? 'open' : this.requested ? 'request' : 'change'
        this.firstRun = false
        this.requested = false
        const id = this.options.nextId()
        const started = (this.options.now ?? Date.now)()
        this.options.onStart?.(trigger)
        let raw: RawBuild
        try {
          raw = await this.runner.run()
        } catch (error) {
          raw = {
            ok: false,
            errors: [{ text: `The build failed: ${error instanceof Error ? error.message : String(error)}` }],
            warnings: [],
            behaviorFiles: [],
            js: null,
            map: null,
            inputs: [],
          }
        }
        if (this.disposed) return
        // Hash esbuild's UTF-8 output directly. Keep one immutable copy per
        // retained build so each iframe can read its own stream without
        // re-encoding the entire game. The per-build map URL is added later.
        const output = raw.ok && raw.js !== null ? {
          id,
          js: new Blob([raw.js as Uint8Array<ArrayBuffer>]),
          map: raw.map ?? new TextEncoder().encode('{"version":3,"sources":[],"mappings":""}'),
          hash: createHash('sha1').update(raw.js).digest('hex'),
          live: raw.live ?? null,
          runtime: raw.runtime,
        } : null
        const result: BuildResult = {
          id,
          ok: raw.ok,
          errors: raw.errors,
          warnings: raw.warnings,
          durationMs: Math.max(0, Math.round((this.options.now ?? Date.now)() - started)),
          behaviorFiles: raw.behaviorFiles,
        }
        if (raw.ok) this.inputs = new Set(raw.inputs)
        this.lastResult = result
        try {
          this.options.onEnd?.(result, output, trigger)
        } finally {
          const waiters = this.current
          this.current = []
          for (const waiter of waiters) waiter.resolve(result)
        }
      }
    } finally {
      // Reached synchronously after the last result, so a request made right after it starts a new loop.
      this.running = false
    }
  }
}

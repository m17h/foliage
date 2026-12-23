/**
 * Type checking of a project's game code against the engine's API, so a
 * misspelled method (`entity.sprite.plya()`), a wrong parameter name
 * (`params.jumpHieght`) or a wrong argument is found before Play.
 *
 * In the project (written on open and before a check, rewritten when the engine's types change):
 *   .foliage/types/node_modules/   the engine's types (engine-types.ts)
 *   .foliage/types/tsconfig.json   the compiler settings (engine-owned)
 *   tsconfig.json                  extends the one above; written only when missing, so
 *                                  editors such as VS Code and agents outside the editor
 *                                  see the same types. Options added there apply to the
 *                                  in-app check too.
 *
 * A check runs the native TypeScript compiler once over the project's code
 * (`tsc -p`, no emit). It checks a demo (about 900 files with the engine,
 * three.js and DOM types) in roughly 0.1 s, so no compiler is kept running.
 *
 * Settings, chosen to report real mistakes without burying the AI in noise:
 * `strict` on (wrong names, argument types, `this`), but no strict null
 * checks (engine lookups like `entity.get('Health')` may be undefined and
 * flagging every use drowns the real errors), no implicit-any errors (an
 * untyped helper parameter is not a bug), catch variables are `any`, and
 * every file is a module (as the bundler treats them).
 */
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { PROJECT_DATA_DIR } from '../../shared/project'
import { BEHAVIORS_DIR, GAME_ENTRY_FILES, type BuildMessage } from '../../shared/play'
import { nearestNames } from '../../shared/nearest'
import { ENGINE_PACKAGES, type EnginePaths } from './engine-paths'
import { engineTypesPack, runCompiler, typeScriptCompiler, type EngineTypesPack } from './engine-types'
import { engineExports } from './engine-exports'
import { scanBehaviorFiles } from './entry'
import { isInside } from './resolve'
import { scanDataFiles } from './object-files'
import { dataIdOf, gameDataTypesText, isDataPath, parseDataTable, type DataTable } from '../../shared/game-data/format'

export const TYPES_DIR = `${PROJECT_DATA_DIR}/types`
/** The project's tables as types (shared/game-data/format.ts gameDataTypesText), beside the engine's. */
export const GAME_DATA_TYPES = 'game-data.d.ts'
export const ENGINE_TSCONFIG = `${TYPES_DIR}/tsconfig.json`
export const PROJECT_TSCONFIG = 'tsconfig.json'
const STAMP_FILE = 'engine-types.json'
const CHECK_TIMEOUT_MS = 60_000

const toPosix = (path: string) => path.split(sep).join('/')
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
const rootKey = (root: string) => (caseInsensitive ? resolve(root).toLowerCase() : resolve(root))

// --- files written into projects ---------------------------------------------

/** The engine-owned compiler settings (`.foliage/types/tsconfig.json`); paths are relative to it. */
export function engineTsconfigText(): string {
  const config = {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      moduleDetection: 'force',
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      types: [],
      strict: true,
      strictNullChecks: false,
      noImplicitAny: false,
      useUnknownInCatchVariables: false,
      useDefineForClassFields: true,
      skipLibCheck: true,
      esModuleInterop: true,
      resolveJsonModule: true,
      allowJs: true,
      checkJs: false,
      allowImportingTsExtensions: true,
      forceConsistentCasingInFileNames: true,
      noEmit: true,
      paths: {
        engine: ['./node_modules/engine/runtime/index.d.ts'],
        three: ['./node_modules/@types/three/index.d.ts'],
        'three/addons/*': ['./node_modules/@types/three/examples/jsm/*'],
        'three/examples/jsm/*': ['./node_modules/@types/three/examples/jsm/*'],
        zod: ['./node_modules/zod'],
        'zod/*': ['./node_modules/zod/*'],
        '@dimforge/rapier3d-compat': ['./node_modules/@dimforge/rapier3d-compat'],
      },
    },
    include: [`../../${BEHAVIORS_DIR}/**/*`, ...GAME_ENTRY_FILES.map((name) => `../../${name}`), `./${GAME_DATA_TYPES}`],
  }
  return `// Written by Foliage, rewritten when the engine changes: do not edit (put your own options in the project's tsconfig.json).
// The engine's types for game code, so editors and the engine's code check see the same API.
${JSON.stringify(config, null, 2)}
`
}

/** The project's own `tsconfig.json`, written when it has none. */
export function projectTsconfigText(): string {
  return `// Type checking of the game code with the engine's types (Foliage).
// The settings are in ${ENGINE_TSCONFIG}, which the engine keeps up to date;
// options added here override them.
{
  "extends": "./${ENGINE_TSCONFIG}"
}
`
}

const TYPES_README = `# Engine types

Written by Foliage when the project is opened, and rewritten when the engine
changes: do not edit. \`node_modules/engine\` holds the declarations of the
engine API that game code imports (\`import { defineBehavior } from 'engine'\`),
next to those of three.js, zod and Rapier. The project's tsconfig.json extends
tsconfig.json here, so editors and the engine's code check see the same types.
`

async function writeIfChanged(path: string, text: string): Promise<void> {
  const current = await readFile(path, 'utf8').catch(() => null)
  if (current !== text) await writeFile(path, text)
}

export interface TypesOptions {
  engine: EnginePaths
  /** Where engine type packs are cached (default: the system temp folder). */
  cacheRoot?: string
  /** The compiler program (default: the one shipped with the engine). */
  compiler?: string
}

const packs = new Map<string, Promise<EngineTypesPack>>()
const prepared = new Map<string, string>()
const preparing = new Map<string, Promise<void>>()

/** The engine's types pack, looked up once per app run unless `refresh` (on project open: picks up engine edits in development). */
function currentPack(options: TypesOptions, refresh: boolean): Promise<EngineTypesPack> {
  const key = `${options.engine.runtimeDir}|${options.cacheRoot ?? ''}`
  let pack = refresh ? undefined : packs.get(key)
  if (!pack) {
    pack = engineTypesPack(options.engine, options)
    packs.set(key, pack)
    pack.catch(() => {
      if (packs.get(key) === pack) packs.delete(key)
    })
  }
  return pack
}

/** Where the engine's types are on this computer (made when missing). */
export const engineTypesFolder = async (options: TypesOptions): Promise<string> => (await currentPack(options, false)).dir

/**
 * Writes the engine's types and the tsconfig files into a project when they
 * are missing or from another engine version. `refresh`: look at the engine's
 * files again (project open); otherwise the pack found earlier in this run is used.
 */
export function prepareProjectTypes(root: string, options: TypesOptions & { refresh?: boolean }): Promise<void> {
  const key = rootKey(root)
  const pending = preparing.get(key)
  if (pending && !options.refresh) return pending
  const job = (async () => {
    await pending?.catch(() => undefined)
    const pack = await currentPack(options, options.refresh === true)
    const types = join(root, ...TYPES_DIR.split('/'))
    const marker = join(types, 'node_modules', 'engine', 'runtime', 'index.d.ts')
    if (options.refresh || prepared.get(key) !== pack.hash || !existsSync(marker)) {
      const stamp = await readFile(join(types, STAMP_FILE), 'utf8').then((t) => (JSON.parse(t) as { hash?: unknown }).hash, () => null)
      if (stamp !== pack.hash || !existsSync(marker)) {
        await mkdir(types, { recursive: true })
        await rm(join(types, STAMP_FILE), { force: true })
        await rm(join(types, 'node_modules'), { recursive: true, force: true })
        await cp(join(pack.dir, 'node_modules'), join(types, 'node_modules'), { recursive: true })
        await writeFile(join(types, STAMP_FILE), `${JSON.stringify({ hash: pack.hash, note: 'Written by Foliage: the version of the engine types in node_modules/.' }, null, 2)}\n`)
      }
      prepared.set(key, pack.hash)
    }
    await writeIfChanged(join(types, 'tsconfig.json'), engineTsconfigText())
    await writeIfChanged(join(types, 'README.md'), TYPES_README)
    const own = join(root, PROJECT_TSCONFIG)
    if (!existsSync(own)) await writeFile(own, projectTsconfigText())
  })()
  preparing.set(key, job)
  job.then(
    () => { if (preparing.get(key) === job) preparing.delete(key) },
    () => { if (preparing.get(key) === job) preparing.delete(key) },
  )
  return job
}

// --- reading the compiler's output -------------------------------------------

export interface TypeErrorMessage extends BuildMessage {
  /** TypeScript's error number (2339: no such property, ...). */
  code: number
}

const LOCATED = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.*)$/
const GLOBAL = /^error TS(\d+): (.*)$/
const MAX_TEXT = 400

/** Long types in a message, shortened to their head: `'Params<{ readonly moveSpeed: ...}>'` → `'Params<…>'`. */
export function shortenTypes(text: string): string {
  return text.replace(/'([^'\n]{61,})'/g, (_m, type: string) => {
    const open = type.search(/[<{([]/)
    const closer: Record<string, string> = { '<': '>', '{': '}', '(': ')', '[': ']' }
    if (open > 0 && open <= 40) return `'${type.slice(0, open + 1)}…${closer[type[open]!]}'`
    if (open === 0) return `'${type[0]} … ${closer[type[0]!]}'`
    return `'${type.slice(0, 57)}…'`
  })
}

/** Parses `tsc --pretty false` output into project-relative messages (files outside the project and in the engine's types are dropped). */
export function parseCompilerOutput(output: string, root: string): TypeErrorMessage[] {
  const out: (TypeErrorMessage & { chain: number })[] = []
  let last: (TypeErrorMessage & { chain: number }) | null = null
  const typesDir = join(root, ...TYPES_DIR.split('/'), 'node_modules')
  for (const raw of output.split(/\r?\n/)) {
    if (!raw.trim()) continue
    if (/^\s/.test(raw)) {
      // A continuation of the previous message (the reason behind it): the first two are kept.
      if (last && last.chain < 2) {
        last.text = `${last.text} ${raw.trim()}`
        last.chain++
      }
      continue
    }
    last = null
    const located = LOCATED.exec(raw)
    if (located) {
      const [, file, line, column, code, text] = located
      const absolute = resolve(root, file!)
      if (!isInside(root, absolute) || isInside(typesDir, absolute)) continue
      last = { file: toPosix(relative(root, absolute)), line: Number(line), column: Number(column), code: Number(code), text: text!, chain: 0 }
      out.push(last)
      continue
    }
    const global = GLOBAL.exec(raw)
    if (global) {
      last = { code: Number(global[1]), text: global[2]!, chain: 0 }
      out.push(last)
    }
  }
  return out.map(({ chain: _chain, ...message }) => ({ ...message, text: shortenTypes(message.text).slice(0, MAX_TEXT) }))
}

/** A hint for errors about imports: what game code can import, and what engine behaviors are. */
export function explainTypeError(message: TypeErrorMessage, runtimeDir: string | null): TypeErrorMessage {
  const missingModule = message.code === 2307 ? /Cannot find module '([^']+)'/.exec(message.text)?.[1] : undefined
  if (missingModule && !missingModule.startsWith('.')) {
    const hint = /^(engine\/|@shared\/|@runtime\/)/.test(missingModule)
      ? 'Game code imports the engine API from "engine" only.'
      : `Packages the engine provides: ${ENGINE_PACKAGES.join(', ')}; others are added to the game first (File › Packages, or install_packages).`
    return { ...message, text: `${message.text} ${hint}` }
  }
  const missingExport = message.code === 2305 || message.code === 2724 ? /'"engine"' has no exported member (?:named )?'([\w$]+)'/.exec(message.text)?.[1] : undefined
  if (missingExport && runtimeDir) {
    const { names, behaviors } = engineExports(runtimeDir)
    if (behaviors.includes(missingExport)) {
      return { ...message, text: `${message.text} ${missingExport} is an engine behavior, not an export: attach it to an object in the scene and reach it with entity.get('${missingExport}').` }
    }
    if (message.code === 2305) {
      const near = nearestNames(missingExport, names, 3)
      if (near.length) return { ...message, text: `${message.text} Closest exports: ${near.join(', ')}.` }
    }
  }
  return message
}

/** Errors that most often mean a real mistake (a wrong name, a wrong import, wrong arguments) come first. */
const PRIORITY: Record<number, number> = {
  2339: 0, 2551: 0, 2304: 0, 2552: 0, 2305: 0, 2724: 0, 2307: 0, 2614: 0, 2353: 0, 2561: 0,
  2554: 1, 2555: 1, 2345: 1, 2349: 1, 2351: 1, 2559: 1,
  2322: 2, 2741: 2, 2740: 2, 2739: 2,
}

/** Most useful first: the files just written, then by kind of error, then in file order. */
export function sortTypeErrors(errors: readonly TypeErrorMessage[], focus: readonly string[] = []): TypeErrorMessage[] {
  const focused = new Set(focus.map((f) => f.replaceAll('\\', '/')))
  const rank = (e: TypeErrorMessage) => [e.file && focused.has(e.file) ? 0 : 1, PRIORITY[e.code] ?? 3] as const
  return [...errors].sort((a, b) => {
    const [fa, pa] = rank(a)
    const [fb, pb] = rank(b)
    return fa - fb || pa - pb || (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0)
  })
}

// --- the check ----------------------------------------------------------------

export interface TypeCheckResult {
  /** False when the check could not run; `note` says why. */
  checked: boolean
  /** Every error, most useful first. */
  errors: TypeErrorMessage[]
  durationMs: number
  note?: string
}

async function hasGameCode(root: string): Promise<boolean> {
  if (GAME_ENTRY_FILES.some((name) => existsSync(join(root, name)))) return true
  return (await scanBehaviorFiles(root)).length > 0
}

/** Which settings to check with: the project's tsconfig.json when it builds on the engine's, otherwise the engine's own. */
async function configFor(root: string): Promise<string> {
  const own = await readFile(join(root, PROJECT_TSCONFIG), 'utf8').catch(() => null)
  return own?.includes(ENGINE_TSCONFIG) ? PROJECT_TSCONFIG : ENGINE_TSCONFIG
}

async function runCheck(root: string, options: TypesOptions & { focus?: readonly string[] }): Promise<TypeCheckResult> {
  const started = performance.now()
  const done = (result: Omit<TypeCheckResult, 'durationMs'>): TypeCheckResult => ({ ...result, durationMs: Math.round(performance.now() - started) })
  const compiler = options.compiler ?? typeScriptCompiler(options.engine)
  if (!compiler) return done({ checked: false, errors: [], note: 'Types were not checked: the TypeScript compiler that comes with the engine is missing.' })
  try {
    await prepareProjectTypes(root, { ...options, compiler })
  } catch (error) {
    return done({ checked: false, errors: [], note: `Types were not checked: the engine's types could not be set up (${error instanceof Error ? error.message : String(error)}).` })
  }
  if (!(await hasGameCode(root))) return done({ checked: true, errors: [] })
  await writeGameDataTypes(root).catch(() => undefined)
  const run = await runCompiler(compiler, ['-p', await configFor(root), '--pretty', 'false'], root, CHECK_TIMEOUT_MS)
  if (run.timedOut) return done({ checked: false, errors: [], note: 'Types were not checked: the check took too long.' })
  // "No inputs were found": nothing to check.
  const errors = parseCompilerOutput(run.output, root).filter((e) => e.code !== 18003).map((e) => explainTypeError(e, options.engine.runtimeDir))
  if (run.code !== 0 && !errors.length && !/error TS18003/.test(run.output)) {
    return done({ checked: false, errors: [], note: `Types were not checked: the compiler stopped (${run.output.trim().slice(0, 300) || `exit code ${run.code}`}).` })
  }
  return done({ checked: true, errors: sortTypeErrors(errors, options.focus) })
}

/** Writes the project's tables as types (`.foliage/types/game-data.d.ts`) when they changed. */
export async function writeGameDataTypes(root: string): Promise<void> {
  const tables: Record<string, DataTable> = {}
  for (const path of await scanDataFiles(root)) {
    if (!isDataPath(path)) continue
    const text = await readFile(join(root, ...path.split('/')), 'utf8').catch(() => null)
    const read = text === null ? null : parseDataTable(text)
    if (read?.ok) tables[dataIdOf(path)] = read.table
  }
  await writeIfChanged(join(root, ...TYPES_DIR.split('/'), GAME_DATA_TYPES), gameDataTypesText(tables))
}

interface Lane {
  running: Promise<TypeCheckResult> | null
  queued: Promise<TypeCheckResult> | null
}
const lanes = new Map<string, Lane>()

/**
 * Type-checks a project's game code. One check runs at a time per project; a
 * request made while one runs shares the next one (files may have changed).
 * `focus`: project-relative files whose errors are listed first.
 */
export function typeCheckProject(root: string, options: TypesOptions & { focus?: readonly string[] }): Promise<TypeCheckResult> {
  const key = rootKey(root)
  let lane = lanes.get(key)
  if (!lane) {
    lane = { running: null, queued: null }
    lanes.set(key, lane)
  }
  const own = lane
  const start = () => {
    const job = runCheck(root, options)
    own.running = job
    const clear = () => {
      if (own.running === job) own.running = null
      if (!own.running && !own.queued && lanes.get(key) === own) lanes.delete(key)
    }
    job.then(clear, clear)
    return job
  }
  if (own.queued) return own.queued.then((r) => (options.focus?.length ? { ...r, errors: sortTypeErrors(r.errors, options.focus) } : r))
  if (!own.running) return start()
  const queued = own.running.catch(() => undefined).then(() => {
    own.queued = null
    return start()
  })
  own.queued = queued
  return queued
}

// --- reporting ------------------------------------------------------------------

function line(message: BuildMessage): string {
  if (!message.file) return message.text
  return `${message.file}${message.line ? `:${message.line}${message.column ? `:${message.column}` : ''}` : ''} ${message.text}`
}

/**
 * The type errors for the AI, briefly: at most `max`, most useful first, the
 * rest counted. Null when there are none.
 */
export function formatTypeErrors(result: TypeCheckResult, options: { max?: number; focus?: readonly string[] } = {}): string | null {
  if (!result.checked || !result.errors.length) return null
  const max = options.max ?? 6
  const errors = options.focus?.length ? sortTypeErrors(result.errors, options.focus) : result.errors
  const shown = errors.slice(0, max).map(line)
  const rest = errors.length - shown.length
  const count = `${errors.length} type error${errors.length === 1 ? '' : 's'}`
  return [
    `Type check: ${count} in game code. The game may still run, but these are usually real mistakes (a misspelled name, a wrong argument); fix them:`,
    ...shown,
    ...(rest > 0 ? [`…and ${rest} more (check_game_code lists them).`] : []),
  ].join('\n')
}

/** True for files the type check reads: code in the project, outside dot folders and node_modules. */
export function isGameCodePath(path: string): boolean {
  const posix = path.replaceAll('\\', '/')
  if (!posix || posix.split('/').some((part) => part.startsWith('.') || part === 'node_modules' || part === '..')) return false
  if (/\.d\.[cm]?ts$/i.test(posix)) return false
  return /\.(?:ts|tsx|mts|cts|js|mjs|jsx)$/i.test(posix)
}

/**
 * The generated bundle entry: imports the runtime, every behavior module and
 * the optional project entry, then calls `boot()`.
 *
 * Modules are loaded with `require()` so esbuild wraps each one in its own
 * lazy initializer. A behavior that throws while it is evaluated is reported
 * to the editor and skipped; the other behaviors (and the game) still load.
 */
import { readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { BEHAVIORS_DIR, GAME_CHANNEL, GAME_ENTRY_FILES } from '@shared/play'

/** Specifier the generated entry uses for the runtime's `boot.ts`. */
export const RUNTIME_BOOT_SPECIFIER = 'foliage:runtime-boot'
/** Specifier of the code that edits the paused game (the runtime's `edit/host.ts`): imported on first use, Play builds only. */
export const EDIT_HOST_SPECIFIER = 'foliage:runtime-edit'
/** Specifier of the live numbers table (the runtime's `live.ts`): loaded before the project's code, Play builds only. */
export const LIVE_TABLE_SPECIFIER = 'foliage:runtime-live'
export const ENTRY_SPECIFIER = 'foliage:entry'

export const BEHAVIOR_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'] as const
const MAX_BEHAVIOR_FILES = 2000
const MAX_DEPTH = 16

const toPosix = (path: string) => path.split(sep).join('/')

export function isBehaviorFile(name: string): boolean {
  if (name.startsWith('.') || /\.d\.[cm]?ts$/i.test(name)) return false
  const lower = name.toLowerCase()
  return BEHAVIOR_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

/** Plain code-unit order, independent of locale, so every machine bundles in the same order. */
export function compareModulePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Project-relative paths (forward slashes) of every behavior module, sorted.
 * Skips dot-files and dot-folders, `node_modules`, and links that point
 * outside the project.
 */
export async function scanBehaviorFiles(projectRoot: string): Promise<string[]> {
  const root = await realpath(projectRoot).catch(() => projectRoot)
  const found: string[] = []
  const inside = (path: string) => {
    const rel = relative(root, path)
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
  }
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || found.length >= MAX_BEHAVIOR_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (found.length >= MAX_BEHAVIOR_FILES) return
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = join(dir, entry.name)
      let isDir = entry.isDirectory()
      let isFile = entry.isFile()
      if (entry.isSymbolicLink()) {
        const target = await realpath(full).catch(() => null)
        if (!target || !inside(target)) continue
        const info = await stat(target).catch(() => null)
        isDir = info?.isDirectory() ?? false
        isFile = info?.isFile() ?? false
      }
      if (isDir) await walk(full, depth + 1)
      else if (isFile && isBehaviorFile(entry.name)) found.push(toPosix(relative(root, full)))
    }
  }
  await walk(join(root, BEHAVIORS_DIR), 0)
  return found.sort(compareModulePaths)
}

export interface EntryOptions {
  projectName: string
  mainScene: string
  /** Project-relative behavior module paths, in load order. */
  behaviorFiles: readonly string[]
  /** Project-relative path of the project entry (`game.ts`), if any. */
  entryFile: string | null
  /** Reusable object files (`*.object.json`), read by the game when it starts. */
  objectFiles?: readonly string[]
  /** Exports list which optional startup files exist. Play can add them at any time. */
  optionalFiles?: readonly string[]
  /** Screen filter files (`filters/*.filter.json`), read by the game when it starts. */
  filterFiles?: readonly string[]
  /** Game data files (`data/*.data.json`, `data/*.inventory.json`), read by the game before its code runs. */
  dataFiles?: readonly string[]
  /** Exported games: the game's own id (its saved progress is kept under it; main/export/game-id.ts). */
  gameId?: string
  /** Play in the editor: the game can load the code that edits it while paused (never in exported games). */
  editHost?: boolean
  /** Play in the editor: the live numbers table is set up before the project's code loads (never in exported games). */
  liveNumbers?: boolean
}

/** Picks the project entry module among `GAME_ENTRY_FILES`, given the files that exist. */
export function pickEntryFile(exists: (name: string) => boolean): string | null {
  return GAME_ENTRY_FILES.find((name) => exists(name)) ?? null
}

/** Source of the virtual entry module. Paths are resolved relative to the project root. */
export function generateEntrySource(options: EntryOptions): string {
  const literal = (value: string) => JSON.stringify(value)
  const specifier = (path: string) => literal(`./${path}`)
  const lines = [
    `// Generated by Foliage. Loads the project's code and starts the runtime.`,
    ...(options.editHost ? [`performance.mark('foliage:entry')`] : []),
    `const __foliagePost = (message) => {`,
    ...(options.editHost ? [
      `  try { window.parent.postMessage({ channel: ${literal(GAME_CHANNEL)}, message }, '*') } catch {}`,
    ] : [
      `  console.error(message.message, message.stack ?? '')`,
      `  const loading = message.fatal && document.getElementById('foliage-loading')`,
      `  if (loading) loading.textContent = 'This game could not start. Reload the page or contact the creator.'`,
    ]),
    `}`,
    `const __foliageText = (value, limit) => String(value).slice(0, limit)`,
    `const __foliageLoad = (path, load, fatal) => {`,
    `  try {`,
    `    return load()`,
    `  } catch (error) {`,
    `    const detail = error instanceof Error ? error.message : String(error)`,
    `    const stack = error instanceof Error && typeof error.stack === 'string' ? __foliageText(error.stack, 8000) : undefined`,
    `    __foliagePost({ type: 'error', message: __foliageText(path + ' failed to load: ' + detail, 2000), stack, fatal })`,
    `    return null`,
    `  }`,
    `}`,
    ...(options.liveNumbers ? [`__foliageLoad('Live numbers', () => require(${literal(LIVE_TABLE_SPECIFIER)}), false)`] : []),
    `const __foliageRuntime = __foliageLoad('The engine runtime', () => require(${literal(RUNTIME_BOOT_SPECIFIER)}), true)`,
    ...(options.editHost ? [`performance.mark('foliage:engine')`] : []),
    `const __foliageModules = []`,
    `let __foliageExports`,
  ]
  for (const file of options.behaviorFiles) {
    lines.push(
      `__foliageExports = __foliageLoad(${literal(file)}, () => require(${specifier(file)}), false)`,
      `if (__foliageExports) __foliageModules.push({ path: ${literal(file)}, exports: __foliageExports })`,
    )
  }
  lines.push(
    options.entryFile
      ? `const __foliageEntry = __foliageLoad(${literal(options.entryFile)}, () => require(${specifier(options.entryFile)}), false)`
      : `const __foliageEntry = null`,
    `const __foliageFailed = (error) => {`,
    `  const stack = error instanceof Error && typeof error.stack === 'string' ? __foliageText(error.stack, 8000) : undefined`,
    `  __foliagePost({ type: 'error', message: __foliageText('The game could not start: ' + (error instanceof Error ? error.message : String(error)), 2000), stack, fatal: true })`,
    `}`,
    `if (__foliageRuntime) {`,
    `  try {`,
    `    Promise.resolve(__foliageRuntime.boot({ projectName: ${literal(options.projectName)}, mainScene: ${literal(options.mainScene)}, modules: __foliageModules, entry: __foliageEntry, objectFiles: ${JSON.stringify(options.objectFiles ?? [])}${options.filterFiles?.length ? `, filterFiles: ${JSON.stringify(options.filterFiles)}` : ''}${options.dataFiles?.length ? `, dataFiles: ${JSON.stringify(options.dataFiles)}` : ''}${options.optionalFiles ? `, optionalFiles: ${JSON.stringify(options.optionalFiles)}` : ''}${options.gameId ? `, gameId: ${literal(options.gameId)}` : ''}${options.editHost ? `, loadEditHost: () => import(${literal(EDIT_HOST_SPECIFIER)})` : ''} })).catch(__foliageFailed)`,
    `  } catch (error) {`,
    `    __foliageFailed(error)`,
    `  }`,
    `}`,
    ``,
  )
  return lines.join('\n')
}

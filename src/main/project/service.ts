/**
 * Project service: creating, opening and watching project folders, and all
 * file access the renderer is allowed to perform. Every path coming from the
 * renderer is project-relative and is confined to the open project.
 */
import { app, dialog, shell } from 'electron'
import { DEV_SEAMS } from '../dev-seams'
import { heldBack } from './file-event-hold'
import { editOrigin, noteEditorWrite } from './editor-writes'
import type { EditOrigin } from '../../shared/agent'
import { watch, type FSWatcher } from 'chokidar'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import {
  PROJECT_DATA_DIR,
  PROJECT_DATA_DIRS,
  PROJECT_MANIFEST_FILE,
  PROJECT_TEMPLATES,
  ProjectManifestSchema,
  type CreateProjectOptions,
  type FileChangeEvent,
  type FileNode,
  type FileVersion,
  type FileWriteResult,
  type ProjectInfo,
  type RecentProject,
  type Result,
  type SceneReadResult,
} from '@shared/project'
import { ENGINE_GUIDE_FILE } from '@shared/agent-guide'
import { engineGuideFileText } from '../agent/guide-file'
import { refreshProjectTypes } from '../game/type-report'
import { DEMOS_FOLDER, demoInfo, isDemoId, type DemoCopy, type DemoId } from '@shared/demos'
import { LEGACY } from '@shared/naming'
import { parseScene } from '@shared/scene'
import { emit, getMainWindow } from '../context'
import { manifestPathOf, migrateProject } from './migrate'
import { upgradeProject } from './upgrade'
import { getCurrentProject, setCurrentProject } from './state'
import { buildDemoFiles, buildTemplateFiles } from './templates'
import { isExperimentDir } from '../experiments'
import { hostAddress } from '../experiments/host-main'

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.idea',
  '.vscode',
  '.vs',
  'target',
  'build',
  'dist',
  'out',
  'bin',
  'obj',
  '__pycache__',
  '.venv',
  '.cache',
  // Engine-owned files (the agent reference): not part of the game or the Assets panel.
  ...PROJECT_DATA_DIRS,
])
const MAX_RECENT = 12
/** Entries the file tree lists at most (files and folders together). */
export const MAX_TREE_ENTRIES = 5000
const MAX_TREE_DEPTH = 12
const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/

const toPosix = (path: string) => path.split(sep).join('/')
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const pathKey = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
let recentQueue: Promise<unknown> = Promise.resolve()
let projectQueue: Promise<unknown> = Promise.resolve()

function serialize<T>(queue: 'recent' | 'project', operation: () => Promise<T>): Promise<T> {
  const result = (queue === 'recent' ? recentQueue : projectQueue).then(operation)
  if (queue === 'recent') recentQueue = result.catch(() => undefined)
  else projectQueue = result.catch(() => undefined)
  return result
}

// --- recent projects --------------------------------------------------------

interface RecentRecord {
  path: string
  name: string
  lastOpened: number
}

const recentFile = () => join(app.getPath('userData'), 'recent-projects.json')

async function loadRecent(): Promise<RecentRecord[]> {
  try {
    const raw: unknown = JSON.parse(await readFile(recentFile(), 'utf8'))
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (r): r is RecentRecord =>
        typeof r?.path === 'string' && typeof r?.name === 'string' && Number.isFinite(r?.lastOpened),
    ).slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

async function saveRecent(records: RecentRecord[]): Promise<void> {
  const temp = `${recentFile()}.${randomBytes(8).toString('hex')}.tmp`
  try {
    await mkdir(dirname(recentFile()), { recursive: true })
    await writeFile(temp, JSON.stringify(records.slice(0, MAX_RECENT), null, 2), { encoding: 'utf8', flag: 'wx' })
    await rename(temp, recentFile())
  } catch {
    // Recents are a convenience; never fail an operation over them.
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

async function touchRecent(project: ProjectInfo): Promise<void> {
  await serialize('recent', async () => {
    const others = (await loadRecent()).filter((r) => pathKey(r.path) !== pathKey(project.path))
    await saveRecent([{ path: project.path, name: project.name, lastOpened: Date.now() }, ...others])
  })
}

export async function listRecent(): Promise<RecentProject[]> {
  await recentQueue
  const records = await loadRecent()
  return records
    .sort((a, b) => b.lastOpened - a.lastOpened)
    .map((r) => ({ ...r, exists: manifestPathOf(r.path) !== null }))
}

export async function removeRecent(path: string): Promise<RecentProject[]> {
  if (typeof path !== 'string') return listRecent()
  await serialize('recent', async () => {
    const records = (await loadRecent()).filter((r) => pathKey(r.path) !== pathKey(path))
    await saveRecent(records)
  })
  return listRecent()
}

// --- watching ---------------------------------------------------------------

let watcher: FSWatcher | null = null
const fileListeners = new Set<(event: FileChangeEvent) => void>()

/** In-process subscription to the project file watcher (the game build uses it). Returns an unsubscribe function. */
export function onProjectFileChanged(listener: (event: FileChangeEvent) => void): () => void {
  fileListeners.add(listener)
  return () => fileListeners.delete(listener)
}

async function stopWatching(): Promise<void> {
  const active = watcher
  watcher = null
  await active?.close().catch(() => undefined)
}

/**
 * Dependency, build and engine folders (and all in them), and our own atomic-write temp files. The
 * watcher first asks about a path without knowing whether it is a folder: what is inside an ignored
 * folder is known by its path, so nothing in there is ever reported.
 */
function notWatched(path: string, isDirectory: boolean): boolean {
  if (/\.[0-9a-f]{16}\.tmp$/i.test(path)) return true
  const parts = (process.platform === 'win32' ? path.toLowerCase() : path).split('/')
  if (parts[0] && (PROJECT_DATA_DIRS as readonly string[]).includes(parts[0])) return true
  return parts.some((part, i) => (i < parts.length - 1 || isDirectory) && IGNORED_DIRECTORIES.has(part))
}

function startWatching(root: string): void {
  const notify = (kind: 'added' | 'changed' | 'removed', isDirectory: boolean) => (path: string) => {
    const event: FileChangeEvent = { path: toPosix(relative(root, path)), kind, isDirectory }
    // A scene Claude's shell command may have changed against the user's locks waits until it is checked (agent/shell-file-check.ts).
    if (!heldBack(event, send)) send(event)
  }
  const send = (event: FileChangeEvent) => {
    // Held events of a project that has since closed are dropped.
    if (watcher !== own) return
    emit('project:fileChanged', event)
    for (const listener of fileListeners) {
      try {
        listener(event)
      } catch {
        // A listener must never break file watching.
      }
    }
  }
  watcher = watch(root, {
    ignoreInitial: true,
    ignored: (path, stats) => pathKey(path) !== pathKey(root) && notWatched(toPosix(relative(root, path)), stats?.isDirectory() === true),
    followSymlinks: false,
    atomic: 100,
    // Wait for writers (agents, editors) to finish before reporting a change.
    awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
  })
    .on('add', notify('added', false))
    .on('change', notify('changed', false))
    .on('unlink', notify('removed', false))
    .on('addDir', notify('added', true))
    .on('unlinkDir', notify('removed', true))
    .on('error', () => undefined)
  const own = watcher
}

// --- open / create / close --------------------------------------------------

async function readProject(path: string): Promise<Result<ProjectInfo>> {
  if (typeof path !== 'string' || !path || path.includes('\0')) return fail('Invalid project path.')
  let root = resolve(path)
  let text: string
  let manifestPath: string | null
  try {
    root = realpathSync(root)
    // Projects made before the rename to Foliage still have the old manifest name until opened.
    manifestPath = manifestPathOf(root)
    if (!manifestPath) throw new Error('no manifest')
    text = await readFile(manifestPath, 'utf8')
  } catch {
    return fail(`No ${PROJECT_MANIFEST_FILE} found in this folder. It is not a Foliage project.`)
  }
  try {
    const manifest = ProjectManifestSchema.parse(JSON.parse(text))
    return { ok: true, value: { path: root, name: manifest.name, manifest } }
  } catch (err) {
    return fail(`${basename(manifestPath)} is invalid: ${message(err)}`)
  }
}

export async function openProject(path: string): Promise<Result<ProjectInfo>> {
  return serialize('project', async () => {
  let result = await readProject(path)
  if (!result.ok) return result
  // A project from before the rename to Foliage: moved to the new names in place, or left as it was if that fails.
  const migration = await migrateProject(result.value.path)
  if (migration.state === 'migrated') {
    const again = await readProject(result.value.path)
    if (again.ok) result = again
  } else if (migration.state === 'kept-legacy') {
    console.warn(`Kept the project's names from before the rename to Foliage: ${migration.error}`)
  }
  // A game made before a behavior default changed keeps the value it had (shared/project-upgrades.ts).
  const upgrade = await upgradeProject(result.value.path)
  if (upgrade.written.length || upgrade.failed.length) console.info(`Project upgrade: kept old defaults in ${upgrade.written.join(', ') || 'no file'}${upgrade.failed.length ? `; could not upgrade ${upgrade.failed.join(', ')}` : ''}.`)
  if (upgrade.written.length) {
    const again = await readProject(result.value.path)
    if (again.ok) result = again
  }
  if (upgrade.notice) result = { ok: true, value: { ...result.value, notice: upgrade.notice } }

  await stopWatching()
  setCurrentProject(result.value)
  await refreshEngineGuide(result.value.path)
  // The engine's types and tsconfig.json for type checking game code, in the background (game/type-check.ts).
  refreshProjectTypes(result.value.path)
  startWatching(result.value.path)
  // An experiment's copy, or a game opened by a hidden editor, is not a project the user opened.
  if (!hostAddress() && !isExperimentDir(result.value.path)) await touchRecent(result.value)
  return result
  })
}

/** Rewrites the project's copy of the engine reference when it differs from this engine version's. Never fails the open. */
async function refreshEngineGuide(root: string): Promise<void> {
  const text = engineGuideFileText()
  const current = await readFile(join(root, ENGINE_GUIDE_FILE), 'utf8').catch(() => null)
  if (current !== text) await writeProjectFile(ENGINE_GUIDE_FILE, text)
}

export async function closeProject(): Promise<void> {
  await serialize('project', async () => {
    await stopWatching()
    setCurrentProject(null)
  })
}

/** A project-relative path that stays inside the project: no absolute paths, drive letters, `..` or empty parts. */
function isSafeRelativePath(path: string): boolean {
  if (!path || path.includes('\0') || path.includes(':') || path.includes('\\') || isAbsolute(path) || win32.isAbsolute(path)) return false
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !INVALID_NAME_CHARS.test(part))
}

/**
 * Creates the folder `parentDir/name` and writes `files` into it (text as
 * UTF-8, bytes as they are), refusing unusable names, missing locations, links
 * and non-empty folders, and never overwriting a file. Templates and demos
 * both create projects through here. Does not open the project.
 */
export async function materializeProject(
  options: { name: string; parentDir: string },
  files: (name: string) => ReadonlyMap<string, string | Uint8Array>,
): Promise<Result<string>> {
  if (!options || typeof options.name !== 'string' || typeof options.parentDir !== 'string') return fail('Invalid project options.')
  const name = options.name.trim()
  if (!name) return fail('Enter a project name.')
  if (INVALID_NAME_CHARS.test(name) || /[. ]$/.test(options.name) || name === '.' || name === '..' ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) || name.length > 255) {
    return fail('The project name contains characters that cannot be used in a folder name.')
  }
  if (!options.parentDir || !existsSync(options.parentDir)) {
    return fail('The chosen location does not exist.')
  }

  const root = join(resolve(options.parentDir), name)
  if (root.length + 64 >= (process.platform === 'win32' ? 260 : 4096)) {
    return fail('The project path is too long. Choose a shorter name or location.')
  }
  try {
    if (!(await stat(options.parentDir)).isDirectory()) return fail('The chosen location is not a folder.')
    // Never populate an existing junction or symlink, including an empty one.
    if (existsSync(root) && lstatSync(root).isSymbolicLink()) return fail('The project folder is a link.')
    if (existsSync(root) && (await readdir(root)).length > 0) {
      return fail(`A non-empty folder named "${name}" already exists there.`)
    }
    const entries = [...files(name)]
    const unsafe = entries.find(([relativePath]) => !isSafeRelativePath(relativePath))
    if (unsafe) return fail(`Could not create the project: "${unsafe[0]}" is not a path inside a project.`)
    for (const [relativePath, content] of entries) {
      const target = join(root, relativePath)
      await mkdir(dirname(target), { recursive: true })
      // 'wx': fail rather than replace anything that appeared meanwhile.
      await writeFile(target, content, { encoding: 'utf8', flag: 'wx' })
    }
  } catch (err) {
    return fail(`Could not create the project: ${message(err)}`)
  }
  return { ok: true, value: root }
}

export async function createProject(options: CreateProjectOptions): Promise<Result<ProjectInfo>> {
  if (!options || !(PROJECT_TEMPLATES as readonly string[]).includes(options.template)) return fail('Invalid project options.')
  const created = await materializeProject(options, (name) => buildTemplateFiles(name, options.template))
  return created.ok ? openProject(created.value) : created
}

// --- demos ------------------------------------------------------------------

/** Where demo copies go by default: a "Demos" folder next to the user's own projects. */
export function getDemosDir(): string {
  return join(getDefaultParentDir(), DEMOS_FOLDER)
}

/** The demo copies made from this app: demo id -> folder of the latest copy. */
const demoCopiesFile = () => join(app.getPath('userData'), 'demo-copies.json')

async function loadDemoCopies(): Promise<Partial<Record<DemoId, string>>> {
  try {
    const raw: unknown = JSON.parse(await readFile(demoCopiesFile(), 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(Object.entries(raw).filter(([id, path]) => isDemoId(id) && typeof path === 'string'))
  } catch {
    return {}
  }
}

async function rememberDemoCopy(demo: DemoId, path: string): Promise<void> {
  await serialize('recent', async () => {
    const records = { ...(await loadDemoCopies()), [demo]: path }
    const temp = `${demoCopiesFile()}.${randomBytes(8).toString('hex')}.tmp`
    try {
      await mkdir(dirname(demoCopiesFile()), { recursive: true })
      await writeFile(temp, JSON.stringify(records, null, 2), { encoding: 'utf8', flag: 'wx' })
      await rename(temp, demoCopiesFile())
    } catch {
      // A convenience: at worst the next open makes another fresh copy.
    } finally {
      await rm(temp, { force: true }).catch(() => undefined)
    }
  })
}

const isProjectFolder = (path: string) => manifestPathOf(path) !== null

/**
 * The user's copy of a demo, to offer before making another one: the latest
 * copy made from this app if it still exists, else one in the default place.
 */
export async function findDemoCopy(demo: DemoId): Promise<DemoCopy | null> {
  if (!isDemoId(demo)) return null
  const recorded = (await loadDemoCopies())[demo]
  const legacy = legacyParentDir()
  const candidates = [recorded, join(getDemosDir(), demoInfo(demo).title), legacy && join(legacy, DEMOS_FOLDER, demoInfo(demo).title)].filter((path): path is string => !!path)
  for (const path of candidates) {
    if (!isProjectFolder(path)) continue
    const project = await readProject(path)
    if (project.ok) return { path: project.value.path, name: project.value.name }
  }
  return null
}

/**
 * Copies a demo into a new folder and opens it. By default the copy goes to
 * the Demos folder, named after the demo ("Ring Runner", then "Ring Runner 2",
 * ...): an existing folder is never reused or overwritten.
 */
export async function copyDemo(demo: DemoId, options?: { name?: string; parentDir?: string }): Promise<Result<ProjectInfo>> {
  if (!isDemoId(demo)) return fail('Unknown demo.')
  const parentDir = options?.parentDir ?? getDemosDir()
  let name = options?.name
  try {
    await mkdir(parentDir, { recursive: true })
    if (!name) {
      const title = demoInfo(demo).title
      name = title
      for (let n = 2; existsSync(join(parentDir, name)); n++) name = `${title} ${n}`
    }
  } catch (err) {
    return fail(`Could not create the demo's folder: ${message(err)}`)
  }
  const created = await materializeProject({ name, parentDir }, (projectName) => buildDemoFiles(projectName, demo))
  if (!created.ok) return created
  await rememberDemoCopy(demo, created.value)
  return openProject(created.value)
}

// --- file access ------------------------------------------------------------

function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/** Lexical checks are the same for both kinds of access. Each caller also
 * checks the real path of every ancestor before using the target. */
function projectTarget(relativePath: string) {
  const project = getCurrentProject()
  if (!project || typeof relativePath !== 'string' || relativePath.includes('\0') ||
    isAbsolute(relativePath) || win32.isAbsolute(relativePath) || relativePath.includes(':')) return null
  const target = resolve(project.path, relativePath)
  if (!inside(project.path, target)) return null
  const parts = relative(project.path, target).split(sep).filter(Boolean)
  if (process.platform === 'win32' && parts.some(part => INVALID_NAME_CHARS.test(part) || /[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) return null
  return { project, target, parts }
}

/** Play reads many existing assets at once. Let filesystem workers overlap
 * different requests without retaining any path between them. Missing and
 * dangling links both fail on read, so no separate lstat is necessary. */
export async function resolveExistingInProject(relativePath: string): Promise<string | null> {
  const resolved = projectTarget(relativePath)
  if (!resolved) return null
  const { project, parts } = resolved
  try {
    const root = await realpath(project.path)
    let cursor = project.path
    let canonical = root
    for (const part of parts) {
      cursor = join(cursor, part)
      canonical = await realpath(cursor)
      if (!inside(root, canonical)) return null
    }
    return project === getCurrentProject() ? canonical : null
  } catch {
    return null
  }
}

/** Resolves a project-relative path, refusing anything outside the project. */
export function resolveInProject(relativePath: string): string | null {
  const resolved = projectTarget(relativePath)
  if (!resolved) return null
  const { project, target, parts } = resolved
  try {
    // The JS implementation walks all the way from the drive on each
    // ancestor. Windows can resolve the existing path in one native call.
    // Recheck every ancestor even on a repeat read: links can change.
    const canonical = process.platform === 'win32' && realpathSync.native ? realpathSync.native : realpathSync
    const root = canonical(project.path)
    // Check existing ancestors too: the destination itself may not exist yet.
    let cursor = project.path
    for (const part of parts) {
      cursor = join(cursor, part)
      try {
        lstatSync(cursor)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
        return null
      }
      if (!inside(root, canonical(cursor))) return null
    }
    return target
  } catch {
    return null
  }
}

/** The project's file tree, at most `maxEntries` entries (`MAX_TREE_ENTRIES`; smaller in tests). */
export async function listFiles(maxEntries = MAX_TREE_ENTRIES): Promise<FileNode[]> {
  const project = getCurrentProject()
  if (!project) return []
  let budget = maxEntries

  const walk = async (dir: string, depth: number): Promise<FileNode[]> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    const nodes: FileNode[] = []
    for (const entry of entries) {
      if (budget <= 0) break
      const full = join(dir, entry.name)
      const path = toPosix(relative(project.path, full))
      if (/\.[0-9a-f]{16}\.tmp$/i.test(entry.name) || !resolveInProject(path)) continue
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(process.platform === 'win32' ? entry.name.toLowerCase() : entry.name)) continue
        budget--
        nodes.push({
          name: entry.name,
          path,
          kind: 'directory',
          ext: '',
          size: 0,
          children: depth < MAX_TREE_DEPTH ? await walk(full, depth + 1) : [],
        })
      } else if (entry.isFile()) {
        budget--
        const size = await stat(full).then(
          (s) => s.size,
          () => 0,
        )
        nodes.push({
          name: entry.name,
          path,
          kind: 'file',
          ext: extname(entry.name).slice(1).toLowerCase(),
          size,
        })
      }
    }
    return nodes.sort((a, b) =>
      a.kind === b.kind
        ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        : a.kind === 'directory'
          ? -1
          : 1,
    )
  }

  return walk(project.path, 0)
}

/**
 * Text of one of the engine's own JSON files in the project's data folder (`.foliage/<name>`, e.g. the
 * remembered choices for dropped art), or null when there is none. The game protocol does not serve
 * dot folders, so the editor reads them here.
 */
export async function readProjectDataFile(name: string): Promise<string | null> {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,40}\.json$/.test(name)) return null
  const target = resolveInProject(`${PROJECT_DATA_DIR}/${name}`)
  if (!target) return null
  try {
    const info = await stat(target)
    if (!info.isFile() || info.size > 2 * 1024 * 1024) return null
    return await readFile(target, 'utf8')
  } catch {
    return null
  }
}

export async function readScene(relativePath: string): Promise<SceneReadResult> {
  const target = resolveInProject(relativePath)
  if (!target) return { ok: false, error: 'No project is open, or the path is outside it.', text: null }
  let text: string
  try {
    text = await readFile(target, 'utf8')
  } catch (err) {
    return { ok: false, error: `Could not read ${relativePath}: ${message(err)}`, text: null }
  }
  const parsed = parseScene(text)
  return parsed.ok ? { ok: true, doc: parsed.doc, text } : { ok: false, error: parsed.error, text }
}

/** `origin`: the reply and action of Claude's that asked for this write (an engine call), for "Undo Claude's changes". */
export async function writeProjectFile(relativePath: string, text: string, origin: unknown = null, expected?: FileVersion): Promise<FileWriteResult> {
  if (typeof text !== 'string') return fail('File content must be text.')
  if (expected !== undefined) {
    if (typeof expected?.text !== 'string' || typeof expected.projectPath !== 'string') return fail('Invalid file version.')
    if (expected.projectPath !== getCurrentProject()?.path) return fail('The project changed. Open the file again.')
  }
  return writeProjectData(relativePath, text, editOrigin(origin), expected)
}

/** Writes binary content given as base64 (images made in the editor, e.g. layered character parts). */
export async function writeProjectBytes(relativePath: string, base64: string, origin: unknown = null): Promise<Result<null>> {
  if (typeof base64 !== 'string' || base64.length > 64 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return fail('File content must be base64 (at most 48 MB).')
  return writeProjectData(relativePath, Buffer.from(base64, 'base64'), editOrigin(origin))
}

// A second save to this path must see what the first one actually wrote.
const writing = new Map<string, Promise<void>>()
const changedFile = new Error('The file changed or was removed. Save a copy to keep both versions.')

async function writeProjectData(relativePath: string, text: string | Buffer, origin: EditOrigin | null = null, expected?: FileVersion): Promise<FileWriteResult> {
  const project = getCurrentProject()
  const target = resolveInProject(relativePath)
  if (!target) return fail('No project is open, or the path is outside it.')
  const checkPath = () => {
    if (getCurrentProject() !== project || resolveInProject(relativePath) !== target) throw new Error('Project or path changed during write.')
  }
  // Write to a sibling temp file and rename so readers never see a partial file.
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  const key = process.platform === 'darwin' ? target.toLowerCase() : pathKey(target)
  const previous = writing.get(key)
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  writing.set(key, pending)
  try {
    if (previous) {
      await previous
      checkPath()
    }
    if (!expected) {
      await mkdir(dirname(target), { recursive: true })
      checkPath()
    }
    await writeFile(temp, text, typeof text === 'string' ? { encoding: 'utf8', flag: 'wx' } : { flag: 'wx' })
    for (let attempt = 0; ; attempt++) {
      try {
        checkPath()
        if (expected) {
          // Compare after staging and on every retry. External programs do not share
          // this queue, so the last read and rename are still separate OS operations.
          const info = lstatSync(target)
          if (!info.isFile() || info.size !== Buffer.byteLength(expected.text)) throw changedFile
          if (!(await readFile(target)).equals(Buffer.from(expected.text))) throw changedFile
          checkPath()
          // The read may have held the old inode while another editor replaced it.
          const now = lstatSync(target)
          if (now.ino !== info.ino || now.ctimeMs !== info.ctimeMs || now.mtimeMs !== info.mtimeMs || now.size !== info.size) throw changedFile
        }
        await rename(temp, target)
        break
      } catch (err) {
        // Preserve the old file on failure; a direct-write fallback can truncate it.
        if (process.platform !== 'win32' || attempt >= 3 ||
          !['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
        await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)))
      }
    }
    // The editor's own write (Claude's undo and the lock guards never put back over it).
    if (project) noteEditorWrite(toPosix(relative(project.path, target)), text, origin)
    return { ok: true, value: null }
  } catch (err) {
    await rm(temp, { force: true }).catch(() => undefined)
    if (expected && (err === changedFile || (err as NodeJS.ErrnoException).code === 'ENOENT')) {
      return { ok: false, conflict: true, error: changedFile.message }
    }
    return fail(`Could not write ${relativePath}: ${message(err)}`)
  } finally {
    release()
    if (writing.get(key) === pending) writing.delete(key)
  }
}

/** Moves one project file to the system trash (recoverable by the user). Folders are refused. */
export async function trashProjectFile(relativePath: string, origin: unknown = null): Promise<Result<null>> {
  const project = getCurrentProject()
  const target = resolveInProject(relativePath)
  if (!project || !target || target === project.path) return fail('No project is open, or the path is outside it.')
  try {
    const info = await stat(target)
    if (!info.isFile()) return fail('Only files can be moved to the trash here.')
    await shell.trashItem(target)
    noteEditorWrite(toPosix(relative(project.path, target)), null, editOrigin(origin))
    return { ok: true, value: null }
  } catch (err) {
    return fail(`Could not move the file to the trash: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export async function reveal(relativePath?: string): Promise<void> {
  const project = getCurrentProject()
  if (!project) return
  const target = relativePath ? resolveInProject(relativePath) : project.path
  if (!target) return
  if (target === project.path) await shell.openPath(target)
  else shell.showItemInFolder(target)
}

// --- dialogs ----------------------------------------------------------------

export async function pickDirectory(options?: { title?: string }): Promise<string | null> {
  const window = getMainWindow()
  const dialogOptions = {
    title: options?.title ?? 'Choose a folder',
    properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
  }
  const result = window
    ? await dialog.showOpenDialog(window, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

/** The system file picker for Import… (several files). Empty when cancelled. */
export async function pickFilesToImport(): Promise<string[]> {
  const window = getMainWindow()
  const dialogOptions = {
    title: 'Import files into the project',
    buttonLabel: 'Import',
    properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
  }
  const result = window ? await dialog.showOpenDialog(window, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
  return result.canceled ? [] : result.filePaths
}

export function getDefaultParentDir(): string {
  // Automation (scripts/shot.mjs) keeps its projects out of the user's Documents folder.
  const override = DEV_SEAMS && !app.isPackaged ? process.env.FOLIAGE_DEFAULT_PARENT_DIR : undefined
  if (override && isAbsolute(override)) return override
  return join(app.getPath('documents'), 'Foliage Projects')
}

/**
 * The default projects folder from before the rename to Foliage, where demo
 * copies made then still are (projects there keep working where they are).
 * Automation that moves the default folder elsewhere gets none, unless it
 * names one (FOLIAGE_LEGACY_PARENT_DIR).
 */
function legacyParentDir(): string | null {
  if (DEV_SEAMS && !app.isPackaged) {
    const legacy = process.env.FOLIAGE_LEGACY_PARENT_DIR
    if (legacy && isAbsolute(legacy)) return legacy
    if (process.env.FOLIAGE_DEFAULT_PARENT_DIR) return null
  }
  return join(app.getPath('documents'), LEGACY.projectsFolder)
}

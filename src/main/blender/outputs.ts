/**
 * What a run produced, and the one place where replacing files is intended.
 *
 * Every model is regenerable: its script lives next to it
 * (`assets/models/sword.blender.py` makes `assets/models/sword.glb`). Running
 * the same script again replaces the files it made last time, instead of
 * creating "sword 2.glb". To keep that safe the engine remembers, per script,
 * which files it produced and their content hash (`.foliage/blender.json`,
 * hidden from Assets; `.agentic/blender.json` in projects not yet migrated
 * from before the rename to Foliage is read the same way). A run may replace a file only when that same script
 * made it and nobody changed it since; everything else in the project can't be
 * overwritten (new files are fine).
 */
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { PROJECT_DATA_DIR, PROJECT_DATA_DIRS } from '../../shared/project'

export const MANIFEST_PATH = `${PROJECT_DATA_DIR}/blender.json`
/** Where the record is read from: the current engine folder first, then the one from before the rename to Foliage. */
const MANIFEST_PATHS = PROJECT_DATA_DIRS.map((dir) => `${dir}/blender.json`)

/** Folders that are never part of a run's outputs (same as the project watcher's). */
const SKIP = new Set(['node_modules', '.git', '.hg', '.svn', '.idea', '.vscode', '.vs', 'target', 'build', 'dist', 'out', 'bin', 'obj', '__pycache__', '.venv', '.cache', ...PROJECT_DATA_DIRS])
const MAX_FILES = 20_000

export interface FileStamp { size: number; mtimeMs: number }
export type Snapshot = Map<string, FileStamp>

const posix = (p: string) => p.split(sep).join('/')

/** Size and modification time of every project file (relative POSIX paths). */
export async function snapshot(root: string): Promise<Snapshot> {
  const out: Snapshot = new Map()
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 16 || out.size >= MAX_FILES) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (out.size >= MAX_FILES) return
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP.has(process.platform === 'win32' ? entry.name.toLowerCase() : entry.name)) await walk(full, depth + 1)
      } else if (entry.isFile()) {
        try {
          const s = await lstat(full)
          out.set(posix(relative(root, full)), { size: s.size, mtimeMs: s.mtimeMs })
        } catch { /* vanished meanwhile */ }
      }
    }
  }
  await walk(root, 0)
  return out
}

export interface Changes { created: string[]; changed: string[]; removed: string[] }

export function diffSnapshots(before: Snapshot, after: Snapshot): Changes {
  const created: string[] = []
  const changed: string[] = []
  const removed: string[] = []
  for (const [path, stamp] of after) {
    const old = before.get(path)
    if (!old) created.push(path)
    else if (old.size !== stamp.size || old.mtimeMs !== stamp.mtimeMs) changed.push(path)
  }
  for (const path of before.keys()) if (!after.has(path)) removed.push(path)
  return { created: created.sort(), changed: changed.sort(), removed: removed.sort() }
}

export async function hashFile(path: string): Promise<string | null> {
  return new Promise((resolve) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', () => resolve(null))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export interface ScriptRecord {
  /** Project-relative output path -> sha256 of the content this script left. */
  outputs: Record<string, string>
  /** Last run, epoch ms. */
  at: number
}
export interface Manifest { version: 1; scripts: Record<string, ScriptRecord> }

const caseKey = (path: string) => (process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path)

export async function readManifest(root: string): Promise<Manifest> {
  for (const path of MANIFEST_PATHS) {
    try {
      const parsed = JSON.parse(await readFile(join(root, path), 'utf8')) as Partial<Manifest>
      if (parsed && parsed.version === 1 && parsed.scripts && typeof parsed.scripts === 'object') return { version: 1, scripts: parsed.scripts }
    } catch { /* none yet, or unreadable: nothing is replaceable */ }
  }
  return { version: 1, scripts: {} }
}

export async function writeManifest(root: string, manifest: Manifest): Promise<void> {
  const target = join(root, MANIFEST_PATH)
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  try { await rename(temp, target) } catch (error) { await rm(temp, { force: true }); throw error }
}

export function recordFor(manifest: Manifest, script: string): ScriptRecord | undefined {
  const key = caseKey(script)
  const found = Object.keys(manifest.scripts).find((k) => caseKey(k) === key)
  return found ? manifest.scripts[found] : undefined
}

/**
 * Files the script may replace in this run: those it made before whose content
 * is still exactly what it left (an edited or foreign file is never replaced).
 */
export async function replaceableOutputs(root: string, manifest: Manifest, script: string): Promise<string[]> {
  const record = recordFor(manifest, script)
  if (!record) return []
  const out: string[] = []
  for (const [path, hash] of Object.entries(record.outputs)) {
    if (caseKey(path) === caseKey(script)) continue
    if (await hashFile(join(root, path)) === hash) out.push(path)
  }
  return out
}

/**
 * After a run: what the script produced now. Files it created or replaced are
 * its outputs; earlier outputs that still exist unchanged stay recorded.
 */
export async function updateRecord(root: string, manifest: Manifest, script: string, produced: string[], replaceable: string[], now = Date.now()): Promise<Manifest> {
  const previous = recordFor(manifest, script)
  const outputs: Record<string, string> = {}
  for (const path of [...new Set([...replaceable, ...Object.keys(previous?.outputs ?? {})])]) {
    if (caseKey(path) === caseKey(script)) continue
    const hash = await hashFile(join(root, path))
    if (hash && previous?.outputs[path] === hash) outputs[path] = hash
  }
  for (const path of produced) {
    if (caseKey(path) === caseKey(script)) continue
    const hash = await hashFile(join(root, path))
    if (hash) outputs[path] = hash
  }
  const scripts = Object.fromEntries(Object.entries(manifest.scripts).filter(([k]) => caseKey(k) !== caseKey(script)))
  return { version: 1, scripts: { ...scripts, [script]: { outputs, at: now } } }
}

/**
 * Sorts a run's changes: what the script legitimately produced, and anything
 * else that changed (writes the guard rails can't see, e.g. Blender's own C code
 * writing over a file). The script file itself is neither.
 */
export function classifyChanges(changes: Changes, script: string, replaceable: string[]): { produced: string[]; unexpected: string[]; removed: string[] } {
  const own = new Set(replaceable.map(caseKey))
  const isScript = (p: string) => caseKey(p) === caseKey(script)
  const produced = [...changes.created.filter((p) => !isScript(p)), ...changes.changed.filter((p) => !isScript(p) && own.has(caseKey(p)))]
  const unexpected = changes.changed.filter((p) => !isScript(p) && !own.has(caseKey(p)))
  return { produced: produced.sort(), unexpected, removed: changes.removed.filter((p) => !isScript(p)) }
}

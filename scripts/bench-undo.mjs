/**
 * "Did the undo put everything back?" for the live benchmark (scripts/live-bench.mjs), from files
 * on disk: the project now against the restore point the app took before the follow-up (its
 * checkpoint store in the app's user data, main/agent/checkpoints.ts), or against the plain arm's
 * snapshot. The comparison itself is `undoLeftovers` (bench-score.mjs).
 *
 *   node scripts/bench-undo.mjs <userData> <project> [checkpointId]
 *     checks a saved run offline (default checkpoint: the last one taken before a reply)
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { undoLeftovers } from './bench-score.mjs'

// What a restore point lists (the same rules as checkpoints.ts `scanProject`).
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.idea', '.vscode', '.vs', 'target', 'build', 'dist', 'out', 'bin', 'obj', '__pycache__', '.venv', '.cache'])
// Bench projects are always new, so only the current engine folder (checkpoints.ts also skips an older one).
const DATA_DIRS = new Set(['.foliage'])
const DATA_FILES_KEPT = new Set(['blender.json'])
const TEMP_FILE = /\.[0-9a-f]{16}\.tmp$/i
const sameCase = process.platform === 'win32' || process.platform === 'darwin' ? (s) => s.toLowerCase() : (s) => s

/** Every file a restore point would list, by project-relative path: sha256 of its content. */
export function projectHashes(root) {
  const out = new Map()
  const walk = (dir, depth, inData) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      const name = sameCase(entry.name)
      if (entry.isDirectory()) {
        if (inData || SKIP_DIRS.has(name)) continue
        walk(full, depth + 1, depth === 0 && DATA_DIRS.has(name))
      } else if (entry.isFile()) {
        if (TEMP_FILE.test(entry.name) || (inData && !DATA_FILES_KEPT.has(name))) continue
        out.set(relative(root, full).split(sep).join('/'), createHash('sha256').update(readFileSync(full)).digest('hex'))
      }
    }
  }
  walk(root, 0, false)
  return out
}

/** The checkpoint store of a project in the app's user data (found by the path it records), or null. */
export function checkpointStoreOf(userData, project) {
  const base = join(userData, 'checkpoints')
  if (!existsSync(base)) return null
  const want = sameCase(project.replaceAll('\\', '/').replace(/\/+$/, ''))
  for (const name of readdirSync(base)) {
    try {
      const recorded = JSON.parse(readFileSync(join(base, name, 'project.json'), 'utf8')).path
      if (sameCase(String(recorded).replaceAll('\\', '/').replace(/\/+$/, '')) === want) return join(base, name)
    } catch { /* not a store */ }
  }
  return null
}

/** A restore point's files: path -> sha256 (files too large to keep: their size and time, which never match a hash). */
export function checkpointHashes(store, id) {
  const manifest = JSON.parse(readFileSync(join(store, 'checkpoints', `${id}.json`), 'utf8'))
  return new Map(Object.entries(manifest.files).map(([path, entry]) => [path, entry.hash ?? `~${entry.size}:${entry.mtimeMs}`]))
}

/** The last restore point taken before a reply (the follow-up, in a bench run), or null. */
export function lastBeforeReply(store) {
  const all = readdirSync(join(store, 'checkpoints')).filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(store, 'checkpoints', n), 'utf8')))
    .filter((m) => m.reason === 'before-reply').sort((a, b) => a.createdAt - b.createdAt)
  return all.at(-1)?.id ?? null
}

/**
 * The Foliage arm: what differs between the project now and the restore point `checkpointId` (the
 * one before the follow-up). `{ leftovers }`, or `{ leftovers: null, error }` when it can't be compared.
 */
export function foliageUndoLeftovers(userData, project, checkpointId) {
  const store = checkpointStoreOf(userData, project)
  if (!store) return { leftovers: null, error: 'no restore points for this project in the app\'s data' }
  const id = checkpointId ?? lastBeforeReply(store)
  if (!id) return { leftovers: null, error: 'no restore point before the follow-up' }
  try {
    return { leftovers: undoLeftovers(checkpointHashes(store, id), projectHashes(project)), checkpoint: id }
  } catch (err) {
    return { leftovers: null, error: `could not read restore point ${id}: ${err instanceof Error ? err.message : String(err)}` }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [userData, project, id] = process.argv.slice(2)
  if (!userData || !project) {
    console.error('usage: node scripts/bench-undo.mjs <userData> <project> [checkpointId]')
    process.exit(2)
  }
  const result = foliageUndoLeftovers(userData, project, id ?? null)
  console.log(JSON.stringify(result, null, 1))
  process.exit(result.leftovers && result.leftovers.length === 0 ? 0 : 1)
}

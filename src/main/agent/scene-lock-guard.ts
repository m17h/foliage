/**
 * Locks for scene files Claude changes directly (Write, Edit, MultiEdit, a
 * shell command), the same rule as its editor tools (`shared/scene-locks.ts`):
 * a change that would modify, move, reparent or delete something the user
 * locked is refused whole and the file stays exactly as it was.
 *
 * - Write / Edit / MultiEdit: the new text is worked out before the tool runs
 *   (`checkSceneWrite`) and the call is denied, so nothing touches the disk.
 *   What could not be worked out is checked after it ran (`SceneWriteGuard`)
 *   and the file put back.
 * - Shell commands: `shell-file-check.ts` keeps the scenes holding locks in
 *   memory before the command and puts back any it changed that way.
 *
 * Restores by the user ("Undo Claude's changes") do not come through here.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseScene, SCENE_FILE_SUFFIX, type SceneDoc } from '../../shared/scene'
import { hasLocks, lockProblems, lockRefusal } from '../../shared/scene-locks'
import { holdFileEvents } from '../project/file-event-hold'
import { insideProject, object } from './mapping'

const WRITERS = new Set(['Write', 'Edit', 'MultiEdit'])

export const isScenePath = (path: string): boolean => path.toLowerCase().endsWith(SCENE_FILE_SUFFIX)

/** The scene in `text` when it holds locks (null: unreadable, or nothing locked). */
export function lockedScene(text: string): SceneDoc | null {
  const parsed = parseScene(text)
  return parsed.ok && hasLocks(parsed.doc) ? parsed.doc : null
}

/**
 * What changing a scene's text from `before` to `after` (null: the file is
 * deleted) would do to locked things; empty when nothing locked is touched.
 */
export function sceneTextProblems(before: string, after: string | null): string[] {
  const doc = lockedScene(before)
  if (!doc) return []
  if (after === null) return lockProblems(doc, { mode: doc.mode, entities: [], layers: [] })
  const parsed = parseScene(after)
  // An unreadable scene loses everything in it, the locked things too.
  if (!parsed.ok) return ['make the scene file unreadable while it holds things the user locked']
  return lockProblems(doc, parsed.doc)
}

/** The message Claude gets: the editor tools' refusal, naming the file. */
export function sceneRefusal(path: string, problems: readonly string[], putBack = false): string {
  return `${path}${putBack ? ' was put back exactly as it was' : ''}: ${lockRefusal(problems)}`
}

/** A file's text after an Edit or MultiEdit, or null when the edit would not apply (the tool fails by itself then). */
export function editedText(text: string, edits: readonly { old_string?: unknown; new_string?: unknown; replace_all?: unknown }[]): string | null {
  let next = text
  for (const edit of edits) {
    const from = edit.old_string
    const to = edit.new_string
    if (typeof from !== 'string' || typeof to !== 'string' || !from) return null
    const at = next.indexOf(from)
    if (at < 0) return null
    if (edit.replace_all === true) next = next.split(from).join(to)
    else {
      if (next.indexOf(from, at + from.length) >= 0) return null
      next = next.slice(0, at) + to + next.slice(at + from.length)
    }
  }
  return next
}

async function readBytes(path: string): Promise<Buffer | null> {
  try { return await readFile(path) } catch { return null }
}

function projectScene(toolName: string, toolInput: unknown, cwd: string): { full: string; path: string } | null {
  if (!WRITERS.has(toolName)) return null
  const file = object(toolInput).file_path
  if (typeof file !== 'string' || !file || !insideProject(file, cwd)) return null
  const full = resolve(cwd, file)
  const path = relative(resolve(cwd), full).split(sep).join('/')
  return isScenePath(path) ? { full, path } : null
}

/**
 * Before Write / Edit / MultiEdit runs: the refusal when its result would
 * change something locked in a scene (deny the call), else null.
 * When the result cannot be worked out beforehand, the file is kept to check after the call.
 */
export async function checkSceneWrite(toolName: string, toolInput: unknown, cwd: string): Promise<{ refusal: string | null; bytes: Buffer | null; path: string | null; full: string | null }> {
  const none = { refusal: null, bytes: null, path: null, full: null }
  const target = projectScene(toolName, toolInput, cwd)
  if (!target) return none
  const bytes = await readBytes(target.full)
  const before = bytes?.toString('utf8') ?? null
  if (bytes === null || before === null || !lockedScene(before)) return none
  const input = object(toolInput)
  let after: string | null = null
  if (toolName === 'Write') after = typeof input.content === 'string' ? input.content : null
  else if (toolName === 'Edit') after = editedText(before, [input])
  else if (Array.isArray(input.edits)) after = editedText(before, input.edits.map((e) => object(e)))
  const kept = { bytes, path: target.path, full: target.full }
  if (after === null) return { refusal: null, ...kept }
  const problems = sceneTextProblems(before, after)
  return { refusal: problems.length ? sceneRefusal(target.path, problems) : null, ...kept }
}

/** Writes a file back exactly (a temporary file the project watcher ignores, then a rename). */
export async function putBack(full: string, bytes: string | Uint8Array): Promise<void> {
  const temp = join(dirname(full), `.${randomBytes(8).toString('hex')}.tmp`)
  try {
    await mkdir(dirname(full), { recursive: true })
    await writeFile(temp, bytes)
    await rename(temp, full)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * One turn's Write / Edit / MultiEdit calls on scenes holding locks:
 * `before` (PreToolUse) denies what it can; `after` (PostToolUse) puts back
 * a change that got through anyway.
 */
export class SceneWriteGuard {
  private readonly pending = new Map<string, { full: string; path: string; bytes: Buffer; release: () => void }>()
  constructor(private readonly cwd: string) {}

  /** The refusal to deny the call with, or null to let it run. */
  async before(toolUseId: string, toolName: string, toolInput: unknown): Promise<string | null> {
    const checked = await checkSceneWrite(toolName, toolInput, this.cwd)
    if (checked.refusal || !checked.bytes || !checked.full || !checked.path) return checked.refusal
    this.drop(toolUseId)
    if (this.pending.size > 16) this.drop(this.pending.keys().next().value!)
    // The editor hears of this scene only once it is checked (a refused change never reaches it).
    const path = checked.path
    const release = holdFileEvents((p) => p.toLowerCase() === path.toLowerCase())
    this.pending.set(toolUseId, { full: checked.full, path, bytes: checked.bytes, release })
    return null
  }

  /** After the call: the message when the file had to be put back, else null. */
  async after(toolUseId: string): Promise<string | null> {
    const kept = this.pending.get(toolUseId)
    this.pending.delete(toolUseId)
    if (!kept) return null
    try {
      const now = await readBytes(kept.full)
      if (now && now.equals(kept.bytes)) return null
      const problems = sceneTextProblems(kept.bytes.toString('utf8'), now?.toString('utf8') ?? null)
      if (!problems.length) return null
      await putBack(kept.full, kept.bytes)
      return sceneRefusal(kept.path, problems, true)
    } finally {
      kept.release()
    }
  }

  /** Lets go of everything (the turn is over; calls that never ran leave theirs behind). */
  dispose(): void {
    for (const id of [...this.pending.keys()]) this.drop(id)
  }

  private drop(toolUseId: string): void {
    this.pending.get(toolUseId)?.release()
    this.pending.delete(toolUseId)
  }
}

/**
 * What the editor wrote to project files, newest last (`project:writeFile`,
 * `project:writeBytes`, `project:trashFile` in service.ts). Everything else
 * that changes a project file while it is open is something else: Claude's
 * file tools and commands, or another program.
 *
 * Used to tell the user's (and the editor's) writes apart from Claude's:
 * - the lock guards never put back over a scene the editor saved meanwhile
 *   (scene-lock-guard.ts, shell-file-check.ts);
 * - "Undo Claude's changes" leaves files only the editor wrote during a reply
 *   alone (agent/reply-ledger.ts).
 *
 * Writes are numbered (`editorWriteSeq`), so "since then" is exact whatever
 * the clock does. Scene texts are kept (small, and the lock guards need them),
 * other contents only by hash. Bounded: the oldest entries go first.
 */
import { createHash } from 'node:crypto'
import type { EditOrigin } from '../../shared/agent'

export interface EditorWrite {
  seq: number
  /** Project-relative POSIX path, as written. */
  path: string
  /** sha256 of the content; null when the file was moved to the trash. */
  hash: string | null
  /** The text, for scene files only. */
  text: string | null
  /** Claude's reply and action that asked for this write (an engine call); null: the editor on its own (autosave, the user). */
  origin: EditOrigin | null
}

const MAX_ENTRIES = 4000
const MAX_TEXT_BYTES = 64 * 1024 * 1024
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'

/** A path as compared here: POSIX separators, no leading `./`, case folded where the disk ignores case. */
export function pathKey(path: string): string {
  const posix = path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')
  return caseInsensitive ? posix.toLowerCase() : posix
}

let seq = 0
let log: EditorWrite[] = []
let textBytes = 0

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

/** Records a write the editor made (after it reached the disk). */
export function noteEditorWrite(path: string, data: string | Uint8Array | null, origin: EditOrigin | null = null): void {
  const keepText = typeof data === 'string' && path.toLowerCase().endsWith('.scene.json')
  const entry: EditorWrite = { seq: ++seq, path, hash: data === null ? null : sha256Hex(data), text: keepText ? data : null, origin }
  log.push(entry)
  if (entry.text) textBytes += entry.text.length
  while (log.length > MAX_ENTRIES || textBytes > MAX_TEXT_BYTES) {
    const dropped = log.shift()
    if (!dropped) break
    if (dropped.text) textBytes -= dropped.text.length
  }
}

/** The number of the latest write: "since now" for `editorWritesSince`. */
export function editorWriteSeq(): number {
  return seq
}

/** Writes made after `since` (a value of `editorWriteSeq`), oldest first. */
export function editorWritesSince(since: number): EditorWrite[] {
  return log.filter((w) => w.seq > since)
}

/** The latest write of `path` after `since`, or null. */
export function lastEditorWrite(path: string, since: number): EditorWrite | null {
  const key = pathKey(path)
  for (let i = log.length - 1; i >= 0 && log[i]!.seq > since; i--) if (pathKey(log[i]!.path) === key) return log[i]!
  return null
}

/** A write's origin as the renderer sent it, checked (null when absent or malformed). */
export function editOrigin(value: unknown): EditOrigin | null {
  const o = value as Partial<EditOrigin> | null
  return o && typeof o === 'object' && typeof o.reply === 'string' && typeof o.action === 'string' && o.reply.length < 200 && o.action.length < 200
    ? { reply: o.reply, action: o.action }
    : null
}

/** Tests only. */
export function resetEditorWrites(): void {
  seq = 0
  log = []
  textBytes = 0
}

/**
 * The project file check (`file-check-hook.ts`) for files a shell command
 * changed: a Node script that rewrites a scene, a `sed` over materials, a
 * background job. Write/Edit name their file; a command does not, so the
 * project's files are listed (size and modification time only, no reading or
 * hashing) before the command and again after it. Every file the editor reads
 * that is new or different is checked the same way, the answer going back
 * into the agent's tool result; every changed file is reported as the
 * command's (`changed`, for "Undo Claude's changes"), except the ones that
 * hold exactly what the editor saved meanwhile.
 *
 * Background commands finish later: their output tools (BashOutput) compare
 * with the list taken after the previous command, so their changes are
 * checked too.
 *
 * Locks: scenes holding things the user locked are also kept in memory
 * before a command (`MAX_KEPT_BYTES` in all). In one the command changed so
 * that it would modify, move, reparent or delete something locked, the
 * locked things are put back and the rest of the file stays as it is now
 * (scene-lock-guard.ts `guardLockedScene`), and Claude is told why. A scene
 * moved away whole (`mv a.scene.json b.scene.json`) comes back, and the new
 * copy, identical to it, goes.
 * Meanwhile the editor is not told of scene changes (project/file-event-hold.ts),
 * so it never shows a refused one.
 *
 * Whatever could not be checked (a scene that could not be read, the list
 * failing, scenes past the memory limit) is said to Claude and to the user
 * (`notice`): it is never taken for "nothing locked was touched".
 */
import { lstat, readdir, readFile, rm } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { checkProjectFile, keepsHandRecord, projectFileKind } from '../../shared/file-check'
import { handBaselines } from './hand-baselines'
import { PROJECT_DATA_DIR, PROJECT_DATA_DIRS } from '../../shared/project'
import { MANIFEST_PATH } from '../blender/outputs'
import { comparable, follow, isOutputFolder, isToolFolder, outputTooBig } from '../project/folders'
import { holdFileEvents } from '../project/file-event-hold'
import { editorWriteSeq, lastEditorWrite, sha256Hex } from '../project/editor-writes'
import { guardLockedScene, isScenePath, lockedScene } from './scene-lock-guard'
import { isGameCodePath } from '../game/type-check'
import type { TypeReport } from './file-check-hook'

/** Tools that run commands (their own call, or one started earlier in the background). */
export const SHELL_TOOLS = /^(?:Bash|PowerShell|BashOutput)$/
/** Tools whose call is listed before it runs. */
export const SHELL_START_TOOLS = /^(?:Bash|PowerShell)$/

const MAX_ENTRIES = 50_000
const MAX_DEPTH = 24
const TEMP_FILE = /\.[0-9a-f]{16}\.tmp$/i
/** Problems reported in one tool result (the rest are counted). */
const MAX_REPORTED = 6
/** Scene text read before a command to find the ones holding locks (scenes are small; past this the rest can't be protected, and Claude and the user are told). */
export const MAX_KEPT_BYTES = 50 * 1024 * 1024
/** Effects and UI documents larger than this are not kept before a command (they are small). */
const MAX_HAND_FILE = 256 * 1024

type Stamps = Map<string, string>
const lower = (name: string) => (process.platform === 'win32' || process.platform === 'darwin' ? name.toLowerCase() : name)

/**
 * Size and modification time of every project file a restore point saves (by project path).
 * `checkable`: only the ones the editor reads (by kind); `onCut`: there are too many to list all;
 * `big` is filled with output folders too big to save, where only the `earlier` files are followed.
 */
export async function listCheckable(root: string, checkable = true, onCut?: () => void, big: { skipped: string[]; absent: string[]; earlier?: Iterable<string> } = { skipped: [], absent: [] }): Promise<Stamps> {
  const out: Stamps = new Map()
  let visited = 0
  const walk = async (dir: string, depth: number, inOutput = false): Promise<void> => {
    if (depth > MAX_DEPTH) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (++visited > MAX_ENTRIES) { onCut?.(); return }
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        // Only this record is project state in checkpoints. Avoid descending
        // into generated types or following links through the data directory.
        if (!checkable && depth === 0 && lower(entry.name) === PROJECT_DATA_DIR) {
          const s = await lstat(join(root, MANIFEST_PATH)).catch(() => null)
          if (s?.isFile()) out.set(MANIFEST_PATH, `${s.size}:${s.mtimeMs}`)
          continue
        }
        if (isToolFolder(entry.name) || (PROJECT_DATA_DIRS as readonly string[]).includes(lower(entry.name))) continue
        const output = !inOutput && isOutputFolder(entry.name)
        if (output && await outputTooBig(full)) {
          const folder = relative(root, full).split(sep).join('/')
          big.skipped.push(folder)
          await follow(root, folder, big.earlier ?? [], (path, s) => { if (!checkable || projectFileKind(path)) out.set(path, `${s.size}:${s.mtimeMs}`) }, big.absent)
        } else await walk(full, depth + 1, inOutput || output)
      } else if (entry.isFile()) {
        const path = relative(root, full).split(sep).join('/')
        if (checkable ? !projectFileKind(path) : TEMP_FILE.test(entry.name)) continue
        try {
          const s = await lstat(full)
          out.set(path, `${s.size}:${s.mtimeMs}`)
        } catch { /* gone meanwhile */ }
      }
    }
  }
  await walk(root, 0)
  return out
}

/**
 * Checks project files changed between two lists; a message for the agent, or null when all are fine.
 * `texts`: files that keep a `hand` record as they were before (what the user set by hand that the
 * command dropped is said first, as for Claude's own writes). `skip`: files someone else changed.
 */
export async function checkChangedFiles(root: string, before: Stamps, after: Stamps, texts: ReadonlyMap<string, string> = new Map(), skip: (path: string) => boolean = () => false): Promise<string | null> {
  const problems: string[] = []
  let more = 0
  for (const [path, stamp] of after) {
    if (before.get(path) === stamp || !projectFileKind(path) || skip(path)) continue
    let text: string
    try { text = await readFile(join(root, path), 'utf8') } catch { continue }
    const file = join(root, path)
    const was = keepsHandRecord(path) ? handBaselines.baseline(file, path, texts.get(path) ?? null) : null
    handBaselines.remember(file, path, text)
    const problem = checkProjectFile(path, text, was)
    if (!problem) continue
    if (problems.length < MAX_REPORTED) problems.push(problem)
    else more++
  }
  if (!problems.length) return null
  if (more) problems.push(`${more} more changed file${more === 1 ? ' has' : 's have'} problems too.`)
  return problems.join('\n\n')
}

interface Snapshot {
  /** Every project file (outside dependency and engine folders). */
  stamps: Stamps
  /** Output folders too big to save: only files of the list before are in this one, or in `absent` when they are gone. */
  skipped: string[]
  absent: string[]
  /** Scenes holding locks: their exact bytes, by project path. */
  locked: Map<string, Buffer>
  /** Scenes whose locks could not be found out (unreadable, or past the memory limit). */
  unchecked: string[]
  /** Effects and UI documents (they keep a `hand` record): their text, by project path. */
  hand: Map<string, string>
  /** The editor-write number when the list was taken (editor-writes.ts). */
  since: number
  /** When it was taken (ms): what another conversation changed after it is not this command's. */
  at: number
}

/** The list, and the scenes in it that hold locks. */
export async function takeSnapshot(root: string, maxKept = MAX_KEPT_BYTES, earlier?: Pick<Snapshot, 'stamps' | 'absent'>): Promise<Snapshot> {
  const since = editorWriteSeq()
  const at = Date.now()
  const big = { skipped: [] as string[], absent: [] as string[], earlier: earlier && [...earlier.stamps.keys(), ...earlier.absent] }
  const stamps = await listCheckable(root, false, undefined, big)
  const locked = new Map<string, Buffer>()
  const unchecked: string[] = []
  const hand = new Map<string, string>()
  let read = 0
  for (const [path, stamp] of stamps) {
    // Effects and UI documents with hand-set values: a script that rewrites one is checked like a write.
    if (keepsHandRecord(path)) {
      if (Number(stamp.split(':')[0]) > MAX_HAND_FILE || read > maxKept) continue
      const text = await readFile(join(root, path), 'utf8').catch(() => null)
      if (text === null) continue
      read += text.length
      hand.set(path, text)
      continue
    }
    if (!isScenePath(path)) continue
    if (read > maxKept) { unchecked.push(path); continue }
    let bytes: Buffer
    try { bytes = await readFile(join(root, path)) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unchecked.push(path)
      continue
    }
    read += bytes.byteLength
    if (read > maxKept) { unchecked.push(path); continue }
    if (lockedScene(bytes.toString('utf8'))) locked.set(path, bytes)
  }
  return { stamps, skipped: big.skipped, absent: big.absent, locked, unchecked, hand, since, at }
}

const say = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Puts back what a command changed in scenes holding locks; the messages for Claude, and what could not be done. */
async function guardLocks(root: string, before: Snapshot, now: Snapshot): Promise<{ messages: string[]; failures: string[]; keptAside: string[] }> {
  const messages: string[] = []
  const failures: string[] = []
  const keptAside: string[] = []
  for (const [path, bytes] of before.locked) {
    if (before.stamps.get(path) === now.stamps.get(path)) continue
    try {
      const outcome = await guardLockedScene(root, path, bytes, before.since)
      let current: Buffer | null = null
      try { current = await readFile(join(root, path)) } catch { /* removed */ }
      const s = current ? await lstat(join(root, path)) : null
      if (s) now.stamps.set(path, `${s.size}:${s.mtimeMs}`)
      else now.stamps.delete(path)
      // The new version is the one to compare the next command with.
      if (current && lockedScene(current.toString('utf8'))) now.locked.set(path, current)
      else now.locked.delete(path)
      if (!outcome) continue
      messages.push(outcome.message)
      if (outcome.keptAside) keptAside.push(outcome.keptAside)
      // The scene was moved away whole and has come back: a new file identical to it is the moved copy.
      if (before.stamps.has(path) && current && current.equals(bytes)) {
        for (const [other, stamp] of now.stamps) {
          if (before.stamps.has(other) || !isScenePath(other) || stamp.split(':')[0] !== String(bytes.byteLength)) continue
          const copy = await readFile(join(root, other)).catch(() => null)
          if (!copy?.equals(bytes)) continue
          await rm(join(root, other), { force: true })
          now.stamps.delete(other)
          messages.push(`${other} was removed: it was a copy of ${path}, which the user locked things in and which is back in its place.`)
        }
      }
    } catch (error) {
      failures.push(`${path} (${say(error)})`)
    }
  }
  return { messages, failures, keptAside }
}

/** What a command did, for the agent's tool result and the user. */
export interface ShellCheckResult {
  /** For Claude (problems with changed files, locked things put back, what could not be checked). */
  message: string | null
  /** For the user: protection of their locks could not be checked or kept (shown in the chat). */
  notice: string | null
  /** Project files the command changed (created, modified or deleted), not counting the editor's own saves. */
  changed: string[]
  /** Where refused versions of scenes were kept (`.foliage/refused/...`), to tell the user. */
  keptAside: string[]
}

/** One turn's shell calls: list before (PreToolUse), compare and check after (PostToolUse). */
export class ShellFileCheck {
  private readonly pending = new Map<string, Promise<Snapshot | Error>>()
  private readonly holds = new Map<string, () => void>()
  private last: Promise<Snapshot | Error> | null = null
  /**
   * `typeReport`: game code files a command changed are type-checked too (file-check-hook.ts).
   * `others`: whether another conversation changed a file since then (it is neither this command's nor its problem).
   */
  constructor(private readonly root: string, private readonly maxKept = MAX_KEPT_BYTES, private readonly typeReport?: TypeReport, private readonly others: (path: string, since: number) => boolean = () => false) {}

  /** Before a command runs: resolves once the list is taken (the command must not start earlier). */
  async start(toolUseId: string): Promise<void> {
    // A call that never ran (denied) leaves its list behind; keep the map small.
    if (this.pending.size > 16) this.drop(this.pending.keys().next().value!)
    const list = takeSnapshot(this.root, this.maxKept).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))
    this.pending.set(toolUseId, list)
    const snapshot = await list
    // Scenes change unseen by the editor until they are checked (a refused change never shows).
    if (!(snapshot instanceof Error) && (snapshot.locked.size || snapshot.unchecked.length)) {
      this.holds.get(toolUseId)?.()
      this.holds.set(toolUseId, holdFileEvents(isScenePath))
    }
  }

  /** After a command (or a background command's output): what it changed, and problems with it. */
  async finish(toolUseId: string, blender = false): Promise<ShellCheckResult> {
    const started = this.pending.get(toolUseId)
    this.pending.delete(toolUseId)
    try {
      const before = await (started ?? this.last)
      const after = takeSnapshot(this.root, this.maxKept, before && !(before instanceof Error) ? before : undefined).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))
      this.last = after
      const now = await after
      if (!before) return { message: null, notice: null, changed: [], keptAside: [] }
      if (before instanceof Error || now instanceof Error) {
        const why = say(before instanceof Error ? before : now)
        return {
          message: `The files this command changed could not be listed (${why}), so they were not checked, and things the user locked in scenes may have been changed. Tell the user, and check the scenes you touched.`,
          notice: `Couldn't check what a command changed (${why}). Locked things in your scenes may have been changed: check them.`,
          changed: [],
          keptAside: [],
        }
      }
      const { messages, failures, keptAside } = await guardLocks(this.root, before, now)
      const problems = await checkChangedFiles(this.root, before.stamps, now.stamps, before.hand, (path) => this.others(path, before.at))
      const types = await this.typesAfter(before, now.stamps)
      const unchecked = [...new Set(before.unchecked.filter((p) => before.stamps.get(p) !== now.stamps.get(p)))]
      const notices: string[] = []
      if (failures.length) {
        messages.push(`Things the user locked could not be checked or put back in: ${failures.join(', ')}. Tell the user.`)
        notices.push(`Couldn't keep your locked things safe in ${failures.join(', ')}. Check ${failures.length === 1 ? 'it' : 'them'}.`)
      }
      if (unchecked.length) {
        messages.push(`This command changed ${unchecked.join(', ')}, whose locks could not be checked (unreadable before, or too many scenes to keep). Tell the user to check them.`)
        notices.push(`Couldn't check your locks in ${unchecked.join(', ')} around a command that changed ${unchecked.length === 1 ? 'it' : 'them'}. Check ${unchecked.length === 1 ? 'it' : 'them'}.`)
      }
      const outgrown = now.skipped.filter((folder) => !before.skipped.includes(folder))
      if (outgrown.length) {
        const are = outgrown.length === 1 ? 'is' : 'are'
        messages.push(`${outgrown.join(', ')} ${are} now too big for Undo: files this command added there stay when the reply is undone. Delete them if they are not needed.`)
        notices.push(`${outgrown.join(', ')} ${are} now too big for Undo. New files there stay if you undo this reply.`)
      }
      const all = [...messages, ...(problems ? [problems] : []), ...(types ? [types] : [])]
      return { message: all.length ? all.join('\n\n') : null, notice: notices.length ? notices.join(' ') : null, changed: await this.changedByCommand(before, now, blender), keptAside }
    } finally {
      this.holds.get(toolUseId)?.()
      this.holds.delete(toolUseId)
    }
  }

  /** Type errors when the command changed (made, edited or removed) game code. */
  private async typesAfter({ stamps: before, at }: Snapshot, now: Stamps): Promise<string | null> {
    if (!this.typeReport) return null
    const changed = [...new Set([...before.keys(), ...now.keys()])].filter((path) => before.get(path) !== now.get(path) && isGameCodePath(path) && !this.others(path, at)).sort()
    return changed.length ? this.typeReport(this.root, changed).catch(() => null) : null
  }

  /** Files that differ between the lists, except ones holding exactly what the editor saved meanwhile. */
  private async changedByCommand(before: Snapshot, now: Snapshot, blender: boolean): Promise<string[]> {
    const out: string[] = []
    // In a folder that outgrew what is saved, or shrank back, only followed files tell what changed.
    const listed = comparable(...[before, now].map(({ stamps, skipped, absent }) => ({ has: (path: string) => stamps.has(path), skipped, absent })))
    for (const path of new Set([...before.stamps.keys(), ...now.stamps.keys()])) {
      if (!listed(path)) continue
      if (before.stamps.get(path) === now.stamps.get(path)) continue
      if (!blender && lower(path) === MANIFEST_PATH) continue
      if (this.others(path, before.at)) continue
      const editor = lastEditorWrite(path, before.since)
      if (editor) {
        const bytes = await readFile(join(this.root, path)).catch(() => null)
        if (editor.hash === (bytes ? sha256Hex(bytes) : null)) continue
      }
      out.push(path)
    }
    return out.sort()
  }

  /** Lets go of everything (the turn is over; calls that never ran leave theirs behind). */
  dispose(): void {
    for (const id of new Set([...this.pending.keys(), ...this.holds.keys()])) this.drop(id)
  }

  private drop(toolUseId: string): void {
    this.pending.delete(toolUseId)
    this.holds.get(toolUseId)?.()
    this.holds.delete(toolUseId)
  }
}

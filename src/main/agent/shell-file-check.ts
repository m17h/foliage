/**
 * The project file check (`file-check-hook.ts`) for files a shell command
 * changed: a Node script that rewrites a scene, a `sed` over materials, a
 * background job. Write/Edit name their file; a command does not, so the
 * files the editor reads are listed (size and modification time only, no
 * reading or hashing) before the command and again after it, and every one
 * that is new or different is checked the same way, the answer going back
 * into the agent's tool result.
 *
 * Background commands finish later: their output tools (BashOutput) compare
 * with the list taken after the previous command, so their changes are
 * checked too.
 *
 * Locks: scenes holding things the user locked are also kept in memory
 * before a command (`MAX_KEPT_BYTES` in all). One the command changed so
 * that it would modify, move, reparent or delete something locked is put
 * back exactly as it was, and Claude is told why (scene-lock-guard.ts).
 * Meanwhile the editor is not told of scene changes (project/file-event-hold.ts),
 * so it never shows a refused one.
 */
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { checkProjectFile, projectFileKind } from '../../shared/file-check'
import { PROJECT_DATA_DIRS } from '../../shared/project'
import { holdFileEvents } from '../project/file-event-hold'
import { isScenePath, lockedScene, putBack, sceneRefusal, sceneTextProblems } from './scene-lock-guard'

/** Tools that run commands (their own call, or one started earlier in the background). */
export const SHELL_TOOLS = /^(?:Bash|PowerShell|BashOutput)$/
/** Tools whose call is listed before it runs. */
export const SHELL_START_TOOLS = /^(?:Bash|PowerShell)$/

const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.idea', '.vscode', '.vs', 'target', 'build', 'dist', 'out', 'bin', 'obj', '__pycache__', '.venv', '.cache', ...PROJECT_DATA_DIRS])
const MAX_ENTRIES = 50_000
const MAX_DEPTH = 24
/** Problems reported in one tool result (the rest are counted). */
const MAX_REPORTED = 6
/** Scene text read before a command to find the ones holding locks (scenes are small; past this the rest go unprotected, and a log says so). */
export const MAX_KEPT_BYTES = 50 * 1024 * 1024

type Stamps = Map<string, string>
const lower = (name: string) => (process.platform === 'win32' || process.platform === 'darwin' ? name.toLowerCase() : name)

/** Size and modification time of every project file the editor reads (by kind), by project path. */
export async function listCheckable(root: string): Promise<Stamps> {
  const out: Stamps = new Map()
  let visited = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (++visited > MAX_ENTRIES) return
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(lower(entry.name))) await walk(full, depth + 1)
      } else if (entry.isFile()) {
        const path = relative(root, full).split(sep).join('/')
        if (!projectFileKind(path)) continue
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

/** Checks project files changed between two lists; a message for the agent, or null when all are fine. */
export async function checkChangedFiles(root: string, before: Stamps, after: Stamps): Promise<string | null> {
  const problems: string[] = []
  let more = 0
  for (const [path, stamp] of after) {
    if (before.get(path) === stamp) continue
    let text: string
    try { text = await readFile(join(root, path), 'utf8') } catch { continue }
    const problem = checkProjectFile(path, text)
    if (!problem) continue
    if (problems.length < MAX_REPORTED) problems.push(problem)
    else more++
  }
  if (!problems.length) return null
  if (more) problems.push(`${more} more changed file${more === 1 ? ' has' : 's have'} problems too.`)
  return problems.join('\n\n')
}

interface Snapshot {
  stamps: Stamps
  /** Scenes holding locks: their exact bytes, by project path. */
  locked: Map<string, Buffer>
}

/** The list, and the scenes in it that hold locks. */
export async function takeSnapshot(root: string, maxKept = MAX_KEPT_BYTES): Promise<Snapshot> {
  const stamps = await listCheckable(root)
  const locked = new Map<string, Buffer>()
  let read = 0
  for (const path of stamps.keys()) {
    if (!isScenePath(path)) continue
    let bytes: Buffer
    try { bytes = await readFile(join(root, path)) } catch { continue }
    read += bytes.byteLength
    if (read > maxKept) {
      console.warn(`Scene locks: the project's scenes are over ${Math.round(maxKept / 1024 / 1024)} MB together; scenes past that are not protected from shell commands this time.`)
      break
    }
    if (lockedScene(bytes.toString('utf8'))) locked.set(path, bytes)
  }
  return { stamps, locked }
}

/** Puts back scenes holding locks that a command changed against them; the messages for Claude. */
async function guardLocks(root: string, before: Snapshot, now: Snapshot): Promise<string[]> {
  const messages: string[] = []
  for (const [path, bytes] of before.locked) {
    if (before.stamps.get(path) === now.stamps.get(path)) continue
    let current: Buffer | null
    try { current = await readFile(join(root, path)) } catch { current = null }
    if (current?.equals(bytes)) continue
    const problems = sceneTextProblems(bytes.toString('utf8'), current?.toString('utf8') ?? null)
    if (!problems.length) {
      // Changed without touching what is locked: the new version is the one to keep.
      if (current && lockedScene(current.toString('utf8'))) now.locked.set(path, current)
      else now.locked.delete(path)
      continue
    }
    try {
      await putBack(join(root, path), bytes)
      const s = await lstat(join(root, path))
      now.stamps.set(path, `${s.size}:${s.mtimeMs}`)
      now.locked.set(path, bytes)
      messages.push(sceneRefusal(path, problems, true))
    } catch (error) {
      messages.push(`${path}: this command changed things the user locked, and putting the file back failed (${error instanceof Error ? error.message : String(error)}). Tell the user.`)
    }
  }
  return messages
}

/** One turn's shell calls: list before (PreToolUse), compare and check after (PostToolUse). */
export class ShellFileCheck {
  private readonly pending = new Map<string, Promise<Snapshot | null>>()
  private readonly holds = new Map<string, () => void>()
  private last: Promise<Snapshot | null> | null = null
  constructor(private readonly root: string) {}

  /** Before a command runs: resolves once the list is taken (the command must not start earlier). */
  async start(toolUseId: string): Promise<void> {
    // A call that never ran (denied) leaves its list behind; keep the map small.
    if (this.pending.size > 16) this.drop(this.pending.keys().next().value!)
    const list = takeSnapshot(this.root).catch(() => null)
    this.pending.set(toolUseId, list)
    const snapshot = await list
    // Scenes change unseen by the editor until they are checked (a refused change never shows).
    if (snapshot?.locked.size) {
      this.holds.get(toolUseId)?.()
      this.holds.set(toolUseId, holdFileEvents(isScenePath))
    }
  }

  /** After a command (or a background command's output): problems with the files it changed. */
  async finish(toolUseId: string): Promise<string | null> {
    const started = this.pending.get(toolUseId)
    this.pending.delete(toolUseId)
    try {
      const before = await (started ?? this.last)
      const after = takeSnapshot(this.root).catch(() => null)
      this.last = after
      const now = await after
      if (!before || !now) return null
      const refused = await guardLocks(this.root, before, now)
      const problems = await checkChangedFiles(this.root, before.stamps, now.stamps)
      const all = [...refused, ...(problems ? [problems] : [])]
      return all.length ? all.join('\n\n') : null
    } finally {
      this.holds.get(toolUseId)?.()
      this.holds.delete(toolUseId)
    }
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

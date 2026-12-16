/**
 * Locks for scene files Claude changes directly (Write, Edit, MultiEdit, a
 * shell command), the same rule as its editor tools (`shared/scene-locks.ts`):
 * a change that would modify, move, reparent or delete something the user
 * locked is refused.
 *
 * - Write / Edit / MultiEdit: the new text is worked out before the tool runs
 *   (`checkSceneWrite`) and the call is denied, so nothing touches the disk.
 *   What could not be worked out is checked after it ran (`SceneWriteGuard`).
 * - Shell commands: `shell-file-check.ts` keeps the scenes holding locks in
 *   memory before the command and checks the ones it changed.
 *
 * Putting back after the fact (`guardLockedScene`) never undoes more than the
 * locked things: the rest of the file stays as it is now (`keepLocked`), so an
 * edit the user saved meanwhile stays too. When that can't be done cleanly
 * the file goes back to how it was before Claude's change, and Claude's
 * version is kept aside in `.foliage/refused/`. A file holding exactly what
 * the editor saved last is the editor's (it keeps locks itself): left alone.
 *
 * A check that fails is never taken for "nothing locked was touched"
 * (`LockCheckError`): the write is refused, or Claude and the user are told.
 *
 * Restores by the user ("Undo Claude's changes") do not come through here.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { parseScene, SCENE_FILE_SUFFIX, serializeScene, type Entity, type SceneDoc } from '../../shared/scene'
import { hasLocks, layerLockedBy, lockedEntities, lockProblems, lockRefusal } from '../../shared/scene-locks'
import { entityLayers, isLayered, sceneLayers } from '../../shared/layers2d/ops'
import { PROJECT_DATA_DIR } from '../../shared/project'
import { holdFileEvents } from '../project/file-event-hold'
import { editorWriteSeq, lastEditorWrite, sha256Hex } from '../project/editor-writes'
import { insideProject, object } from './mapping'

const WRITERS = new Set(['Write', 'Edit', 'MultiEdit'])

export const isScenePath = (path: string): boolean => path.toLowerCase().endsWith(SCENE_FILE_SUFFIX)

/** Locks could not be checked (as opposed to: nothing locked is touched). */
export class LockCheckError extends Error {}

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

/** A file's bytes; null when it does not exist. Any other failure to read throws `LockCheckError`. */
async function readBytes(path: string): Promise<Buffer | null> {
  try { return await readFile(path) } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw new LockCheckError(`could not read ${basename(path)} (${code ?? (error instanceof Error ? error.message : String(error))})`)
  }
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

/** The object placed as `place` says (`parent`, `layer`; null: top level, its parent's layer). */
function placed(entity: Entity, place: Pick<Entity, 'parent' | 'layer'> | null): Entity {
  const next: Entity = { ...entity, parent: place?.parent ?? null }
  if (place?.layer !== undefined) next.layer = place.layer
  else delete next.layer
  return next
}

/**
 * `current` with what the user locked in `base` put back exactly as it was in
 * `base` (locked objects, and locked 2D layers kept and locked); everything
 * else stays as in `current`. Objects `current` moved into something locked
 * go back where they were (new ones to the top level). Null when the result
 * would still change something locked.
 */
export function keepLocked(base: SceneDoc, current: SceneDoc): SceneDoc | null {
  const locked = lockedEntities(base)
  const baseLayers = isLayered(base) ? sceneLayers(base) : []
  const lockedLayers = baseLayers.filter((l) => layerLockedBy(l) === 'user')
  if (!locked.size && !lockedLayers.length) return current
  const entities = current.entities.slice()
  let at = new Map(entities.map((e, i) => [e.id, i]))
  base.entities.forEach((was, i) => {
    if (!locked.has(was.id)) return
    const now = at.get(was.id)
    if (now !== undefined) { entities[now] = was; return }
    // Deleted: back after the nearest object that came before it.
    let insertAt = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = at.get(base.entities[j]!.id)
      if (k !== undefined) { insertAt = k + 1; break }
    }
    entities.splice(insertAt, 0, was)
    at = new Map(entities.map((e, k) => [e.id, k]))
  })
  let merged: SceneDoc = { ...current, entities }
  if (lockedLayers.length) {
    const layers = [...(current.layers ?? [])]
    for (const layer of lockedLayers) {
      const k = layers.findIndex((l) => l.id === layer.id)
      if (k < 0) layers.splice(Math.min(baseLayers.indexOf(layer), layers.length), 0, layer)
      else if (!layers[k]!.locked) layers[k] = { ...layers[k]!, locked: true }
    }
    merged = { ...merged, layers }
  }
  if (lockProblems(base, merged).length) {
    const baseById = new Map(base.entities.map((e) => [e.id, e]))
    const lockedLayerIds = new Set(lockedLayers.map((l) => l.id))
    const layerOf = lockedLayerIds.size && isLayered(merged) ? entityLayers(merged) : null
    const byId = new Map(merged.entities.map((e) => [e.id, e]))
    const intoLocked = (entity: Entity): boolean => {
      let parent = entity.parent ? byId.get(entity.parent) : undefined
      for (let depth = 0; parent && depth < 256; depth++) {
        if (locked.has(parent.id)) return true
        parent = parent.parent ? byId.get(parent.parent) : undefined
      }
      return !!layerOf && lockedLayerIds.has(layerOf.get(entity.id) ?? '')
    }
    merged = {
      ...merged,
      entities: merged.entities.map((entity) => {
        if (locked.has(entity.id)) return entity
        const was = baseById.get(entity.id)
        if (was && was.parent === entity.parent && was.layer === entity.layer) return entity
        return intoLocked(entity) ? placed(entity, was ?? null) : entity
      }),
    }
  }
  return lockProblems(base, merged).length ? null : merged
}

/** Where refused versions of scenes are kept (inside the engine's folder: never exported or checkpointed). */
export const REFUSED_DIR = `${PROJECT_DATA_DIR}/refused`
/** Refused versions kept: always the newest `keep`, and every one younger than `maxAgeMs`. */
export const REFUSED_KEEP = { keep: 10, maxAgeMs: 7 * 24 * 60 * 60 * 1000 }

/**
 * Deletes old refused versions (`REFUSED_KEEP`): run when a project opens and
 * after each one is kept. Never fails (a file in use stays for next time).
 */
export async function pruneRefused(root: string, limits = REFUSED_KEEP, now = Date.now()): Promise<string[]> {
  const dir = join(root, ...REFUSED_DIR.split('/'))
  let names: string[]
  try { names = await readdir(dir) } catch { return [] }
  const files = (await Promise.all(names.map(async (name) => {
    try {
      const info = await stat(join(dir, name))
      return info.isFile() ? { name, at: info.mtimeMs } : null
    } catch { return null }
  }))).filter((f): f is { name: string; at: number } => !!f).sort((a, b) => b.at - a.at)
  const removed: string[] = []
  for (const [i, file] of files.entries()) {
    if (i < limits.keep || now - file.at < limits.maxAgeMs) continue
    try {
      await rm(join(dir, file.name), { force: true })
      removed.push(`${REFUSED_DIR}/${file.name}`)
    } catch { /* in use: next time */ }
  }
  return removed
}

/** Keeps a refused version of a scene where the user can find it; its project path. */
async function keepAside(root: string, path: string, bytes: Buffer): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const rel = `${REFUSED_DIR}/${stamp}-${basename(path)}`
  await putBack(join(root, ...rel.split('/')), bytes)
  await pruneRefused(root)
  return rel
}

const sameBytes = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b))

/**
 * After Claude changed the scene file `path` (a command, or a Write / Edit
 * that could not be checked beforehand): when the change touches something
 * the user locked, only the locked things are put back and the rest of the
 * file stays as it is now. `base`: the file before Claude's change; `since`:
 * the editor-write number then (a save by the editor meanwhile is the newer
 * base). The message for Claude, or null when nothing locked was touched.
 * Throws `LockCheckError` when the file can't be read or written.
 */
export async function guardLockedScene(root: string, path: string, base: Buffer, since: number): Promise<{ message: string; keptAside: string | null } | null> {
  const full = join(root, ...path.split('/'))
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await readBytes(full)
    const editor = lastEditorWrite(path, since)
    // What the editor saved (it keeps locks itself): leave it.
    if (editor && current && editor.hash === sha256Hex(current)) return null
    const baseText = editor?.text ?? base.toString('utf8')
    const currentText = current?.toString('utf8') ?? null
    const problems = sceneTextProblems(baseText, currentText)
    if (!problems.length) return null
    const baseDoc = lockedScene(baseText)!
    const parsed = currentText === null ? null : parseScene(currentText)
    const merged = parsed?.ok ? keepLocked(baseDoc, parsed.doc) : null
    // Claude's change touched only locked things: the file goes back exactly. Otherwise only they do.
    let next: string | null = null
    if (merged && JSON.stringify(merged) !== JSON.stringify(baseDoc)) {
      try { next = serializeScene(merged) } catch { next = null }
    }
    const partial = next !== null
    const whole = !partial && !(merged && JSON.stringify(merged) === JSON.stringify(baseDoc))
    // Only over the version that was checked: the editor may save meanwhile.
    if (!sameBytes(await readBytes(full), current)) continue
    let keptAside: string | null = null
    try {
      // Not cleanly possible: back as it was, and Claude's version kept aside (never lost).
      if (whole && current) keptAside = await keepAside(root, path, current)
      await putBack(full, next ?? baseText)
    } catch (error) {
      throw new LockCheckError(`could not put ${path} back (${error instanceof Error ? error.message : String(error)})`)
    }
    const shown = problems.slice(0, 6).join('; ') + (problems.length > 6 ? `; and ${problems.length - 6} more` : '')
    const message = partial
      ? `${path}: this would ${shown}. The user locked these, so they were put back as they were; your other changes to this file were kept. Leave locked things alone, or ask the user to unlock them.`
      : `${sceneRefusal(path, problems, true)}${keptAside ? ` Your version is kept in ${keptAside}.` : ''}`
    return { message, keptAside }
  }
  throw new LockCheckError(`${path} kept changing while it was checked`)
}

/**
 * One turn's Write / Edit / MultiEdit calls on scenes holding locks:
 * `before` (PreToolUse) denies what it can; `after` (PostToolUse) puts back
 * the locked things a change that got through anyway touched.
 */
export class SceneWriteGuard {
  private readonly pending = new Map<string, { full: string; path: string; bytes: Buffer; since: number; release: () => void }>()
  /** `onKeptAside`: told where a refused version of a scene was kept (to tell the user). */
  constructor(private readonly cwd: string, private readonly onKeptAside?: (path: string) => void) {}

  /**
   * The refusal to deny the call with, or null to let it run. Throws
   * `LockCheckError` when a scene's locks can't be checked (the caller refuses the write).
   */
  async before(toolUseId: string, toolName: string, toolInput: unknown): Promise<string | null> {
    let checked: Awaited<ReturnType<typeof checkSceneWrite>>
    try {
      checked = await checkSceneWrite(toolName, toolInput, this.cwd)
    } catch (error) {
      const target = projectScene(toolName, toolInput, this.cwd)
      if (!target) return null
      throw new LockCheckError(`${target.path}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (checked.refusal || !checked.bytes || !checked.full || !checked.path) return checked.refusal
    this.drop(toolUseId)
    if (this.pending.size > 16) this.drop(this.pending.keys().next().value!)
    // The editor hears of this scene only once it is checked (a refused change never reaches it).
    const path = checked.path
    const release = holdFileEvents((p) => p.toLowerCase() === path.toLowerCase())
    this.pending.set(toolUseId, { full: checked.full, path, bytes: checked.bytes, since: editorWriteSeq(), release })
    return null
  }

  /**
   * After the call: the message when locked things had to be put back, else
   * null. Throws `LockCheckError` when that could not be checked or done.
   */
  async after(toolUseId: string): Promise<string | null> {
    const kept = this.pending.get(toolUseId)
    this.pending.delete(toolUseId)
    if (!kept) return null
    try {
      const outcome = await guardLockedScene(this.cwd, kept.path, kept.bytes, kept.since)
      if (outcome?.keptAside) this.onKeptAside?.(outcome.keptAside)
      return outcome?.message ?? null
    } finally {
      kept.release()
    }
  }

  /** Lets go of everything (the turn is over; calls that never ran leave theirs behind). */
  dispose(): void {
    for (const id of [...this.pending.keys()]) this.drop(id)
  }

  /** Lets go of one call that will not run. */
  drop(toolUseId: string): void {
    this.pending.get(toolUseId)?.release()
    this.pending.delete(toolUseId)
  }
}

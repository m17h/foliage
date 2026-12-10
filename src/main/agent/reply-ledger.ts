/**
 * Everything Claude did in each reply, action by action, and whose each
 * changed file is ("Undo Claude's changes" restores only Claude's:
 * checkpoints.ts).
 *
 * A reply has an id (its turn id); every action in it has one too:
 * - an engine call (the id travels with the call into the editor, which
 *   stamps every history step and file write it makes: ai-edits.ts,
 *   history-stamp.ts, project/editor-writes.ts);
 * - a Write / Edit / MultiEdit, a shell command, a run of Blender or a
 *   connected service (the SDK's tool use id; the files are the ones it named,
 *   or the ones the command changed: shell-file-check.ts).
 *
 * When the reply ends the editor reports which documents its stamped steps
 * changed (for which action) and which ones the user changed by hand
 * (store/turn-edits.ts). A changed file is then:
 * - Claude's: an action of the reply changed it, and the user did not;
 * - a conflict (`both`): the user changed it by hand too; restoring it would
 *   undo their edit as well, so they choose;
 * - the user's: only the editor wrote it, for the user's own edits: left alone;
 * - of unknown origin (`unknown`): changed during the reply, but no stamp
 *   explains it (another program, a background job): offered, never taken;
 * - another conversation's (they may work at the same time): left alone when
 *   only they changed it, a conflict (`conversation`) when both did;
 * - `unsure`: the editor saved it during the reply but never said for whom.
 *
 * The actions are kept on disk next to the project's restore points
 * (`configure`), so a reply can still be looked up after a restart (`load`,
 * `actions`).
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AgentRestoreConflict, EditOrigin, ReplyAction } from '../../shared/agent'
import { editorWritesSince, pathKey } from '../project/editor-writes'
import { documentOfFile } from '../../shared/document-files'

interface Reply {
  id: string
  /** Where it is kept on disk (null: in memory only). */
  file: string | null
  startedAt: number
  /** Editor-write number when the reply started, and when the restore point after it was taken. */
  startSeq: number
  endSeq: number | null
  actions: Map<string, ReplyAction>
  /** Documents the editor's stamped steps changed for this reply; null until the editor reported. */
  ai: Set<string> | null
  /** Documents the user changed by hand during the reply. */
  user: Set<string>
  /** Files other conversations changed while this reply ran (taken when it ends). */
  others: Set<string>
  /** The editor's saves during the reply (taken when it ends, so they survive a restart). */
  editorWrites: { path: string; origin: EditOrigin | null }[] | null
  /** The files the last undo of this reply put back (what "Bring them back" restores). */
  undone: string[] | null
}

export interface ReplyScope {
  /** Files to restore. */
  claude: string[]
  /** Files the user may restore too (their choice). */
  conflicts: { path: string; reason: AgentRestoreConflict['reason'] }[]
  /** Files changed during the reply only by the user or another conversation: left as they are. */
  kept: string[]
}

interface Stored {
  version: 1
  id: string
  startedAt: number
  actions: ReplyAction[]
  ai: string[] | null
  user: string[]
  others?: string[]
  editorWrites: { path: string; origin: EditOrigin | null }[] | null
  undone: string[] | null
}

const MAX_REPLIES = 200
const MAX_ACTIONS = 2000
const MAX_FILES_PER_ACTION = 500
const SAFE_ID = /^[A-Za-z0-9._:-]{1,120}$/

export class ReplyLedger {
  private readonly replies = new Map<string, Reply>()
  private dirFor: ((projectDir: string) => string) | null = null
  private readonly saving = new Map<string, Promise<void>>()
  private readonly dirty = new Set<string>()

  /** Where each project's replies are kept on disk (a folder per project, next to its restore points). */
  configure(dirFor: (projectDir: string) => string): void {
    this.dirFor = dirFor
  }

  /** A reply starts (`seq`: the editor-write number before its restore point was taken). */
  start(turnId: string, seq: number, projectDir: string | null = null): void {
    this.replies.delete(turnId)
    const file = projectDir && this.dirFor && SAFE_ID.test(turnId) ? join(this.dirFor(projectDir), `${turnId}.json`) : null
    this.replies.set(turnId, { id: turnId, file, startedAt: Date.now(), startSeq: seq, endSeq: null, actions: new Map(), ai: null, user: new Set(), others: new Set(), editorWrites: null, undone: null })
    while (this.replies.size > MAX_REPLIES) this.replies.delete(this.replies.keys().next().value!)
    this.persist(turnId)
  }

  /**
   * Records an action of the reply (or adds to one already recorded: more
   * files, a better summary). Files are project-relative.
   */
  action(turnId: string, action: Omit<ReplyAction, 'at' | 'files' | 'objects'> & { files?: readonly string[]; objects?: readonly string[] }): void {
    const reply = this.replies.get(turnId)
    if (!reply) return
    const known = reply.actions.get(action.id)
    if (!known && reply.actions.size >= MAX_ACTIONS) return
    const files = [...new Set([...(known?.files ?? []), ...(action.files ?? [])])].slice(0, MAX_FILES_PER_ACTION)
    const objects = [...new Set([...(known?.objects ?? []), ...(action.objects ?? [])])].slice(0, MAX_FILES_PER_ACTION)
    reply.actions.set(action.id, { ...known, ...action, summary: action.summary || known?.summary || '', files, objects, at: known?.at ?? Date.now() })
    this.persist(turnId)
  }

  /** Files Claude wrote itself during the reply (project-relative): one action per call (`actionId`). */
  noteClaudeWrites(turnId: string, paths: Iterable<string>, actionId = 'files', tool = 'Write'): void {
    const files = [...paths]
    this.action(turnId, { id: actionId, kind: 'file', tool, summary: files[0] ?? '', files })
  }

  /**
   * The reply is over and its restore point taken: what the editor changed for
   * it (by action) and for the user. `report` null: the editor did not say.
   */
  finish(turnId: string, seq: number, report: { ai: readonly string[]; user: readonly string[]; others?: readonly string[]; actions?: Record<string, readonly string[]> } | null): void {
    const reply = this.replies.get(turnId)
    if (!reply) return
    reply.endSeq = seq
    reply.editorWrites = editorWritesSince(reply.startSeq).filter((w) => w.seq <= seq).map((w) => ({ path: w.path, origin: w.origin }))
    reply.others = this.changedByOthers(reply)
    if (report) {
      for (const path of report.others ?? []) reply.others.add(path)
      reply.ai = new Set(report.ai)
      reply.user = new Set(report.user)
      for (const [id, files] of Object.entries(report.actions ?? {})) {
        const known = reply.actions.get(id)
        this.action(turnId, { id, kind: known?.kind ?? 'engine', tool: known?.tool ?? 'engine', summary: known?.summary ?? '', files })
      }
    }
    this.persist(turnId)
  }

  /** Files other replies' own actions and stamped editor writes changed since this reply started. */
  private changedByOthers(reply: Reply): Set<string> {
    const out = new Set<string>()
    for (const other of this.replies.values()) {
      if (other.id === reply.id) continue
      for (const action of other.actions.values()) if (action.kind !== 'engine' && action.at >= reply.startedAt) for (const f of action.files) out.add(f)
    }
    for (const w of editorWritesSince(reply.startSeq)) if (w.origin && w.origin.reply !== reply.id && (reply.endSeq === null || w.seq <= reply.endSeq)) out.add(w.path)
    return out
  }

  has(turnId: string): boolean {
    return this.replies.has(turnId)
  }

  setUndone(turnId: string, paths: string[] | null): void {
    const reply = this.replies.get(turnId)
    if (!reply) return
    reply.undone = paths
    this.persist(turnId)
  }

  undone(turnId: string): string[] | null {
    return this.replies.get(turnId)?.undone ?? null
  }

  /** What Claude did in the reply, in order: tool, summary, files and objects touched. */
  actions(turnId: string): ReplyAction[] {
    return [...(this.replies.get(turnId)?.actions.values() ?? [])].sort((a, b) => a.at - b.at)
  }

  /** Brings a reply kept on disk back into memory (after a restart); false when it is not there. */
  async load(projectDir: string, turnId: string): Promise<boolean> {
    if (this.replies.has(turnId)) return true
    if (!this.dirFor || !SAFE_ID.test(turnId)) return false
    const file = join(this.dirFor(projectDir), `${turnId}.json`)
    try {
      const stored = JSON.parse(await readFile(file, 'utf8')) as Stored
      if (stored?.version !== 1 || stored.id !== turnId || !Array.isArray(stored.actions)) return false
      this.replies.set(turnId, {
        id: turnId, file, startedAt: stored.startedAt, startSeq: Number.MAX_SAFE_INTEGER, endSeq: Number.MAX_SAFE_INTEGER,
        actions: new Map(stored.actions.map((a) => [a.id, a])), ai: stored.ai ? new Set(stored.ai) : null, user: new Set(stored.user ?? []), others: new Set(stored.others ?? []),
        editorWrites: stored.editorWrites ?? [], undone: stored.undone ?? null,
      })
      return true
    } catch { return false }
  }

  /** Writes pending changes to disk (tests; the app saves as it goes). */
  async flush(): Promise<void> {
    await Promise.all([...this.saving.values()])
  }

  private persist(turnId: string): void {
    const reply = this.replies.get(turnId)
    if (!reply?.file) return
    this.dirty.add(turnId)
    if (this.saving.has(turnId)) return
    const file = reply.file
    const run = (async () => {
      while (this.dirty.delete(turnId)) {
        const r = this.replies.get(turnId)
        if (!r) break
        const stored: Stored = { version: 1, id: r.id, startedAt: r.startedAt, actions: [...r.actions.values()], ai: r.ai ? [...r.ai] : null, user: [...r.user], others: [...r.others], editorWrites: r.editorWrites, undone: r.undone }
        const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`
        try {
          await mkdir(join(file, '..'), { recursive: true })
          await writeFile(temp, JSON.stringify(stored))
          await rename(temp, file)
        } catch {
          await rm(temp, { force: true }).catch(() => undefined)
        }
      }
    })().finally(() => this.saving.delete(turnId))
    this.saving.set(turnId, run)
  }

  /**
   * Sorts the files that changed during a reply (`changed`; `existed`: true
   * when the file was there before it). Unknown reply: every file is a
   * conflict of unknown origin, so nothing is restored without the user choosing it.
   */
  scope(turnId: string, changed: readonly string[], existed: (path: string) => boolean): ReplyScope {
    void existed
    const reply = this.replies.get(turnId)
    const out: ReplyScope = { claude: [], conflicts: [], kept: [] }
    if (!reply) {
      for (const path of changed) out.conflicts.push({ path, reason: 'unknown' })
      return out
    }
    // Files Claude's own actions changed: its file tools, commands, programs, and the editor's writes it asked for.
    const claude = new Set<string>()
    for (const action of reply.actions.values()) if (action.kind !== 'engine') for (const f of action.files) claude.add(pathKey(f))
    for (const f of reply.ai ?? []) claude.add(pathKey(f))
    const writes = reply.editorWrites ?? editorWritesSince(reply.startSeq).filter((w) => reply.endSeq === null || w.seq <= reply.endSeq)
    const editorOnOwn = new Set<string>()
    for (const w of writes) {
      if (w.origin?.reply === reply.id) claude.add(pathKey(w.path))
      else if (!w.origin) editorOnOwn.add(pathKey(w.path))
    }
    const user = new Set([...reply.user].map(pathKey))
    const others = new Set([...(reply.endSeq === null ? this.changedByOthers(reply) : reply.others)].map(pathKey))
    // A file of a document's data folder (a tile map's chunks, a terrain's tiles) is saved in the
    // background, unstamped, after the step that changed the document: it is whoever's the document is.
    const owner = (key: string, set: Set<string>) => {
      if (set.has(key)) return true
      const doc = documentOfFile(key)
      return !!doc && set.has(doc)
    }
    for (const path of changed) {
      const key = pathKey(path)
      if (owner(key, claude)) {
        if (owner(key, user)) out.conflicts.push({ path, reason: 'both' })
        else if (owner(key, others)) out.conflicts.push({ path, reason: 'conversation' })
        else if (reply.ai === null && editorOnOwn.has(key)) out.conflicts.push({ path, reason: 'unsure' })
        else out.claude.push(path)
      } else if (owner(key, user) || owner(key, others)) out.kept.push(path)
      else if (editorOnOwn.has(key)) {
        if (reply.ai === null) out.conflicts.push({ path, reason: 'unsure' })
        else out.kept.push(path)
      } else out.conflicts.push({ path, reason: 'unknown' })
    }
    return out
  }
}

/** The app's ledger (claude.ts records, agent/index.ts reads). */
export const replyLedger = new ReplyLedger()

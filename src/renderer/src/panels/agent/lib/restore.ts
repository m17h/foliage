/** Plain words for what "Undo Claude's changes" (or bringing them back) will do. */
import type { AgentRestoreConflict, AgentRestorePlan } from '@shared/agent'

export type RestoreMode = 'undo' | 'redo'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function sentence(parts: string[]): string {
  if (!parts.length) return ''
  const text = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
}

/** "3 files will go back to how they were, 1 new file will be removed and 1 deleted file will come back." */
export function restoreSummary(plan: AgentRestorePlan, mode: RestoreMode, author = 'Claude'): string {
  const parts: string[] = []
  const { revert, remove, recreate } = plan
  if (mode === 'undo') {
    if (revert.length) parts.push(`${count(revert.length, 'file', 'files')} will go back to how ${revert.length === 1 ? 'it was' : 'they were'}`)
    if (remove.length) parts.push(`${count(remove.length, 'new file', 'new files')} will be removed`)
    if (recreate.length) parts.push(`${count(recreate.length, 'deleted file', 'deleted files')} will come back`)
  } else {
    if (revert.length) parts.push(`${count(revert.length, 'file', 'files')} will get ${author}’s changes again`)
    if (recreate.length) parts.push(`${count(recreate.length, 'file', 'files')} ${author} made will come back`)
    if (remove.length) parts.push(`${count(remove.length, 'file', 'files')} ${author} deleted will be removed again`)
  }
  return sentence(parts)
}

/** Every file the restore changes, with what happens to it, in path order. */
export function restoreRows(plan: AgentRestorePlan, mode: RestoreMode): { path: string; change: string }[] {
  const rows = [
    ...plan.revert.map((path) => ({ path, change: mode === 'undo' ? 'goes back' : 'changes again' })),
    ...plan.remove.map((path) => ({ path, change: 'removed' })),
    ...plan.recreate.map((path) => ({ path, change: 'comes back' })),
  ]
  return rows.sort((a, b) => a.path.localeCompare(b.path))
}

export const isEmptyPlan = (plan: AgentRestorePlan) => !plan.revert.length && !plan.remove.length && !plan.recreate.length

/** Why a file is offered rather than restored (a conflict), in plain words. */
export function conflictReason(reason: AgentRestoreConflict['reason'], mode: RestoreMode, author = 'Claude'): string {
  if (reason === 'both') return mode === 'undo' ? 'You changed it too during the reply. Undoing puts back your edits as well.' : 'You changed it too.'
  if (reason === 'unknown') return `Unknown origin: changed during the reply, but nothing shows ${author} did it (another program, a background job?).`
  if (reason === 'conversation') return mode === 'undo' ? 'Another conversation changed it at the same time. Undoing puts back its changes as well.' : 'Another conversation changed it too.'
  return `Saved by the editor during the reply; it isn’t known whether by you or for ${author}.`
}

/** What restoring the chosen conflicts too does to the counts. */
export function withChosen(plan: AgentRestorePlan, chosen: ReadonlySet<string>): AgentRestorePlan {
  const picked = plan.conflicts.filter((c) => c.change && chosen.has(c.path))
  const of = (change: 'revert' | 'remove' | 'recreate') => picked.filter((c) => c.change === change).map((c) => c.path)
  return {
    ...plan,
    revert: [...plan.revert, ...of('revert')],
    remove: [...plan.remove, ...of('remove')],
    recreate: [...plan.recreate, ...of('recreate')],
    laterEdits: [...plan.laterEdits, ...picked.filter((c) => c.later).map((c) => c.path)],
  }
}

/** Honest about how it works: whole files go back, not single edits. */
export const WHOLE_FILES_NOTE = 'Whole files go back as they were, so anything else changed in them goes too.'

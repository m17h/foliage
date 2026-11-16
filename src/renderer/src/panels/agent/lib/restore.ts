/** Plain words for what "Undo Claude's changes" (or bringing them back) will do. */
import type { AgentRestorePlan } from '@shared/agent'

export type RestoreMode = 'undo' | 'redo'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function sentence(parts: string[]): string {
  if (!parts.length) return ''
  const text = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
}

/** "3 files will go back to how they were, 1 new file will be removed and 1 deleted file will come back." */
export function restoreSummary(plan: AgentRestorePlan, mode: RestoreMode): string {
  const parts: string[] = []
  const { revert, remove, recreate } = plan
  if (mode === 'undo') {
    if (revert.length) parts.push(`${count(revert.length, 'file', 'files')} will go back to how ${revert.length === 1 ? 'it was' : 'they were'}`)
    if (remove.length) parts.push(`${count(remove.length, 'new file', 'new files')} will be removed`)
    if (recreate.length) parts.push(`${count(recreate.length, 'deleted file', 'deleted files')} will come back`)
  } else {
    if (revert.length) parts.push(`${count(revert.length, 'file', 'files')} will get Claude’s changes again`)
    if (recreate.length) parts.push(`${count(recreate.length, 'file', 'files')} Claude made will come back`)
    if (remove.length) parts.push(`${count(remove.length, 'file', 'files')} Claude deleted will be removed again`)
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

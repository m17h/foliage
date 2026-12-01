/**
 * The Console's Events view, as data: which trace entries show (the
 * selected object only, problems only, a search), and what the last run
 * said about one link of an object (for its row on the behavior card).
 * Sentences come from shared/event-trace.ts.
 */
import { traceFailed, traceMentions, traceSentence, type TraceEntry } from '@shared/event-trace'

export interface EventFilter {
  /** Only entries about this object (id). */
  objectId?: string | null
  /** Only what didn't work. */
  problemsOnly?: boolean
  /** Words to find in the sentence. */
  query?: string
}

export function filterTrace(entries: readonly TraceEntry[], filter: EventFilter): readonly TraceEntry[] {
  const words = (filter.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!filter.objectId && !filter.problemsOnly && !words.length) return entries
  return entries.filter((e) => {
    if (filter.objectId && !traceMentions(e, filter.objectId)) return false
    if (filter.problemsOnly && !traceFailed(e)) return false
    if (words.length) {
      const text = traceSentence(e).toLowerCase()
      if (!words.every((w) => text.includes(w))) return false
    }
    return true
  })
}

/** How many entries say something did not work. */
export function countProblems(entries: readonly TraceEntry[]): number {
  let n = 0
  for (const e of entries) if (traceFailed(e)) n++
  return n
}

export interface LinkRunResult {
  /** It ran at least once and the last time worked. */
  ok: boolean
  /** Times it ran in the run. */
  times: number
  /** Why the last try failed (or a note on a success). */
  reason?: string
}

/** What the last run said about link `index` of object `id` (null: it never ran). */
export function linkRunResult(entries: readonly TraceEntry[], id: string, index: number): LinkRunResult | null {
  let times = 0
  let last: TraceEntry | null = null
  for (const e of entries) {
    if (e.kind !== 'link' || e.index !== index || e.source?.id !== id) continue
    times += e.count
    last = e
  }
  if (!last) return null
  return { ok: last.ok !== false, times, ...(last.reason ? { reason: last.reason } : {}) }
}

/** "ran 3 times, last ✓" / "✗ there is no object “exit” in the game" for a link row. */
export function linkRunText(result: LinkRunResult): string {
  const times = result.times === 1 ? 'once' : `${result.times} times`
  return result.ok ? `Last run: worked${result.times > 1 ? ` (${times})` : ''}${result.reason ? `, ${result.reason}` : ''}` : `Last run: didn’t work: ${result.reason ?? 'no reason given'}`
}

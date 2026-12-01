/**
 * The event trace as the editor keeps it (shared/event-trace.ts): the
 * entries of the current Play run, kept after Stop until the next run
 * starts (so "why didn't the gate open?" can be asked afterwards). The play
 * controller fills it from the game's `trace` messages; the Console's
 * Events view, the link rows on behavior cards and Claude's play reports
 * read it.
 */
import { create } from 'zustand'
import { TRACE_CAPACITY, type TraceEntry } from '@shared/event-trace'

interface TraceState {
  /** Rises with every Play run; messages of an older run are ignored. */
  run: number
  /** The scene the run started in. */
  scene: string | null
  /** Oldest first, at most TRACE_CAPACITY. */
  entries: TraceEntry[]
  /** Entries the game recorded that never arrived (it kept going faster than they were sent). */
  lost: number
}

export const useTraceStore = create<TraceState>(() => ({ run: 0, scene: null, entries: [], lost: 0 }))

/** A new Play run starts: the last run's entries go. Returns the run's number. */
export function beginTraceRun(scene: string | null): number {
  const run = useTraceStore.getState().run + 1
  useTraceStore.setState({ run, scene, entries: [], lost: 0 })
  return run
}

/** Entries from the game of run `run` (ignored when another run started since). */
export function addTrace(run: number, entries: readonly TraceEntry[], lost: number): void {
  const state = useTraceStore.getState()
  if (run !== state.run || (!entries.length && !lost)) return
  useTraceStore.setState({ entries: mergeTrace(state.entries, entries), lost: state.lost + lost })
}

/**
 * Adds a batch to the kept entries: an entry with a number already kept
 * (a repeat merged into it after it was sent) replaces it; new ones are
 * appended in order; the oldest drop off past `cap`.
 */
export function mergeTrace(kept: readonly TraceEntry[], incoming: readonly TraceEntry[], cap = TRACE_CAPACITY): TraceEntry[] {
  const out = kept.slice()
  const last = out.length ? out[out.length - 1]!.seq : 0
  let index: Map<number, number> | null = null
  for (const e of incoming) {
    if (e.seq > (out.length ? out[out.length - 1]!.seq : last)) {
      out.push(e)
      continue
    }
    index ??= new Map(out.map((x, i) => [x.seq, i]))
    const at = index.get(e.seq)
    if (at !== undefined) out[at] = e
  }
  return out.length > cap ? out.slice(out.length - cap) : out
}

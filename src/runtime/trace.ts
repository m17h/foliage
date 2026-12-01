/**
 * The event trace's recorder (sentences and the static check:
 * shared/event-trace.ts). While a game plays in the editor, what happens
 * between objects is kept in a bounded ring: objects' events, the links
 * they run and their results, game events with their listener counts,
 * counters and scene starts. Repeats in a row merge into one entry with a
 * count, so a hazard that hurts every frame or a timer's "second" fills
 * nothing. Exported games never start a trace: there `traceOf` is null and
 * every hook is one WeakMap lookup.
 *
 * The editor receives new entries in batches (with the stats, before a
 * snapshot and when Play stops): `takeUnsent`.
 */
import { TRACE_BATCH, TRACE_CAPACITY, type TraceEntry, type TraceRef } from '@shared/event-trace'

/** How far back a repeat is looked for (an event and its link repeating together still merge). */
const MERGE_BACK = 4
/** Removed objects remembered (to say "was removed" instead of "is not in the scene"). */
const GONE_LIMIT = 2000

type NewEntry = Omit<TraceEntry, 'seq' | 't' | 'count'>

export class EventTrace {
  private readonly ring: (TraceEntry | undefined)[]
  private next = 0
  private size = 0
  private seq = 0
  /** Entries with seq ≤ this were sent; merged-into entries already sent are sent again. */
  private sentSeq = 0
  private readonly changed = new Set<TraceEntry>()
  /** Entries that dropped off the ring before they were sent. */
  private lost = 0
  private readonly gone = new Map<string, { name: string; t: number }>()
  /** Inside `fire`: the game event it sends is part of the object's event (not its own entry). */
  quiet = 0

  constructor(
    private readonly clock: () => number,
    readonly capacity = TRACE_CAPACITY,
  ) {
    this.ring = new Array(capacity)
  }

  /** Records one entry (merged into a recent identical one when it repeats). */
  record(entry: NewEntry): TraceEntry {
    const t = this.clock()
    for (let back = 1; back <= Math.min(MERGE_BACK, this.size); back++) {
      const prev = this.ring[(this.next - back + this.capacity) % this.capacity]!
      // A counter that keeps changing is one entry with its latest count; an event that repeats with
      // other details ("second", 5 left... 4 left) one entry with the latest.
      if (same(prev, entry) || (prev.kind === 'counter' && entry.kind === 'counter' && prev.event === entry.event)) {
        prev.count++
        prev.t = t
        prev.value = entry.value
        prev.info = entry.info
        if (prev.seq <= this.sentSeq) this.changed.add(prev)
        return prev
      }
    }
    const full: TraceEntry = { ...entry, seq: ++this.seq, t, count: 1 }
    const old = this.ring[this.next]
    if (old && old.seq > this.sentSeq) this.lost++
    if (old) this.changed.delete(old)
    this.ring[this.next] = full
    this.next = (this.next + 1) % this.capacity
    if (this.size < this.capacity) this.size++
    return full
  }

  /** Every kept entry, oldest first. */
  entries(): TraceEntry[] {
    const out: TraceEntry[] = []
    for (let i = this.size; i > 0; i--) out.push(this.ring[(this.next - i + this.capacity) % this.capacity]!)
    return out
  }

  /** Entries not yet sent (and earlier ones whose count rose), at most a batch; null when there is nothing new. */
  takeUnsent(): { entries: TraceEntry[]; lost: number } | null {
    if (this.seq === this.sentSeq && !this.changed.size) return null
    const fresh: TraceEntry[] = []
    for (let i = this.size; i > 0; i--) {
      const e = this.ring[(this.next - i + this.capacity) % this.capacity]!
      if (e.seq > this.sentSeq) fresh.push(e)
    }
    const again = [...this.changed].sort((a, b) => a.seq - b.seq)
    this.changed.clear()
    let lost = this.lost
    const newest = fresh.slice(-TRACE_BATCH)
    lost += fresh.length - newest.length
    this.lost = 0
    this.sentSeq = this.seq
    return { entries: [...again, ...newest].map((e) => ({ ...e })), lost }
  }

  /** An object was removed (world.ts): links that name it later say so. */
  noteGone(id: string, name: string): void {
    if (this.gone.size >= GONE_LIMIT) this.gone.clear()
    this.gone.set(id, { name, t: this.clock() })
  }

  /** When (game time) and under what name an object with this id or name was removed, if it was. */
  goneInfo(idOrName: string): { name: string; t: number } | null {
    const byId = this.gone.get(idOrName)
    if (byId) return byId
    for (const g of this.gone.values()) if (g.name === idOrName) return g
    return null
  }

  /** A new scene: removed objects of the last one are forgotten (entries stay). */
  sceneStarted(path: string): void {
    this.gone.clear()
    this.record({ kind: 'scene', event: path })
  }
}

function same(a: TraceEntry, b: NewEntry): boolean {
  return a.kind === b.kind && a.event === b.event && a.action === b.action && a.ok === b.ok && a.reason === b.reason &&
    a.source?.id === b.source?.id && (a.target?.id ?? null) === (b.target?.id ?? null) && a.wanted === b.wanted &&
    a.value === b.value && a.index === b.index && a.listeners === b.listeners && a.links === b.links &&
    (a.info === b.info || a.kind === 'event' || a.kind === 'emit')
}

const traces = new WeakMap<object, EventTrace>()

/** The game's trace, or null when nothing records (exported games, tests that don't ask). */
export function traceOf(game: object): EventTrace | null {
  return traces.get(game) ?? null
}

/** What the trace hooks into on the game's event bus (scope.ts EventBus). */
interface TracedBus {
  onEmit: ((name: string, payload: unknown, listeners: number) => void) | null
}

/**
 * Starts recording for a game (Play in the editor; tests). `clock`: game
 * seconds; `bus`: the game's `events`, whose emits are recorded too.
 */
export function startTrace(game: object, clock: () => number, options: { bus?: TracedBus; capacity?: number } = {}): EventTrace {
  const trace = new EventTrace(clock, options.capacity)
  traces.set(game, trace)
  if (options.bus) {
    options.bus.onEmit = (name, payload, listeners) => {
      // An object's event sends a game event too: that is part of its own entry.
      if (trace.quiet > 0) return
      trace.record({ kind: 'emit', event: name, listeners, info: payloadSummary(payload) })
    }
  }
  return trace
}

/** Stops recording for a game. */
export function stopTrace(game: object, bus?: TracedBus): void {
  traces.delete(game)
  if (bus) bus.onEmit = null
}

function payloadSummary(payload: unknown): string {
  if (payload === undefined || payload === null) return ''
  if (typeof payload === 'number') return String(Math.round(payload * 100) / 100)
  if (typeof payload === 'string') return `“${payload.length > 30 ? `${payload.slice(0, 29)}…` : payload}”`
  if (typeof payload === 'boolean') return payload ? 'yes' : 'no'
  return typeof payload === 'object' ? payloadText(payload as Record<string, unknown>) : ''
}

/** How the trace names an object. */
export function refOf(entity: { id: string; name: string; behaviors: readonly string[] }): TraceRef {
  const kind = entity.behaviors[0]
  return kind ? { id: entity.id, name: entity.name, kind } : { id: entity.id, name: entity.name }
}

/** "by “Player”, amount 3": what came with an event, short (objects by name; at most 3 fields). */
export function payloadText(info: Record<string, unknown> | undefined | null): string {
  if (!info) return ''
  const parts: string[] = []
  for (const key in info) {
    if (key === 'entity' || key === 'event') continue
    const v = info[key]
    let text: string
    if (v === null || v === undefined) continue
    if (typeof v === 'object' && 'name' in (v as object) && 'behaviors' in (v as object)) text = `“${String((v as { name: unknown }).name).slice(0, 40)}”`
    else if (typeof v === 'number') text = String(Math.round(v * 100) / 100)
    else if (typeof v === 'string') text = `“${v.length > 30 ? `${v.slice(0, 29)}…` : v}”`
    else if (typeof v === 'boolean') text = v ? 'yes' : 'no'
    else continue
    parts.push(`${key} ${text}`)
    if (parts.length >= 3) break
  }
  return parts.join(', ')
}

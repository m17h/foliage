/**
 * The live numbers table (Play in the editor only; exported games never load
 * this file). Project code built for Play reads its tunable literals through
 * it (main/live-numbers/transform.ts): `__flv(3, 7)` is "slot 3 of this file,
 * 7 unless the editor changed it". The editor changes a value with
 * `set-live-value`; module-level names (`const JUMP = 7`, `CONFIG.speed`)
 * are also assigned in place, so every read follows at once.
 *
 * Each read notes when it happened (`livePhase`): the editor is told whether
 * a changed value is read as the game plays, only when things start (then
 * restarting a behavior, or the next play, shows it), or not yet at all.
 *
 * Installed as `globalThis.__foliageLive` by the Play entry before any
 * project module loads (main/game/entry.ts).
 */
import { livePhase } from './live-phase'

export type LiveReads = 'binding' | 'live' | 'start' | 'unread'

interface Slot {
  id: string
  has: boolean
  value: unknown
  /** >0: last read in that frame; <0: last read while starting (-1 - frame); 0: never read. */
  read: number
  setters: ((value: unknown) => void)[]
}

export interface LiveReader {
  (slot: number, fallback: unknown): unknown
  /** A module-level name to assign when slot `slot` changes. */
  bind(slot: number, setter: (value: unknown) => void): void
}

export const MAX_LIVE_SLOTS = 20_000

export class LiveTable {
  private readonly slots = new Map<string, Slot>()

  private slot(id: string): Slot | null {
    let s = this.slots.get(id)
    if (!s) {
      if (this.slots.size >= MAX_LIVE_SLOTS) return null
      s = { id, has: false, value: undefined, read: 0, setters: [] }
      this.slots.set(id, s)
    }
    return s
  }

  /** The reader of one file (its live numbers' ids in slot order). */
  file(ids: readonly string[]): LiveReader {
    const slots = ids.map((id) => this.slot(String(id)))
    const phase = livePhase
    const reader = ((i: number, fallback: unknown) => {
      const s = slots[i]
      if (!s) return fallback
      s.read = phase.depth > 0 || phase.frame === 0 ? -1 - phase.frame : phase.frame
      return s.has ? s.value : fallback
    }) as LiveReader
    reader.bind = (i, setter) => {
      const s = slots[i]
      if (!s || typeof setter !== 'function') return
      s.setters.push(setter)
      if (s.has) setter(s.value)
    }
    return reader
  }

  /** Changes a value: reads from now on get it, module-level names are assigned. */
  set(id: string, value: unknown): LiveReads {
    const s = this.slot(id)
    if (!s) return 'unread'
    s.has = true
    s.value = value
    for (const setter of s.setters) {
      try {
        setter(value)
      } catch {
        // A frozen object: the reads still change.
      }
    }
    return this.reads(id)
  }

  /** How a value is read by the running game (see `LiveReads`). */
  reads(id: string): LiveReads {
    const s = this.slots.get(id)
    if (!s) return 'unread'
    if (s.setters.length) return 'binding'
    if (s.read > 0) return 'live'
    if (s.read < 0) return 'start'
    return 'unread'
  }

  /** True when the editor changed this value during this run. */
  changed(id: string): boolean {
    return this.slots.get(id)?.has === true
  }
}

/** Installs the table for project code (Play entry). */
export function installLiveTable(): LiveTable {
  const g = globalThis as { __foliageLive?: LiveTable }
  g.__foliageLive ??= new LiveTable()
  return g.__foliageLive
}

/** The table, when this is a Play build in the editor (exported games: null). */
export function liveTable(): LiveTable | null {
  return (globalThis as { __foliageLive?: LiveTable }).__foliageLive ?? null
}

installLiveTable()

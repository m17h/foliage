/**
 * What this person has seen and tried, kept on this computer (localStorage):
 * when they last opened the Make place (so entries that arrived since are
 * marked New), which entries they started or handed to the AI (marked as
 * tried), and which quiet hints they closed (never shown again).
 */
import { create } from 'zustand'

const KEY = 'foliage.learn'

interface Stored {
  /** The visit before the current one (ms), null before the second visit. */
  lastVisit: number | null
  /** When the current visit began (ms). */
  thisVisit: number | null
  tried: string[]
  dismissed: string[]
}

function load(): Stored {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as Partial<Stored> | null
    return {
      lastVisit: typeof raw?.lastVisit === 'number' ? raw.lastVisit : null,
      thisVisit: typeof raw?.thisVisit === 'number' ? raw.thisVisit : null,
      tried: Array.isArray(raw?.tried) ? raw.tried.filter((s): s is string => typeof s === 'string') : [],
      dismissed: Array.isArray(raw?.dismissed) ? raw.dismissed.filter((s): s is string => typeof s === 'string') : [],
    }
  } catch {
    return { lastVisit: null, thisVisit: null, tried: [], dismissed: [] }
  }
}

function save(state: Stored): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ lastVisit: state.lastVisit, thisVisit: state.thisVisit, tried: state.tried, dismissed: state.dismissed }))
  } catch {
    // Best effort: forgetting only means a hint shows again.
  }
}

interface LearnMemory extends Stored {
  /** Opening the Make place: the previous visit becomes the one "New" is measured from (once per app start). */
  visitMake(): void
  markTried(id: string): void
  dismiss(id: string): void
}

/** A visit counts once per start of the app, so reopening the Make place keeps its New marks. */
let visitedThisRun = false

export const useLearnMemory = create<LearnMemory>((set, get) => ({
  ...load(),
  visitMake() {
    if (visitedThisRun) return
    visitedThisRun = true
    const now = Date.now()
    const next = { ...get(), lastVisit: get().thisVisit, thisVisit: now }
    set({ lastVisit: next.lastVisit, thisVisit: now })
    save(next)
  },
  markTried(id) {
    if (get().tried.includes(id)) return
    const tried = [...get().tried, id].slice(-200)
    set({ tried })
    save({ ...get(), tried })
  },
  dismiss(id) {
    if (get().dismissed.includes(id)) return
    const dismissed = [...get().dismissed, id]
    set({ dismissed })
    save({ ...get(), dismissed })
  },
}))

export const learnMemory = useLearnMemory

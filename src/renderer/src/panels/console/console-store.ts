/**
 * Console panel UI state: level filter (persisted), search text, which
 * entries are expanded, and the newest entry the user has seen (for the
 * unread-error badge). The entries themselves live in the play store.
 */
import { create } from 'zustand'
import { usePlayStore } from '@/store/play'
import { LEVEL_BUCKETS, countUnreadErrors } from './console-model'
import type { LevelBucket } from './console-model'

const LEVELS_KEY = 'foliage.console.levels.v1'

function loadLevels(): ReadonlySet<LevelBucket> {
  try {
    const raw = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? 'null') as unknown
    if (Array.isArray(raw)) {
      const levels = raw.filter((v): v is LevelBucket => (LEVEL_BUCKETS as readonly unknown[]).includes(v))
      return new Set(levels)
    }
  } catch {
    /* storage unavailable */
  }
  return new Set(LEVEL_BUCKETS)
}

interface ConsoleUiState {
  levels: ReadonlySet<LevelBucket>
  query: string
  /** Id of the newest entry shown to the user while the console was visible. */
  seenId: number
  /** Entry ids whose details (full text, stack, actions) are open. */
  expanded: ReadonlySet<number>
  toggleLevel(level: LevelBucket): void
  setQuery(query: string): void
  markSeen(id: number): void
  setExpanded(id: number, open: boolean): void
  resetFilters(): void
  /** What the Console shows: messages from the game, or events between its objects (the event trace). */
  view: ConsoleView
  setView(view: ConsoleView): void
  /** Events view: only the selected object, only what didn't work, search words. */
  eventsSelected: boolean
  eventsProblems: boolean
  eventsQuery: string
  setEventsFilter(patch: Partial<Pick<ConsoleUiState, 'eventsSelected' | 'eventsProblems' | 'eventsQuery'>>): void
}

export type ConsoleView = 'messages' | 'events'

function saveLevels(levels: ReadonlySet<LevelBucket>) {
  try {
    localStorage.setItem(LEVELS_KEY, JSON.stringify([...levels]))
  } catch {
    /* ignore */
  }
}

export const useConsoleUi = create<ConsoleUiState>((set) => ({
  levels: loadLevels(),
  query: '',
  seenId: 0,
  expanded: new Set(),
  toggleLevel(level) {
    set((state) => {
      const levels = new Set(state.levels)
      if (levels.has(level)) levels.delete(level)
      else levels.add(level)
      saveLevels(levels)
      return { levels }
    })
  },
  setQuery: (query) => set({ query }),
  markSeen: (id) => set((state) => (id === state.seenId ? state : { seenId: id })),
  setExpanded(id, open) {
    set((state) => {
      if (state.expanded.has(id) === open) return state
      const expanded = new Set(state.expanded)
      if (open) expanded.add(id)
      else expanded.delete(id)
      return { expanded }
    })
  },
  resetFilters() {
    const levels = new Set(LEVEL_BUCKETS)
    saveLevels(levels)
    set({ levels, query: '' })
  },
  view: 'messages',
  setView: (view) => set({ view }),
  eventsSelected: false,
  eventsProblems: false,
  eventsQuery: '',
  setEventsFilter: (patch) => set(patch),
}))

/** Unread error count for the Console tab badge and the status bar. Re-renders only when it changes. */
export function useUnreadErrors(): number {
  const seenId = useConsoleUi((s) => s.seenId)
  return usePlayStore((s) => {
    const last = s.console[s.console.length - 1]
    // Entry ids restarted (e.g. the play controller reloaded): everything is new again.
    const seen = last && last.id < seenId ? 0 : seenId
    return countUnreadErrors(s.console, seen)
  })
}

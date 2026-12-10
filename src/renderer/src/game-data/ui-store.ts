/**
 * What the Data screen shows (kept while the project is open, so leaving the
 * screen and coming back finds the same table, row and view).
 */
import { create } from 'zustand'

export type DataView = 'list' | 'sheet'

export interface DataUiState {
  /** The table or inventory shown (its path). */
  selected: string | null
  /** The selected row of each table (by path). */
  rows: Record<string, string | null>
  /** List or sheet, per table. */
  views: Record<string, DataView>
  /** Search text per table. */
  queries: Record<string, string>
  /** How a table's rows are shown sorted (the file keeps its own order), per table. */
  sorts: Record<string, { key: string; dir: 1 | -1 } | undefined>
  select(path: string | null): void
  selectRow(path: string, id: string | null): void
  setView(path: string, view: DataView): void
  setQuery(path: string, query: string): void
  /** Sorts by a field: up, then down, then back to the table's own order. */
  cycleSort(path: string, key: string): void
  reset(): void
}

const VIEW_KEY = 'ui.data.view'
function savedView(): DataView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'sheet' ? 'sheet' : 'list'
  } catch {
    return 'list'
  }
}

export const useDataUi = create<DataUiState>((set) => ({
  selected: null,
  rows: {},
  views: {},
  queries: {},
  sorts: {},
  select: (path) => set({ selected: path }),
  selectRow: (path, id) => set((s) => ({ rows: { ...s.rows, [path]: id } })),
  setView: (path, view) => {
    try {
      localStorage.setItem(VIEW_KEY, view)
    } catch {
      /* the choice just isn't remembered */
    }
    set((s) => ({ views: { ...s.views, [path]: view } }))
  },
  setQuery: (path, query) => set((s) => ({ queries: { ...s.queries, [path]: query } })),
  cycleSort: (path, key) =>
    set((s) => {
      const now = s.sorts[path]
      const next = now?.key !== key ? { key, dir: 1 as const } : now.dir === 1 ? { key, dir: -1 as const } : undefined
      return { sorts: { ...s.sorts, [path]: next } }
    }),
  reset: () => set({ selected: null, rows: {}, views: {}, queries: {}, sorts: {} }),
}))

/** The view a table shows in: its own, else the last one picked anywhere. */
export const viewOf = (s: DataUiState, path: string): DataView => s.views[path] ?? savedView()

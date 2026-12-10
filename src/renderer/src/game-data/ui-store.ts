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
  select(path: string | null): void
  selectRow(path: string, id: string | null): void
  setView(path: string, view: DataView): void
  setQuery(path: string, query: string): void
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
  reset: () => set({ selected: null, rows: {}, views: {}, queries: {} }),
}))

/** The view a table shows in: its own, else the last one picked anywhere. */
export const viewOf = (s: DataUiState, path: string): DataView => s.views[path] ?? savedView()

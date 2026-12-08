/**
 * "Show screen filters" (the view button's menu, View › Viewport, Find): the
 * project's screen filters always draw in Play and in the paused game; the
 * editing view shows them only while this is on. A filter can bend the
 * picture (a CRT curve, a wobble) while the move handles, outlines and
 * clicks follow the scene as it is, so editing under one would miss; off by
 * default, on to preview a filter while changing it. Remembered for the app
 * (this computer), not per project.
 */
import { create } from 'zustand'
import { toast } from '@/components/ui'
import { playStore } from '@/store/play'
import { drawableFilters, filtersStore, type FiltersState } from './store'

const KEY = 'foliage.view.screenFilters'

function remembered(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1'
  } catch {
    return false
  }
}

interface FiltersViewState {
  /** The editing view draws the screen filters. */
  show: boolean
  setShow(show: boolean): void
}

export const useFiltersView = create<FiltersViewState>((set) => ({
  show: remembered(),
  setShow: (show) => {
    try {
      globalThis.localStorage?.setItem(KEY, show ? '1' : '0')
    } catch {
      // Not remembered; still on for now.
    }
    set({ show })
  },
}))
export const filtersView = useFiltersView

/** The filters the editing view draws now: none unless "Show screen filters" is on. */
export function viewportFilters(): ReturnType<typeof drawableFilters> {
  return filtersView.getState().show ? drawableFilters() : []
}

/**
 * Filters that would change the picture but the editing view leaves out (on,
 * compiling, "Show screen filters" off): their labels, for the AI's capture note.
 */
export function hiddenFilterLabels(): string[] {
  if (filtersView.getState().show) return []
  const drawn = new Set(drawableFilters().map((f) => f.id))
  return filtersStore.getState().filters.filter((f) => drawn.has(f.id) && f.doc?.enabled).map((f) => f.doc?.label ?? f.id)
}

/** Words for the menu row's tooltip / hint. */
export const SHOW_FILTERS_HINT = 'Preview the screen filters while editing. They always show in Play; filters that bend the picture put the handles and clicks a little off.'

let told = false

/**
 * A filter changed (turned on, a setting moved by hand or by a Tuning control,
 * the AI writing one) while the editing view leaves filters out and no game
 * runs: say once per session where they show, with the switch. The project
 * opening is not a change.
 */
export function noteHiddenFilterChange(state: FiltersState, previous: FiltersState): void {
  if (told || filtersView.getState().show || !previous.connected || !state.connected || state.filters === previous.filters) return
  if (playStore.getState().status !== 'stopped') return
  if (!state.filters.some((f) => f.doc?.enabled && !f.compileError)) return
  told = true
  toast.info('Screen filters show in Play', {
    id: 'screen-filters-hidden',
    description: 'The editing view leaves them out so the handles stay where things are.',
    action: { label: 'Show in the view', onClick: () => filtersView.getState().setShow(true) },
  })
}

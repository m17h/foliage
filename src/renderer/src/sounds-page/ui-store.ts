/** What the Sounds page shows, kept while the project is open. */
import { create } from 'zustand'
import { shellStore } from '@/shell/shell-store'
import { projectStore } from '@/store/project'
import type { SoundFilter } from './list'

/** The Sounds page's place in the Data screen's side list (game-data/ui-store `selected`). */
export const SOUNDS_VIEW = 'sounds'

/** Opens the Sounds page, at one sound when given (DataScreen reads it). */
export const openSoundsPage = (ref?: string): void => shellStore.getState().setScreen('data', ref ? `${SOUNDS_VIEW}:${ref}` : SOUNDS_VIEW)

interface SoundsUi {
  selected: string | null
  query: string
  filter: SoundFilter
}
const START: SoundsUi = { selected: null, query: '', filter: 'all' }
export const useSoundsUi = create<SoundsUi>(() => START)
projectStore.subscribe((state, before) => {
  if (state.project?.path !== before.project?.path) useSoundsUi.setState(START)
})

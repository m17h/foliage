/**
 * The Sequence tab's state: which Sequence object is open, the playhead, the
 * selected keys, playing, and whether the view looks through the sequence's
 * camera. The scene itself is only ever changed by commits
 * (sequences/actions.ts); this is what the editor shows.
 */
import { create } from 'zustand'
import type { KeyRef } from '@shared/sequence/edit'
import { editorStore } from '@/store/editor'
import { layoutStore } from '@/shell/layout-store'

/** Height the bottom dock grows to (if lower) when a sequence opens: room for a few tracks. */
export const SEQUENCE_DOCK_HEIGHT = 260

export interface SequenceViewState {
  /** The Sequence object open in the tab (null: none). */
  id: string | null
  /** The playhead, seconds. */
  time: number
  playing: boolean
  selected: KeyRef[]
  /** The view follows the sequence's camera while it is previewed. */
  lookThrough: boolean
  /** Snap times to 1/20 s while dragging (Shift turns it off for that drag). */
  snap: boolean
  open(id: string): void
  close(): void
  seek(time: number): void
  setPlaying(playing: boolean): void
  select(keys: KeyRef[]): void
  setLookThrough(on: boolean): void
}

export const useSequenceView = create<SequenceViewState>((set) => ({
  id: null,
  time: 0,
  playing: false,
  selected: [],
  lookThrough: true,
  snap: true,
  open: (id) => {
    set((s) => (s.id === id ? s : { id, time: 0, playing: false, selected: [] }))
    editorStore.getState().showBottomTab('sequence')
    const layout = layoutStore.getState()
    if (layout.sizes.bottom < SEQUENCE_DOCK_HEIGHT) {
      layout.setSizes({ bottom: SEQUENCE_DOCK_HEIGHT })
      layoutStore.setState((state) => ({ revision: state.revision + 1 }))
    }
  },
  close: () => {
    set({ id: null, playing: false, selected: [] })
    if (editorStore.getState().bottomTab === 'sequence') editorStore.getState().setBottomTab('assets')
  },
  seek: (time) => set({ time: Math.max(0, time) }),
  setPlaying: (playing) => set({ playing }),
  select: (selected) => set({ selected }),
  setLookThrough: (lookThrough) => set({ lookThrough }),
}))

export const sequenceViewStore = useSequenceView

/** Opens a Sequence object in the timeline (the Sequence tab of the bottom dock). */
export function openSequence(id: string): void {
  useSequenceView.getState().open(id)
}

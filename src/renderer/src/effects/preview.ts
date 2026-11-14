/**
 * "Play effects in the view": every effect and the weather move in the
 * editor (otherwise only the selected objects' effects play, and the rest
 * show a still). Found in Find (Mod+K), the View menu and the Effect
 * section; remembered for the session only, so an idle editor costs nothing
 * after a restart.
 */
import { create } from 'zustand'

interface PreviewState {
  all: boolean
  setAll(all: boolean): void
  toggle(): void
}

export const effectsPreview = create<PreviewState>((set, get) => ({
  all: false,
  setAll: (all) => set({ all }),
  toggle: () => set({ all: !get().all }),
}))

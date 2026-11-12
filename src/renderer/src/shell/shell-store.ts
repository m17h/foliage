/** Transient shell UI state: which shell-owned dialogs are open. */
import { create } from 'zustand'

interface ShellState {
  newProjectOpen: boolean
  shortcutsOpen: boolean
  aboutOpen: boolean
  setNewProjectOpen(open: boolean): void
  setShortcutsOpen(open: boolean): void
  setAboutOpen(open: boolean): void
}

export const useShellStore = create<ShellState>((set) => ({
  newProjectOpen: false,
  shortcutsOpen: false,
  aboutOpen: false,
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setAboutOpen: (aboutOpen) => set({ aboutOpen }),
}))

export const shellStore = useShellStore

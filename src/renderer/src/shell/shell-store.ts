/** Transient shell UI state: which shell-owned dialogs and views are open. */
import { create } from 'zustand'
import type { DemoCopy, DemoId } from '@shared/demos'

/**
 * Full-size screens of the editor. `world` is the scene editor (hierarchy,
 * viewport, inspector); every other screen covers it, leaving the agent
 * panel beside it. Only one screen shows at a time. To add a screen, add
 * its id here and register it in `screens.tsx`.
 */
export type ScreenId = 'world' | 'make' | 'plan' | 'controls' | 'data' | 'sprites' | 'pixel' | 'bake' | 'character' | 'effect' | 'bringIn'

/**
 * Asked before the screen in front closes for `next`. Returning false keeps
 * it in front; the guard then finishes the change itself (for example after
 * asking to save) with `setScreen(next, focus, { force: true })`.
 */
export type ScreenGuard = (next: ScreenId, focus: string | null) => boolean

const guards = new Map<ScreenId, ScreenGuard>()

/** Installs the leave guard of a screen while it shows; returns the uninstall function. */
export function guardScreen(id: ScreenId, guard: ScreenGuard): () => void {
  guards.set(id, guard)
  return () => {
    if (guards.get(id) === guard) guards.delete(id)
  }
}

interface ShellState {
  newProjectOpen: boolean
  /** Opening a demo the user already has a copy of: asks whether to open that copy or start a fresh one. */
  demoPrompt: { demo: DemoId; copy: DemoCopy } | null
  shortcutsOpen: boolean
  historyOpen: boolean
  packagesOpen: boolean
  replayOpen: boolean
  playChecksOpen: boolean
  aboutOpen: boolean
  /** The command palette (Mod+K): search every command, thing to add and screen. */
  paletteOpen: boolean
  /** The screen in front. */
  screen: ScreenId
  /** What to reveal when the screen opened (e.g. an action id for Controls); null when nothing. */
  screenFocus: string | null
  setNewProjectOpen(open: boolean): void
  setDemoPrompt(prompt: { demo: DemoId; copy: DemoCopy } | null): void
  setShortcutsOpen(open: boolean): void
  setReplayOpen(open: boolean): void
  setPlayChecksOpen(open: boolean): void
  setAboutOpen(open: boolean): void
  setPaletteOpen(open: boolean): void
  /**
   * Shows a screen (closing the one in front), optionally revealing something
   * on it. The screen in front may hold the change back (unsaved work) unless
   * `force` is set, as it is when the project changes.
   */
  setScreen(screen: ScreenId, focus?: string | null, options?: { force?: boolean }): void
}

export const useShellStore = create<ShellState>((set, get) => ({
  newProjectOpen: false,
  demoPrompt: null,
  shortcutsOpen: false,
  historyOpen: false,
  packagesOpen: false,
  replayOpen: false,
  playChecksOpen: false,
  aboutOpen: false,
  paletteOpen: false,
  screen: 'world',
  screenFocus: null,
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  setDemoPrompt: (demoPrompt) => set({ demoPrompt }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setReplayOpen: (replayOpen) => set({ replayOpen }),
  setPlayChecksOpen: (playChecksOpen) => set({ playChecksOpen }),
  setAboutOpen: (aboutOpen) => set({ aboutOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setScreen: (screen, focus = null, options) => {
    const current = get().screen
    const guard = guards.get(current)
    if (current !== screen && guard && !options?.force && !guard(screen, focus)) return
    set({ screen, screenFocus: screen === 'world' ? null : focus })
  },
}))

export const shellStore = useShellStore

/** The World screen is in front: its floating panels and popovers show only then (another screen hides them). */
export function useWorldInFront(): boolean {
  return useShellStore((s) => s.screen === 'world')
}

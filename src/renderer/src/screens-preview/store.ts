/**
 * Whether "Preview screens" is open over the viewport, which screen it
 * shows (title, pause, settings, how to play, win, game over, HUD, dialog)
 * and which part is chosen for editing; or one of the project's UI documents
 * (`ui/*.ui.json`), drawn by the game's renderer with sample values.
 */
import { create } from 'zustand'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { PREVIEW_PARTS, screenForPart, type PreviewScreen } from '@runtime/gameplay/ui-preview'
import type { UiPart } from '@runtime/gameplay/ui-style'

interface ScreensPreviewState {
  open: boolean
  screen: PreviewScreen
  /** The part whose place and size are edited (null: the look). */
  part: UiPart | null
  /** A UI document shown instead of a built-in screen (its path; null: the built-in one). */
  doc: string | null
  /** The settings panel is folded away (the stage takes its room; the bar's Settings button brings it back). */
  panelFolded: boolean
  setPanelFolded(folded: boolean): void
  showDoc(path: string | null): void
  /** Opens on a screen (default: the last one shown) or on the screen that shows a part. */
  openPreview(screen?: PreviewScreen, part?: UiPart | null): void
  close(): void
  setScreen(screen: PreviewScreen): void
  select(part: UiPart | null): void
}

export const screensPreviewStore = create<ScreensPreviewState>((set, get) => ({
  open: false,
  screen: 'title',
  part: null,
  doc: null,
  panelFolded: false,
  setPanelFolded: (panelFolded) => set({ panelFolded }),
  showDoc: (path) => set({ doc: path, part: null }),
  openPreview: (screen, part = null) => {
    const shown = screen ?? (part ? screenForPart(part) : get().screen)
    // Asked for a built-in screen (a card's Preview screens): that screen, not the file shown last.
    set({ open: true, screen: shown, part: part && PREVIEW_PARTS[shown].includes(part) ? part : null, ...(screen || part ? { doc: null } : {}) })
  },
  close: () => set({ open: false }),
  setScreen: (screen) => set((s) => ({ screen, doc: null, part: s.part && PREVIEW_PARTS[screen].includes(s.part) ? s.part : null })),
  select: (part) => set({ part }),
}))

// Scripted checks (scripts/shot.mjs): window.__foliageScreens opens the preview on a screen and part.
if (DEV_HOOKS && typeof window !== 'undefined') (window as unknown as { __foliageScreens?: typeof screensPreviewStore }).__foliageScreens = screensPreviewStore

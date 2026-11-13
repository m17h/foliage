/**
 * Which file the sprite sheet editor shows. Anything can open it (Assets,
 * the inspector's Sprite section); it shows as the `sprites` screen.
 */
import { create } from 'zustand'
import { shellStore } from '@/shell/shell-store'
import type { SheetEditorHandle } from './editor/SheetEditor'

export interface SpriteEditorTarget {
  /** An image (a sheet is created next to it on first save) or a `*.sprite.json` file. */
  path: string
  /** Entities whose sprite opened the editor: offered "Use this sheet" after saving a new sheet. */
  entityIds?: readonly string[]
  /** Increments on every open request, so reopening the same file refocuses it. */
  request: number
}

interface SpriteEditorState {
  target: SpriteEditorTarget | null
  /** Shows `path` in the sprite sheet editor screen. */
  open(path: string, options?: { entityIds?: readonly string[] }): void
  close(): void
}

let requests = 0

export const useSpriteEditor = create<SpriteEditorState>((set) => ({
  target: null,
  open: (path, options) => {
    set({ target: { path, entityIds: options?.entityIds, request: ++requests } })
    shellStore.getState().setScreen('sprites')
  },
  close: () => set({ target: null }),
}))

/** The open sheet editor (unsaved changes, save, undo / redo), for the host and the Edit commands. */
export const sheetEditorHandle: { current: SheetEditorHandle | null } = { current: null }

/** Opens `path` in the sprite sheet editor screen (asking to save first if another sheet has unsaved changes). */
export function openSpriteEditor(path: string, options?: { entityIds?: readonly string[] }): void {
  useSpriteEditor.getState().open(path, options)
}

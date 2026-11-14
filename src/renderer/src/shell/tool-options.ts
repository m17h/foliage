/**
 * Tool options (the chevron beside snapping in the viewport toolbar): whether
 * it is open, so a command can open it ("Grid size…" in Find), and the grid
 * size itself, set by hand there or by the AI (`editor_command("tool.gridSize",
 * { size, unit })`). 2D: the grid in image pixels or world units; 3D: the move
 * snapping step, in meters (the 3D grid's step).
 */
import { create } from 'zustand'
import { editorStore } from '@/store/editor'

export const useToolOptions = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))

export function openToolOptions(): void {
  useToolOptions.getState().setOpen(true)
}

/** Sets the grid: 2D in "px" (image pixels) or "m" (world units, the default unit kept); 3D the move step in meters. */
export function setGridSize(size: number, unit?: 'px' | 'm'): void {
  if (!Number.isFinite(size) || size <= 0) throw new Error('"size" is a number above 0.')
  const editor = editorStore.getState()
  if (editor.viewMode === '2d') {
    const next = unit ?? editor.grid2dUnit
    editor.setGrid2d({ grid2dUnit: next, grid2dSize: next === 'px' ? Math.max(1, Math.round(size)) : size })
  } else editor.setSnap({ snapMove: size })
}

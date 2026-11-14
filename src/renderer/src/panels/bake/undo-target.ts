/** Undo / Redo of the app's Edit menu (and Mod+Z) while the pixel-art screen is in front: its own history of the recipe. */
export interface BakeUndo {
  canUndo(): boolean
  canRedo(): boolean
  undo(): void
  redo(): void
}

export const bakeUndoHandle: { current: BakeUndo | null } = { current: null }

export function bakeUndoTarget(): { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void } {
  const h = bakeUndoHandle.current
  return { canUndo: !!h?.canUndo(), canRedo: !!h?.canRedo(), undo: () => h?.undo(), redo: () => h?.redo() }
}

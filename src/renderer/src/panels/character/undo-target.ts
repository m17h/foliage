/** Undo / Redo of the app's Edit menu while the character screen is in front: the open character's history. */
import { rigsStore } from '@/store/rig'
import { characterStore } from './character-store'

export function characterUndoTarget(): { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void } {
  const path = characterStore.getState().target?.path ?? null
  const file = path ? rigsStore.getState().files[path] : undefined
  return {
    canUndo: !!file?.past.length && !characterStore.getState().preview,
    canRedo: !!file?.future.length && !characterStore.getState().preview,
    undo: () => path && rigsStore.getState().undo(path),
    redo: () => path && rigsStore.getState().redo(path),
  }
}

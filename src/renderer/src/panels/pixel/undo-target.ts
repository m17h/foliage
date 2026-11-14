/** What the app's Undo / Redo (Edit menu, shortcuts) act on while the Pixel Studio is in front: the open document. */
import { usePixelStore } from '@/store/pixel'
import { userRedo, userUndo } from './actions'
import { useStudio } from './studio-store'

export function pixelStudioUndoTarget(): { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void } {
  const path = useStudio.getState().target?.path ?? ''
  const file = usePixelStore.getState().files[path]
  return {
    canUndo: !!file?.past.length,
    canRedo: !!file?.future.length,
    undo: () => path && userUndo(path),
    redo: () => path && userRedo(path),
  }
}

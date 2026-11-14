/**
 * "Place in scene" for the one-file editors (character editor, Pixel Studio):
 * adds what is being edited to the open scene in the middle of the view (as a
 * drop from Assets would), then returns to the World with it selected.
 */
import { useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { Button, Tooltip, toast } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { shellStore } from './shell-store'

/** Places `path` (an image, sprite sheet, layered character or model) and shows the World. Resolves the new object's id. */
export async function placeInScene(path: string, before?: () => Promise<void>): Promise<string | null> {
  const handle = getViewportHandle()
  if (!handle || !useSceneStore.getState().doc) {
    toast.error('No scene is open', { description: 'Open a scene from Assets, then place it.' })
    return null
  }
  await before?.()
  const ids = await handle.placeAssets([path])
  shellStore.getState().setScreen('world')
  return ids[0] ?? null
}

export function PlaceInSceneButton({ path, before, disabled }: { path: string | null; before?: () => Promise<void>; disabled?: boolean }) {
  const hasScene = useSceneStore((s) => s.doc !== null)
  const [busy, setBusy] = useState(false)
  const place = () => {
    if (!path || busy) return
    setBusy(true)
    void placeInScene(path, before).finally(() => setBusy(false))
  }
  return (
    <Tooltip content={hasScene ? 'Add it to the open scene, in the middle of the view, and go back to the World' : 'Open a scene first'}>
      <Button size="sm" variant="ghost" icon={ImagePlus} loading={busy} disabled={disabled || !hasScene || !path} onClick={place}>
        Place in scene
      </Button>
    </Tooltip>
  )
}

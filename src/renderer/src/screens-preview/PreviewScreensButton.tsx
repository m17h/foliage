/** "Preview screens" on the Game rules, HUD and Screen style cards: shows the screens over the world to arrange and restyle them. */
import { Paintbrush } from 'lucide-react'
import { Button } from '@/components/ui'
import { screensPreviewStore } from './store'

/** The cards that show the button. */
export const SCREENS_BEHAVIORS: readonly string[] = ['GameRules', 'Hud', 'ScreenStyle']

export function PreviewScreensButton({ behavior }: { behavior: string }) {
  const open = () => screensPreviewStore.getState().openPreview(behavior === 'Hud' ? 'hud' : behavior === 'GameRules' ? 'title' : undefined)
  return (
    <div className="flex items-center gap-2 pb-1">
      <Button size="sm" variant="secondary" icon={Paintbrush} onClick={open}>
        Preview screens
      </Button>
      <span className="min-w-0 text-2xs text-fg-subtle">Move, size and restyle the menus and HUD</span>
    </div>
  )
}

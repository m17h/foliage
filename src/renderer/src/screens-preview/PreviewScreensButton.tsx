/**
 * "Preview screens" on the Game rules, HUD, Screen style and Screen cards: shows the screens over the
 * world to arrange and restyle them. On a Screen card (UiScreen) it opens on that card's UI file.
 */
import { Paintbrush } from 'lucide-react'
import { isUiDocPath } from '@shared/ui-doc/format'
import { Button } from '@/components/ui'
import { loadUiDoc } from '@/ui-docs/store'
import { screensPreviewStore } from './store'

/** The cards that show the button. */
export const SCREENS_BEHAVIORS: readonly string[] = ['GameRules', 'Hud', 'ScreenStyle', 'UiScreen']

/** `file`: the UI document the card shows (a Screen card's file, a Hud's own layout), opened in the preview. */
export function PreviewScreensButton({ behavior, file }: { behavior: string; file?: unknown }) {
  const path = typeof file === 'string' && isUiDocPath(file.trim()) ? file.trim() : null
  const open = () => {
    const store = screensPreviewStore.getState()
    store.openPreview(behavior === 'Hud' ? 'hud' : behavior === 'GameRules' ? 'title' : undefined)
    if (path) {
      void loadUiDoc(path)
      store.showDoc(path)
    }
  }
  if (behavior === 'UiScreen' && !path) return null
  return (
    <div className="flex flex-col gap-1.5 pb-1">
      {behavior === 'Hud' && path ? (
        <p className="rounded-md bg-raised px-2 py-1.5 text-xs leading-4 text-fg-muted" data-testid="hud-own-note">
          The HUD is your own: <span className="font-mono text-[11px] text-fg">{path}</span>. Its hearts and counters (what shows, where, totals) are set in that file now; Look and the rest stay here.
        </p>
      ) : null}
      <div className="flex items-center gap-2">
      <Button size="sm" variant="secondary" icon={Paintbrush} onClick={open} data-testid="preview-screens-button">
        Preview screens
      </Button>
        <span className="min-w-0 text-2xs text-fg-subtle">{path ? `See ${path} and move, size and restyle it` : 'Move, size and restyle the menus and HUD'}</span>
      </div>
    </div>
  )
}

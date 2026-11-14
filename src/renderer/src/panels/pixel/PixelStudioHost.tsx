/**
 * The Pixel Studio screen (`pixel` in `shell/screens.tsx`): shows the
 * document requested with `openPixelStudio` in the shared screen host, with
 * the agent panel beside it. Nothing to ask on leaving: documents save
 * automatically through the pixel store (pending saves are written before
 * the screen hands over).
 */
import { useEffect } from 'react'
import { Brush, Plus } from 'lucide-react'
import { Button, EmptyState } from '@/components/ui'
import { newPixelArt } from './NewPixelArtDialog'
import { flushPixelSaves } from '@/store/pixel'
import { PixelStudio } from './PixelStudio'
import './dev-hook'
import { useStudio } from './studio-store'

export function PixelStudioHost() {
  const target = useStudio((s) => s.target)
  // Unmounted when the screen closes: write what is pending.
  useEffect(() => () => void flushPixelSaves().catch(() => undefined), [])
  return (
    <div role="region" aria-label={target ? `Pixel Studio: ${target.path.split('/').pop()}` : 'Pixel Studio'} className="h-full border-r border-line">
      {target ? (
        <PixelStudio key={target.path} path={target.path} returnTo={target.returnTo} />
      ) : (
        <div className="flex h-full items-center justify-center bg-panel">
          <EmptyState
            icon={Brush}
            title="No pixel art open"
            description="Start a new drawing, or double-click pixel art in Assets."
            action={
              <Button size="sm" variant="primary" icon={Plus} onClick={() => newPixelArt()}>
                New pixel art…
              </Button>
            }
          />
        </div>
      )}
    </div>
  )
}

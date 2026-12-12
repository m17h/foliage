/**
 * The Pixel Studio screen (`pixel` in `shell/screens.tsx`): shows the
 * document requested with `openPixelStudio` in the shared screen host, with
 * the agent panel beside it. Nothing to ask on leaving: documents save
 * automatically through the pixel store (pending saves are written before
 * the screen hands over).
 */
import { lazy, Suspense, useEffect } from 'react'
import { Brush, Plus } from 'lucide-react'
import { Button, EmptyState, Spinner } from '@/components/ui'
import { newPixelArt } from './NewPixelArtDialog'
import { flushPixelSaves } from '@/store/pixel'
import './dev-hook'
import { useStudio } from './studio-store'
// Also used by the color cycle inspector before the studio opens.
import './pixel.css'

// The store, automation hook and save lifecycle stay available without
// loading the canvas, timeline and tools until a picture actually opens.
const PixelStudio = lazy(() => import('./PixelStudio').then((m) => ({ default: m.PixelStudio })))

export function PixelStudioHost() {
  const target = useStudio((s) => s.target)
  // Unmounted when the screen closes: write what is pending.
  useEffect(() => () => void flushPixelSaves().catch(() => undefined), [])
  return (
    <div role="region" aria-label={target ? `Pixel Studio: ${target.path.split('/').pop()}` : 'Pixel Studio'} className="h-full border-r border-line">
      {target ? (
        <Suspense fallback={
          <div className="flex h-full items-center justify-center bg-panel">
            <Spinner size={16} label="Opening Pixel Studio" />
          </div>
        }>
          <PixelStudio key={target.path} path={target.path} returnTo={target.returnTo} />
        </Suspense>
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

/**
 * What pointing looks like (point-mode.ts): the outline and name of what is under the pointer and one
 * short line saying what to do. Also the outline a tag's chip puts around its thing. Pictures only:
 * nothing here takes the pointer.
 */
import { createPortal } from 'react-dom'
import { Appear, Kbd } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { Box } from '../boxes'
import { useTagMark } from '../registry'
import { worldView } from '../surfaces'
import { usePointing } from './point-mode'
import { usePauseEdit } from '@/play/edit/store'
import { usePlayStore } from '@/store/play'

function Outline({ box, spot, pulse }: { box: Box; spot?: boolean; pulse?: boolean }) {
  const pad = spot ? 0 : 3
  return (
    <div
      data-testid="tag-mark"
      className={cn('tag-mark pointer-events-none fixed', spot ? 'rounded-full' : 'rounded-md', pulse && 'tag-mark-pulse')}
      style={{ left: box.x - pad, top: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 }}
    >
      {spot ? <span className="absolute top-1/2 left-1/2 size-1.5 -translate-1/2 rounded-full bg-accent-hover" /> : null}
    </div>
  )
}

export function PointLayer() {
  const { on, target, at, count, paused } = usePointing()
  const mark = useTagMark()
  // The paused game's view comes a moment after the pause.
  usePauseEdit((s) => s.editing && s.view !== null)
  usePlayStore((s) => s.status)
  if (!on && !mark.box) return null
  const view = on ? worldView()?.area : null
  // The pill stays inside the window.
  const left = at ? Math.min(at.x + 14, innerWidth - 220) : 0
  const top = at ? (at.y + 52 > innerHeight ? at.y - 34 : at.y + 20) : 0
  return createPortal(
    <div data-tag-mark="" className="pointer-events-none fixed inset-0 z-[60] overflow-hidden" aria-hidden={!on}>
      {mark.box && !on ? <Outline box={mark.box} spot={mark.spot} pulse /> : null}
      {on && target ? <Outline box={target.box} spot={target.spot} /> : null}
      {on && target && at ? (
        <div className="absolute flex h-6 max-w-52 items-center gap-1.5 rounded-md border border-line-strong bg-overlay px-2 text-xs whitespace-nowrap shadow-popover" style={{ left, top }} data-testid="point-pill">
          <span className="min-w-0 truncate font-medium text-fg">{target.name}</span>
          <span className="shrink-0 truncate text-fg-subtle">{target.word}</span>
        </div>
      ) : null}
      {on ? (
        // Over the view's toolbar, never over the picture of the game: what one wants to point at may be under it.
        <div className={cn('absolute flex', !view && 'justify-center')} style={view ? { left: view.x + 4, top: view.y - 30, width: view.width - 8 } : { left: 0, top: 48, width: '100%' }}>
          <Appear motion="rise" role="status" data-testid="point-hint" className="pointer-events-auto flex h-7 max-w-full items-center gap-2.5 rounded-md border border-accent-line bg-overlay px-2.5 text-xs whitespace-nowrap text-fg-muted shadow-popover">
            <span className="min-w-0 truncate font-medium text-fg">{count ? 'Click the next thing' : paused ? 'Game paused. Click what you mean' : 'Click what you mean'}</span>
            <span className="flex shrink-0 items-center gap-1.5"><Kbd keys="Shift" />for several</span>
            <span className="flex shrink-0 items-center gap-1.5"><Kbd keys="Esc" />{count ? 'done' : 'cancel'}</span>
          </Appear>
        </div>
      ) : null}
    </div>,
    document.body,
  )
}

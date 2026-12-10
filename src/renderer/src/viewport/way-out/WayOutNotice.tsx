/**
 * The way-out notice (notice.ts): one small, calm card at the bottom of the
 * 3D view after a hand edit opened a way out of a closed play area. "Show
 * me" looks at the spot and marks it for a moment; "Dismiss" keeps that
 * spot quiet. Nothing here changes the scene.
 */
import { DoorOpen } from 'lucide-react'
import { Button, ICON_STROKE, floatingSurface, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { getViewportHandle } from '../handle'
import { useOccupyBottom, useZones } from '../use-zones'
import { dismissWayOut, wayOutStore } from './notice'

const WIDTH = 460

export function WayOutNotice() {
  const notice = wayOutStore((s) => s.notice)
  const path = useSceneStore((s) => s.path)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const shown = !!notice && notice.path === path && !playing
  useOccupyBottom('way-out', shown ? WIDTH : null)
  const zones = useZones()
  if (!shown) return null
  return (
    <div className="pointer-events-none absolute z-20 flex justify-center" style={{ left: zones.bottom.left, right: zones.bottom.right, bottom: zones.stack['way-out'] ?? 12 }}>
      <div
        role="status"
        ref={motionRef} data-motion="rise" data-testid="way-out-notice"
        className={cn(floatingSurface, 'pointer-events-auto flex max-w-full min-w-0 items-center gap-2.5 py-1 pr-1 pl-3 backdrop-blur-sm')}
        style={{ maxWidth: WIDTH }}
      >
        <DoorOpen size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-warning" />
        <span className="min-w-0 text-sm leading-snug text-fg" data-testid="way-out-text">
          {notice.text}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="secondary" onClick={() => getViewportHandle()?.showSpot?.(notice.edge)} data-testid="way-out-show">
            Show me
          </Button>
          <Button size="sm" variant="ghost" onClick={() => dismissWayOut()} data-testid="way-out-dismiss">
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  )
}

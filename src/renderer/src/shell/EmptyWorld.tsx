/**
 * What a brand-new world shows before anything is in it: a calm cue over the
 * viewport pointing at the three ways to start (Add, your own images, the AI).
 * It goes away as soon as the scene has something besides cameras and lights.
 */
import { Image, Plus, Sparkles, Wand2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { ICON_STROKE, motionRef } from '@/components/ui'
import { isEmptyWorld } from '@shared/scene-ops'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { importWithPicker } from '@/panels/assets/import'
import { focusAgentInput } from './commands'
import { useOccupyBottom, useZones } from '@/viewport/use-zones'
import { shellStore, useWorldInFront } from './shell-store'

function Row({ icon, children }: { icon: typeof Plus; children: ReactNode }) {
  const Icon = icon
  return (
    <li className="flex items-center gap-2.5">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-line bg-raised text-fg-subtle" aria-hidden>
        <Icon size={12} strokeWidth={ICON_STROKE} />
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  )
}

export function EmptyWorldCue() {
  const empty = useSceneStore((s) => isEmptyWorld(s.doc))
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const worldInFront = useWorldInFront()
  const shown = empty && !playing && worldInFront
  // The bottom center of the view, clear of the Tuning panel and the 2D zoom readout (overlay-zones.ts).
  useOccupyBottom('empty-world', shown ? 330 : null)
  const zones = useZones()
  if (!shown) return null
  return (
    // Never in the way: only the AI button takes the pointer, the viewport still orbits and pans underneath.
    <div
      className="pointer-events-none absolute z-[5] flex justify-center"
      style={{ left: zones.bottom.left, right: zones.bottom.right, bottom: (zones.stack['empty-world'] ?? 8) + 8 }}
      data-testid="empty-world-cue"
    >
      <div ref={motionRef} data-motion="rise" className="flex max-w-full flex-col gap-2.5 rounded-lg border border-line-strong bg-overlay/90 px-4 py-3 shadow-popover backdrop-blur-sm">
        <p className="text-sm font-medium text-fg">Your {flat ? '2D' : '3D'} world is empty</p>
        <ul className="flex flex-col gap-1.5 text-xs text-fg-muted">
          <Row icon={Plus}>
            <span className="font-medium text-fg">Add</span> {flat ? 'sprites, pixel art and lights' : 'shapes, models and lights'} from the toolbar
          </Row>
          <Row icon={Image}>
            <button
              type="button"
              className="pointer-events-auto rounded-sm font-medium text-accent-hover underline-offset-2 transition-colors hover:text-fg hover:underline"
              onClick={() => void importWithPicker('')}
            >
              Import your images
            </button>{' '}
            or drag them in from your files
          </Row>
          <Row icon={Sparkles}>
            <button
              type="button"
              className="pointer-events-auto rounded-sm font-medium text-accent-hover underline-offset-2 transition-colors hover:text-fg hover:underline"
              onClick={focusAgentInput}
            >
              Ask the AI
            </button>{' '}
            to build something for you
          </Row>
          <Row icon={Wand2}>
            <button
              type="button"
              className="pointer-events-auto rounded-sm font-medium text-accent-hover underline-offset-2 transition-colors hover:text-fg hover:underline"
              onClick={() => shellStore.getState().setScreen('make')}
            >
              See everything you can make
            </button>{' '}
            with pictures
          </Row>
        </ul>
      </div>
    </div>
  )
}

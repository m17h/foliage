/**
 * The sprite's Dissolve (under More in the Sprite section): how much of its
 * art is eaten away in whole art pixels with a glowing edge. The slider
 * scrubs it live in the view; ▶ plays it from whole to gone and back in the
 * view without changing the scene (a preview, no undo step). The edge color,
 * its width and the pattern show once the sprite has a dissolve.
 */
import { useEffect, useRef, useState } from 'react'
import { Play, Square } from 'lucide-react'
import type { Entity, SpriteComponent } from '@shared/scene'
import { DEFAULT_DISSOLVE, DISSOLVE_PATTERN_LABELS, DISSOLVE_PATTERNS, nextDissolve, type DissolvePattern, type SpriteDissolve } from '@shared/sprite-dissolve'
import { Field, IconButton } from '@/components/ui'
import type { EntityPatch } from '@shared/scene-ops'
import { BoundColor, BoundSelect, BoundSlider, useBoundGesture, type Apply } from './bound-fields'

function setDissolve<K extends keyof SpriteDissolve>(key: K): Apply<SpriteDissolve[K]> {
  return (entity: Entity, value: SpriteDissolve[K]): EntityPatch | null => {
    const sprite = entity.components.sprite as SpriteComponent | undefined
    if (!sprite) return null
    const next = nextDissolve(sprite.dissolve, { [key]: value } as Partial<SpriteDissolve>)
    if (JSON.stringify(next) === JSON.stringify(sprite.dissolve)) return null
    const copy: Record<string, unknown> = { ...sprite, dissolve: next }
    if (!next) delete copy.dissolve
    return { components: { sprite: copy as SpriteComponent } }
  }
}

const AMOUNT = setDissolve('amount')
const EDGE_COLOR = setDissolve('edgeColor')
const EDGE_WIDTH = setDissolve('edgeWidth')
const PATTERN = setDissolve('pattern')
const PATTERN_OPTIONS = DISSOLVE_PATTERNS.map((value) => ({ value, label: DISSOLVE_PATTERN_LABELS[value] }))

/** Seconds of the ▶ preview: gone over the first part, back over the rest. */
const PREVIEW_SECONDS = 1.8

export function SpriteDissolveFields({ ids, comps, label }: { ids: readonly string[]; comps: readonly SpriteComponent[]; label: () => string }) {
  const amounts = comps.map((c) => c.dissolve?.amount ?? 0)
  const any = comps.some((c) => !!c.dissolve)
  const preview = useBoundGesture<number>(ids, () => 'Preview the dissolve', AMOUNT)
  const [playing, setPlaying] = useState(false)
  const frame = useRef(0)
  const start = useRef(0)
  const from = useRef(0)

  const stop = (restore = true) => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    if (restore) preview.end(from.current)
    setPlaying(false)
  }

  const play = () => {
    if (playing) return stop()
    from.current = amounts[amounts.length - 1] ?? 0
    start.current = performance.now()
    preview.begin()
    setPlaying(true)
    const tick = () => {
      const t = (performance.now() - start.current) / 1000 / PREVIEW_SECONDS
      if (t >= 1) return stop()
      // Eaten away over the first 60%, held a moment, back again.
      const amount = t < 0.6 ? t / 0.6 : t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3)
      preview.live(Math.round(amount * 1000) / 1000)
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }

  // Leaving the inspector mid-preview puts it back.
  const stopRef = useRef(stop)
  stopRef.current = stop
  useEffect(() => () => {
    if (frame.current) stopRef.current()
  }, [])

  return (
    <>
      <Field label="Dissolve" hint="Eats the art away in whole art pixels with a glowing edge: 0 as drawn, 1 gone. Game code (sprite.dissolve) and sequences animate it; ▶ shows it here">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <div className="min-w-0 flex-1">
            <BoundSlider ids={ids} values={amounts} label={label} apply={AMOUNT} min={0} max={1} step={0.01} disabled={playing} aria-label="Dissolve" />
          </div>
          <IconButton label={playing ? 'Stop the preview' : 'Preview: dissolve away and back'} icon={playing ? Square : Play} onClick={play} data-testid="sprite-dissolve-preview" />
        </div>
      </Field>
      {any ? (
        <>
          <Field label="Edge" hint="The glowing edge where the art is going: its color and how wide it is">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="w-24 shrink-0">
                <BoundColor ids={ids} values={comps.map((c) => c.dissolve?.edgeColor ?? DEFAULT_DISSOLVE.edgeColor)} label={label} apply={EDGE_COLOR} aria-label="Edge color" />
              </div>
              <div className="min-w-0 flex-1">
                <BoundSlider ids={ids} values={comps.map((c) => c.dissolve?.edgeWidth ?? DEFAULT_DISSOLVE.edgeWidth)} label={label} apply={EDGE_WIDTH} min={0} max={0.5} step={0.01} aria-label="Edge width" />
              </div>
            </div>
          </Field>
          <Field label="Pattern" hint="How the art goes: pixel by pixel at random, in an even pattern, or from one edge">
            <BoundSelect<DissolvePattern> ids={ids} values={comps.map((c) => c.dissolve?.pattern ?? DEFAULT_DISSOLVE.pattern)} label={label} apply={PATTERN} options={PATTERN_OPTIONS} aria-label="Dissolve pattern" />
          </Field>
        </>
      ) : null}
    </>
  )
}

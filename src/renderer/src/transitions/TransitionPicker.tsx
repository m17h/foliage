/**
 * A behavior's scene-change choice as small moving pictures (a select
 * parameter declared with `picker: 'transition'`: Game rules' and a
 * Teleport's "Scene change"). Each tile shows its transition between two
 * little scenes, moving while pointed at or focused, in art pixels when the
 * scene is pixel art; the chosen one is outlined. "Try it" plays the chosen
 * transition in the view: over the editor's world, or in the running game.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link2, Play } from 'lucide-react'
import type { ParamSpec } from '@shared/behavior'
import { TRANSITION_INFO, isTransitionKind, type TransitionSpec } from '@shared/transition/format'
import { Button, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { mergeParam, paramLabel, removeParamsPatch, selectOptions, setParamPatch } from '@/panels/inspector/behavior-model'
import type { Overrides } from '@/panels/inspector/behavior-model'
import { commitEntities, describeEntities } from '@/panels/inspector/edit'
import { cardTransition, drawPreview, loopMoment, MINI_H, MINI_W, stillMoment } from './preview'
import { pixelArtOf, tryTransition } from './editor-view'

type SelectSpec = Extract<ParamSpec, { type: 'select' }>

/** What a tile says when pointed at. */
function hintOf(value: string, label: string): string {
  if (isTransitionKind(value)) return TRANSITION_INFO[value].hint
  if (value === 'none') return 'The new scene shows at once, without a transition.'
  if (value === 'auto') return 'What Game rules’ Scene change does.'
  return label
}

export const TransitionPicker = memo(function TransitionPicker({
  ids,
  behavior,
  behaviorTitle,
  paramKey,
  spec,
  overridesList,
}: {
  ids: readonly string[]
  behavior: string
  behaviorTitle: string
  paramKey: string
  spec: SelectSpec
  overridesList: readonly (Overrides | undefined)[]
}) {
  const merged = mergeParam(spec, paramKey, overridesList)
  const text = paramLabel(paramKey, spec)
  const options = selectOptions(spec)
  const doc = useSceneStore((s) => s.doc)
  const behaviors = usePlayStore((s) => s.behaviors)
  const status = usePlayStore((s) => s.status)
  const pixel = !!pixelArtOf(doc)
  const rulesId = behavior === 'GameRules' ? ids[ids.length - 1] : undefined
  const value = merged.mixed ? null : String(merged.value)
  // Every tile's transition, with the scene's Game rules color and times (and this card's, on Game rules).
  const specs = useMemo(() => new Map(options.map((o) => [o.value, cardTransition(doc, behaviors, o.value, rulesId)])), [options, doc, behaviors, rulesId])
  const chosen = value !== null ? (specs.get(value) ?? null) : null
  const [trying, setTrying] = useState(false)
  const label = () => `Change ${text} (${behaviorTitle})`
  const pick = (next: string) => commitEntities(label, ids, (e) => setParamPatch(e, behavior, paramKey, spec, next))
  const reset = () => commitEntities(() => `Reset ${text} (${behaviorTitle}) on ${describeEntities(ids)}`, ids, (e) => removeParamsPatch(e, behavior, [paramKey]))
  const tryIt = async () => {
    setTrying(true)
    try {
      await tryTransition(chosen)
    } finally {
      setTrying(false)
    }
  }
  // Under a heading of the same name (Game rules' "Scene change") the label would say it twice.
  const labelled = spec.group !== text
  return (
    <div className="flex flex-col gap-1.5 pt-0.5 pb-1" data-field={paramKey} data-testid="transition-picker">
      {labelled ? (
        <div className="flex h-6 items-center gap-1.5">
          <span className={cn('min-w-0 flex-1 truncate text-xs', merged.overridden ? 'text-fg' : 'text-fg-muted')} title={spec.description ? `${text}: ${spec.description}` : text}>
            {text}
            {merged.mixed ? <span className="text-fg-subtle"> · Mixed</span> : null}
          </span>
        </div>
      ) : null}
      <div role="radiogroup" aria-label={text} className="grid grid-cols-4 gap-1.5 @max-[290px]:grid-cols-3">
        {options.map((o) => (
          <Tile key={o.value} value={o.value} label={o.label} hint={hintOf(o.value, o.label)} spec={specs.get(o.value) ?? null} pixel={pixel} selected={o.value === value} onPick={() => pick(o.value)} />
        ))}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Button size="sm" variant="secondary" icon={Play} disabled={!chosen || trying} onClick={() => void tryIt()} data-testid="transition-try">
          Try it
        </Button>
        <span className="min-w-0 flex-1 truncate text-2xs text-fg-subtle">{chosen ? (status === 'stopped' ? 'Plays it over the view' : 'Plays it in the game') : value === 'none' ? 'A cut: nothing to play' : ''}</span>
        {merged.overridden ? (
          <Tooltip content={`Changed from the default (${options.find((o) => o.value === spec.default)?.label ?? spec.default}). Click to reset.`}>
            <button type="button" aria-label={`Reset ${text} to its default`} onClick={reset} className="group/reset flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-hover">
              <span aria-hidden className="size-1.5 rounded-full bg-accent transition-transform group-hover/reset:scale-125" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    </div>
  )
})

function Tile({ value, label, hint, spec: given, pixel, selected, onPick }: { value: string; label: string; hint: string; spec: TransitionSpec | null; pixel: boolean; selected: boolean; onPick: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // The same transition stays the same object, so a moving picture isn't restarted by unrelated changes.
  const key = JSON.stringify(given)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const spec = useMemo(() => given, [key])
  const [moving, setMoving] = useState(false)
  // Still: halfway out, so each kind shows what it does; moving: the whole loop, while pointed at or focused.
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    if (!moving) {
      drawPreview(c, spec, stillMoment(spec), pixel)
      return
    }
    // From halfway out of the first scene, so pointing at it starts moving at once.
    const start = performance.now() - (spec ? 0.7 + Math.min(1.2, Math.max(0.3, spec.out)) * 0.5 : 0.2) * 1000
    let frame = 0
    const step = () => {
      drawPreview(c, spec, loopMoment(spec, (performance.now() - start) / 1000), pixel)
      frame = requestAnimationFrame(step)
    }
    step()
    return () => cancelAnimationFrame(frame)
  }, [spec, pixel, moving])
  const scale = pixel ? 3 : 1
  return (
    <Tooltip content={hint}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={label}
        data-transition={value}
        onClick={onPick}
        onPointerEnter={() => setMoving(true)}
        onPointerLeave={() => setMoving(false)}
        onFocus={() => setMoving(true)}
        onBlur={() => setMoving(false)}
        className={cn(
          'group/tile flex min-w-0 flex-col gap-0.5 rounded-md p-0.5 text-left outline-none',
          'focus-visible:ring-2 focus-visible:ring-accent-line',
          selected ? 'bg-accent/15 ring-1 ring-accent' : 'hover:bg-hover',
        )}
      >
        <span className="relative block">
          <canvas
            ref={canvas}
            width={pixel ? MINI_W * scale : 160}
            height={pixel ? MINI_H * scale : 100}
            className={cn('block aspect-[8/5] w-full rounded-sm border', selected ? 'border-accent' : 'border-line')}
            style={pixel ? { imageRendering: 'pixelated' } : undefined}
          />
          {/* "As game rules" plays whatever Game rules' Scene change is: marked so it never reads as just another Fade. */}
          {value === 'auto' ? (
            <span aria-hidden className="absolute top-1 right-1 flex items-center gap-0.5 rounded-sm bg-black/60 px-1 py-px text-[9px] leading-3 font-medium text-white">
              <Link2 className="size-2.5" strokeWidth={2.25} />
              Rules
            </span>
          ) : null}
        </span>
        <span className={cn('truncate px-0.5 text-2xs leading-4', selected ? 'text-fg' : 'text-fg-muted group-hover/tile:text-fg')}>{label}</span>
      </button>
    </Tooltip>
  )
}

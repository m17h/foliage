/**
 * The Effect section's Impact rows: how the effect hits when it plays in the
 * game (the effect file's `impact`): the screen shakes, flashes a color, or
 * freezes for a split second (hit-stop). They change the effect file like the
 * Particles section does (one undo step each; a built-in first becomes the
 * project's own copy), and Claude's later changes keep them.
 */
import { useMemo, useRef, type RefObject } from 'react'
import { ImpactSchema, IMPACT_WHEN, isBuiltinEffect, MAX_HIT_STOP_MS, type EffectDoc, type ImpactWhen } from '@shared/effects/format'
import { nextImpact, type ImpactChange } from '@shared/effects/impact'
import { builtinEffect } from '@shared/effects/library'
import { readField, type EffectRaw, type FieldOp } from '@shared/effects/edit'
import { ColorField, Field, SegmentedControl, Slider } from '@/components/ui'
import { effectGesture, ownCopy, useEffectFile, type EffectGesture } from './effect-files'

interface Current {
  ref: string
  ids: readonly string[]
}

const NEUTRAL = ImpactSchema.parse({})

const impactOps = (raw: EffectRaw, change: ImpactChange): FieldOp[] => [{ emitter: null, path: ['impact'], value: nextImpact(readField(raw, { emitter: null, path: ['impact'] }), change) }]

function useImpactGesture<V>(current: RefObject<Current>, label: string, toChange: (value: V) => ImpactChange): EffectGesture<V> {
  return useMemo(
    () =>
      effectGesture<V>(
        () => {
          const { ref, ids } = current.current
          if (!isBuiltinEffect(ref)) return ref
          const copy = ownCopy(ids, ref)
          if (copy) current.current = { ref: copy, ids }
          return copy
        },
        () => label,
        (value, raw) => impactOps(raw, toChange(value)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, label],
  )
}

const WHEN_LABELS: Record<ImpactWhen, string> = { start: 'At start', bursts: 'Each burst' }

export function ImpactFields({ ids, effect }: { ids: readonly string[]; effect: string }) {
  const builtin = isBuiltinEffect(effect)
  const file = useEffectFile(builtin ? null : effect)
  const doc: EffectDoc | null = builtin ? builtinEffect(effect.slice(8)) : (file?.doc ?? null)
  const current = useRef<Current>({ ref: effect, ids })
  current.current = { ref: effect, ids }
  const shake = useImpactGesture<number>(current, 'Change the effect’s shake', (v) => ({ shake: v }))
  const flash = useImpactGesture<number>(current, 'Change the effect’s flash', (v) => ({ flash: { strength: v } }))
  const flashColor = useImpactGesture<string>(current, 'Change the flash color', (v) => ({ flash: { color: v } }))
  const freeze = useImpactGesture<number>(current, 'Change the effect’s freeze', (v) => ({ hitStop: v }))
  const when = useImpactGesture<ImpactWhen>(current, 'Change when the impact plays', (v) => ({ when: v }))
  if (!doc) return null
  const impact = doc.impact ?? NEUTRAL
  const flashStrength = impact.flash?.strength ?? 0
  const active = impact.shake > 0 || flashStrength > 0 || impact.hitStop > 0
  const bursts = doc.emitters.some((e) => e.bursts.length > 0)
  const live = <V,>(g: EffectGesture<V>) => ({ onChangeStart: g.begin, onChange: (v: V) => g.live(v), onChangeEnd: (v: V) => g.end(v), onCommit: (v: V) => g.commit(v) })
  return (
    <div className="flex flex-col gap-1" data-testid="effect-impact">
      <div className="px-1 pt-2 text-2xs font-medium uppercase tracking-wide text-fg-subtle">Impact</div>
      <Field label="Shake" hint="Shakes the screen when it plays in the game (players can turn it down in Settings)">
        <Slider value={impact.shake} min={0} max={1} step={0.05} withInput precision={2} className="flex-1" aria-label="Shake" dimmed={impact.shake <= 0} {...live(shake)} />
      </Field>
      <Field label="Flash" hint="Flashes the whole screen for a moment (players can turn it down in Settings)">
        <Slider value={flashStrength} min={0} max={1} step={0.05} withInput precision={2} className="flex-1" aria-label="Flash" dimmed={flashStrength <= 0} {...live(flash)} />
      </Field>
      {flashStrength > 0 ? (
        <Field label="Flash color" hint="White for hits; the effect's own color for magic">
          <ColorField value={impact.flash?.color ?? '#ffffff'} aria-label="Flash color" className="flex-1" {...live(flashColor)} />
        </Field>
      ) : null}
      <Field label="Freeze" hint="The game stops for a split second on impact, so a hit feels heavy (hit-stop)">
        <Slider value={impact.hitStop} min={0} max={MAX_HIT_STOP_MS} step={10} withInput precision={0} unit=" ms" className="flex-1" aria-label="Freeze" dimmed={impact.hitStop <= 0} {...live(freeze)} />
      </Field>
      {active && (bursts || impact.when === 'bursts') ? (
        <Field label="Plays" hint="Once when the effect starts, or on every burst (each hit of a combo)">
          <SegmentedControl<ImpactWhen>
            value={impact.when}
            options={IMPACT_WHEN.map((w) => ({ value: w, label: WHEN_LABELS[w] }))}
            fullWidth
            className="flex-1"
            aria-label="Plays"
            onValueChange={(v) => when.commit(v)}
          />
        </Field>
      ) : null}
    </div>
  )
}

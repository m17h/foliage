/**
 * Inspector controls bound to entities: each takes the per-entity values of
 * one property, shows the primary's value (or "mixed"), and writes through
 * the scene store with proper undo grouping.
 */
import { useMemo, useRef } from 'react'
import type { Entity, Vec3 } from '@shared/scene'
import type { EntityPatch } from '@shared/scene-ops'
import { Checkbox, ColorField, NumberField, Select, Slider, VectorField } from '@/components/ui'
import type { SelectOptionEntry, Vec3Tuple } from '@/components/ui'
import { applyToEntities, makeGesture } from './edit'
import { boundAddress, SliderSource } from '@/sliders/MakeSlider'
import type { Gesture } from './edit'

export type Apply<V> = (entity: Entity, value: V) => EntityPatch | null

interface BoundProps<V> {
  ids: readonly string[]
  /** One value per selected entity; the last is the primary. */
  values: readonly V[]
  label: () => string
  apply: Apply<V>
  'aria-label': string
  disabled?: boolean
}

/** Gesture that applies one value to every selected entity (one undo step per commit or scrub). */
export function useBoundGesture<V>(ids: readonly string[], label: () => string, apply: Apply<V>): Gesture<V> {
  const latest = useRef({ label, apply })
  latest.current = { label, apply }
  return useMemo(
    () =>
      makeGesture<V>({
        ids,
        label: () => latest.current.label(),
        apply: (doc, value) => applyToEntities(doc, ids, (e) => latest.current.apply(e, value)),
      }),
    [ids],
  )
}

function primaryAndMixed<V>(values: readonly V[], fallback: V): { value: V; mixed: boolean } {
  const value = values.length ? values[values.length - 1]! : fallback
  return { value, mixed: values.some((v) => v !== value) }
}

export function BoundNumber({
  ids,
  values,
  label,
  apply,
  min,
  max,
  step = 0.1,
  scrubStep,
  precision,
  unit,
  prefix,
  className,
  disabled,
  'aria-label': ariaLabel,
}: BoundProps<number> & {
  min?: number
  max?: number
  step?: number
  scrubStep?: number
  precision?: number
  unit?: string
  /** Short label inside the field (scrub handle), e.g. "N". */
  prefix?: string
  className?: string
}) {
  const { value, mixed } = primaryAndMixed(values, 0)
  const gesture = useBoundGesture(ids, label, apply)
  return (
    <SliderSource address={boundAddress(ids, apply, ariaLabel)} className={className ?? 'flex-1'}>
    <NumberField
      value={value}
      mixed={mixed}
      min={min}
      max={max}
      step={step}
      scrubStep={scrubStep}
      precision={precision}
      unit={unit}
      label={prefix}
      disabled={disabled}
      className={className ?? 'flex-1'}
      aria-label={ariaLabel}
      onScrubStart={gesture.begin}
      onChange={gesture.live}
      onScrubEnd={gesture.end}
      onCommit={gesture.commit}
    />
    </SliderSource>
  )
}

export function BoundSlider({
  ids,
  values,
  label,
  apply,
  min = 0,
  max = 1,
  step = 0.01,
  disabled,
  'aria-label': ariaLabel,
}: BoundProps<number> & { min?: number; max?: number; step?: number }) {
  const { value, mixed } = primaryAndMixed(values, 0)
  const gesture = useBoundGesture(ids, label, apply)
  return (
    <SliderSource address={boundAddress(ids, apply, ariaLabel)}>
    <Slider
      value={value}
      mixed={mixed}
      min={min}
      max={max}
      step={step}
      precision={2}
      withInput
      disabled={disabled}
      aria-label={ariaLabel}
      onChangeStart={gesture.begin}
      onChange={gesture.live}
      onChangeEnd={gesture.end}
      onCommit={gesture.commit}
    />
    </SliderSource>
  )
}

export function BoundColor({ ids, values, label, apply, disabled, 'aria-label': ariaLabel }: BoundProps<string>) {
  const { value, mixed } = primaryAndMixed(values, '#000000')
  const gesture = useBoundGesture(ids, label, apply)
  return (
    <SliderSource address={boundAddress(ids, apply, ariaLabel)} color>
    <ColorField
      value={value}
      mixed={mixed}
      disabled={disabled}
      className="flex-1"
      aria-label={ariaLabel}
      onChangeStart={gesture.begin}
      onChange={gesture.live}
      onChangeEnd={gesture.end}
      onCommit={gesture.commit}
    />
    </SliderSource>
  )
}

export function BoundSelect<T extends string>({
  ids,
  values,
  label,
  apply,
  options,
  disabled,
  'aria-label': ariaLabel,
}: BoundProps<T> & { options: SelectOptionEntry<T>[] }) {
  const { value, mixed } = primaryAndMixed<T | undefined>(values, undefined)
  const gesture = useBoundGesture(ids, label, apply)
  return (
    <SliderSource address={boundAddress(ids, apply, ariaLabel)}>
    <Select<T>
      value={value}
      mixed={mixed}
      options={options}
      disabled={disabled}
      className="flex-1"
      aria-label={ariaLabel}
      onValueChange={(next) => gesture.commit(next)}
    />
    </SliderSource>
  )
}

export function BoundCheckbox({
  ids,
  values,
  label,
  apply,
  text,
  disabled,
  'aria-label': ariaLabel,
}: BoundProps<boolean> & { text?: string }) {
  const { value, mixed } = primaryAndMixed(values, false)
  const gesture = useBoundGesture(ids, label, apply)
  return (
    <SliderSource address={boundAddress(ids, apply, text ?? ariaLabel)} className="flex-none">
    <Checkbox
      checked={mixed ? 'indeterminate' : value}
      label={text}
      disabled={disabled}
      aria-label={text ? undefined : ariaLabel}
      onCheckedChange={(next) => gesture.commit(mixed ? true : next)}
    />
    </SliderSource>
  )
}

/**
 * Applies the axes of `next` that differ from `base` (the value shown when
 * the edit started) to `current`; with several entities, untouched axes keep
 * each entity's own value. Null when nothing changes.
 */
export function mergeAxes(current: Vec3, next: readonly number[], base: readonly number[]): Vec3 | null {
  const out: Vec3 = [current[0], current[1], current[2]]
  let changed = false
  for (const i of [0, 1, 2] as const) {
    const v = next[i]!
    if (v !== base[i] && Number.isFinite(v) && v !== out[i]) {
      out[i] = v
      changed = true
    }
  }
  return changed ? out : null
}

/**
 * Three-axis vector bound to entities. `read` returns an entity's current
 * vector, `write` the patch for a new one; edits only touch the axes the user
 * changed, so mixed axes keep each entity's own value.
 */
export function BoundVector({
  ids,
  values,
  label,
  read,
  write,
  step = 0.1,
  scrubStep,
  precision = 3,
  unit,
  disabled,
  'aria-label': ariaLabel,
}: {
  ids: readonly string[]
  values: readonly Vec3[]
  label: () => string
  read: (entity: Entity) => Vec3 | undefined
  write: (entity: Entity, value: Vec3) => EntityPatch | null
  step?: number
  scrubStep?: number
  precision?: number
  unit?: string
  disabled?: boolean
  'aria-label': string
}) {
  const value = values[values.length - 1] ?? ([0, 0, 0] as Vec3)
  const mixed = [0, 1, 2].map((axis) => values.some((v) => v[axis] !== value[axis])) as [boolean, boolean, boolean]
  const anyMixed = mixed.some(Boolean)
  const base = useRef<readonly number[]>(value)
  const shown = useRef<readonly number[]>(value)
  shown.current = value
  const latest = useRef({ label, read, write })
  latest.current = { label, read, write }
  const mixedRef = useRef(mixed)
  mixedRef.current = mixed
  // Axis whose input has focus: a value typed into a mixed axis applies to every entity.
  const focusedAxis = useRef<0 | 1 | 2 | null>(null)
  const gesture = useMemo(
    () =>
      makeGesture<readonly number[]>({
        ids,
        label: () => latest.current.label(),
        apply: (doc, next) =>
          applyToEntities(doc, ids, (e) => {
            const current = latest.current.read(e)
            if (!current) return null
            const merged = mergeAxes(current, next, base.current)
            return merged ? latest.current.write(e, merged) : null
          }),
      }),
    [ids],
  )
  return (
    <div
      className="flex min-w-0 flex-1"
      onFocusCapture={(event) => {
        const match = / ([XYZ])$/.exec((event.target as HTMLElement).getAttribute('aria-label') ?? '')
        focusedAxis.current = match ? ('XYZ'.indexOf(match[1]!) as 0 | 1 | 2) : null
      }}
    >
    <VectorField
      value={value}
      mixed={anyMixed ? mixed : false}
      step={step}
      scrubStep={scrubStep}
      precision={precision}
      unit={unit}
      disabled={disabled}
      aria-label={ariaLabel}
      onScrubStart={() => {
        base.current = shown.current
        gesture.begin()
      }}
      onChange={(next: Vec3Tuple) => gesture.live(next)}
      onScrubEnd={(next: Vec3Tuple) => gesture.end(next)}
      onCommit={(next: Vec3Tuple) => {
        const axis = focusedAxis.current
        base.current = shown.current.map((v, i) => (i === axis && mixedRef.current[i] ? Number.NaN : v))
        gesture.commit(next)
      }}
    />
    </div>
  )
}

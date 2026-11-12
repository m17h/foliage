/**
 * Inspector controls bound to entities: each takes the per-entity values of
 * one property, shows the primary's value (or "mixed"), and writes through
 * the scene store with proper undo grouping.
 */
import { useMemo, useRef } from 'react'
import type { Entity } from '@shared/scene'
import type { EntityPatch } from '@shared/scene-ops'
import { Checkbox, ColorField, NumberField, Select, Slider } from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { applyToEntities, makeGesture } from './edit'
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

function useBoundGesture<V>(ids: readonly string[], label: () => string, apply: Apply<V>): Gesture<V> {
  const latest = useRef({ label, apply })
  latest.current = { label, apply }
  return useMemo(
    () =>
      makeGesture<V>({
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
  )
}

export function BoundColor({ ids, values, label, apply, disabled, 'aria-label': ariaLabel }: BoundProps<string>) {
  const { value, mixed } = primaryAndMixed(values, '#000000')
  const gesture = useBoundGesture(ids, label, apply)
  return (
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
    <Select<T>
      value={value}
      mixed={mixed}
      options={options}
      disabled={disabled}
      className="flex-1"
      aria-label={ariaLabel}
      onValueChange={(next) => gesture.commit(next)}
    />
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
    <Checkbox
      checked={mixed ? 'indeterminate' : value}
      label={text}
      disabled={disabled}
      aria-label={text ? undefined : ariaLabel}
      onCheckedChange={(next) => gesture.commit(mixed ? true : next)}
    />
  )
}

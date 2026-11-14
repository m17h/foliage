/**
 * Per-object surface settings in the Shape and Model sections (the
 * `surface` component): sitting in the ground, and a model's materials by
 * part. All edits are one undo step each; the component goes away when
 * nothing is set.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { isEmptySurface, SurfaceGroundSchema, type SurfaceComponent } from '@shared/surface/component'
import type { Entity } from '@shared/scene'
import { Field, Slider } from '@/components/ui'
import { BoundCheckbox, type Apply } from '@/panels/inspector/bound-fields'
import { commitEntities, describeEntities, makeGesture, useEntitySlice, applyToEntities } from '@/panels/inspector/edit'
import { MaterialField } from '@/panels/inspector/MaterialField'
import { SurfaceSystem } from '@runtime/render/surfaces/system'

function withSurface(entity: Entity, change: (s: SurfaceComponent) => SurfaceComponent) {
  const current = (entity.components.surface as SurfaceComponent | undefined) ?? {}
  const next = change({ ...current })
  if (JSON.stringify(next) === JSON.stringify(current)) return null
  return { components: { surface: isEmptySurface(next) ? null : next } }
}

const setGround: Apply<boolean> = (entity, on) =>
  withSurface(entity, (s) => {
    if (on) s.ground = s.ground ?? SurfaceGroundSchema.parse({})
    else delete s.ground
    return s
  })

const setDecals: Apply<boolean> = (entity, on) =>
  withSurface(entity, (s) => {
    if (on) s.decals = true
    else delete s.decals
    return s
  })

/** "Sits in the ground": blend into the terrain where it meets it, and shade where it touches. */
export function GroundFields({ ids }: { ids: readonly string[] }) {
  const grounds = useEntitySlice(ids, (e) => (e.components.surface as SurfaceComponent | undefined)?.ground)
  const label = () => `Edit ${describeEntities(ids)} ground`
  const decals = useEntitySlice(ids, (e) => !!(e.components.surface as SurfaceComponent | undefined)?.decals)
  const primary = grounds[grounds.length - 1]
  const gesture = (field: 'blend' | 'darken') =>
    makeGesture<number>({
      label,
      apply: (doc, value) => applyToEntities(doc, ids, (e) => withSurface(e, (s) => (s.ground ? { ...s, ground: { ...s.ground, [field]: value } } : s))),
    })
  const [blend] = useState(() => gesture('blend'))
  const [darken] = useState(() => gesture('darken'))
  return (
    <>
      <Field label="Ground" hint="Takes the terrain's colors where it meets it (no hard line at the base of rocks and walls) and shades where it touches">
        <BoundCheckbox ids={ids} values={grounds.map((g) => !!g)} label={label} apply={setGround} text="Sits in the ground" aria-label="Sits in the ground" />
      </Field>
      {primary ? (
        <>
          <Field label="Blend" hint="Meters above the ground over which it takes the ground's colors">
            <Slider value={primary.blend} min={0} max={3} step={0.05} withInput unit=" m" className="flex-1" aria-label="Ground blend" onChangeStart={blend.begin} onChange={blend.live} onChangeEnd={blend.end} onCommit={blend.commit} />
          </Field>
          <Field label="Contact shade" hint="Darkens where it touches the ground">
            <Slider value={primary.darken} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Contact shade" onChangeStart={darken.begin} onChange={darken.live} onChangeEnd={darken.end} onCommit={darken.commit} />
          </Field>
        </>
      ) : null}
      <Field label="Decals" hint="Things that move take no decals, so a puddle or path does not paint whoever walks over it. Turn on for a moving object that should show them.">
        <BoundCheckbox ids={ids} values={decals} label={() => `Edit ${describeEntities(ids)} decals`} apply={setDecals} text="Shows decals while moving" aria-label="Shows decals while moving" />
      </Field>
    </>
  )
}

function useSlots(id: string): string[] {
  const system = SurfaceSystem.editor
  const subscribe = (cb: () => void) => system?.onSlots(cb) ?? (() => {})
  const key = useSyncExternalStore(subscribe, () => (system?.slots(id) ?? []).join('\n'))
  return key ? key.split('\n') : []
}

/** A model's materials by part: each can take a Foliage material ("As in the file" keeps its own). */
export function ModelMaterials({ id }: { id: string }) {
  const slots = useSlots(id)
  const [overrides] = useEntitySlice([id], (e) => (e.components.surface as SurfaceComponent | undefined)?.materials)
  const [all, setAll] = useState(false)
  useEffect(() => setAll(false), [id])
  if (!slots.length) return null
  const set = (slot: string, ref: string | undefined) =>
    commitEntities(`${ref ? 'Use' : 'Remove'} material on ${slot === '*' ? 'every part' : slot}`, [id], (e) =>
      withSurface(e, (s) => {
        const materials = { ...(s.materials ?? {}) }
        if (ref) materials[slot] = ref
        else delete materials[slot]
        if (Object.keys(materials).length) s.materials = materials
        else delete s.materials
        return s
      }),
    )
  const shown = all || slots.length <= 4 ? slots : slots.slice(0, 3)
  return (
    <>
      <Field label="Materials" hint="Give the whole model, or one of its parts, a material">
        <MaterialField value={overrides?.['*']} mixed={false} color="#808080" noneLabel="As in the file" onChange={(ref) => set('*', ref)} />
      </Field>
      {shown.map((slot) => (
        <Field key={slot} label={slot} hint={`The model's "${slot}" part`}>
          <MaterialField value={overrides?.[slot]} mixed={false} color="#808080" noneLabel={overrides?.['*'] ? 'Same as the model' : 'As in the file'} onChange={(ref) => set(slot, ref)} />
        </Field>
      ))}
      {shown.length < slots.length ? (
        <button type="button" onClick={() => setAll(true)} className="self-start pl-[var(--field-label-width,80px)] text-xs text-fg-subtle hover:text-fg">
          {slots.length - shown.length} more parts…
        </button>
      ) : null}
    </>
  )
}

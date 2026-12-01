/**
 * The inspector section of a joint (shared/joint): what kind it is and what
 * it holds to first, then what matters for that kind (how far a hinge
 * turns, its motor and spring; a rope's length), and under More the exact
 * points, axis and collisions. The points are dragged in the view
 * (viewport/engine/joint-handles.ts). A joint to an object that is not in
 * the scene, or on an object without a body, says so here with the fix.
 */
import { memo, useMemo } from 'react'
import { Ellipsis, Link2, RotateCcw, Trash, Zap } from 'lucide-react'
import { AXIS_KINDS, JOINT_KINDS, JOINT_KIND_INFO, jointOf, jointSettings, type JointComponent, type JointKind, type JointSettings } from '@shared/joint/format'
import type { Entity, Vec3 } from '@shared/scene'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, FieldRow, IconButton, More, Section, Select } from '@/components/ui'
import { BoundCheckbox, BoundNumber, BoundVector, type Apply } from '@/panels/inspector/bound-fields'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { CustomSection } from '@/panels/inspector/CustomSection'
import { EntityPicker } from '@/panels/inspector/EntityPicker'
import { HelpButton } from '@/learn/HelpButton'
import { sceneStore, useSceneStore } from '@/store/scene'
import { addPhysics, jointPatch, missingPhysics } from './actions'
import { jointPlaceInDoc } from './geometry'

type Change = Partial<Record<keyof JointComponent, unknown>>

/** Applies a change worked out per object from its own joint (null: nothing to change). */
const per = (change: (joint: JointComponent, entity: Entity) => Change | null): ((entity: Entity) => ReturnType<typeof jointPatch>) => (entity) => {
  const joint = jointOf(entity.components as Record<string, unknown>)
  const c = joint ? change(joint, entity) : null
  return c ? jointPatch(entity, c) : null
}
const field = <V,>(key: keyof JointComponent, map: (v: V) => unknown = (v) => v): Apply<V> => (entity, value) => per(() => ({ [key]: map(value) }))(entity)

/** Sensible starting values when a setting is switched on. */
const START = {
  limits: { hinge: [-90, 90], slider: [-1, 1] } as Record<string, [number, number]>,
  motor: { hinge: 90, slider: 1 } as Record<string, number>,
}

const KIND_OPTIONS = JOINT_KINDS.map((kind) => ({ value: kind, label: JOINT_KIND_INFO[kind].label }))

export const JointSection = memo(function JointSection({ ids }: { ids: readonly string[] }) {
  // The stored value keeps its identity while unchanged; it is read as a joint here.
  const raw = useEntitySlice(ids, (e) => (e.components as Record<string, unknown>).joint)
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const joints = useMemo(() => raw.map((value) => jointOf({ joint: value })).filter((j): j is JointComponent => !!j), [raw])
  const settings = useMemo(() => joints.map((j) => jointSettings(j, flat ? '2d' : '3d')), [joints, flat])
  const id = ids[ids.length - 1]!
  const primary = settings[settings.length - 1]
  // The primary's place in the scene: whether its target exists, and a rope's length as placed.
  // Worked out from the doc outside the store selector: it is a new object each time, which as a
  // selector result would make the store re-render forever (React error 185).
  const doc = useSceneStore((s) => s.doc)
  const place = useMemo(() => (doc && primary ? jointPlaceInDoc(doc, id) : null), [doc, primary, id])
  const needsBody = useSceneStore((s) => ids.filter((i) => { const e = s.doc?.entities.find((x) => x.id === i); return !!e && !e.components.body }).length)
  // Old projects may keep their own data under "joint": shown as any other custom data.
  if (!primary) return <CustomSection componentKey="joint" ids={ids} />
  const label = () => `Edit ${describeEntities(ids)} joint`
  const kind = primary.kind
  const sameKind = settings.every((s) => s.kind === kind)
  const values = <T,>(pick: (s: JointSettings) => T) => settings.map(pick)
  const remove = () => commitEntities(() => `Remove joint from ${describeEntities(ids)}`, ids, (e) => jointPatch(e, null))
  const setKind = (next: JointKind) =>
    commitEntities(() => `Make ${describeEntities(ids)} joint a ${JOINT_KIND_INFO[next].label.toLowerCase()}`, ids, per((j, e) => {
      if (j.kind === next) return null
      const change: Change = { kind: next, ...(AXIS_KINDS.includes(next) ? {} : { limits: undefined, motorSpeed: undefined, motorStrength: undefined, rest: undefined }), ...(next === 'rope' || next === 'spring' ? {} : { length: undefined }) }
      // A rope or spring to the world needs a point to hang from: 2 m above it to start, dragged in the view.
      if ((next === 'rope' || next === 'spring') && !j.to && !j.targetAnchor) {
        const doc = sceneStore.getState().doc
        const place = doc ? jointPlaceInDoc(doc, e.id) : null
        if (place) change.targetAnchor = [round(place.anchor.x), round(place.anchor.y + 2), flat ? 0 : round(place.anchor.z)]
      }
      return change
    }))
  const setTarget = (to: string | null) => commitEntities(() => (to ? `Connect ${describeEntities(ids)}` : `Hold ${describeEntities(ids)} to the world`), ids, per((_j, e) => (e.id === to ? null : { to: to ?? undefined, targetAnchor: undefined })))
  const unit = kind === 'hinge' ? '°' : 'm'
  const speedUnit = kind === 'hinge' ? '°/s' : 'm/s'
  const axisKind = sameKind && AXIS_KINDS.includes(kind)
  const lengthKind = sameKind && (kind === 'rope' || kind === 'spring')
  return (
    <Section
      title={<span title={JOINT_KIND_INFO[kind].hint}>Joint</span>}
      icon={Link2}
      storageKey="inspector.joint"
      help={<HelpButton topic="physics.joint" />}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Joint options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove joint
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Field label="Kind" hint={JOINT_KIND_INFO[kind].hint}>
        <Select<JointKind> value={sameKind ? kind : undefined} mixed={!sameKind} options={KIND_OPTIONS} className="flex-1" aria-label="Joint kind" onValueChange={setKind} />
      </Field>
      <Field label="Holds to" hint="What it is connected to. The world: a fixed point where it is.">
        <EntityPicker aria-label="Holds to" value={primary.to} mixed={new Set(settings.map((s) => s.to)).size > 1} self={id} noneLabel="The world" onChange={setTarget} />
      </Field>
      {place?.missing ? <SectionNote tone="warning">No object “{primary.to}” is in this scene, so it is not connected. Pick what it holds to, or the world.</SectionNote> : null}
      {needsBody ? (
        <SectionNote tone="warning">
          It needs physics to move on its joint.{' '}
          <Button size="sm" variant="ghost" icon={Zap} onClick={() => addPhysics(ids.filter((i) => { const e = sceneStore.getState().doc?.entities.find((x) => x.id === i); return !!e && missingPhysics(e).length > 0 }))}>
            Add physics
          </Button>
        </SectionNote>
      ) : null}

      {axisKind ? (
        <>
          <Field label="Limits" hint={kind === 'hinge' ? 'How far it turns each way from where it starts (degrees).' : 'How far it slides each way from where it starts (meters).'}>
            <BoundCheckbox ids={ids} values={values((s) => !!s.limits)} label={label} apply={field<boolean>('limits', (on) => (on ? (START.limits[kind] ?? [-1, 1]) : undefined))} text={kind === 'hinge' ? 'Only turns so far' : 'Only slides so far'} aria-label="Limits" />
          </Field>
          {primary.limits ? (
            <Field label="From, to">
            <FieldRow>
              <BoundNumber ids={ids} values={values((s) => s.limits?.[0] ?? 0)} label={label} apply={per2('min')} step={kind === 'hinge' ? 5 : 0.1} unit={unit} aria-label="Limit from" min={kind === 'hinge' ? -180 : undefined} max={kind === 'hinge' ? 180 : undefined} />
              <BoundNumber ids={ids} values={values((s) => s.limits?.[1] ?? 0)} label={label} apply={per2('max')} step={kind === 'hinge' ? 5 : 0.1} unit={unit} aria-label="Limit to" min={kind === 'hinge' ? -180 : undefined} max={kind === 'hinge' ? 180 : undefined} />
            </FieldRow>
            </Field>
          ) : null}
          <Field label="Motor" hint={kind === 'hinge' ? 'Turns it by itself at a speed, as hard as its strength allows.' : 'Slides it by itself at a speed, as hard as its strength allows.'}>
            <BoundCheckbox ids={ids} values={values((s) => s.motorStrength > 0)} label={label} apply={(e, on) => per((j) => (on ? { motorStrength: j.motorStrength && j.motorStrength > 0 ? j.motorStrength : 100, motorSpeed: j.motorSpeed ?? START.motor[kind] } : { motorStrength: undefined }))(e)} text={kind === 'hinge' ? 'Turns by itself' : 'Slides by itself'} aria-label="Motor" />
          </Field>
          {primary.motorStrength > 0 ? (
            <>
              <Field label="Speed">
                <BoundNumber ids={ids} values={values((s) => s.motorSpeed)} label={label} apply={field<number>('motorSpeed')} step={kind === 'hinge' ? 10 : 0.1} unit={speedUnit} aria-label="Motor speed" />
              </Field>
              <Field label="Strength" hint="How hard the motor pushes to keep its speed (a heavier door needs more).">
                <BoundNumber ids={ids} values={values((s) => s.motorStrength)} label={label} apply={field<number>('motorStrength', (v) => Math.max(0.001, v))} step={10} min={0.001} aria-label="Motor strength" />
              </Field>
            </>
          ) : null}
          <Field label="Spring back" hint="How strongly it is pulled back to where it started (0: not at all). A saloon door, a springy lever.">
            <BoundNumber ids={ids} values={values((s) => s.spring)} label={label} apply={field<number>('spring', (v) => (v > 0 ? v : undefined))} step={5} min={0} aria-label="Spring back" />
          </Field>
        </>
      ) : null}

      {lengthKind ? (
        <Field label="Length" hint={kind === 'rope' ? 'The longest it gets (meters); closer, it hangs slack.' : 'Its relaxed length (meters).'}>
          <BoundNumber ids={ids} values={settings.map((s, i) => s.length ?? (i === settings.length - 1 && place ? round(place.startLength) : 0))} label={label} apply={field<number>('length', (v) => Math.max(0.01, v))} step={0.1} min={0.01} unit="m" aria-label="Length" />
        </Field>
      ) : null}
      {sameKind && kind === 'spring' ? (
        <Field label="Stiffness" hint="How hard the spring pulls back to its length.">
          <BoundNumber ids={ids} values={values((s) => s.spring)} label={label} apply={field<number>('spring', (v) => Math.max(0, v))} step={5} min={0} aria-label="Stiffness" />
        </Field>
      ) : null}

      <SectionNote>Drag its points in the view: where it holds this object, and where it holds on to.</SectionNote>
      <More id="inspector.joint" changed={settings.some((s) => !!s.targetAnchor || s.collide || s.anchor.some((v) => v !== 0))}>
        <Field label="Point" hint="Where the joint is on this object, in its own space.">
          <BoundVector ids={ids} values={values((s) => s.anchor as Vec3)} label={label} read={(e) => (jointOf(e.components as Record<string, unknown>)?.anchor as Vec3 | undefined) ?? [0, 0, 0]} write={(e, v) => per(() => ({ anchor: flat ? [v[0], v[1], 0] : v }))(e)} step={0.05} aria-label="Joint point" />
        </Field>
        <Field
          label="Holds at"
          hint={primary.to ? 'Where it holds on to the other object, in that object’s own space.' : 'The world point it holds to.'}
          accessory={primary.targetAnchor ? <IconButton label="Where they meet at the start" icon={RotateCcw} size="sm" onClick={() => commitEntities(label, ids, per(() => ({ targetAnchor: undefined })))} /> : null}
        >
          {primary.targetAnchor ? (
            <BoundVector ids={ids} values={values((s) => (s.targetAnchor ?? [0, 0, 0]) as Vec3)} label={label} read={(e) => (jointOf(e.components as Record<string, unknown>)?.targetAnchor as Vec3 | undefined) ?? [0, 0, 0]} write={(e, v) => per(() => ({ targetAnchor: flat ? [v[0], v[1], 0] : v }))(e)} step={0.05} aria-label="Holds at" />
          ) : (
            <span className="min-w-0 flex-1 truncate text-sm text-fg-subtle">{(kind === 'rope' || kind === 'spring') && primary.to ? 'Its center' : 'Where they meet at the start'}</span>
          )}
        </Field>
        {axisKind && !(flat && kind === 'hinge') ? (
          <Field label="Axis" hint={kind === 'hinge' ? 'The line it turns around, in this object’s own space.' : 'The way it slides, in this object’s own space.'}>
            <BoundVector ids={ids} values={values((s) => s.axis as Vec3)} label={label} read={(e) => jointSettings(jointOf(e.components as Record<string, unknown>)!, flat ? '2d' : '3d').axis as Vec3} write={(e, v) => per(() => ({ axis: flat ? [v[0], v[1], 0] : v }))(e)} step={0.1} aria-label="Axis" />
          </Field>
        ) : null}
        {axisKind && primary.spring > 0 ? (
          <Field label={kind === 'hinge' ? 'Rest angle' : 'Rest position'} hint="Where the spring pulls it to, from where it started.">
            <BoundNumber ids={ids} values={values((s) => s.rest)} label={label} apply={field<number>('rest', (v) => (v === 0 ? undefined : v))} step={kind === 'hinge' ? 5 : 0.1} unit={unit} aria-label="Rest" />
          </Field>
        ) : null}
        {(axisKind && primary.spring > 0) || (sameKind && kind === 'spring') ? (
          <Field label="Damping" hint="Calms the spring's bounce.">
            <BoundNumber ids={ids} values={values((s) => round(s.damping))} label={label} apply={field<number>('damping', (v) => Math.max(0, v))} step={0.5} min={0} aria-label="Damping" />
          </Field>
        ) : null}
        <Field label="Collide" hint="Off: the two connected objects pass through each other (calmer chains and hinges).">
          <BoundCheckbox ids={ids} values={values((s) => s.collide)} label={label} apply={field<boolean>('collide', (on) => (on ? true : undefined))} text="With what it holds to" aria-label="Collide with what it holds to" />
        </Field>
      </More>
    </Section>
  )
})

const round = (v: number) => Math.round(v * 100) / 100

/** Sets one end of a joint's limits, keeping min <= max. */
function per2(end: 'min' | 'max'): Apply<number> {
  return (entity, value) =>
    per((j) => {
      const limits = (j.limits as [number, number] | undefined) ?? [0, 0]
      const next: [number, number] = end === 'min' ? [value, Math.max(value, limits[1])] : [Math.min(value, limits[0]), value]
      return { limits: next }
    })(entity)
}

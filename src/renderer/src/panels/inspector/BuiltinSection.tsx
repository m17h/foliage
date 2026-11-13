/**
 * Sections for the built-in components (mesh, light, camera, physics body,
 * collider). Fields mirror the zod schemas in `@shared/scene`: ranges come
 * from the schemas, every edit is clamped and re-validated before it is
 * written. Physics wording is for people who have never used an engine:
 * "Moves with physics" rather than "dynamic".
 */
import { memo } from 'react'
import type { ReactNode } from 'react'
import { Box, BoxSelect, Ellipsis, Lightbulb, Plus, RotateCcw, Trash, TriangleAlert, Video, Weight } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { z } from 'zod'
import {
  BodyComponentSchema,
  CAMERA_PROJECTIONS,
  COLLIDER_SHAPES,
  CameraComponentSchema,
  ColliderComponentSchema,
  LIGHT_KINDS,
  LightComponentSchema,
  MESH_SHAPES,
  MeshComponentSchema,
} from '@shared/scene'
import type {
  BodyComponent,
  BuiltinComponentKey,
  CameraComponent,
  ColliderComponent,
  Components,
  Entity,
  LightComponent,
  MeshComponent,
  Vec3,
} from '@shared/scene'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  FieldRow,
  IconButton,
  Section,
} from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { cn } from '@/lib/cn'
import { LIGHT_ICONS, MESH_ICONS } from '../hierarchy/entity-kind'
import { BoundCheckbox, BoundColor, BoundNumber, BoundSelect, BoundSlider, BoundVector } from './bound-fields'
import type { Apply } from './bound-fields'
import { clampNumber, commitEntities, describeEntities, useEntitySlice } from './edit'

// --- schema helpers ------------------------------------------------------------

type NumberSchema = z.ZodDefault<z.ZodNumber>

/** Inclusive range of a defaulted number schema. Exclusive bounds (`positive()`) use `epsilon`. */
function rangeOf(schema: NumberSchema, epsilon = 0.001): { min?: number; max?: number } {
  const inner = schema.unwrap()
  const min = inner.minValue
  const max = inner.maxValue
  const exclusiveMin = inner.safeParse(min ?? 0).success === false && min !== null
  return {
    min: min === null || !Number.isFinite(min) ? undefined : exclusiveMin ? min + epsilon : min,
    max: max === null || !Number.isFinite(max) ? undefined : max,
  }
}

const MESH = MeshComponentSchema.shape
const LIGHT = LightComponentSchema.shape
const CAMERA = CameraComponentSchema.shape
const BODY = BodyComponentSchema.shape
const COLLIDER = ColliderComponentSchema.shape

const RANGE = {
  metalness: rangeOf(MESH.metalness),
  roughness: rangeOf(MESH.roughness),
  intensity: rangeOf(LIGHT.intensity),
  range: rangeOf(LIGHT.range),
  angle: rangeOf(LIGHT.angle),
  fov: rangeOf(CAMERA.fov),
  orthoSize: rangeOf(CAMERA.orthoSize),
  near: rangeOf(CAMERA.near),
  far: rangeOf(CAMERA.far),
  mass: rangeOf(BODY.mass),
  gravityScale: rangeOf(BODY.gravityScale),
  linearDamping: rangeOf(BODY.linearDamping),
  angularDamping: rangeOf(BODY.angularDamping),
  friction: rangeOf(COLLIDER.friction),
  bounciness: rangeOf(COLLIDER.bounciness),
}

/** Collider sizes have no schema bound, but a zero or negative size is never what anyone means. */
const MIN_COLLIDER_SIZE = 0.001

const SCHEMAS = {
  mesh: MeshComponentSchema,
  light: LightComponentSchema,
  camera: CameraComponentSchema,
  body: BodyComponentSchema,
  collider: ColliderComponentSchema,
} as const

export const BUILTIN_META: Record<
  BuiltinComponentKey,
  { title: string; noun: string; icon: LucideIcon; group: 'Looks' | 'Physics'; description: string }
> = {
  mesh: { title: 'Mesh', noun: 'mesh', icon: Box, group: 'Looks', description: 'A visible 3D shape' },
  light: { title: 'Light', noun: 'light', icon: Lightbulb, group: 'Looks', description: 'Lights up the scene' },
  camera: { title: 'Camera', noun: 'camera', icon: Video, group: 'Looks', description: 'What the player sees through' },
  body: { title: 'Physics Body', noun: 'physics body', icon: Weight, group: 'Physics', description: 'Falls, collides and can be pushed' },
  collider: { title: 'Collider', noun: 'collider', icon: BoxSelect, group: 'Physics', description: 'The shape other things bump into' },
}

export function builtinDefaults(key: BuiltinComponentKey): Components[BuiltinComponentKey] {
  return SCHEMAS[key].parse({})
}

/** Clamps numbers to the schema and fixes cross-field rules; null if the result is still invalid. */
function sanitize(key: BuiltinComponentKey, value: Record<string, unknown>): Record<string, unknown> | null {
  const out = { ...value }
  for (const [field, range] of Object.entries(RANGE)) {
    if (typeof out[field] === 'number') out[field] = clampNumber(out[field], range.min, range.max)
  }
  if (key === 'camera' && typeof out.near === 'number' && typeof out.far === 'number' && out.near >= out.far) {
    return null
  }
  const parsed = SCHEMAS[key].safeParse(out)
  return parsed.success ? out : null
}

function setField<K extends BuiltinComponentKey, F extends string, V>(key: K, field: F): Apply<V> {
  return (entity: Entity, value: V) => {
    const current = entity.components[key] as Record<string, unknown> | undefined
    if (!current || current[field] === value) return null
    const next = sanitize(key, { ...current, [field]: value })
    if (!next || next[field] === current[field]) return null
    return { components: { [key]: next } }
  }
}

// --- options -------------------------------------------------------------------

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const SHAPE_OPTIONS: SelectOptionEntry<MeshComponent['shape']>[] = MESH_SHAPES.map((shape) => ({
  value: shape,
  label: shape === 'box' ? 'Box' : cap(shape),
  icon: MESH_ICONS[shape],
}))

const LIGHT_OPTIONS: SelectOptionEntry<LightComponent['kind']>[] = LIGHT_KINDS.map((kind) => ({
  value: kind,
  label: cap(kind),
  icon: LIGHT_ICONS[kind],
}))

const PROJECTION_OPTIONS: SelectOptionEntry<CameraComponent['projection']>[] = CAMERA_PROJECTIONS.map((p) => ({
  value: p,
  label: cap(p),
}))

// --- section shell -----------------------------------------------------------------

function ComponentSectionShell({
  componentKey,
  ids,
  children,
  onReset,
}: {
  componentKey: BuiltinComponentKey
  ids: readonly string[]
  children: ReactNode
  onReset: () => void
}) {
  const meta = BUILTIN_META[componentKey]
  const remove = () =>
    commitEntities(
      () => `Remove ${meta.noun} from ${describeEntities(ids)}`,
      ids,
      (e) => (e.components[componentKey] ? { components: { [componentKey]: null } } : null),
    )
  return (
    <Section
      title={meta.title}
      icon={meta.icon}
      storageKey={`inspector.${componentKey}`}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={`${meta.title} options`} icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={RotateCcw} onSelect={onReset}>
              Reset to defaults
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove component
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {children}
    </Section>
  )
}

/** Resets to schema defaults but keeps the variant (shape / kind / projection), which is what users expect. */
function resetComponent<K extends BuiltinComponentKey>(key: K, ids: readonly string[], keep: string) {
  commitEntities(
    () => `Reset ${describeEntities(ids)} ${BUILTIN_META[key].noun}`,
    ids,
    (e) => {
      const current = e.components[key] as Record<string, unknown> | undefined
      if (!current) return null
      return { components: { [key]: { ...builtinDefaults(key), [keep]: current[keep] } } }
    },
  )
}

const labelFor = (ids: readonly string[], noun: string) => () => `Edit ${describeEntities(ids)} ${noun}`

// --- mesh ----------------------------------------------------------------------------

const MeshSection = memo(function MeshSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.mesh).filter((c): c is MeshComponent => !!c)
  const label = labelFor(ids, 'mesh')
  const pick = <F extends keyof MeshComponent>(f: F) => comps.map((c) => c[f])
  return (
    <ComponentSectionShell componentKey="mesh" ids={ids} onReset={() => resetComponent('mesh', ids, 'shape')}>
      <Field label="Shape">
        <BoundSelect ids={ids} values={pick('shape')} label={label} apply={setField('mesh', 'shape')} options={SHAPE_OPTIONS} aria-label="Shape" />
      </Field>
      <Field label="Color">
        <BoundColor ids={ids} values={pick('color')} label={label} apply={setField('mesh', 'color')} aria-label="Mesh color" />
      </Field>
      <Field label="Metalness">
        <BoundSlider ids={ids} values={pick('metalness')} label={label} apply={setField('mesh', 'metalness')} {...RANGE.metalness} aria-label="Metalness" />
      </Field>
      <Field label="Roughness">
        <BoundSlider ids={ids} values={pick('roughness')} label={label} apply={setField('mesh', 'roughness')} {...RANGE.roughness} aria-label="Roughness" />
      </Field>
      <Field label="Shadows">
        <div className="flex flex-1 items-center gap-4">
          <BoundCheckbox ids={ids} values={pick('castShadow')} label={label} apply={setField('mesh', 'castShadow')} text="Cast" aria-label="Cast shadows" />
          <BoundCheckbox ids={ids} values={pick('receiveShadow')} label={label} apply={setField('mesh', 'receiveShadow')} text="Receive" aria-label="Receive shadows" />
        </div>
      </Field>
    </ComponentSectionShell>
  )
})

// --- light ---------------------------------------------------------------------------

const LightSection = memo(function LightSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.light).filter((c): c is LightComponent => !!c)
  const label = labelFor(ids, 'light')
  const pick = <F extends keyof LightComponent>(f: F) => comps.map((c) => c[f])
  const has = (...kinds: LightComponent['kind'][]) => comps.some((c) => kinds.includes(c.kind))
  return (
    <ComponentSectionShell componentKey="light" ids={ids} onReset={() => resetComponent('light', ids, 'kind')}>
      <Field label="Type">
        <BoundSelect ids={ids} values={pick('kind')} label={label} apply={setField('light', 'kind')} options={LIGHT_OPTIONS} aria-label="Light type" />
      </Field>
      <Field label="Color">
        <BoundColor ids={ids} values={pick('color')} label={label} apply={setField('light', 'color')} aria-label="Light color" />
      </Field>
      <Field label="Intensity">
        <BoundNumber ids={ids} values={pick('intensity')} label={label} apply={setField('light', 'intensity')} {...RANGE.intensity} step={0.1} scrubStep={0.02} aria-label="Intensity" />
      </Field>
      {has('point', 'spot') ? (
        <Field label="Range" hint="Distance at which the light fades out">
          <BoundNumber ids={ids} values={pick('range')} label={label} apply={setField('light', 'range')} {...RANGE.range} step={0.5} scrubStep={0.05} unit=" m" aria-label="Range" />
        </Field>
      ) : null}
      {has('spot') ? (
        <Field label="Angle" hint="Cone angle">
          <BoundNumber ids={ids} values={pick('angle')} label={label} apply={setField('light', 'angle')} {...RANGE.angle} step={1} scrubStep={0.5} precision={1} unit="°" aria-label="Cone angle" />
        </Field>
      ) : null}
      {has('directional', 'point', 'spot') ? (
        <Field label="Shadows">
          <BoundCheckbox ids={ids} values={pick('castShadow')} label={label} apply={setField('light', 'castShadow')} text="Cast" aria-label="Cast shadows" />
        </Field>
      ) : null}
    </ComponentSectionShell>
  )
})

// --- camera --------------------------------------------------------------------------

const CameraSection = memo(function CameraSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.camera).filter((c): c is CameraComponent => !!c)
  const label = labelFor(ids, 'camera')
  const pick = <F extends keyof CameraComponent>(f: F) => comps.map((c) => c[f])
  const has = (p: CameraComponent['projection']) => comps.some((c) => c.projection === p)
  const minFar = Math.max(...comps.map((c) => c.near))
  const maxNear = Math.min(...comps.map((c) => c.far))
  return (
    <ComponentSectionShell componentKey="camera" ids={ids} onReset={() => resetComponent('camera', ids, 'projection')}>
      <Field label="Projection">
        <BoundSelect ids={ids} values={pick('projection')} label={label} apply={setField('camera', 'projection')} options={PROJECTION_OPTIONS} aria-label="Projection" />
      </Field>
      {has('perspective') ? (
        <Field label="FOV" hint="Vertical field of view">
          <BoundNumber ids={ids} values={pick('fov')} label={label} apply={setField('camera', 'fov')} {...RANGE.fov} step={1} scrubStep={0.25} precision={1} unit="°" aria-label="Field of view" />
        </Field>
      ) : null}
      {has('orthographic') ? (
        <Field label="Size" hint="Half of the vertical view height in world units">
          <BoundNumber ids={ids} values={pick('orthoSize')} label={label} apply={setField('camera', 'orthoSize')} {...RANGE.orthoSize} step={0.5} scrubStep={0.02} unit=" m" aria-label="Orthographic size" />
        </Field>
      ) : null}
      <Field label="Clip planes" hint="Near and far clipping distances">
        <FieldRow>
          <BoundNumber
            ids={ids}
            values={pick('near')}
            label={label}
            apply={setField('camera', 'near')}
            min={RANGE.near.min}
            max={Number.isFinite(maxNear) ? maxNear * 0.999 : undefined}
            step={0.01}
            scrubStep={0.005}
            prefix="N"
            aria-label="Near clip plane"
          />
          <BoundNumber
            ids={ids}
            values={pick('far')}
            label={label}
            apply={setField('camera', 'far')}
            min={Number.isFinite(minFar) ? minFar * 1.001 : RANGE.far.min}
            step={10}
            scrubStep={1}
            prefix="F"
            aria-label="Far clip plane"
          />
        </FieldRow>
      </Field>
    </ComponentSectionShell>
  )
})

// --- physics body --------------------------------------------------------------------

const BODY_KIND_OPTIONS: SelectOptionEntry<BodyComponent['kind']>[] = [
  { value: 'dynamic', label: 'Moves with physics' },
  { value: 'static', label: 'Never moves' },
  { value: 'kinematic', label: 'Moved by behaviors' },
]

const BODY_KIND_HELP: Record<BodyComponent['kind'], string> = {
  dynamic: 'Falls, bounces and gets pushed around by other things.',
  static: 'Stays where it is. Other things bump into it, like floors and walls.',
  kinematic: 'Your behaviors move it. It pushes physics objects aside but is never pushed back.',
}

/** Muted explanatory line inside a section, aligned with the controls column. */
function SectionNote({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warning' }) {
  return (
    <div className="flex gap-2">
      <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
      <p className={cn('flex min-w-0 flex-1 gap-1.5 pb-0.5 text-xs', tone === 'warning' ? 'text-warning' : 'text-fg-subtle')}>
        {tone === 'warning' ? <TriangleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" /> : null}
        <span className="min-w-0">{children}</span>
      </p>
    </div>
  )
}

function addComponent(key: BuiltinComponentKey, ids: readonly string[]) {
  commitEntities(
    () => `Add ${BUILTIN_META[key].noun} to ${describeEntities(ids)}`,
    ids,
    (e) => (e.components[key] ? null : { components: { [key]: builtinDefaults(key) } }),
  )
}

const BodySection = memo(function BodySection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.body).filter((c): c is BodyComponent => !!c)
  const colliders = useEntitySlice(ids, (e) => e.components.collider !== undefined)
  const label = labelFor(ids, 'physics body')
  const pick = <F extends keyof BodyComponent>(f: F) => comps.map((c) => c[f])
  const kinds = pick('kind')
  const kind = kinds[kinds.length - 1]
  const mixedKind = kinds.some((k) => k !== kind)
  const moves = comps.some((c) => c.kind === 'dynamic')
  const missingCollider = colliders.some((has) => !has)
  return (
    <ComponentSectionShell componentKey="body" ids={ids} onReset={() => resetComponent('body', ids, 'kind')}>
      <Field label="Motion" hint="How this object moves while the game plays">
        <BoundSelect ids={ids} values={kinds} label={label} apply={setField('body', 'kind')} options={BODY_KIND_OPTIONS} aria-label="Motion" />
      </Field>
      {kind && !mixedKind ? <SectionNote>{BODY_KIND_HELP[kind]}</SectionNote> : null}
      {moves ? (
        <>
          <Field label="Mass" hint="How heavy it is. Heavier things push lighter things around.">
            <BoundNumber ids={ids} values={pick('mass')} label={label} apply={setField('body', 'mass')} {...RANGE.mass} step={0.1} scrubStep={0.02} unit=" kg" aria-label="Mass" />
          </Field>
          <Field label="Gravity" hint="How strongly gravity pulls it: 1 is normal, 0 floats, below 0 rises">
            <BoundNumber ids={ids} values={pick('gravityScale')} label={label} apply={setField('body', 'gravityScale')} {...RANGE.gravityScale} step={0.1} scrubStep={0.01} unit="×" aria-label="Gravity strength" />
          </Field>
          <Field label="Air drag" hint="Slows it down over time, like air resistance. 0 never slows down.">
            <BoundNumber ids={ids} values={pick('linearDamping')} label={label} apply={setField('body', 'linearDamping')} {...RANGE.linearDamping} step={0.05} scrubStep={0.005} aria-label="Air drag" />
          </Field>
          <Field label="Spin drag" hint="Slows down spinning over time">
            <BoundNumber ids={ids} values={pick('angularDamping')} label={label} apply={setField('body', 'angularDamping')} {...RANGE.angularDamping} step={0.05} scrubStep={0.005} aria-label="Spin drag" />
          </Field>
          <Field label="Upright" hint="Physics never rotates it, so it can't tip over (useful for characters)">
            <BoundCheckbox ids={ids} values={pick('lockRotation')} label={label} apply={setField('body', 'lockRotation')} text="Never tip over" aria-label="Keep upright" />
          </Field>
        </>
      ) : null}
      {missingCollider ? (
        <div className="flex gap-2 pt-1">
          <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <p className="text-xs text-fg-subtle">
              {ids.length > 1 ? 'Some of these have no collider, so they' : 'It has no collider, so it'} can’t touch anything yet.
            </p>
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => addComponent('collider', ids)}>
              Add collider
            </Button>
          </div>
        </div>
      ) : null}
    </ComponentSectionShell>
  )
})

// --- collider ---------------------------------------------------------------------------

const COLLIDER_SHAPE_LABELS: Record<ColliderComponent['shape'], string> = {
  auto: 'Match the mesh',
  box: 'Box',
  sphere: 'Sphere',
  capsule: 'Capsule',
  cylinder: 'Cylinder',
  mesh: 'Exact mesh shape',
}

const COLLIDER_SHAPE_OPTIONS: SelectOptionEntry<ColliderComponent['shape']>[] = [
  { value: 'auto', label: COLLIDER_SHAPE_LABELS.auto },
  'separator',
  ...COLLIDER_SHAPES.filter((s) => s !== 'auto' && s !== 'mesh').map((shape) => ({
    value: shape,
    label: COLLIDER_SHAPE_LABELS[shape],
    icon: MESH_ICONS[shape as keyof typeof MESH_ICONS],
  })),
  'separator',
  { value: 'mesh', label: COLLIDER_SHAPE_LABELS.mesh },
]

const readSize = (e: Entity) => e.components.collider?.size
const readOffset = (e: Entity) => e.components.collider?.offset

function writeColliderVector(field: 'size' | 'offset') {
  return (entity: Entity, value: Vec3) => {
    const current = entity.components.collider
    if (!current) return null
    const next: Vec3 = field === 'size' ? [Math.max(MIN_COLLIDER_SIZE, value[0]), Math.max(MIN_COLLIDER_SIZE, value[1]), Math.max(MIN_COLLIDER_SIZE, value[2])] : value
    if (next.every((v, i) => v === current[field][i])) return null
    return { components: { collider: { ...current, [field]: next } } }
  }
}

/** Sets the collider's diameter (X and Z) or height (Y) for round shapes. */
function setSizeAxis(axis: 'diameter' | 'height'): Apply<number> {
  return (entity, value) => {
    const current = entity.components.collider
    if (!current || !Number.isFinite(value)) return null
    const v = Math.max(MIN_COLLIDER_SIZE, value)
    const [x, y, z] = current.size
    const size: Vec3 = axis === 'diameter' ? [v, y, v] : [x, v, z]
    if (size.every((n, i) => n === current.size[i])) return null
    return { components: { collider: { ...current, size } } }
  }
}

const ColliderSection = memo(function ColliderSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.collider).filter((c): c is ColliderComponent => !!c)
  const bodyKinds = useEntitySlice(ids, (e) => e.components.body?.kind ?? null)
  const label = labelFor(ids, 'collider')
  const pick = <F extends keyof ColliderComponent>(f: F) => comps.map((c) => c[f])
  const shapes = pick('shape')
  const shape = shapes[shapes.length - 1]
  const sameShape = shapes.every((s) => s === shape)
  const sizes = pick('size')
  const exactOnMoving = comps.some((c, i) => c.shape === 'mesh' && (bodyKinds[i] === 'dynamic' || bodyKinds[i] === 'kinematic'))
  return (
    <ComponentSectionShell componentKey="collider" ids={ids} onReset={() => resetComponent('collider', ids, 'shape')}>
      <Field label="Shape" hint="The shape other things bump into. It doesn't have to match what you see.">
        <BoundSelect ids={ids} values={shapes} label={label} apply={setField('collider', 'shape')} options={COLLIDER_SHAPE_OPTIONS} aria-label="Collider shape" />
      </Field>
      {sameShape && shape === 'auto' ? <SectionNote>Uses the shape of this object’s mesh (a box when it has none).</SectionNote> : null}
      {exactOnMoving ? (
        <SectionNote tone="warning">An exact mesh shape only works on things that never move. Pick a simpler shape for moving objects.</SectionNote>
      ) : null}
      {sameShape && shape === 'box' ? (
        <Field label="Size" hint="Width, height and depth of the box">
          <BoundVector ids={ids} values={sizes} label={label} read={readSize} write={writeColliderVector('size')} step={0.1} scrubStep={0.01} aria-label="Collider size" />
        </Field>
      ) : null}
      {sameShape && (shape === 'sphere' || shape === 'capsule' || shape === 'cylinder') ? (
        <Field label="Diameter" hint="How wide the shape is">
          <BoundNumber ids={ids} values={sizes.map((v) => v[0])} label={label} apply={setSizeAxis('diameter')} min={MIN_COLLIDER_SIZE} step={0.1} scrubStep={0.01} unit=" m" aria-label="Collider diameter" />
        </Field>
      ) : null}
      {sameShape && (shape === 'capsule' || shape === 'cylinder') ? (
        <Field label="Height" hint="How tall the shape is, end to end">
          <BoundNumber ids={ids} values={sizes.map((v) => v[1])} label={label} apply={setSizeAxis('height')} min={MIN_COLLIDER_SIZE} step={0.1} scrubStep={0.01} unit=" m" aria-label="Collider height" />
        </Field>
      ) : null}
      <Field label="Offset" hint="Moves the shape away from the object's center">
        <BoundVector ids={ids} values={pick('offset')} label={label} read={readOffset} write={writeColliderVector('offset')} step={0.1} scrubStep={0.01} aria-label="Collider offset" />
      </Field>
      <Field label="Friction" hint="How much it grips surfaces it slides on. 0 is like ice.">
        <BoundNumber ids={ids} values={pick('friction')} label={label} apply={setField('collider', 'friction')} {...RANGE.friction} step={0.05} scrubStep={0.005} aria-label="Friction" />
      </Field>
      <Field label="Bounciness" hint="0 doesn't bounce at all, 1 bounces back with all its speed">
        <BoundSlider ids={ids} values={pick('bounciness')} label={label} apply={setField('collider', 'bounciness')} {...RANGE.bounciness} aria-label="Bounciness" />
      </Field>
      <Field label="Trigger" hint="Nothing bumps into a trigger; behaviors are told when something enters it (a finish line, a pickup)">
        <BoundCheckbox ids={ids} values={pick('trigger')} label={label} apply={setField('collider', 'trigger')} text="Detect only" aria-label="Trigger zone" />
      </Field>
    </ComponentSectionShell>
  )
})

export function BuiltinSection({ componentKey, ids }: { componentKey: BuiltinComponentKey; ids: readonly string[] }) {
  if (componentKey === 'mesh') return <MeshSection ids={ids} />
  if (componentKey === 'light') return <LightSection ids={ids} />
  if (componentKey === 'body') return <BodySection ids={ids} />
  if (componentKey === 'collider') return <ColliderSection ids={ids} />
  return <CameraSection ids={ids} />
}

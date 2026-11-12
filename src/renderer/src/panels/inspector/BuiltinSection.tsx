/**
 * Sections for the built-in components (mesh, light, camera). Fields mirror
 * the zod schemas in `@shared/scene`: ranges come from the schemas, every
 * edit is clamped and re-validated before it is written.
 */
import { memo } from 'react'
import type { ReactNode } from 'react'
import { Box, Ellipsis, Lightbulb, RotateCcw, Trash, Video } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { z } from 'zod'
import {
  CAMERA_PROJECTIONS,
  CameraComponentSchema,
  LIGHT_KINDS,
  LightComponentSchema,
  MESH_SHAPES,
  MeshComponentSchema,
} from '@shared/scene'
import type { BuiltinComponentKey, CameraComponent, Entity, LightComponent, MeshComponent } from '@shared/scene'
import {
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
import { LIGHT_ICONS, MESH_ICONS } from '../hierarchy/entity-kind'
import { BoundCheckbox, BoundColor, BoundNumber, BoundSelect, BoundSlider } from './bound-fields'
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
}

const SCHEMAS = {
  mesh: MeshComponentSchema,
  light: LightComponentSchema,
  camera: CameraComponentSchema,
} as const

export const BUILTIN_META: Record<BuiltinComponentKey, { title: string; noun: string; icon: LucideIcon }> = {
  mesh: { title: 'Mesh', noun: 'mesh', icon: Box },
  light: { title: 'Light', noun: 'light', icon: Lightbulb },
  camera: { title: 'Camera', noun: 'camera', icon: Video },
}

export function builtinDefaults(key: BuiltinComponentKey): MeshComponent | LightComponent | CameraComponent {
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

export function BuiltinSection({ componentKey, ids }: { componentKey: BuiltinComponentKey; ids: readonly string[] }) {
  if (componentKey === 'mesh') return <MeshSection ids={ids} />
  if (componentKey === 'light') return <LightSection ids={ids} />
  return <CameraSection ids={ids} />
}

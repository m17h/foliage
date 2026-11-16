/**
 * Shared parts of the built-in component sections: metadata (titles, icons,
 * groups), schema ranges, clamped field setters, the section shell with
 * reset / remove, and explanatory notes.
 */
import { HelpButton } from '@/learn/HelpButton'
import type { ReactNode } from 'react'
import { Box, Cuboid, Ellipsis, Image, Lightbulb, RotateCcw, Trash, TriangleAlert, Video, Weight } from 'lucide-react'
import { BoxSelect } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { z } from 'zod'
import {
  BodyComponentSchema,
  CameraComponentSchema,
  ColliderComponentSchema,
  LightComponentSchema,
  MeshComponentSchema,
  ModelComponentSchema,
  SpriteComponentSchema,
} from '@shared/scene'
import type { BuiltinComponentKey, Components, Entity } from '@shared/scene'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Section,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import type { Apply } from './bound-fields'
import { clampNumber, commitEntities, describeEntities } from './edit'

type NumberSchema = z.ZodDefault<z.ZodNumber>

/** Inclusive range of a defaulted number schema. Exclusive bounds (`positive()`) use `epsilon`. */
export function rangeOf(schema: NumberSchema, epsilon = 0.001): { min?: number; max?: number } {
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
const SPRITE = SpriteComponentSchema.shape
const MODEL = ModelComponentSchema.shape
const LIGHT = LightComponentSchema.shape
const CAMERA = CameraComponentSchema.shape
const BODY = BodyComponentSchema.shape
const COLLIDER = ColliderComponentSchema.shape

/** Ranges per component, from the schemas. Field names repeat across components, so ranges are keyed by component. */
export const RANGES = {
  mesh: { metalness: rangeOf(MESH.metalness), roughness: rangeOf(MESH.roughness) },
  sprite: { speed: rangeOf(SPRITE.speed), opacity: rangeOf(SPRITE.opacity), order: rangeOf(SPRITE.order) },
  model: { speed: rangeOf(MODEL.speed), height: rangeOf(MODEL.height) },
  light: { intensity: rangeOf(LIGHT.intensity), range: rangeOf(LIGHT.range), angle: rangeOf(LIGHT.angle) },
  camera: {
    fov: rangeOf(CAMERA.fov),
    orthoSize: rangeOf(CAMERA.orthoSize),
    near: rangeOf(CAMERA.near),
    far: rangeOf(CAMERA.far),
    pixelsPerUnit: rangeOf(CAMERA.pixelsPerUnit),
  },
  body: {
    mass: rangeOf(BODY.mass),
    gravityScale: rangeOf(BODY.gravityScale),
    linearDamping: rangeOf(BODY.linearDamping),
    angularDamping: rangeOf(BODY.angularDamping),
  },
  collider: { friction: rangeOf(COLLIDER.friction), bounciness: rangeOf(COLLIDER.bounciness) },
} satisfies Record<BuiltinComponentKey, Record<string, { min?: number; max?: number }>>

/** Flat view used by existing sections (each name is unique among the sections that use it). */
export const RANGE = {
  ...RANGES.mesh,
  ...RANGES.light,
  ...RANGES.camera,
  ...RANGES.body,
  ...RANGES.collider,
}

const SCHEMAS = {
  mesh: MeshComponentSchema,
  sprite: SpriteComponentSchema,
  model: ModelComponentSchema,
  light: LightComponentSchema,
  camera: CameraComponentSchema,
  body: BodyComponentSchema,
  collider: ColliderComponentSchema,
} as const

export const BUILTIN_META: Record<
  BuiltinComponentKey,
  { title: string; noun: string; icon: LucideIcon; group: 'Looks' | 'Physics'; description: string }
> = {
  mesh: { title: 'Shape', noun: 'shape', icon: Box, group: 'Looks', description: 'A visible 3D shape (a mesh)' },
  sprite: { title: 'Sprite', noun: 'sprite', icon: Image, group: 'Looks', description: 'A flat image or animation' },
  model: { title: 'Model', noun: 'model', icon: Cuboid, group: 'Looks', description: 'A 3D model from a file, with its animations' },
  light: { title: 'Light', noun: 'light', icon: Lightbulb, group: 'Looks', description: 'Lights up the scene' },
  camera: { title: 'Camera', noun: 'camera', icon: Video, group: 'Looks', description: 'What the player sees through' },
  body: { title: 'Physics', noun: 'physics', icon: Weight, group: 'Physics', description: 'Falls, collides and can be pushed (a physics body)' },
  collider: { title: 'Collision', noun: 'collision', icon: BoxSelect, group: 'Physics', description: 'The shape other things bump into. Also called a collider.' },
}

export function builtinDefaults(key: BuiltinComponentKey): Components[BuiltinComponentKey] {
  return SCHEMAS[key].parse({})
}

/** Clamps numbers to the schema and fixes cross-field rules; null if the result is still invalid. */
export function sanitize(key: BuiltinComponentKey, value: Record<string, unknown>): Record<string, unknown> | null {
  const out = { ...value }
  for (const [field, range] of Object.entries(RANGES[key] as Record<string, { min?: number; max?: number }>)) {
    if (typeof out[field] === 'number') out[field] = clampNumber(out[field], range.min, range.max)
  }
  if (key === 'sprite' && typeof out.order === 'number') out.order = Math.round(out.order)
  if (key === 'camera' && typeof out.near === 'number' && typeof out.far === 'number' && out.near >= out.far) {
    return null
  }
  const parsed = SCHEMAS[key].safeParse(out)
  return parsed.success ? out : null
}

/** Some selected component has one of these fields away from its default: its More shows open. */
export function changed(key: BuiltinComponentKey, comps: readonly object[], fields: readonly string[]): boolean {
  const defaults = builtinDefaults(key) as unknown as Record<string, unknown>
  return comps.some((c) => fields.some((f) => JSON.stringify((c as Record<string, unknown>)[f]) !== JSON.stringify(defaults[f])))
}

export function setField<K extends BuiltinComponentKey, F extends string, V>(key: K, field: F): Apply<V> {
  const apply = (entity: Entity, value: V) => {
    const current = entity.components[key] as Record<string, unknown> | undefined
    if (!current || current[field] === value) return null
    const next = sanitize(key, { ...current, [field]: value })
    if (!next || next[field] === current[field]) return null
    return { components: { [key]: next } }
  }
  // Says what it writes, so the field offers "Make a slider for this" (sliders/MakeSlider.tsx).
  return Object.assign(apply, { sliderField: { component: key, field } })
}

export function ComponentSectionShell({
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
      title={<span title={meta.description}>{meta.title}</span>}
      icon={meta.icon}
      storageKey={`inspector.${componentKey}`}
      help={<HelpButton topic={`place.${componentKey}`} />}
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
              Remove {meta.noun}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {children}
    </Section>
  )
}

/** Resets to schema defaults but keeps the variant (shape / kind / projection / image), which is what users expect. */
export function resetComponent<K extends BuiltinComponentKey>(key: K, ids: readonly string[], keep: string) {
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

export const labelFor = (ids: readonly string[], noun: string) => () => `Edit ${describeEntities(ids)} ${noun}`

/** Muted explanatory line inside a section, aligned with the controls column. */
export function SectionNote({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warning' }) {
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

export function addComponent(key: BuiltinComponentKey, ids: readonly string[]) {
  commitEntities(
    () => `Add ${BUILTIN_META[key].noun} to ${describeEntities(ids)}`,
    ids,
    (e) => (e.components[key] ? null : { components: { [key]: builtinDefaults(key) } }),
  )
}

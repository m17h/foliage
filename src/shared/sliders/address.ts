/**
 * What a slider target drives, and how its setting is read and written.
 *
 *   on                       what                                    field (dotted path)
 *   environment              the scene's look                        "fog.amount", "sky.timeOfDay" (or "timeOfDay"),
 *                                                                    "look.exposure", "ambientColor", "background"
 *   object:<id>              one object                              "light.intensity", "mesh.color", "transform.scale",
 *   tag:<tag>                every object with that tag              "transform.position.y", "enabled", "sprite.opacity",
 *   behavior:<Name>          every object using that behavior        "behaviors.<Name>.<param>" (with behavior:<Name>,
 *   all:<component>          every object with that part             just "<param>"), "<custom component>.<key>"
 *                            (all:light, all:sprite, all:mesh...)
 *   copies:<file>            every copy of a reusable object
 *                            ("copies:assets/objects/crate.object.json")
 *   terrain                  the scene's terrain (its first)         "scatter.<type id>.density", "scatter.<id>.tint",
 *   terrain:<file>           a terrain file                          "layers.<id>.tiling", "water.level", "water.color"
 *   material:<file>          a *.material.json file                  "color", "roughness", "emissiveIntensity"...
 *   filter:<id>              a screen filter (filters/<id>.filter.json) "enabled", "uniforms.<name>" (or just "<name>")
 *   code:<file>              a value written in a code file (a live      the value's anchor, as Live numbers names it
 *                            number, shared/live-numbers)                ("default.setup.JUMP@n0"); written into the file
 *
 * Scene targets (environment, objects, layers) belong to the scene they were
 * made in, or to every scene with `scene: "*"`; one base is then kept per
 * scene and object ("scenes/level2.scene.json#hero").
 * Array items are addressed by their `id` ("scatter.grass") or index;
 * vectors take x / y / z or 0 / 1 / 2. Paths are checked against the
 * engine's schemas, so a wrong one is answered with what exists there.
 */
import { z } from 'zod'
import type { ParamSpec } from '../behavior'
import { FogSchema, IndoorSchema, LookSchema, SkySchema } from '../look/schema'
import { MaterialFieldsSchema, resolveMaterialFields, type MaterialFields } from '../material'
import { LAYER_DEFAULTS } from '../surface/layers'
import {
  BodyComponentSchema,
  CameraComponentSchema,
  ColliderComponentSchema,
  EnvironmentSchema,
  LightComponentSchema,
  MeshComponentSchema,
  ModelComponentSchema,
  SpriteComponentSchema,
  TransformSchema,
  type Entity,
  type SceneDoc,
} from '../scene'
import { FillSchema, Layer2DSchema, Light2DSettingsSchema, ScreenSchema, type Layer2D } from '../layers2d/format'
import { HazeSchema } from '../layers2d/depth'
import { WeatherSchema } from '../effects/weather'
import { SceneSoundSchema } from '../sound/scene'
import { ScatterTypeSchema, TerrainDocSchema, TerrainLayerSchema, WaterSchema, type TerrainDoc } from '../terrain/format'
import { EVERY_SCENE, type SliderTarget, type TargetValue } from './format'
import { SoundComponentSchema } from '../sound/format'

// --- addresses ---------------------------------------------------------------------------

export const SELECTABLE_COMPONENTS = ['light', 'mesh', 'sprite', 'model', 'camera', 'body', 'collider', 'terrain'] as const

export type ParsedOn =
  | { type: 'environment' }
  | { type: 'object'; id: string }
  | { type: 'tag'; tag: string }
  | { type: 'behavior'; name: string }
  | { type: 'all'; component: string }
  | { type: 'copies'; file: string }
  | { type: 'terrain'; path: string | null }
  | { type: 'material'; path: string }
  | { type: 'layer'; id: string }
  | { type: 'filter'; id: string }
  | { type: 'code'; file: string }

export type ParseOnResult = { ok: true; on: ParsedOn } | { ok: false; error: string }

const ON_HELP = 'Use "environment", "object:<id>", "tag:<tag>", "behavior:<Name>", "all:<component>", "copies:<reusable object file>", "layer:<id>" (2D scenes), "terrain", "terrain:<file>", "material:<file>", "filter:<id>" (a screen filter) or "code:<file>" (a value in the code; field: its anchor).'

export function parseOn(on: string): ParseOnResult {
  const text = on.trim()
  if (text === 'environment' || text === 'scene') return { ok: true, on: { type: 'environment' } }
  if (text === 'terrain') return { ok: true, on: { type: 'terrain', path: null } }
  const colon = text.indexOf(':')
  if (colon < 0) return { ok: false, error: `"${on}" is not something a slider can drive. ${ON_HELP}` }
  const kind = text.slice(0, colon)
  const rest = text.slice(colon + 1).trim()
  if (!rest) return { ok: false, error: `"${on}" names nothing after "${kind}:". ${ON_HELP}` }
  switch (kind) {
    case 'object':
      return { ok: true, on: { type: 'object', id: rest } }
    case 'tag':
      return { ok: true, on: { type: 'tag', tag: rest } }
    case 'behavior':
      return { ok: true, on: { type: 'behavior', name: rest } }
    case 'all':
      return { ok: true, on: { type: 'all', component: rest } }
    case 'copies':
      return { ok: true, on: { type: 'copies', file: rest.replaceAll('\\', '/') } }
    case 'terrain':
      return { ok: true, on: { type: 'terrain', path: rest.replaceAll('\\', '/') } }
    case 'layer':
      return { ok: true, on: { type: 'layer', id: rest } }
    case 'material':
      return { ok: true, on: { type: 'material', path: rest.replaceAll('\\', '/') } }
    case 'filter':
      return { ok: true, on: { type: 'filter', id: rest } }
    case 'code': {
      const file = rest.replaceAll('\\', '/')
      if (!/\.(?:[cm]?[jt]sx?)$/i.test(file) || file.split('/').some((p) => p === '..' || p.startsWith('.'))) return { ok: false, error: `"${on}" is not a code file of the project ("code:behaviors/Hero.ts").` }
      return { ok: true, on: { type: 'code', file } }
    }
    default:
      return { ok: false, error: `"${kind}:" is not a kind of target. ${ON_HELP}` }
  }
}

/** True for targets that live in a scene (environment and objects); terrains and materials are project files. */
export function isSceneTarget(on: ParsedOn): boolean {
  return on.type === 'environment' || on.type === 'object' || on.type === 'tag' || on.type === 'behavior' || on.type === 'all' || on.type === 'copies' || on.type === 'layer'
}

/** Targets that can match several objects or files keep one base per match. */
export function hasManyBases(on: ParsedOn): boolean {
  return on.type === 'tag' || on.type === 'behavior' || on.type === 'all' || on.type === 'copies' || (on.type === 'terrain' && on.path === null)
}

/** A scene target that applies in every scene ("*"). */
export function isEveryScene(target: Pick<SliderTarget, 'scene'>): boolean {
  return target.scene === EVERY_SCENE
}

/** Whether a target keeps a record of bases (several matches, or one per scene for every-scene targets). */
function manyBases(target: Pick<SliderTarget, 'scene'>, on: ParsedOn): boolean {
  return hasManyBases(on) || (isEveryScene(target) && isSceneTarget(on))
}

/** The key a match's base is kept under: the match itself, or "<scene>#<match>" for every-scene targets. */
export function baseKeyFor(target: Pick<SliderTarget, 'scene'>, on: ParsedOn, scenePath: string | null, key: string): string {
  return isEveryScene(target) && isSceneTarget(on) ? `${scenePath ?? ''}#${key}` : key
}

/** A screen filter's field segments: "enabled", or "uniforms.<name>" (a bare name means the uniform). */
export function filterFieldSegments(field: string): string[] {
  const segs = splitField(field)
  if (segs.length === 1 && segs[0] !== 'enabled') return ['uniforms', segs[0]!]
  return segs
}

// --- paths -------------------------------------------------------------------------------

const AXES: Record<string, string> = { x: '0', y: '1', z: '2', w: '3' }

export function splitField(field: string): string[] {
  return field
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Entity field segments; with `behavior:<Name>` a bare parameter name means that behavior's parameter. */
export function entityFieldSegments(on: ParsedOn, field: string): string[] {
  const segs = splitField(field)
  if (on.type === 'behavior' && segs.length === 1 && segs[0] !== 'enabled') return ['behaviors', on.name, segs[0]!]
  return segs
}

type Json = unknown

function stepInto(value: Json, seg: string): { found: boolean; value: Json; index: string | number } {
  if (Array.isArray(value)) {
    const axis = AXES[seg] ?? seg
    if (/^\d+$/.test(axis)) {
      const i = Number(axis)
      return { found: i < value.length, value: value[i], index: i }
    }
    const i = value.findIndex((item) => item && typeof item === 'object' && (item as { id?: unknown }).id === seg)
    return { found: i >= 0, value: i >= 0 ? value[i] : undefined, index: i }
  }
  if (value && typeof value === 'object') {
    const has = Object.hasOwn(value as object, seg)
    return { found: has, value: has ? (value as Record<string, Json>)[seg] : undefined, index: seg }
  }
  return { found: false, value: undefined, index: seg }
}

/** The value at a path (undefined when some part is missing). */
export function getPath(root: Json, segs: readonly string[]): Json {
  let value = root
  for (const seg of segs) {
    const step = stepInto(value, seg)
    if (!step.found) return undefined
    value = step.value
  }
  return value
}

/** A copy of `root` with the value at `segs` replaced (missing objects on the way are created). `undefined` deletes it. */
export function setPath(root: Json, segs: readonly string[], value: Json): Json {
  if (segs.length === 0) return value
  const [seg, ...rest] = segs as [string, ...string[]]
  if (Array.isArray(root)) {
    const step = stepInto(root, seg)
    if (step.index === -1 || typeof step.index !== 'number') return root
    const next = root.slice()
    next[step.index] = setPath(root[step.index], rest, value)
    return next
  }
  const object = root && typeof root === 'object' ? (root as Record<string, Json>) : {}
  const child = setPath(object[seg], rest, value)
  const next = { ...object }
  if (child === undefined) delete next[seg]
  else next[seg] = child
  return next
}

// --- schemas: limits and checks ----------------------------------------------------------

function unwrapSchema(schema: z.ZodType | undefined): z.ZodType | undefined {
  let s = schema
  for (let i = 0; i < 8 && s; i++) {
    if (s instanceof z.ZodDefault || s instanceof z.ZodOptional || s instanceof z.ZodNullable) s = (s as unknown as { unwrap(): z.ZodType }).unwrap()
    else break
  }
  return s
}

/** The schema at a path inside an object schema (array items and records included), or undefined. */
export function schemaAt(schema: z.ZodType, segs: readonly string[]): z.ZodType | undefined {
  let s: z.ZodType | undefined = unwrapSchema(schema)
  for (const seg of segs) {
    if (!s) return undefined
    if (s instanceof z.ZodObject) s = unwrapSchema((s.shape as Record<string, z.ZodType>)[seg])
    else if (s instanceof z.ZodArray) s = unwrapSchema(s.element as z.ZodType)
    else if (s instanceof z.ZodTuple) s = unwrapSchema((s.def.items as z.ZodType[])[Number(AXES[seg] ?? seg)])
    else if (s instanceof z.ZodRecord) s = unwrapSchema(s.def.valueType as z.ZodType)
    else return undefined
  }
  return s
}

export interface FieldInfo {
  type: 'number' | 'boolean' | 'color' | 'string' | 'vector' | 'other'
  min?: number
  max?: number
  /** Whole numbers only (screen colors, light bands...). */
  int?: boolean
  options?: string[]
}

function infoOfSchema(s: z.ZodType | undefined): FieldInfo | null {
  if (!s) return null
  if (s instanceof z.ZodNumber) {
    const min = s.minValue
    const max = s.maxValue
    const int = (s as { isInt?: boolean }).isInt === true
    return { type: 'number', ...(min !== null && Number.isFinite(min) ? { min } : {}), ...(max !== null && Number.isFinite(max) ? { max } : {}), ...(int ? { int } : {}) }
  }
  if (s instanceof z.ZodBoolean) return { type: 'boolean' }
  if (s instanceof z.ZodEnum) return { type: 'string', options: (s.options as unknown[]).map(String) }
  if (s instanceof z.ZodString) {
    const probe = s.safeParse('#808080').success && !s.safeParse('plain').success
    return { type: probe ? 'color' : 'string' }
  }
  if (s instanceof z.ZodUnion) {
    // fog.color: 'auto' | hex
    const options = s.options as z.ZodType[]
    if (options.some((o) => o instanceof z.ZodString && o.safeParse('#808080').success)) return { type: 'color' }
    return { type: 'other' }
  }
  if (s instanceof z.ZodTuple) return { type: 'vector' }
  return { type: 'other' }
}

const COMPONENT_SCHEMAS: Record<string, z.ZodType> = {
  mesh: MeshComponentSchema,
  sprite: SpriteComponentSchema,
  model: ModelComponentSchema,
  light: LightComponentSchema,
  camera: CameraComponentSchema,
  body: BodyComponentSchema,
  collider: ColliderComponentSchema,
  /** Sound volume, pitch, reach (shared/sound/format.ts). */
  sound: SoundComponentSchema,
}

const ENVIRONMENT_SCHEMA = EnvironmentSchema.extend({
  sky: SkySchema,
  fog: FogSchema,
  look: LookSchema,
  indoor: IndoorSchema,
  weather: WeatherSchema,
  sound: SceneSoundSchema,
  screen: ScreenSchema,
  light2d: Light2DSettingsSchema,
})
/** Material fields plus what the color-only mapping needs. */
const MATERIAL_SCHEMA = MaterialFieldsSchema
/** A 2D scene layer (layers2d/format.ts), its fill always there for addressing. */
const LAYER_SCHEMA = Layer2DSchema.extend({ fill: FillSchema })
const TERRAIN_SCHEMA = TerrainDocSchema.extend({
  layers: z.array(TerrainLayerSchema),
  scatter: z.array(ScatterTypeSchema),
  water: WaterSchema,
})

/** What kind of value a field holds and its limits, when the engine knows (null: unknown field). */
export function fieldInfo(kind: 'environment' | 'entity' | 'terrain' | 'material' | 'layer', segs: readonly string[], paramSpec?: ParamSpec | null): FieldInfo | null {
  if (kind === 'environment') {
    if (segs.length === 1 && segs[0] === 'timeOfDay') return { type: 'number', min: 0, max: 24 }
    return infoOfSchema(schemaAt(ENVIRONMENT_SCHEMA, segs))
  }
  if (kind === 'terrain') return infoOfSchema(schemaAt(TERRAIN_SCHEMA, segs))
  if (kind === 'material') return infoOfSchema(schemaAt(MATERIAL_SCHEMA, segs))
  if (kind === 'layer') return segs[0] === 'id' ? null : infoOfSchema(schemaAt(LAYER_SCHEMA, segs))
  const [root, ...rest] = segs
  if (!root) return null
  if (root === 'enabled') return segs.length === 1 ? { type: 'boolean' } : null
  if (root === 'transform') {
    const s = schemaAt(TransformSchema, rest)
    return infoOfSchema(s)
  }
  if (root === 'behaviors') {
    if (!paramSpec || rest.length !== 2) return paramSpec === undefined && rest.length === 2 ? { type: 'other' } : null
    switch (paramSpec.type) {
      case 'number':
        return { type: 'number', ...(paramSpec.min !== undefined ? { min: paramSpec.min } : {}), ...(paramSpec.max !== undefined ? { max: paramSpec.max } : {}) }
      case 'boolean':
        return { type: 'boolean' }
      case 'color':
        return { type: 'color' }
      case 'select':
        return { type: 'string', options: paramSpec.options.map((o) => (typeof o === 'string' ? o : o.value)) }
      case 'vec3':
        return { type: 'vector' }
      default:
        return { type: 'other' }
    }
  }
  const component = COMPONENT_SCHEMAS[root]
  if (component) return infoOfSchema(schemaAt(component, rest))
  return { type: 'other' }
}

/** Fits a value to what the field accepts (numbers clamped); null when it cannot be one. */
export function fitValue(info: FieldInfo | null, value: TargetValue): TargetValue {
  if (value === null || !info) return value
  switch (info.type) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null
      const v = Math.min(info.max ?? Infinity, Math.max(info.min ?? -Infinity, value))
      return info.int ? Math.round(v) : v
    }
    case 'boolean':
      return typeof value === 'boolean' ? value : null
    case 'color':
      return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value) ? value : null
    case 'string':
      if (typeof value !== 'string') return null
      return info.options && !info.options.includes(value) ? null : value
    case 'vector':
      return Array.isArray(value) && value.every((v) => Number.isFinite(v)) ? value : null
    default:
      return value
  }
}

// --- defaults ----------------------------------------------------------------------------

/**
 * Parts of the environment a scene may leave out, as a slider finds them
 * when it drives one the scene does not have yet (the part is then written
 * with these values and the driven one). Scene sound starts silent (no
 * automatic sounds, no ambience): a slider on its music volume must not
 * start sounds the scene never had.
 */
export const ENV_PART_DEFAULTS: Record<string, () => Record<string, unknown>> = {
  sky: () => SkySchema.parse({}),
  fog: () => FogSchema.parse({}),
  look: () => LookSchema.parse({}),
  indoor: () => IndoorSchema.parse({}),
  weather: () => WeatherSchema.parse({}),
  sound: () => ({ ...SceneSoundSchema.parse({}), automatic: false, ambience: 'none' }),
  screen: () => ScreenSchema.parse({}),
  light2d: () => Light2DSettingsSchema.parse({}),
}

/** Every part with its defaults (what a scene without them reads as). */
export function envPartDefaults(): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(ENV_PART_DEFAULTS).map(([k, make]) => [k, make()]))
}

/** An environment field's value, with the defaults of a part (sky, fog, look, weather, sound...) the scene does not have yet. */
export function environmentValue(environment: SceneDoc['environment'], segs: readonly string[]): { value: TargetValue | undefined; present: boolean } {
  const direct = getPath(environment, segs)
  if (direct !== undefined) return { value: direct as TargetValue, present: true }
  const part = segs[0]
  if (part && ENV_PART_DEFAULTS[part] && !(environment as Record<string, unknown>)[part]) {
    return { value: getPath(ENV_PART_DEFAULTS[part]!(), segs.slice(1)) as TargetValue | undefined, present: false }
  }
  return { value: undefined, present: false }
}

/** A 2D layer's value at a field; a fill the layer does not have yet reads as the default fill. */
export function layerValue(layer: Layer2D, segs: readonly string[]): { value: TargetValue | undefined; present: boolean } {
  const direct = getPath(layer, segs)
  if (direct !== undefined) return { value: direct as TargetValue, present: true }
  if (segs[0] === 'fill' && !layer.fill) return { value: getPath(FillSchema.parse({}), segs.slice(1)) as TargetValue | undefined, present: false }
  // Painted depth the layer does not have yet: sharp (blur 0), no haze (amount 0).
  if (segs.length === 1 && segs[0] === 'blur') return { value: 0, present: false }
  if (segs[0] === 'haze' && !layer.haze) return { value: getPath({ ...HazeSchema.parse({}), amount: 0 }, segs.slice(1)) as TargetValue | undefined, present: false }
  return { value: undefined, present: false }
}

/** A copy of the layer with the field set; `undefined` on a fill, haze or blur field removes it (it was not there). */
export function withLayerValue(layer: Layer2D, segs: readonly string[], value: TargetValue | undefined): Layer2D {
  if (value === undefined) {
    if (segs[0] === 'fill' && layer.fill) {
      const next = { ...layer }
      delete next.fill
      return next
    }
    if ((segs[0] === 'haze' && layer.haze) || (segs[0] === 'blur' && layer.blur !== undefined)) {
      const next = { ...layer }
      delete next[segs[0]]
      return next
    }
    return layer
  }
  const base = segs[0] === 'fill' && !layer.fill ? { ...layer, fill: FillSchema.parse({}) } : segs[0] === 'haze' && !layer.haze ? { ...layer, haze: HazeSchema.parse({}) } : layer
  return setPath(base, segs, value) as Layer2D
}

export function terrainValue(doc: TerrainDoc, segs: readonly string[]): { value: TargetValue | undefined; present: boolean } {
  const direct = getPath(doc, segs)
  if (direct !== undefined) return { value: direct as TargetValue, present: true }
  // scatter.<id>.density is optional (1 when missing).
  if (segs.length === 3 && segs[0] === 'scatter' && segs[2] === 'density' && getPath(doc, segs.slice(0, 2)) !== undefined) return { value: 1, present: false }
  return { value: undefined, present: false }
}

export function materialValue(fields: MaterialFields, segs: readonly string[]): { value: TargetValue | undefined; present: boolean } {
  const direct = getPath(fields, segs)
  if (direct !== undefined) return { value: direct as TargetValue, present: true }
  if (segs.length === 1) {
    const effective = (resolveMaterialFields(fields) as unknown as Record<string, unknown>)[segs[0]!]
    if (typeof effective === 'number' || typeof effective === 'string' || typeof effective === 'boolean') return { value: effective, present: false }
  }
  // A layer's field the file leaves out reads as the layer default (layers.moss.wetness: 0).
  if (segs.length === 3 && segs[0] === 'layers' && Object.hasOwn(LAYER_DEFAULTS, segs[2]!) && getPath(fields, segs.slice(0, 2)) !== undefined) {
    return { value: LAYER_DEFAULTS[segs[2] as keyof typeof LAYER_DEFAULTS], present: false }
  }
  return { value: undefined, present: false }
}

/** An entity's value at a field; behavior parameters fall back to the behavior's default. */
export function entityValue(entity: Entity, segs: readonly string[], paramSpec?: ParamSpec | null): { value: TargetValue | undefined; present: boolean } {
  const [root, ...rest] = segs
  if (root === 'enabled') return { value: entity.enabled, present: true }
  if (root === 'transform') return { value: getPath(entity.transform, rest) as TargetValue | undefined, present: true }
  const direct = getPath(entity.components, segs)
  if (direct !== undefined) return { value: direct as TargetValue, present: true }
  if (root === 'behaviors' && rest.length === 2) {
    const attached = (entity.components.behaviors as Record<string, unknown> | undefined)?.[rest[0]!]
    if (attached === undefined) return { value: undefined, present: false }
    if (paramSpec && 'default' in paramSpec) return { value: paramSpec.default as TargetValue, present: false }
    return { value: undefined, present: false }
  }
  return { value: undefined, present: false }
}

/** True when the entity has the part the field lives on (its component, or the behavior). */
export function entityHasField(entity: Entity, segs: readonly string[]): boolean {
  const [root, second] = segs
  if (!root) return false
  if (root === 'enabled' || root === 'transform') return true
  if (root === 'behaviors') return !!second && !!(entity.components.behaviors as Record<string, unknown> | undefined)?.[second]
  return (entity.components as Record<string, unknown>)[root] !== undefined
}

/** A copy of the entity with the field set (`undefined` removes it, for "Put back" of a value that was never set). */
export function withEntityValue(entity: Entity, segs: readonly string[], value: TargetValue | undefined): Entity {
  const [root, ...rest] = segs
  if (root === 'enabled') return typeof value === 'boolean' ? { ...entity, enabled: value } : entity
  if (root === 'transform') {
    if (value === undefined) return entity
    return { ...entity, transform: setPath(entity.transform, rest, value) as Entity['transform'] }
  }
  return { ...entity, components: setPath(entity.components, segs, value) as Entity['components'] }
}

/** Entities a target matches, in document order. */
export function matchEntities(doc: SceneDoc, on: ParsedOn): Entity[] {
  switch (on.type) {
    case 'object':
      return doc.entities.filter((e) => e.id === on.id)
    case 'tag':
      return doc.entities.filter((e) => {
        const tags = (e.components as Record<string, unknown>).tags
        return Array.isArray(tags) && tags.includes(on.tag)
      })
    case 'behavior':
      return doc.entities.filter((e) => !!(e.components.behaviors as Record<string, unknown> | undefined)?.[on.name])
    case 'all':
      return doc.entities.filter((e) => (e.components as Record<string, unknown>)[on.component] !== undefined)
    case 'copies':
      return doc.entities.filter((e) => isCopyOf(e, on.file))
    default:
      return []
  }
}

/** Whether an object is a copy of the reusable object in `file` (its `copyOf` link; copies are expanded in the editor and the game). */
export function isCopyOf(entity: Pick<Entity, 'components'>, file: string): boolean {
  const link = (entity.components as Record<string, unknown>).copyOf as { file?: unknown } | undefined
  return typeof link?.file === 'string' && link.file.replaceAll('\\', '/').toLowerCase() === file.toLowerCase()
}

/** The terrain file of the scene's first terrain. */
export function sceneTerrainPath(doc: SceneDoc | null): string | null {
  for (const e of doc?.entities ?? []) {
    const file = (e.components.terrain as { file?: string } | undefined)?.file
    if (file) return file
  }
  return null
}

/** The base stored for a match: a value (one-match targets) or the entry for `key` (see baseKeyFor). */
export function baseOf(target: Pick<SliderTarget, 'base' | 'scene'>, on: ParsedOn, key: string): { has: boolean; value: TargetValue } {
  const base = target.base
  if (base === undefined) return { has: false, value: null }
  if (manyBases(target, on)) {
    if (base && typeof base === 'object' && !Array.isArray(base) && Object.hasOwn(base, key)) return { has: true, value: (base as Record<string, TargetValue>)[key]! }
    return { has: false, value: null }
  }
  if (base && typeof base === 'object' && !Array.isArray(base)) return { has: false, value: null }
  return { has: true, value: base as TargetValue }
}

/** The target with the base for `key` recorded (null records "was not set"). */
export function withBase<T extends Pick<SliderTarget, 'base' | 'scene'>>(target: T, on: ParsedOn, key: string, value: TargetValue): T {
  if (manyBases(target, on)) {
    const current = target.base && typeof target.base === 'object' && !Array.isArray(target.base) ? (target.base as Record<string, TargetValue>) : {}
    return { ...target, base: { ...current, [key]: value } }
  }
  return { ...target, base: value }
}

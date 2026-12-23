/**
 * Scene document format.
 *
 * Scenes are plain JSON files on disk (`*.scene.json`). They are the contract
 * between the editor, the game runtime and coding agents: the editor renders
 * and edits them, agents read and write them as text. The schema is lenient on
 * input (most fields have defaults) and strict on output.
 */
import { z } from 'zod'
import { LookEnvironmentShape } from './look/schema'
import { WeatherSchema } from './effects/weather'
import { formatField } from './naming'
import { TerrainComponentSchema } from './terrain/format'
import { TilemapComponentSchema } from './tilemap/format'
import { EffectComponentSchema } from './effects/format'
import { Layers2DEnvironmentShape, LayersSchema, Light2DShape, SpriteLayeringShape } from './layers2d/format'
import { checkLayers } from './layers2d/ops'
import { SurfaceComponentSchema } from './surface/component'
import { DecalComponentSchema } from './surface/decal'
import { SoundComponentSchema } from './sound/format'
import { SceneSoundSchema } from './sound/scene'
import { LinksSchema } from './gameplay/links'
import { UiPlaceComponentSchema } from './gameplay/ui-place'
import { PathFieldSchema } from './path/format'
import { JointFieldSchema } from './joint/format'
import { SequenceFieldSchema } from './sequence/format'
import { withoutRemovedComponents } from './removed-features'
import { parseLenient } from './repair-input'
import { SpriteDissolveSchema } from './sprite-dissolve'
import { ColorCyclesSchema } from './color-cycle'
import { SpriteSwaySchema } from './sway'
import { WaterAreaSchema } from './water/format'

export const SCENE_FORMAT = 'foliage.scene'
export const SCENE_VERSION = 1
export const SCENE_FILE_SUFFIX = '.scene.json'

// --- primitives -------------------------------------------------------------

export const Vec3Schema = z.tuple([z.number(), z.number(), z.number()])
export type Vec3 = [number, number, number]

const HexColor = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const TransformSchema = z.object({
  /** Local position in world units (meters). Y is up. */
  position: Vec3Schema.default([0, 0, 0]),
  /** Local rotation as XYZ Euler angles in degrees. */
  rotation: Vec3Schema.default([0, 0, 0]),
  /** Local scale. */
  scale: Vec3Schema.default([1, 1, 1]),
})
export type Transform = z.infer<typeof TransformSchema>

export const IDENTITY_TRANSFORM: Transform = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
}

// --- built-in components ----------------------------------------------------

export const MESH_SHAPES = ['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'] as const
export type MeshShape = (typeof MESH_SHAPES)[number]

export const MeshComponentSchema = z.object({
  shape: z.enum(MESH_SHAPES).default('box'),
  color: HexColor.default('#b9bec9'),
  metalness: z.number().min(0).max(1).default(0),
  roughness: z.number().min(0).max(1).default(0.65),
  castShadow: z.boolean().default(true),
  receiveShadow: z.boolean().default(true),
  /**
   * Material: "builtin:<name>" (see material.ts) or a project `*.material.json`.
   * Omitted: a plain material from `color`, `metalness` and `roughness`.
   */
  material: z.string().min(1).max(500).optional(),
})
export type MeshComponent = z.infer<typeof MeshComponentSchema>

export const LIGHT_KINDS = ['directional', 'point', 'spot', 'ambient'] as const
export type LightKind = (typeof LIGHT_KINDS)[number]

export const LightComponentSchema = z.object({
  kind: z.enum(LIGHT_KINDS).default('point'),
  color: HexColor.default('#ffffff'),
  intensity: z.number().min(0).default(1),
  /** Point and spot lights: distance at which the light fades out. */
  range: z.number().min(0).default(10),
  /** Spot lights: cone angle in degrees. */
  angle: z.number().min(1).max(179).default(45),
  castShadow: z.boolean().default(false),
  // 2D light: softness, flicker (see layers2d/format.ts).
  ...Light2DShape,
})
export type LightComponent = z.infer<typeof LightComponentSchema>

export const CAMERA_PROJECTIONS = ['perspective', 'orthographic'] as const
export type CameraProjection = (typeof CAMERA_PROJECTIONS)[number]

export const CameraComponentSchema = z.object({
  projection: z.enum(CAMERA_PROJECTIONS).default('perspective'),
  /** Perspective: vertical field of view in degrees. */
  fov: z.number().min(1).max(179).default(60),
  /** Orthographic: half of the vertical view height in world units. */
  orthoSize: z.number().positive().default(5),
  near: z.number().positive().default(0.1),
  far: z.number().positive().default(1000),
  /**
   * Orthographic only, for pixel art: the view is scaled by a whole number
   * of screen pixels per art pixel and snapped to the pixel grid, so pixels
   * never blur or shimmer. `orthoSize` then is the minimum half height shown.
   */
  pixelPerfect: z.boolean().default(false),
  /** With `pixelPerfect`: art pixels per world unit; use the same value as the sprite sheets. */
  pixelsPerUnit: z.number().positive().default(16),
  /**
   * With `pixelPerfect`, a retro style: pixel-art sprites move in whole art
   * pixels (never between the pixels of the world behind them) while the
   * camera still scrolls smoothly. Off (default): they move in screen pixels.
   */
  pixelArtMotion: z.boolean().optional(),
})
export type CameraComponent = z.infer<typeof CameraComponentSchema>

export const SPRITE_BILLBOARDS = ['none', 'camera', 'upright'] as const
export type SpriteBillboard = (typeof SPRITE_BILLBOARDS)[number]

/**
 * A flat image: characters, items and scenery of 2D games, or flat art inside
 * a 3D world. It lies on the entity's local XY plane, facing +Z. Its size in
 * world units is the frame's pixel size divided by the sheet's pixels per
 * unit, times the entity scale. Depth order is the Z position; `order`
 * breaks ties.
 */
export const SpriteComponentSchema = z.object({
  /** Project-relative path of an image, or of a sprite sheet (`*.sprite.json`). Empty shows a placeholder. */
  image: z.string().default(''),
  /** Frame shown when no animation is playing: index, or name for hand-placed frames. */
  frame: z.union([z.number().int().min(0), z.string().min(1)]).default(0),
  /** Animation of the sheet to play; empty shows `frame`. */
  animation: z.string().default(''),
  /**
   * Facing direction for art drawn in several directions (see `directions` in
   * sprite sheets), e.g. "down" or "up-left". Omitted: the art has one facing.
   */
  direction: z.string().max(40).optional(),
  /** Start playing `animation` when the game starts. */
  autoplay: z.boolean().default(true),
  /** Playback speed multiplier for animations. */
  speed: z.number().min(0).max(100).default(1),
  /** Tint multiplied with the image; white leaves it unchanged. */
  color: HexColor.default('#ffffff'),
  opacity: z.number().min(0).max(1).default(1),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  /** Draw order among sprites at the same depth; higher is in front. */
  order: z.number().int().min(-10000).max(10000).default(0),
  /**
   * Scenes sorted by where things stand (`sort2d: "feet"`): `feet` sorts by its pivot's height on
   * screen (lower draws in front), `flat` lies on the ground under everything standing (rugs, paths,
   * pressure plates), `none` keeps the plain order (Z, then `order`). Omitted: `flat` below z = -0.25
   * (ground), else `feet`.
   */
  sort: z.enum(['feet', 'flat', 'none']).optional(),
  /** Moves the line it stands on this many meters above (+) or below (-) its pivot. */
  sortOffset: z.number().min(-1000).max(1000).optional(),
  /** `false`: it shows no reflection in 2D water (shared/water). Omitted: it reflects. */
  reflect: z.boolean().optional(),
  /** Lit sprites are shaded by the scene's lights (and use the sheet's normal map); unlit sprites show the image as drawn. */
  lit: z.boolean().default(false),
  /** Turn towards the camera: `camera` faces it fully, `upright` only turns around the vertical axis (2.5D characters). */
  billboard: z.enum(SPRITE_BILLBOARDS).default('none'),
  /** Layered characters (`*.rig.json`): part -> variant it shows whatever the animations say (equipment, another look). */
  equip: z.record(z.string(), z.string()).optional(),
  /** Color cycles of this sprite, on top of its sheet's (color-cycle.ts): colors picked from the art that move over time. */
  cycles: ColorCyclesSchema.optional(),
  // Per-sprite layering: mix, shadow, outline, overlay, gradient map, stacked images, glow (see layers2d/format.ts).
  ...SpriteLayeringShape,
  /** Eaten away in whole art pixels with a glowing edge (0 as drawn .. 1 gone); see sprite-dissolve.ts. */
  dissolve: SpriteDissolveSchema.optional(),
  /** Sways with the scene's wind and bends when things pass through (plants, banners, lanterns); see sway.ts. */
  sway: SpriteSwaySchema.optional(),
})
export type SpriteComponent = z.infer<typeof SpriteComponentSchema>

/** File extensions of 3D models the `model` component can show (glTF 2.0). */
export const MODEL_FILE_EXTENSIONS = ['.glb', '.gltf'] as const

/** True for a glTF model path (`.glb`, or `.gltf` with its buffers and textures beside it). */
export function isModelPath(path: string): boolean {
  // Models the engine makes in code (shared/hero3d): builtin:hero, with its options after "?".
  if (path === 'builtin:hero' || path.startsWith('builtin:hero?')) return true
  const lower = path.toLowerCase()
  return MODEL_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export const MODEL_ANCHORS = ['file', 'bottom', 'center'] as const
export type ModelAnchor = (typeof MODEL_ANCHORS)[number]

/**
 * A 3D model from a glTF file (`.glb` or `.gltf`), with its materials,
 * skeleton and animations. The model's front (+Z in glTF) faces the entity's
 * forward (-Z), so `lookAt` and `getForward` agree with what is drawn.
 */
export const ModelComponentSchema = z.object({
  /** Project-relative path of a `.glb` or `.gltf` file. Empty shows a placeholder box. */
  file: z.string().default(''),
  /**
   * Shows only this part of the file (a node's name as the model tools list
   * it), so one file can be many objects: a level split into its crates and
   * towers. Omitted: the whole model. `height` and `anchor` then measure the part.
   */
  part: z.string().max(200).optional(),
  /** Animation (clip) of the file to play; empty shows the model's rest pose. */
  animation: z.string().default(''),
  /** Start playing `animation` when the game starts (the editor shows its first frame). */
  autoplay: z.boolean().default(true),
  /** Repeat `animation`; off plays it once and holds the last frame. */
  loop: z.boolean().default(true),
  /** Playback speed multiplier. */
  speed: z.number().min(0).max(100).default(1),
  /**
   * Height in meters to scale the model to (uniformly, before the entity's
   * scale). 0 keeps the file's own size.
   */
  height: z.number().min(0).max(10000).default(0),
  /**
   * Where the entity's origin sits on the model: `file` as authored,
   * `bottom` the center of its base (feet on the ground), `center` its middle.
   */
  anchor: z.enum(MODEL_ANCHORS).default('file'),
  /** Tint multiplied with the model's colors; white leaves it unchanged. */
  color: HexColor.default('#ffffff'),
  castShadow: z.boolean().default(true),
  receiveShadow: z.boolean().default(true),
  /**
   * Keep animations in place: the skeleton's root does not wander off
   * horizontally (walk cycles stay over the entity, which game code moves).
   * Off plays the file's root motion as authored (the entity does not follow).
   */
  inPlace: z.boolean().default(true),
  /**
   * Simpler versions far away (made automatically for heavy models without a
   * skeleton; switched when the difference is under a pixel). Omitted: on.
   */
  lod: z.boolean().optional(),
})
export type ModelComponent = z.infer<typeof ModelComponentSchema>

export const BODY_KINDS = ['dynamic', 'static', 'kinematic'] as const
export type BodyKind = (typeof BODY_KINDS)[number]

/**
 * Physics body. Only simulated while the game is playing.
 *   dynamic    moved by physics (gravity, collisions, forces)
 *   static     never moves; other bodies collide with it
 *   kinematic  moved by game code; pushes dynamic bodies but is not pushed back
 * An entity with a `collider` but no `body` behaves as a static body.
 */
export const BodyComponentSchema = z.object({
  kind: z.enum(BODY_KINDS).default('dynamic'),
  /** Dynamic bodies: mass in kilograms. */
  mass: z.number().positive().default(1),
  /** Multiplier on world gravity; 0 makes the body float. */
  gravityScale: z.number().default(1),
  /** Slows linear motion over time (air resistance). */
  linearDamping: z.number().min(0).default(0),
  /** Slows spinning over time. */
  angularDamping: z.number().min(0).default(0.05),
  /** Keeps the body upright: physics never rotates it. */
  lockRotation: z.boolean().default(false),
})
export type BodyComponent = z.infer<typeof BodyComponentSchema>

export const COLLIDER_SHAPES = ['auto', 'box', 'sphere', 'capsule', 'cylinder', 'mesh'] as const
export type ColliderShape = (typeof COLLIDER_SHAPES)[number]

/**
 * Collision shape, in the entity's local space (it scales with the entity).
 *   auto      fits the entity's `mesh` shape (or its `sprite` frame) exactly
 *             and ignores `size`; a `model` gets a capsule around it when it
 *             has a skeleton (characters), otherwise a box around it; with
 *             none of them it is a box of `size`
 *   box       `size` is the full width, height and depth
 *   sphere    `size[0]` is the diameter
 *   capsule   `size[0]` is the diameter, `size[1]` the total height (axis Y)
 *   cylinder  `size[0]` is the diameter, `size[1]` the height (axis Y)
 *   mesh      the exact triangles of the entity's mesh or model (static and
 *             kinematic bodies; dynamic bodies fall back to the convex hull)
 */
export const ColliderComponentSchema = z.object({
  shape: z.enum(COLLIDER_SHAPES).default('auto'),
  size: Vec3Schema.default([1, 1, 1]),
  /** Center of the shape relative to the entity origin. */
  offset: Vec3Schema.default([0, 0, 0]),
  friction: z.number().min(0).default(0.5),
  /** 0 does not bounce, 1 keeps all of its speed. */
  bounciness: z.number().min(0).max(1).default(0),
  /** Triggers detect overlaps and report them to behaviors, but nothing collides with them. */
  trigger: z.boolean().default(false),
})
export type ColliderComponent = z.infer<typeof ColliderComponentSchema>

/**
 * Behaviors attached to an entity: behavior name -> parameter overrides.
 * Only values the user changed are stored; everything else uses the default
 * declared by the behavior's code. Order is execution order.
 */
export const BehaviorsComponentSchema = z.record(z.string().min(1), z.record(z.string(), z.unknown()))
export type BehaviorsComponent = z.infer<typeof BehaviorsComponentSchema>

/** Component key under which behaviors are stored. */
export const BEHAVIORS_KEY = 'behaviors'

/**
 * Components attached to an entity. The keys below are built in and
 * validated; any other key is preserved untouched so games and agents can
 * attach their own data (health, tags, ...).
 */
export const ComponentsSchema = z
  .object({
    mesh: MeshComponentSchema.optional(),
    sprite: SpriteComponentSchema.optional(),
    model: ModelComponentSchema.optional(),
    light: LightComponentSchema.optional(),
    camera: CameraComponentSchema.optional(),
    body: BodyComponentSchema.optional(),
    collider: ColliderComponentSchema.optional(),
    /** Terrain: ground sculpted and painted in the editor (see shared/terrain/format.ts). */
    terrain: TerrainComponentSchema.optional(),
    /** Tilemap: a 2D world painted with tiles (see shared/tilemap/format.ts). */
    tilemap: TilemapComponentSchema.optional(),
    /** Particle effect: fire, smoke, sparks, magic... (see shared/effects/format.ts). */
    effect: EffectComponentSchema.optional(),
    /** Per-object surface settings: model material overrides, paint mask, sitting in the ground (shared/surface/component.ts). */
    surface: SurfaceComponentSchema.optional(),
    /** Decal: projects an image or material onto what is under it (shared/surface/decal.ts). */
    decal: DecalComponentSchema.optional(),
    /** Sound: plays a sound at the object or everywhere (shared/sound/format.ts). */
    sound: SoundComponentSchema.optional(),
    /** Links without code: "when this does X, do Y to that" (shared/gameplay/links.ts). */
    links: LinksSchema.optional(),
    /** Where UI made by this object's behaviors (`game.addUI`) sits, set by hand: "<Behavior>#<n>" -> place (shared/gameplay/ui-place.ts). */
    uiPlace: UiPlaceComponentSchema.optional(),
    /** Path: a route of points (open or a loop, straight or smooth) that platforms and enemies follow (shared/path/format.ts). */
    path: PathFieldSchema.optional(),
    /** Joint: a hinge, slider, rope, spring, ball joint or weld to another object or the world (shared/joint/format.ts). */
    joint: JointFieldSchema.optional(),
    /** Sequence: a short timeline of keys for doors, camera moves, light changes and cutscenes (shared/sequence/format.ts). */
    sequence: SequenceFieldSchema.optional(),
    /** Water area: a rectangle of 2D water that reflects, waves and wobbles what is under it (shared/water/format.ts). */
    water: WaterAreaSchema.optional(),
    behaviors: BehaviorsComponentSchema.optional(),
  })
  .catchall(z.unknown())
export type Components = z.infer<typeof ComponentsSchema>

/** Built-in components edited as fixed property sections. `behaviors` is built in too but edited as cards. */
export const BUILTIN_COMPONENT_KEYS = ['mesh', 'model', 'sprite', 'light', 'camera', 'body', 'collider'] as const
export type BuiltinComponentKey = (typeof BUILTIN_COMPONENT_KEYS)[number]

// --- entity -----------------------------------------------------------------

export const EntitySchema = z.object({
  /** Unique within the scene. Any non-empty string. */
  id: z.string().min(1),
  name: z.string().default('Entity'),
  /** Parent entity id, or null for a root entity. */
  parent: z.string().min(1).nullable().default(null),
  /** Disabled entities (and their children) are not rendered or simulated. */
  enabled: z.boolean().default(true),
  transform: TransformSchema.default(IDENTITY_TRANSFORM),
  components: ComponentsSchema.default({}),
  /** 2D scenes with layers: id of the layer it is drawn in. Omitted: its parent's, else the "world" layer (else the first). */
  layer: z.string().min(1).max(60).optional(),
})
export type Entity = z.infer<typeof EntitySchema>

// --- scene ------------------------------------------------------------------

export const EnvironmentSchema = z.object({
  /** Clear color behind everything. */
  background: HexColor.default('#15171c'),
  ambientColor: HexColor.default('#ffffff'),
  ambientIntensity: z.number().min(0).default(0.35),
  // Sky, fog, look (post-processing), mood and quality: optional, see look/schema.ts.
  ...LookEnvironmentShape,
  /** Rain, snow, leaves, dust or mist, and the scene's wind (see effects/weather.ts). Omitted: clear and calm. */
  weather: WeatherSchema.optional(),
  /** Ambience, music and automatic sounds (see sound/scene.ts). Omitted: the scene makes no sound by itself. */
  sound: SceneSoundSchema.optional(),
  // 2D scenes with layers: screen effects and how 2D light falls (see layers2d/format.ts).
  ...Layers2DEnvironmentShape,
})
export type Environment = z.infer<typeof EnvironmentSchema>

export const DEFAULT_ENVIRONMENT: Environment = {
  background: '#15171c',
  ambientColor: '#ffffff',
  ambientIntensity: 0.35,
}

export const SCENE_MODES = ['3d', '2d'] as const
export type SceneMode = (typeof SCENE_MODES)[number]

export const SceneDocSchema = z.object({
  format: formatField(SCENE_FORMAT),
  version: z.literal(SCENE_VERSION).default(SCENE_VERSION),
  name: z.string().default('Untitled'),
  /**
   * `2d` scenes live on the XY plane (X right, Y up) and are viewed along
   * -Z: the editor opens them in its flat 2D view, and physics keeps bodies
   * on the plane (no movement along Z, rotation only around Z). Z is still
   * used for depth order. `3d` scenes have no such restrictions.
   */
  mode: z.enum(SCENE_MODES).default('3d'),
  /** World gravity in m/s². `[0, 0, 0]` suits top-down games where nothing falls. */
  gravity: Vec3Schema.default([0, -9.81, 0]),
  /**
   * 2D draw order inside each layer. `feet` ("Sort by where things stand", top-down games):
   * standing things lower on screen draw in front (by pivot + sprite `sortOffset`), `flat` sprites
   * under them, `below`/`above` tile layers before/after them; z is never changed. Omitted or
   * `depth`: Z, then `order`, as always.
   */
  sort2d: z.enum(['depth', 'feet']).optional(),
  environment: EnvironmentSchema.default(DEFAULT_ENVIRONMENT),
  /**
   * Flat list of entities. Hierarchy is expressed through `parent`; the order
   * of siblings in this array is their order in the hierarchy.
   */
  entities: z.array(EntitySchema).default([]),
  /**
   * 2D scenes: layers, back to front (see layers2d/format.ts). Omitted: one
   * implicit layer, drawn exactly as scenes always were.
   */
  layers: LayersSchema.optional(),
})
export type SceneDoc = z.infer<typeof SceneDocSchema>

// --- parse / serialize ------------------------------------------------------

/** `warnings`: what was read differently from how it was written (repair-input.ts). */
export type SceneParseResult = { ok: true; doc: SceneDoc; warnings?: string[] } | { ok: false; error: string }

/** Validates structural rules the schema cannot express (ids, parents, cycles). */
function checkIntegrity(doc: SceneDoc): string | null {
  const ids = new Set<string>()
  for (const e of doc.entities) {
    if (ids.has(e.id)) return `Duplicate entity id "${e.id}".`
    const camera = e.components.camera
    if (camera && camera.near >= camera.far) return `Entity "${e.id}" camera near must be less than far.`
    ids.add(e.id)
  }
  const parentOf = new Map(doc.entities.map((e) => [e.id, e.parent]))
  // A part of a linked copy ("<copy id>/<part>") exists once the copy is expanded (shared/objects/link.ts).
  const copies = new Set(doc.entities.filter((e) => (e.components as Record<string, unknown>).copyOf).map((e) => e.id))
  const isPart = (id: string) => copies.size > 0 && [...id.matchAll(/\//g)].some((m) => copies.has(id.slice(0, m.index)))
  const checked = new Set<string>()
  for (const e of doc.entities) {
    if (e.parent !== null && !ids.has(e.parent) && !isPart(e.parent)) {
      return `Entity "${e.id}" has unknown parent "${e.parent}".`
    }
    let cursor: string | null = e.id
    const visiting = new Set<string>()
    while (cursor !== null && !checked.has(cursor)) {
      if (visiting.has(cursor)) {
        return `Entity "${e.id}" is part of a parent cycle.`
      }
      visiting.add(cursor)
      cursor = parentOf.get(cursor) ?? null
    }
    for (const id of visiting) checked.add(id)
  }
  return null
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => {
      const path = issue.path.length ? issue.path.join('.') : '(root)'
      return `${path}: ${issue.message}`
    })
    .join('\n')
}

/** Validate an already-parsed value as a scene document. */
export function validateScene(value: unknown): SceneParseResult {
  try {
    // Parts of features Foliage no longer has (removed-features.ts).
    const written = withoutRemovedComponents(value)
    const strict = SceneDocSchema.safeParse(written)
    // A slip in one field does not keep a whole scene closed; another version of the format does.
    const parsed = strict.success || (written as { version?: unknown } | null)?.version !== 1 ? strict : parseLenient(SceneDocSchema, written)
    if (!parsed.success) return { ok: false, error: formatZodError(parsed.error) }
    const warnings = 'notes' in parsed ? parsed.notes : []
    const integrity = checkIntegrity(parsed.data)
    if (integrity) return { ok: false, error: integrity }
    const layers = checkLayers(parsed.data)
    if (layers) return { ok: false, error: layers }
    // Catchall data must also round-trip as JSON (e.g. 1e400 parses to Infinity).
    if (!z.json().safeParse(parsed.data).success) return { ok: false, error: 'Scene data must contain only finite JSON values.' }
    // A JSON clone rejects cycles and breaks sibling default aliases too;
    // structuredClone would preserve those aliases within the document.
    return { ok: true, doc: JSON.parse(JSON.stringify(parsed.data)) as SceneDoc, ...(warnings.length ? { warnings } : {}) }
  } catch {
    return { ok: false, error: 'Scene data must be finite, acyclic JSON values within supported nesting limits.' }
  }
}

/** Parse scene file text. Never throws. */
export function parseScene(text: string): SceneParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return validateScene(raw)
}

/**
 * Stable, diff-friendly JSON: two-space indentation, with arrays of
 * primitives (vectors) kept on a single line.
 */
export function stringifyPretty(value: unknown): string {
  const render = (v: unknown, indent: string): string => {
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]'
      const flat = v.every((item) => item === null || typeof item !== 'object')
      if (flat) return `[${v.map((item) => JSON.stringify(item)).join(', ')}]`
      const inner = indent + '  '
      return `[\n${v.map((item) => inner + render(item, inner)).join(',\n')}\n${indent}]`
    }
    if (v !== null && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>).filter(
        ([, item]) => item !== undefined,
      )
      if (entries.length === 0) return '{}'
      const inner = indent + '  '
      return `{\n${entries
        .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${render(item, inner)}`)
        .join(',\n')}\n${indent}}`
    }
    return JSON.stringify(v) ?? 'null'
  }
  // Apply JSON semantics once (toJSON, omitted keys, holes and non-finite numbers).
  const json = JSON.stringify(value)
  return render(json === undefined ? null : JSON.parse(json), '') + '\n'
}

export function serializeScene(doc: SceneDoc): string {
  const validated = validateScene(doc)
  if (!validated.ok) throw new Error(`Cannot serialize scene: ${validated.error}`)
  return stringifyPretty(doc)
}

export function createEmptyScene(name = 'Untitled', mode: SceneMode = '3d'): SceneDoc {
  return {
    format: SCENE_FORMAT,
    version: SCENE_VERSION,
    name,
    mode,
    gravity: [0, -9.81, 0],
    environment: { ...DEFAULT_ENVIRONMENT },
    entities: [],
  }
}

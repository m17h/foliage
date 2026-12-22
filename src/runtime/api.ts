/**
 * Public types of the engine runtime (what game code sees through `engine`).
 *
 * Conventions at runtime (they differ from scene files on purpose):
 *   - angles are RADIANS (scene files store degrees)
 *   - vectors are THREE.Vector3 / THREE.Quaternion (scene files store arrays)
 *   - units are meters, seconds, kilograms; Y is up; -Z is forward
 */
import type RAPIER from '@dimforge/rapier3d-compat'
import type { SkyControl } from './sky-control'
import type { Layers2D } from './layers-control'
import type { Sliders } from './sliders'
import type { LookControl } from './filters'
import type { HealthApi, Inventory } from './gameplay/types'
import type { GameData, Inventories } from './data/types'
import type { Terrain } from './terrain/api'
import type { Tilemap } from './tilemap/api'
import type { Water, WaterBodyApi } from './water/api'
import type { EffectPlayer, Effects, SpawnedEffect } from './effects/api'
import type { Music, SoundPlayer, Sounds } from './sound/api'
import type { Tween, TweenGroupOptions, TweenOptions, TweenStep, TweenTo } from './tween-api'
import type { SequencePlayer } from './sequence-api'
// UI documents (game.screens): menus, HUD panels and screens as data.
import type { Screens } from './ui-doc/api'
import type {
  BufferGeometry,
  Euler,
  Group,
  Light,
  Material,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { input as ZodInput } from 'zod'
import type { JointComponent, JointKind } from '@shared/joint/format'
import type { ActionKind, GamepadLayout } from '@shared/controls'
import type { BodyKind, ColliderShape, ComponentsSchema, SceneMode, SpriteBillboard } from '@shared/scene'

export type { BodyKind, ColliderShape, SceneMode, SpriteBillboard } from '@shared/scene'
export type { ActionKind, GamepadLayout } from '@shared/controls'

// --- parameters ------------------------------------------------------------------

interface ParamCommon {
  /** Shown instead of the parameter key. Plain words, e.g. "Jump height". */
  label?: string
  /** One plain sentence saying what the parameter changes in the game. */
  description?: string
  /** Parameters with the same group are shown together under that heading. */
  group?: string
  /** Id of a project slider (sliders.json) to follow: while it exists, the parameter has the slider's value, live. */
  slider?: string
  /** Shown only while other parameters have one of these values, e.g. `{ attack: ['melee', 'both'] }` (hidden settings keep their value). */
  when?: Readonly<Record<string, readonly (string | boolean | number)[]>>
}

/** A tunable parameter. The editor shows it as a control on the behavior's card. */
export type ParamSpecInput =
  /** `zero`: what 0 means when the behavior works the value out itself (the card shows it instead of 0, e.g. "Automatic"). */
  | (ParamCommon & { type: 'number'; default: number; min?: number; max?: number; step?: number; unit?: string; zero?: string })
  | (ParamCommon & { type: 'boolean'; default: boolean })
  | (ParamCommon & { type: 'string'; default: string; multiline?: boolean })
  | (ParamCommon & {
      type: 'select'
      default: string
      options: readonly (string | { readonly value: string; readonly label: string })[]
      /** 'transition': the card shows the choices as moving pictures of scene transitions (values: fade, dissolve, iris, wipe, pixelate, shutter, none; others as words), a picture of the project's own (its path is the value), and "Try it". */
      picker?: 'transition'
    })
  /** Hex color string like "#ffcc00". */
  | (ParamCommon & { type: 'color'; default: string })
  | (ParamCommon & { type: 'vec3'; default: readonly [number, number, number] })
  /**
   * Another entity of the scene; the value is that Entity (or null). Default is always null.
   * `auto` says what an empty value means when the behavior finds one itself (first with one of
   * these behaviors, else this tag, else this component): the editor then shows "Automatic: <name>".
   */
  | (ParamCommon & { type: 'entity'; default?: null; auto?: { behaviors?: string[]; tag?: string; component?: 'camera' | 'light' | 'model' | 'sprite' | 'mesh' | 'body' | 'collider' }; /** The editor's picker offers only objects with this part (e.g. 'path'). */ pick?: 'path' | 'camera' | 'light' | 'model' | 'sprite' | 'mesh' | 'body' | 'collider' | 'sequence' })
  /** A keyboard key or mouse button code: "Space", "KeyE", "ShiftLeft", "Mouse0". Prefer `action`. */
  | (ParamCommon & { type: 'key'; default: string })
  /**
   * One of the project's input actions (controls.json), e.g. "jump". The user picks it from a list.
   * With `kind` only actions of that kind are offered, and the value is typed for it:
   * `input.pressed(params.jumpAction)`, `input.direction(params.moveAction)`.
   */
  | (ParamCommon & { type: 'action'; default: string; kind?: ActionKind })
  /** A reusable object of the project (its .object.json path; empty: none): `game.spawn(params.enemy)`. The user picks it from a list. */
  | (ParamCommon & { type: 'object'; default: string })
  /** A sound ("builtin:coin", a .sound.json or an audio file; empty: none): `game.sound.play(params.hit)`. The user picks it from a list. */
  | (ParamCommon & { type: 'sound'; default: string })
  /** A particle effect ("dust-puff", "builtin:dust-puff" or an .effect.json path; empty: none): `game.effects.spawn(params.hitEffect, position)`. The user picks it from the effect picker. */
  | (ParamCommon & { type: 'effect'; default: string })
  /**
   * Game data, picked from a list with pictures: `of: 'row'` (default) a row as "table/id" (`game.data.item(params.item)`,
   * `table` limits it to one table), `'table'` a table's id, `'inventory'` an inventory kind's id. Empty: none.
   */
  | (ParamCommon & { type: 'data'; default: string; of?: 'row' | 'table' | 'inventory'; table?: string })
  /**
   * A list the user edits on the card (add, remove, reorder). `item`: a list of single values,
   * e.g. `{ type: 'list', item: { type: 'sound' }, default: ['builtin:coin'] }` -> `readonly string[]`.
   * `fields`: a table whose rows are records, e.g. a wave list
   * `{ type: 'list', itemLabel: 'Wave', fields: { enemy: { type: 'object' }, count: { type: 'number', default: 3, min: 1 } }, default: [{ enemy: 'assets/objects/slime.object.json', count: 5 }] }`
   * -> `readonly { enemy: string; count: number }[]`. Rows may leave fields out (they get the field's default).
   */
  | (ParamCommon & ListCommon & { type: 'list'; item: ListItemInput; fields?: never; default?: readonly unknown[] })
  | (ParamCommon & ListCommon & { type: 'list'; fields: Readonly<Record<string, ListItemInput>>; item?: never; default?: readonly Readonly<Record<string, unknown>>[] })

interface ListCommon {
  /** Fewest / most items the user can leave (the card disables Remove / Add at the limit). */
  min?: number
  max?: number
  /** What one item is called, e.g. "Wave": rows read "Wave 1", "Wave 2" and the button "Add wave". */
  itemLabel?: string
}

interface ListItemCommon {
  /** Column heading (tables) or the item's name. */
  label?: string
  description?: string
}

/** One item of a list (or one field of a table row): a simple parameter type. `default` is what a new item gets (else 0, off, empty, the first option). */
export type ListItemInput =
  | (ListItemCommon & { type: 'number'; default?: number; min?: number; max?: number; step?: number; unit?: string })
  | (ListItemCommon & { type: 'boolean'; default?: boolean })
  | (ListItemCommon & { type: 'string'; default?: string; multiline?: boolean })
  | (ListItemCommon & { type: 'select'; default?: string; options: readonly (string | { readonly value: string; readonly label: string })[] })
  | (ListItemCommon & { type: 'color'; default?: string })
  | (ListItemCommon & { type: 'vec3'; default?: readonly [number, number, number] })
  | (ListItemCommon & { type: 'entity'; default?: null })
  | (ListItemCommon & { type: 'key'; default?: string })
  | (ListItemCommon & { type: 'action'; default?: string; kind?: ActionKind })
  | (ListItemCommon & { type: 'object'; default?: string })
  | (ListItemCommon & { type: 'sound'; default?: string })
  | (ListItemCommon & { type: 'effect'; default?: string })

export type ParamSpecs = Record<string, ParamSpecInput>

type SelectValue<O> = O extends string ? O : O extends { readonly value: infer V } ? V : never

/** Runtime value of a parameter: number, boolean, string, Vector3 (vec3), Entity | null (entity), readonly arrays (list). */
export type ParamValue<S> = S extends { type: 'list'; fields: infer F extends Readonly<Record<string, ListItemInput>> }
  ? readonly { readonly [K in keyof F]: ParamValue<F[K]> }[]
  : S extends { type: 'list'; item: infer I extends ListItemInput }
    ? readonly ParamValue<I>[]
    : ParamValueSimple<S>

type ParamValueSimple<S> = S extends { type: 'number' }
  ? number
  : S extends { type: 'boolean' }
    ? boolean
    : S extends { type: 'select'; options: readonly (infer O)[] }
      ? SelectValue<O>
      : S extends { type: 'vec3' }
        ? Vector3
        : S extends { type: 'entity' }
          ? Entity | null
          : S extends { type: 'action'; kind: infer K extends ActionKind }
            ? ActionName<K>
            : S extends { type: 'action' }
              ? ActionName
              : S extends { type: 'string' | 'color' | 'key' | 'object' | 'sound' | 'effect' | 'data' }
            ? string
            : never

/** Live parameter values. They change in place while the user tunes them; never write to them. */
export type Params<P extends ParamSpecs> = { readonly [K in keyof P]: ParamValue<P[K]> }

// --- behaviors -------------------------------------------------------------------

/** Lifecycle hooks a behavior's `setup` may return. All are optional. dt is in seconds. */
export interface BehaviorHooks {
  /** Any other member is the behavior's public API, reachable through `entity.get(...)`. */
  [member: string]: unknown
  /** Once, after every behavior of the scene (or of a spawned entity) has run `setup`. Look up other behaviors here. */
  start?(): void
  /** Every frame, before rendering. Use for input, gameplay and animation. */
  update?(dt: number): void
  /** At a fixed 60 steps per second, right before physics. Use for forces, velocities and character movement. */
  fixedUpdate?(dt: number): void
  /** Every frame after `update` and physics. Use for cameras that follow things. */
  lateUpdate?(dt: number): void
  /**
   * Every frame while the game is paused (`game.pause()`), instead of the other
   * hooks, with real seconds: for a menu of your own. Keys pressed while paused
   * are forgotten when the game resumes.
   */
  pausedUpdate?(dt: number): void
  /** This entity's collider started touching `other`'s solid collider. */
  onCollisionEnter?(other: Entity): void
  onCollisionExit?(other: Entity): void
  /** This entity entered a trigger collider, or `other` entered this entity's trigger. */
  onTriggerEnter?(other: Entity): void
  onTriggerExit?(other: Entity): void
  /** The entity (or its scene) is being destroyed. Undo anything not created through the engine. */
  destroy?(): void
  /**
   * The user changed this object by hand while the game is paused in the editor (or during Play):
   * moved, turned or sized it, changed its settings or parts. Runs right after the change, even while
   * paused. Behaviors that remember where it started (a platform's start, a home point, a base
   * position) or a look they applied read it again here; the paused game then shows it at once.
   */
  edited?(change: EditChange): void
}

/** What the user changed by hand (`edited` hook). */
export interface EditChange {
  /** It was moved, turned or sized: its local position, rotation and scale just before (the new ones are on the entity). */
  transform?: { position: Vector3; quaternion: Quaternion; scale: Vector3 }
  /** Names of this behavior's parameters that changed. */
  params?: string[]
  /** Components that changed ("sprite", "mesh", "uiPlace", "name", "enabled"...). */
  components?: string[]
}

export interface BehaviorContext<P extends ParamSpecs> {
  /** The entity this behavior is attached to. */
  entity: Entity
  /** Live parameter values (defaults overlaid with the user's settings). */
  params: Params<P>
  game: Game
}

export interface BehaviorConfig<P extends ParamSpecs, I extends BehaviorHooks> {
  /** Unique PascalCase name. Scene files refer to the behavior by this name. */
  name: string
  /** Plain-language summary for the user, shown on the behavior's card. */
  description?: string
  /** Tunable parameters, in display order. */
  params?: P
  /**
   * Built-in parts the entity must have, e.g. `{ collider: {} }` or `{ body: { kind: 'kinematic' }, collider: {} }`
   * (settings as in scene files; `{}` is the defaults). Adding the behavior in the editor adds the missing ones.
   */
  needs?: BehaviorNeeds
  /** Where the inspector's Add list puts it: "Characters", "Enemies", "Things", "Rules", "HUD". Omitted: with the project's own behaviors. */
  category?: string
  /** Things that happen to it that links can follow (`fire(game, entity, "opened")` from engine), e.g. [{ name: "opened", label: "Opened" }]. */
  events?: readonly LinkPointInput[]
  /** Members of its API a link can call (`api.open(by)`), e.g. [{ name: "open", label: "Open" }]. */
  actions?: readonly LinkPointInput[]
  /**
   * Runs once when the entity is created. Keep private state in local
   * variables and return the hooks, plus any functions other behaviors may
   * call through `entity.get(...)`.
   */
  setup(context: BehaviorContext<P>): I | void
}

declare const behaviorBrand: unique symbol

/** Built-in parts a behavior needs on its entity (see `BehaviorConfig.needs`). */
export interface BehaviorNeeds {
  body?: { kind?: 'dynamic' | 'static' | 'kinematic'; [setting: string]: unknown }
  collider?: { shape?: 'auto' | 'box' | 'sphere' | 'capsule' | 'cylinder' | 'mesh'; [setting: string]: unknown }
  /** Other behaviors that come with it when it is added in the editor (Enemy brings Health). */
  behaviors?: readonly string[]
}

/** An event or action offered to links: its name and how the card says it. */
export interface LinkPointInput {
  name: string
  label?: string
  /** Actions that take a value: what it means ("Message", "Amount"). */
  value?: string
}

/** A behavior definition, created by `defineBehavior`. */
export interface Behavior<P extends ParamSpecs = ParamSpecs, I extends BehaviorHooks = BehaviorHooks> {
  readonly name: string
  readonly description: string
  readonly params: P
  readonly needs: BehaviorNeeds
  readonly category?: string
  readonly events?: readonly LinkPointInput[]
  readonly actions?: readonly LinkPointInput[]
  readonly setup: (context: BehaviorContext<P>) => I | void
  readonly [behaviorBrand]: true
}

/** What `entity.get(SomeBehavior)` returns: the object returned by its `setup`. */
export type BehaviorApi<B> = B extends Behavior<any, infer I> ? I : never

// --- entities ---------------------------------------------------------------------

/** Where a position is nearest to a path. */
export interface PathClosest {
  /** The nearest point on the path (world space). */
  point: Vector3
  /** How far along the path it is (meters). */
  distance: number
  /** How far the position is from it (meters). */
  offset: number
}

/**
 * A Path object's route (`entity.path`), in world space: it follows the object when it moves.
 * Distances are meters along the path; open paths clamp them to 0..length, loops wrap around.
 */
export interface PathApi {
  readonly length: number
  /** A loop (its last point joins its first). */
  readonly closed: boolean
  /** Curved through its points (else straight lines between them). */
  readonly smooth: boolean
  /** Its points, in order (copies). */
  readonly points: readonly Vector3[]
  /** How far along the path each of its points is. */
  readonly pointDistances: readonly number[]
  pointAt(distance: number, target?: Vector3): Vector3
  /** The way the path runs there (length 1). */
  directionAt(distance: number, target?: Vector3): Vector3
  /** 0 is the start, 1 the end. */
  pointAtFraction(fraction: number, target?: Vector3): Vector3
  /** A distance brought onto the path (wrapped for loops, clamped for open paths). */
  wrap(distance: number): number
  closest(position: Vector3): PathClosest
  /** Points to walk through: its own points (straight), or about `spacing` m apart (smooth); `pingPong`: an open path there and back. */
  waypoints(spacing?: number, pingPong?: boolean): Vector3[]
}

/** Settings of a joint (the `joint` component's fields); `to` may be an entity or its id (null: the world). */
export type JointOptions = Partial<Omit<JointComponent, 'to'>> & { to?: Entity | string | null }

/**
 * The `joint` component's connection (`entity.joint`): a hinge, slider, rope, spring, ball joint or
 * weld holding this object to `target` (null: the world). Angles are degrees, slider and rope values
 * meters, all measured from where it started (see engine_reference "joints").
 */
export interface JointApi {
  readonly kind: JointKind
  /** What it is connected to; null: a fixed point in the world. */
  readonly target: Entity | null
  /** False once broken, when a side was destroyed, or when it could not be made (the console says why). */
  readonly connected: boolean
  /** Hinge: degrees turned from where it started (-180..180). Other kinds: 0. */
  readonly angle: number
  /** Slider: meters slid along its axis from where it started. Other kinds: 0. */
  readonly position: number
  /** Meters between the two anchors now (a rope's current length). */
  readonly distance: number
  /** Hinge (degrees per second) or slider (meters per second) motor speed; runs while `motorStrength` > 0. */
  motorSpeed: number
  /** How hard the motor drives (0: off). */
  motorStrength: number
  /** Hinge degrees or slider meters, [min, max]; null: free. */
  limits: readonly [number, number] | null
  /** Changes settings, e.g. `{ length: 2 }` or `{ to: other }`; it is remade where both sides are now when needed. */
  set(settings: JointOptions): void
  /** Lets go for good (a rope snapping, a door torn off). */
  break(): void
}

export interface Entity {
  /** Unique id in the scene (the id stored in the scene file). */
  readonly id: string
  name: string
  /** This entity's own on/off switch. Disabled entities and their children are hidden, not simulated and get no hooks. */
  enabled: boolean
  /** True when this entity and all of its parents are enabled and it is not destroyed. */
  readonly active: boolean
  readonly destroyed: boolean

  readonly parent: Entity | null
  readonly children: readonly Entity[]
  /** Moves the entity under another parent (null: the scene root). Keeps its world transform by default. */
  setParent(parent: Entity | null, keepWorldTransform?: boolean): void

  /** The entity's three.js object. Its children include the mesh, light and camera objects and child entities. */
  readonly object3D: Group
  /** The `mesh` component's object (it has its own material, safe to change). */
  readonly mesh: Mesh<BufferGeometry, MeshStandardMaterial> | null
  /**
   * The `light` component's three.js light. In 2D scenes whose shadows are on, `shadows` says whether it
   * casts shadows from walls, solid tiles and sprites that block light (true unless turned off).
   */
  readonly light: (Light & { shadows: boolean }) | null
  readonly camera: PerspectiveCamera | OrthographicCamera | null
  /** The `sprite` component's image and animation player, or null without one. */
  readonly sprite: Sprite | null
  /** 2D scenes with layers: id of the layer it is drawn in (its own, else its parent's, else the default). Set it to move the object. */
  layer: string
  /** The `model` component's 3D model and animation player, or null without one. */
  readonly model: Model | null
  /** The `terrain` component's ground: heights, paint layers, scattered objects (see engine_reference "terrain"). */
  readonly terrain: Terrain | null
  /** The `tilemap` component's map: cells, meaning, places, paths (see engine_reference "tilemaps"). */
  readonly tilemap: Tilemap | null
  /** Its 2D water (a Water area, or a tile map with living water): surface, splashes, settings (see engine_reference "water"). */
  readonly water: WaterBodyApi | null
  /** The `effect` component's player: `play()`, `stop()`, `burst(30)`, `amount`, `speed` (see engine_reference "effects"). */
  readonly effect: EffectPlayer | null
  /** Sounds from this object: `entity.sound.play('door')`, the `sound` component's sound (see engine_reference "sound"). */
  readonly sound: SoundPlayer
  /** Its Health behavior (gameplay kit): `amount`, `damage(1)`, `heal(1)`, `on('defeated', fn)`; null without one. */
  readonly health: HealthApi | null
  /** The `path` component's route in world space: `length`, `pointAt(d)`, `directionAt(d)`, `closest(pos)` (see engine_reference "paths"). */
  readonly path: PathApi | null
  /** The `joint` component's connection: `angle`, `motorSpeed`, `limits`, `set({...})`, `break()`; null without one (see engine_reference "joints"). */
  readonly joint: JointApi | null

  /**
   * Local transform (relative to the parent), the same objects as `object3D.position` etc. Rotation in radians.
   * For entities with a physics body: in `fixedUpdate` this is the exact simulation pose; in `update`,
   * `lateUpdate` and on screen it is smoothed between the last two physics steps; writing it there jumps (no smoothing).
   */
  readonly position: Vector3
  readonly rotation: Euler
  readonly quaternion: Quaternion
  readonly scale: Vector3
  getWorldPosition(target?: Vector3): Vector3
  getWorldQuaternion(target?: Quaternion): Quaternion
  /** World-space direction the entity faces (its local -Z axis), length 1. */
  getForward(target?: Vector3): Vector3
  /** World-space direction of the entity's local +X axis (2D: "right" of a sprite), length 1. */
  getRight(target?: Vector3): Vector3
  /** World-space direction of the entity's local +Y axis (2D: "up" of a sprite; the nose of a top-down ship drawn pointing up), length 1. */
  getUp(target?: Vector3): Vector3
  /** Turns the entity so it faces a world point or another entity (its -Z axis points at it). */
  lookAt(target: Vector3 | Entity): void

  /** Physics body, when the entity has a `body` or `collider` component. */
  readonly body: Body | null
  readonly collider: Collider | null

  /** A custom component's data (any key under `components` other than the built-in ones). Mutable. */
  data<T = any>(key: string): T | undefined
  setData(key: string, value: unknown): void
  /** Tags from the custom `tags` component (an array of strings). */
  readonly tags: readonly string[]
  hasTag(tag: string): boolean
  addTag(tag: string): void
  removeTag(tag: string): void

  /** Names of the attached behaviors, in execution order. */
  readonly behaviors: readonly string[]
  /** The public object returned by an attached behavior's `setup`, or null. Pass the imported behavior for full types. */
  get<B extends Behavior<any, any>>(behavior: B): BehaviorApi<B> | null
  get(name: string): { [member: string]: any } | null

  /** Removes the entity and its children from the game. Their behaviors' `destroy` hooks run first. */
  destroy(): void
  /**
   * Breaks the object into the pieces of its picture, then removes it: its sprite's art pixels burst apart
   * (`"pixel-burst"`, the default), crumble away (`"crumble"`), get sucked into a point (`"pixel-vortex"`) or
   * whatever an effect with a `shape: "picture"` part does, in their own colors. The sprite dissolves in step
   * with the pieces (all at once for a burst, piece by piece for a crumble). Without a sprite it plays the
   * effect where the object is and removes it at once. Returns the effect.
   */
  breakApart(effect?: string, options?: BreakApartOptions): SpawnedEffect
  /** Spawns a copy (components, behaviors with their parameters, current transform, children). */
  clone(options?: SpawnOptions): Entity
}

/** Options of `entity.breakApart`. */
export interface BreakApartOptions {
  /** Keep the object (dissolved, invisible) instead of removing it once its picture broke apart. */
  keep?: boolean
  /** Bigger or smaller effect (its speeds and spread; the pieces stay the picture's own size). */
  size?: number
  /** Recolors the effect's other parts around this color (the pieces keep the picture's colors). */
  color?: string
}

/** A sprite's dissolve settings (see `sprite.dissolve`). */
export interface SpriteDissolveSettings {
  /** 0 as drawn .. 1 all gone. */
  amount?: number
  /** The glowing edge where the art is going (hex). */
  edgeColor?: string
  /** How wide the edge is, a share of the way (0 none .. 0.5). */
  edgeWidth?: number
  /** `noise` pixel by pixel at random, `dither` an even pattern, `bottom` / `top` from that edge. */
  pattern?: 'noise' | 'dither' | 'bottom' | 'top'
}

/** How a sprite sways in the wind (see `sprite.sway`). */
export interface SpriteSwaySettings {
  /** How far it moves: 0 still, 0.5 a plant, 1 a lot, 2 at most. */
  amount?: number
  /** `bottom` its base stays put (plants), `top` it hangs and swings (banners, vines, lanterns), `whole` it bobs as one. */
  anchor?: 'bottom' | 'top' | 'whole'
  /** How much things passing through push it aside, 0..1. */
  touch?: number
  /** 0 soft and slow .. 1 stiff and quick. */
  stiffness?: number
  /** How fast its own flutter is (1 normal). */
  speed?: number
  /** An effect played where something pushes through it (e.g. "builtin:falling-leaves"); none without. */
  rustle?: string
}

/** How a sprite blocks 2D light (see `sprite.occluder`). */
export interface SpriteOccluderSettings {
  /** `art`: the art's own shape; `box`: a box at the bottom middle of the art (a trunk, a crate's base). */
  shape: 'art' | 'box'
  /** Box: width and height as parts of the art's frame (0..1). */
  size?: [number, number]
}

/** Options of `sprite.play`. */
export interface SpritePlayOptions {
  /** Start over even when this animation is already playing. Default false. */
  restart?: boolean
  /** Overrides the animation's own loop setting. */
  loop?: boolean
  /** Called once when a one-shot animation reaches its last frame (not when it is interrupted). */
  onFinish?: () => void
}

/**
 * A sprite's image and animation player. Animations follow game time (pause,
 * `time.scale`). Changes apply immediately and are kept by `clone()`.
 */
export interface Sprite {
  /** Project-relative image or sprite sheet path. Setting it loads the new image; until then the old one stays. */
  image: string
  /** True once the image is loaded and drawn (false while loading, without an image, or when it failed). */
  readonly ready: boolean
  /** Why the image could not be loaded, or null. */
  readonly error: string | null
  /** Plays an animation of the sheet. Repeated calls with the playing animation do nothing, so call it every frame if you like. False when there is no such animation. */
  play(name: string, options?: SpritePlayOptions): boolean
  /** Stops on the frame shown. */
  stop(): void
  /** Name of the current animation ('' when none). */
  readonly animation: string
  /**
   * Facing direction for art drawn in several directions ("down", "up-left"...; '' for none).
   * Playing "walk" then shows "walk@<direction>" (or its mirror, flipped) and plain "walk" otherwise;
   * a playing animation keeps its time when the facing changes.
   */
  direction: string
  /** Directions the art has (empty for one-direction art). */
  readonly directions: readonly string[]
  /**
   * Faces the direction nearest a vector (x right, y up; e.g. the movement), for 4, 8 or isometric
   * directions, without flickering at the boundary between two. One-direction art turns with flipX.
   * Returns the facing. A zero vector keeps the current one.
   */
  face(x: number, y: number): string
  /** Seconds into the current animation (already multiplied by speed). Set it to start sprites at different points, e.g. `Math.random()`. */
  time: number
  /** An animation is running (false once a one-shot animation ended, after `stop()`, or when showing a single frame). */
  readonly playing: boolean
  /** The last one-shot animation reached its end. */
  readonly finished: boolean
  /** Animation names of the sheet (empty until loaded). */
  readonly animations: readonly string[]
  /** Frame shown (index). Setting it (index, or name for hand-placed frames) stops the animation. */
  frame: number | string
  /** Number of frames in the sheet (0 until loaded). */
  readonly frameCount: number
  /** Animation speed multiplier (1 = the sheet's frame rate). */
  speed: number
  /**
   * Ground speed of an animation (default: the one playing) in world units (meters) per second at which
   * planted feet do not slide: the sheet's stride for the current facing, times `speed` and the entity's
   * scale. Baked sheets and layered characters have it for walk and run cycles; 0 when the art has none.
   * Move the entity at this speed while the animation plays.
   */
  speedOf(animation?: string): number
  /** Length of an animation (default: the one playing) in seconds at speed 1, for the current facing; 0 when there is none. */
  durationOf(animation?: string): number
  /** Mirror horizontally / vertically around the pivot (face left / right). */
  flipX: boolean
  flipY: boolean
  /** Tint multiplied with the image as a hex color ("#ffffff" leaves it unchanged). */
  color: string
  /** 0 invisible .. 1 opaque. */
  opacity: number
  /** Draw order among sprites at the same depth (Z); higher is in front. */
  order: number
  /**
   * How much of the art is eaten away: 0 as drawn .. 1 gone, in whole art pixels with a glowing edge (blobs on
   * painted art). Reads the amount; set an amount, or settings (`{ amount, edgeColor, edgeWidth, pattern }`).
   * Tween it: `game.tween(enemy.sprite, { dissolve: 1 }, { seconds: 0.8 })`.
   */
  get dissolve(): number
  set dissolve(value: number | SpriteDissolveSettings)
  /**
   * Sways with the scene's wind (`game.effects.wind`, gusts running across the scene) and bends where
   * things move through it, springing back: plants, banners, lanterns. Null when it stands still.
   * Set settings to start or change it (`{ amount: 0.5, anchor: 'top' }`, merged with what it has), null to stop
   * (copies made after that stay still too). See engine_reference "wind".
   */
  get sway(): Readonly<Required<Omit<SpriteSwaySettings, 'rustle'>>> & { readonly rustle?: string } | null
  set sway(value: SpriteSwaySettings | null)
  /** Shaded by the scene's lights (with the sheet's normal map) instead of showing the image as drawn. */
  lit: boolean
  /**
   * 2D shadows: how it blocks light when the scene's shadows are on (null: light passes it). Set `true` or
   * `"art"` (its shape), `"box"` (a box at its base), `{ shape, size: [w, h] }`, or `null` / `false`.
   * Lasts until the scene loads again. See engine_reference "light2d-shadows".
   */
  get occluder(): SpriteOccluderSettings | null
  set occluder(value: boolean | 'art' | 'box' | SpriteOccluderSettings | null)
  billboard: SpriteBillboard
  /** Size of the frame shown in world units (before the entity's scale): frame pixels / pixels per unit. */
  readonly width: number
  readonly height: number
  /** The sprite's three.js mesh (its material is shared by every sprite of the sheet: do not change it). */
  readonly object: Mesh<BufferGeometry, Material>
  /** Layered characters (`*.rig.json`): swap parts, hear animation events, find where parts are. Null for plain images and sheets. */
  readonly rig: SpriteRig | null
  /**
   * Gear on a layered character or a character baked from 3D (its items' worn models are baked with it):
   * shows an item of game data ("armor/iron-helmet") in a slot ("head"); null takes it off. Things equipped
   * through `game.inventories` show by themselves; this is for anyone else (an NPC). Same as `rig.wear`.
   */
  wear(slot: string, item: string | null): void
  /** What is worn now: slot -> "table/id" (equipped through inventories or `wear`). */
  readonly worn: Readonly<Record<string, string>>
  /** Color cycles (the sheet's and the sprite's own): pause, resume, speed them up, turn one off. */
  readonly cycles: SpriteCycles
}

/**
 * A sprite's color cycles: colors of the art that move along a ramp over
 * game time (water, lava, runes). They come from the sheet (`cycles` in
 * `*.sprite.json`, Pixel Studio's cycling ramps) and the sprite component's
 * own `cycles`. Runtime changes here are not saved.
 *
 *   entity.sprite.cycles.pause()             // freeze the colors
 *   entity.sprite.cycles.speed = 2           // twice as fast
 *   entity.sprite.cycles.enable('runes', false)
 */
export interface SpriteCycles {
  /** Names of the cycles ("cycle 1", "cycle 2"... for unnamed ones), on or off. */
  readonly names: readonly string[]
  /** Colors are moving (some cycle is on and not paused). */
  readonly playing: boolean
  /** Freezes the colors where they are. */
  pause(): void
  /** Moves them on again. */
  resume(): void
  /** Multiplier on every cycle's speed (1 = as set, 0 holds still). */
  speed: number
  /** Seconds the colors have moved (times speed). Set it to start sprites out of step, e.g. `Math.random() * 10`. */
  time: number
  /** Turns one cycle on (default) or off by name. False when the sprite has no cycle of that name. */
  enable(name: string, on?: boolean): boolean
}

/**
 * A layered character's parts at runtime. Part swaps recompose the
 * character in the background; the old look stays until the new one is ready.
 *
 *   entity.sprite.rig.equip('item', 'sword')          // show the "sword" variant of the item part
 *   entity.sprite.rig.on('hit', () => dealDamage())   // an animation event
 *   const tip = entity.sprite.rig.point('item.tip')   // world position of a named point
 */
export interface SpriteRig {
  /** Part names (empty until loaded). */
  readonly parts: readonly string[]
  /** Variant names of a part (empty when it has none or is unknown). */
  variants(part: string): readonly string[]
  /** Variant a part is forced to show, or null when the animations decide. */
  equipped(part: string): string | null
  /** Shows a variant of a part whatever the animations say ('' shows the part's own image); null gives the part back to the animations. */
  equip(part: string, variant: string | null): void
  /** Shows another project image as a part ('' hides the part); null restores the part's own images. */
  setPartImage(part: string, image: string | null): void
  /**
   * Gear: shows an item of game data ("armor/iron-helmet") in a slot ("head") on this character, where
   * the character's `gear` says (else where the inventory slot's "shows" points); null takes it off.
   * Things the player equips through `game.inventories` show by themselves; this is for anyone else
   * (an NPC). Its part is "gear:<slot>": `point('gear:hand')` is where the item's grip is.
   */
  wear(slot: string, item: string | null): void
  /** What is worn now: slot -> "table/id" (equipped through inventories or `wear`). */
  readonly worn: Readonly<Record<string, string>>
  /** Calls `fn` when an animation reaches a frame with this event ("*" for every event). Returns a function that stops listening. */
  on(event: string, fn: (event: string, animation: string) => void): () => void
  /**
   * World position of a part's joint ("armFront") or of one of its named points
   * ("item.tip", "armFront.hand") in the frame shown now, or null when there is
   * no such part or point (or the character is still loading).
   */
  point(name: string, target?: Vector3): Vector3 | null
  /** Rotation of a part in the frame shown, in radians (counter-clockwise, like `rotation.z`), mirrored with `flipX`. Null when unknown. */
  angle(part: string): number | null
  /** The same as `sprite.speedOf(animation)`. */
  speed(animation: string): number
  /**
   * Chains (a tail, tentacle or snake made with `chain` in the rig): how strongly a chain's wave
   * moves, 1 as made, 0 still, 2 twice as much. Chain segments are parts too: `point('tail#5')`.
   */
  setWave(chain: string, strength: number): void
  /** Wave strength of a chain (1 unless changed with `setWave`). */
  wave(chain: string): number
  /** Legs that step by themselves (`legs` in the rig): true keeps every foot where it is (an attack, a pounce). */
  legsPaused: boolean
  /** Whether the character is drawn live (it has chains or stepping legs that react to how it moves). */
  readonly live: boolean
}

/** Options of `model.play`. */
export interface ModelPlayOptions {
  /** Seconds to blend from the clip playing now. Default 0.2. */
  fade?: number
  /** Repeat the clip. Default true; false plays it once and holds its last frame. */
  loop?: boolean
  /** Speed of this clip (times `model.speed`). Default 1. */
  speed?: number
  /** Start over even when this clip is already playing. Default false. */
  restart?: boolean
  /** Called once when a one-shot clip (`loop: false`) reaches its end (not when it is interrupted). */
  onFinish?: () => void
}

/**
 * A 3D model and its animation player. Animations follow game time (pause,
 * `time.scale`). Changes apply immediately and are kept by `clone()`.
 *
 *   entity.model.play('Run', { fade: 0.2 })
 *   entity.model.play('Jump', { loop: false, onFinish: () => entity.model.play('Idle') })
 *   entity.model.attach(sword, 'Hand.R')     // the sword entity follows the hand
 */
export interface Model {
  /** Project-relative `.glb` / `.gltf` path. Setting it loads the new model; until then the old one stays. */
  file: string
  /** True once the model is loaded and drawn. */
  readonly ready: boolean
  /** Why the model could not be loaded, or null. */
  readonly error: string | null
  /** Plays an animation of the file, blending from the current one. Repeated calls with the playing clip do nothing, so calling it every frame is fine. False when there is no such clip. */
  play(name: string, options?: ModelPlayOptions): boolean
  /** Holds the pose shown. */
  stop(): void
  /** Stops every animation and shows the model's rest pose. */
  rest(): void
  /** Name of the current animation ('' when none). */
  readonly animation: string
  /** Animation names of the file (empty until loaded). */
  readonly animations: readonly string[]
  /** Animations with their length in seconds. */
  readonly clips: readonly { readonly name: string; readonly duration: number }[]
  /** Seconds into the current animation. Set it to jump (e.g. start models at different points). */
  time: number
  /** Length of the current animation in seconds (0 without one). */
  readonly duration: number
  /** An animation is advancing (false after `stop()`, once a one-shot ended, or in the rest pose). */
  readonly playing: boolean
  /** The last one-shot animation reached its end. */
  readonly finished: boolean
  /** Playback speed multiplier of every animation (1 = as authored). */
  speed: number
  /** Tint multiplied with the model's colors as a hex color ("#ffffff" leaves it unchanged). */
  color: string
  /** 0 invisible .. 1 solid; in between it is drawn see-through (cameras fade a character they come close to). Not saved. */
  opacity: number
  /** Bone names of the model's skeleton (empty until loaded or without a skeleton). */
  readonly bones: readonly string[]
  /** A bone or named node of the model (e.g. "Hand.R"), to read or move; null when there is none. */
  bone(name: string): import('three').Object3D | null
  /** World position of a bone or named node, or null when there is none. */
  boneWorldPosition(name: string, target?: Vector3): Vector3 | null
  /** World rotation of a bone or named node, or null when there is none. */
  boneWorldQuaternion(name: string, target?: Quaternion): Quaternion | null
  /**
   * Makes another entity follow a bone every frame (a sword in a hand, a hat
   * on a head). Its current local position, rotation and scale become its
   * offset from the bone. For entities without a dynamic body.
   */
  attach(entity: Entity, bone: string): void
  /** Stops an entity following a bone (it stays where it is). */
  detach(entity: Entity): void
  /** Size of the model's rest pose in meters, before the entity's scale (zero until loaded). */
  readonly size: Vector3
  /** The model's three.js objects (materials are shared by every copy of the file unless tinted: do not change them). */
  readonly object: import('three').Object3D | null
  // --- character animation (see engine_reference "characters") ---
  /**
   * The character animator: give it intent each frame (`move(velocity)`, `grounded`, `do('attack')`,
   * `hit()`, `die()`) and it picks, blends and layers the clips itself. Clips are assigned
   * automatically from the model's animations; `<model>.animator.json` overrides them. Created on first use.
   */
  readonly animator: CharacterAnimator
  /**
   * A layer of animation over the others, created on first use ("base" is what `play` uses).
   * `mask`: 'full' (default), 'upperBody', 'lowerBody', 'arms', 'leftArm', 'rightArm', 'head', 'spine',
   * or bone names. `mode`: 'override' (default) or 'additive' (adds the clip's change from its first frame).
   */
  layer(name: string, options?: { mask?: AnimationMask; mode?: 'override' | 'additive'; weight?: number }): AnimationLayer
  /** A weighted mix of clips on the base layer, e.g. `{ Walk: 0.7, Run: 0.3 }` (normalized; cycles kept in step unless `sync: false`). Call it every frame. */
  blend(weights: Readonly<Record<string, number>>, options?: AnimationBlendOptions): boolean
  /** Calls `fn` on animation events: "footstep" (with `foot`), "hit" (an attack's strike), "jump", "land", or names from the animator file. "*" for all. Returns a function that stops it. */
  on(event: string, fn: (event: AnimationEvent) => void): () => void
  /** World-space travel (meters) of this frame's root-motion clips (played with `rootMotion: true`): move the character by it. */
  rootMotion(target?: Vector3): Vector3
}

/** Which bones a layer moves: a body part, or bone names (each with everything under it). */
export type AnimationMask = 'full' | 'upperBody' | 'lowerBody' | 'arms' | 'leftArm' | 'rightArm' | 'head' | 'spine' | readonly string[]

export interface AnimationPlayOptions {
  /** Seconds to blend from what the layer plays. Default 0.2. */
  fade?: number
  /** Shape of the blend: 'smooth' (default), 'linear', 'easeIn', 'easeOut'. */
  curve?: 'linear' | 'smooth' | 'easeIn' | 'easeOut'
  /** Default true. */
  loop?: boolean
  /** Negative plays backward. Default 1. */
  speed?: number
  restart?: boolean
  /** Seconds into the clip to start from. */
  from?: number
  /** After a one-shot: 'return' (default on layers: fade out; base: back to what played before) or 'hold' its last frame. */
  then?: 'hold' | 'return'
  /** Seconds to blend back when returning. */
  fadeOut?: number
  /** Report the root's travel (`model.rootMotion()`) instead of keeping the clip in place. */
  rootMotion?: boolean
  onFinish?: () => void
}

export interface AnimationBlendOptions {
  /** Keep cycles in step (walk, run). Default true. */
  sync?: boolean
  fade?: number
  speed?: number
}

/** One layer of a model's animation (see `model.layer`). */
export interface AnimationLayer {
  readonly name: string
  mask: AnimationMask
  readonly mode: 'override' | 'additive'
  /** 0..1; setting it jumps, `fadeTo` blends. */
  weight: number
  fadeTo(weight: number, seconds?: number): void
  /** How much the legs follow this layer, 0..1 (0: an upper-body action while the legs keep running). */
  lowerBody: number
  /** Plays a clip, crossfading. Repeating the playing clip does nothing. False when there is no such clip. */
  play(clip: string, options?: AnimationPlayOptions): boolean
  blend(weights: Readonly<Record<string, number>>, options?: AnimationBlendOptions): boolean
  /** Fades the layer out (the base layer holds its pose). */
  stop(fade?: number): void
  /** The clip with the most weight ('' when none). */
  readonly clip: string
  time: number
  readonly duration: number
  speed: number
  readonly finished: boolean
}

export interface AnimationEvent {
  name: string
  clip: string
  layer: string
  foot: 'left' | 'right' | null
}

/** What a character animator shows: 'idle', 'walk', 'run', 'sprint', 'crouch', 'sneak', 'jump', 'fall', 'land', 'swim', 'dead'. */
export type CharacterState = 'idle' | 'walk' | 'run' | 'sprint' | 'crouch' | 'sneak' | 'jump' | 'fall' | 'land' | 'swim' | 'dead'

/**
 * Turns plain intent into animation (`entity.model.animator`). Set the intent every frame;
 * the animator blends idle → walk → run → sprint by speed with feet that don't slide, plays
 * jumps from the push-off and landings from the contact, actions over the body (the legs keep
 * running when the character moves), flinches, deaths.
 *
 *   animator.move(character.velocity)     // world velocity, m/s
 *   animator.grounded = character.grounded
 *   animator.verticalSpeed = velocity.y
 *   if (input.pressed('primary')) animator.do('attack')
 */
export interface CharacterAnimator {
  /** Ground velocity in world space (m/s); only the horizontal part counts. */
  move(velocity: Vector3): void
  grounded: boolean
  /** Up (+) / down (-) speed, m/s. */
  verticalSpeed: number
  crouching: boolean
  swimming: boolean
  /** The character took off: plays the jump from its push-off. */
  jump(): void
  /**
   * An action: 'attack' (variants in turn: a combo), 'roll', 'cast', 'interact' or one named in the
   * animator file. False when there is no clip for it or something more important plays (then it is
   * remembered for 0.3 s).
   */
  do(action: string, options?: { speed?: number; body?: 'auto' | 'upper' | 'full'; onEnd?: () => void }): boolean
  /** Holds an action at its pose while `on` (a raised guard: `hold('block', blocking)`), played out when released. */
  hold(action: string, on: boolean, at?: number): void
  /** A flinch on the upper body (the legs keep going); `heavy` for a full-body hit that stops the action. */
  hit(options?: { heavy?: boolean }): boolean
  die(): void
  revive(): void
  readonly state: CharacterState
  /** The action playing ('' when none). */
  readonly action: string
  /** Steering should stop (a roll, a heavy hit, using something, dead). */
  readonly locked: boolean
  readonly dead: boolean
  /** Ground speed (m/s, at the entity's scale) at which the feet of walk, run or sprint don't slide; 0 without such a clip. */
  speedOf(gait: 'walk' | 'run' | 'sprint' | 'sneak' | 'swim'): number
  /** The clips chosen for each situation (idle, walk, run, jump, attack...). Empty until the model loads. */
  readonly clips: Readonly<Record<string, readonly string[]>>
  /** Plain warnings: "No jump animation found: it will use the standing one." */
  readonly warnings: readonly string[]
  /** Clips showing now with their weights, heaviest first. */
  weights(): { clip: string; layer: string; weight: number }[]
}


export interface Body {
  /** dynamic: moved by physics. kinematic: moved by your code, pushes others. static: never moves. */
  kind: BodyKind
  /**
   * Linear velocity in m/s (dynamic bodies). Read it, or change it in place
   * (`velocity.y = 5`, `velocity.set(...)`); changes apply at the next physics step.
   */
  readonly velocity: Vector3
  /** Angular velocity in radians/s around each world axis. Writable in place like `velocity`. */
  readonly angularVelocity: Vector3
  /** Kilograms. */
  mass: number
  gravityScale: number
  linearDamping: number
  angularDamping: number
  /** When true, physics never rotates the body. */
  lockRotation: boolean
  /** Instant push in newton-seconds (kg·m/s), optionally at a world point. Good for jumps, hits and explosions. */
  applyImpulse(impulse: Vector3, worldPoint?: Vector3): void
  /** Continuous push in newtons for the next physics step only; call it in every `fixedUpdate` while it should act. */
  applyForce(force: Vector3, worldPoint?: Vector3): void
  applyTorqueImpulse(impulse: Vector3): void
  /** Moves the body (and entity) to a world position and optional rotation. Velocity is kept; call `stop()` to clear it. */
  teleport(position: Vector3, rotation?: Quaternion): void
  /** Sets both velocities to zero. */
  stop(): void
  readonly sleeping: boolean
  wakeUp(): void
  /** The underlying Rapier rigid body, for anything the engine does not cover. */
  readonly raw: RAPIER.RigidBody
}

export interface Collider {
  /** The actual shape used (`auto` resolved). */
  readonly shape: Exclude<ColliderShape, 'auto'> | 'cone' | 'hull'
  /** Triggers report overlaps (`onTriggerEnter`) but nothing collides with them. */
  trigger: boolean
  friction: number
  /** 0 does not bounce, 1 keeps all of its speed. */
  bounciness: number
  /** The underlying Rapier collider. */
  readonly raw: RAPIER.Collider
}

// --- physics ---------------------------------------------------------------------

export interface QueryOptions {
  /** Entities to ignore (e.g. the one casting the ray). */
  exclude?: Entity | readonly Entity[]
  /** Also hit trigger colliders. Default false. */
  includeTriggers?: boolean
}

export interface RaycastHit {
  entity: Entity
  /** World-space hit point. */
  point: Vector3
  /** World-space surface normal at the hit point. */
  normal: Vector3
  /** Meters from the ray origin. */
  distance: number
}

export interface CharacterOptions {
  /** Highest ledge the character steps up onto, in meters. Default 0.35. */
  stepHeight?: number
  /**
   * Free room needed on top of a step before it steps up, in meters. Default
   * in 3D: its collider's radius, at most 0.2 (a sliver lets a round bottom
   * roll over the rest of an edge, climbing more than `stepHeight`); 2D: 0.05.
   */
  stepMinWidth?: number
  /** Steepest slope it can walk up, in RADIANS. Default 45° (Math.PI / 4). */
  maxSlope?: number
  /** Stays glued to the ground when walking down slopes and steps up to this distance, in meters. Default 0.3. */
  snapToGround?: number
  /** Pushes dynamic bodies it walks into. Default true. */
  pushBodies?: boolean
  /**
   * 3D: another character's head counts as ground (it can stand and jump
   * on it). Default false: it slides off, and can't jump again from there
   * (enemies pinned against a wall made a ladder over it). 2D ignores this.
   */
  standOnCharacters?: boolean
  /**
   * 3D: stopped dead by something met nearly head-on that a sidestep of at
   * most this many meters clears (a post, a crate, a door's edge), it slips
   * round that side instead of standing there pushing. A long wall or a
   * corner still stops it. Default 0 (off: characters steered by code, such
   * as enemies on a path, keep their own way); the player characters
   * (ThirdPersonCharacter, FirstPersonCharacter) use 0.9. 2D ignores this.
   */
  slipAround?: number
  /**
   * 'rounded-box' stands it on a box with slightly rounded edges fitted to
   * its collider's bounds (2D platformers: tile corners can't catch a round
   * bottom, so it never perches on or sinks over a corner). Default
   * 'collider': the collider's own shape.
   */
  shape?: 'collider' | 'rounded-box'
  /** With shape 'rounded-box': how rounded its edges are, meters. Default 0.04. */
  rounding?: number
}

export interface CharacterMoveOptions {
  /** Objects this move goes through (called for the objects it would touch). */
  passThrough?: (entity: Entity) => boolean
}

/** Moves an entity with a collider the way a game character moves: blocked by walls, sliding along them, climbing slopes and steps. */
export interface Character {
  readonly entity: Entity
  /**
   * Moves by `velocity * dt` (velocity in m/s, world space), resolving
   * collisions. Call it once per `fixedUpdate`. Gravity is not applied for
   * you: add it to your vertical velocity. `options.passThrough` lets it
   * move through some objects for this move (one-way platforms: return true
   * for a platform while the character is below its top or moving up).
   */
  move(velocity: Vector3, dt: number, options?: CharacterMoveOptions): void
  /** True when the last move ended standing on ground. */
  readonly grounded: boolean
  /** The velocity actually achieved by the last move, after collisions (m/s). */
  readonly velocity: Vector3
  /** The underlying Rapier character controller. */
  readonly raw: RAPIER.KinematicCharacterController
}

export interface Physics {
  /** World gravity in m/s² (default 0, -9.81, 0). Change it in place. */
  readonly gravity: Vector3
  /** First collider hit by a ray from `origin` along `direction` (any length), within `maxDistance` meters (default 1000). */
  raycast(origin: Vector3, direction: Vector3, maxDistance?: number, options?: QueryOptions): RaycastHit | null
  /**
   * First collider a sphere of `radius` meets when swept from `origin` along `direction`, within
   * `maxDistance` meters (default 1000): a "thick ray" (cameras keeping clear of walls, wide shots).
   * `distance` is how far the sphere's center travelled (0 when it starts in something and moves deeper; touching
   * something at the start and moving away from it is no hit); `point` is
   * the sphere's center then; `normal` faces back toward it.
   */
  sphereCast(origin: Vector3, direction: Vector3, radius: number, maxDistance?: number, options?: QueryOptions): RaycastHit | null
  /** Entities whose colliders overlap a sphere (world space, radius in meters). */
  overlapSphere(center: Vector3, radius: number, options?: QueryOptions): Entity[]
  /** Entities whose colliders overlap a box; `size` is its full width, height and depth. */
  overlapBox(center: Vector3, size: Vector3, rotation?: Quaternion, options?: QueryOptions): Entity[]
  /** Entities whose colliders contain a point (e.g. what is under the mouse: `overlapPoint(game.pointerToWorld())`). */
  overlapPoint(point: Vector3, options?: QueryOptions): Entity[]
  /**
   * Turns an entity with a (non-trigger) collider into a character moved by
   * `character.move()`. Its body becomes kinematic (a dynamic body is an
   * error). Calling it again returns the same character.
   */
  addCharacter(entity: Entity, options?: CharacterOptions): Character
  /**
   * Connects an entity with a body to another (`to`, null: the world) with a joint, like a `joint`
   * component: `physics.connect(lamp, { kind: 'rope', to: hook, length: 2 })`. Replaces a joint it has.
   */
  connect(entity: Entity, joint: JointOptions & { kind: JointKind | string }): JointApi
  /** The Rapier world and module, for joints, custom shapes and anything else. */
  readonly world: RAPIER.World
  readonly RAPIER: typeof RAPIER
}

// --- input -----------------------------------------------------------------------

declare const actionKind: unique symbol
/**
 * Name of one of the project's input actions (controls.json), e.g. "jump".
 * Plain strings work everywhere; the optional kind (from an `action`
 * parameter with `kind`) lets TypeScript catch reading a button as a direction.
 */
export type ActionName<K extends ActionKind = ActionKind> = string & { readonly [actionKind]?: K }
export type ButtonAction = ActionName<'button'>
export type DirectionAction = ActionName<'direction'>
export type AmountAction = ActionName<'amount'>

/** What the player used last: the keyboard and mouse, or a controller. */
export type InputDevice = 'keyboard' | 'gamepad'

/**
 * Game code reads the project's named actions, never raw keys: what triggers
 * each action (keys, mouse, controller buttons and sticks) lives in
 * controls.json, which the user edits on the Controls screen. Every project
 * has `move`, `look`, `jump`, `sprint`, `interact`, `primary`, `secondary`,
 * `crouch`, `dodge` and `pause` until it changes them. An unknown action name logs a warning
 * listing the actions that exist.
 *
 * The button functions also accept raw codes, for the rare case that needs a
 * fixed key: keyboard `KeyboardEvent.code` ("KeyW", "Space", "Digit1"),
 * "Mouse0" (left), "Mouse1" (middle), "Mouse2" (right), controller
 * "GamepadA", "GamepadB", "GamepadX", "GamepadY", "GamepadLB", "GamepadRB",
 * "GamepadLT", "GamepadRT", "GamepadBack", "GamepadStart", "GamepadLS",
 * "GamepadRS", "GamepadUp", "GamepadDown", "GamepadLeft", "GamepadRight".
 * Action ids start with a lowercase letter, codes with a capital.
 */
export interface Input {
  /** A button action ("jump") is held right now. */
  down(action: ButtonAction): boolean
  /** A button action went down since the last frame (in `fixedUpdate`: since the last fixed step). */
  pressed(action: ButtonAction): boolean
  /** A button action went up since the last frame (in `fixedUpdate`: since the last fixed step). */
  released(action: ButtonAction): boolean
  /**
   * A direction action ("move"): x = right, y = up/forward, length at most 1.
   * Directions with a mouse binding ("look") are screen pixels instead, like
   * mouse movement (x = right, y = DOWN): the movement since the last frame
   * (in `fixedUpdate`: since the last fixed step), sticks counting as
   * `stickLookSpeed` pixels per second. The Vector2 is updated in place every
   * frame: read it, do not change it.
   */
  direction(action: DirectionAction): Vector2
  /** An amount action ("throttle"): -1..1 (0..1 without a negative side). Wheel bindings add the notches scrolled since the last frame, up = +1. */
  amount(action: AmountAction): number
  /**
   * The keyboard keys of a direction action's key bindings, per way: for the default "move",
   * `{ up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: [...], right: [...] }`. For
   * code that gives one way of a direction a button's job (↑ also jumps in a side view):
   * `input.pressed(code)` and `input.down(code)` take these codes.
   */
  keysOf(action: DirectionAction): { up: string[]; down: string[]; left: string[]; right: string[] }
  /** `direction('move')`. */
  readonly move: Vector2
  /** `direction('look')`: screen pixels since the last frame, x = right, y = down (mouse and right stick). */
  readonly look: Vector2
  /**
   * What triggers an action on the device the player is using, for prompts:
   * "Space", "E", "Left mouse button", "A", "Cross", "WASD", "Left stick".
   * Changes when the player switches between keyboard and controller, and
   * follows the controller's labels (Xbox, PlayStation, Switch).
   */
  hint(action: ActionName, device?: InputDevice): string
  /** The device used last ('keyboard' includes the mouse). Prompts should follow it. */
  readonly device: InputDevice
  /** Labels of the controller in use: 'xbox', 'playstation' or 'switch'; null when none is connected. */
  readonly gamepadLayout: GamepadLayout | null
  /** Rumbles the controller in use: strength 0..1 (default 0.5) for `seconds` (default 0.2). Does nothing on the keyboard, without support, or when the player turned vibration off. */
  vibrate(strength?: number, seconds?: number): void
  /** Raw mouse wheel since the last frame (in `fixedUpdate`: since the last fixed step) in pixels; positive = scrolled down / towards the user. */
  readonly wheel: number
  /** Pointer position in CSS pixels from the top-left of the game view. */
  readonly pointer: Vector2
  /** Pointer position in normalized device coordinates (-1..1, y up), for THREE.Raycaster. */
  readonly pointerNdc: Vector2
  readonly pointerLocked: boolean
  /** Captures the mouse for mouse-look (hides the cursor). Works right after a click, e.g. when `pressed('primary')`. Esc releases it. */
  lockPointer(): void
  unlockPointer(): void
  /** The controller in use (standard mapping), for anything beyond actions; null when none is connected. */
  readonly gamepad: Gamepad | null
}

// --- game ------------------------------------------------------------------------

export interface Time {
  /** Seconds since the last frame, scaled by `scale` (0 while the game is paused: `game.pause()` or the editor's Pause). */
  readonly delta: number
  /** Seconds per fixed step (1/60). */
  readonly fixedDelta: number
  /** Scaled seconds since the scene started. */
  readonly elapsed: number
  /** Frames since the scene started. */
  readonly frame: number
  /** Game speed: 1 normal, 0.5 slow motion, 0 frozen (update still runs, with dt 0). */
  scale: number
  /** Real seconds since the last frame, ignoring `scale`. */
  readonly unscaledDelta: number
}

/**
 * Saved progress (`game.save`): one save per game, kept between plays (an
 * exported game keeps it for the player; the editor's Play keeps its own per
 * project: Play menu › Clear saved progress). GameRules saves by itself when
 * its "Save progress" is on: where the player is (scene and checkpoint), lives,
 * the inventory, what was collected or opened, and the values set here.
 */
export interface SaveData {
  /** A save exists (progress or values from an earlier time). */
  readonly exists: boolean
  /** The save has a place to continue from (Continue). */
  readonly hasProgress: boolean
  /** When it was last written (ms since 1970), or null. */
  readonly savedAt: number | null
  /** A value kept with the save, or `fallback` when there is none: `game.save.get('bestTime', 0)`. */
  get<T = unknown>(key: string, fallback?: T): T
  /** Keeps a value with the save (plain data: numbers, text, true/false, lists, objects). Written at the next save, when the game closes, or by `write()`. */
  set(key: string, value: unknown): void
  remove(key: string): void
  /** Saves now: where the player is, lives, the inventory, what was collected or opened, and the values set. False when it couldn't be kept. */
  write(): boolean
  /** Picks up the saved progress: loads its scene (with a fade) and puts everything back. False when there is none to continue. */
  continue(): Promise<boolean>
  /** Forgets the save and every value (a new game). */
  clear(): void
}

/** A sound group's volume the player sets: `master` scales them all. */
export type VolumeGroup = import('@shared/sound/format').SoundGroup | 'master'

/** One row of the player's controls (`game.settings.controls()`): an action (one way of a direction) and its keys now. */
export interface SettingsControl {
  action: string
  /** For a direction ("move"): which of its keys. */
  way?: 'up' | 'down' | 'left' | 'right'
  /** "Jump", "Move up". */
  label: string
  /** Its keyboard or mouse key(s), as shown ("Space"); "—" when none. */
  keyboard: string
  /** Its controller button(s), as shown ("A", "Left stick"). */
  gamepad: string
  /** The controller side can't be changed (a direction moves with the stick). */
  gamepadFixed: boolean
}

/** What `game.settings.rebind` did: a sentence to show the player, and which other action gave up the key. */
export interface SettingsRebind {
  ok: boolean
  /** "Jump: K. K was Interact's: Interact is now Space." / "Esc is kept for the menu." */
  message: string
  swapped?: { action: string; way?: 'up' | 'down' | 'left' | 'right' }
}

/**
 * The player's settings (`game.settings`): volumes, full screen, their own keys, and values a game
 * keeps with them. Kept between plays apart from saved progress (a new game keeps them). GameRules'
 * Settings screen (pause menu and title card) uses these; a game with menus of its own can too.
 */
export interface GameSettings {
  /** A group's volume as the player set it (0..1): master, music, effects, ambience, voices, interface. */
  volume(group: VolumeGroup): number
  /** Sets a group's volume now and keeps it. */
  setVolume(group: VolumeGroup, volume: number): void
  /** The game can switch full screen here (exported games; not Play in the editor). */
  readonly fullscreenAvailable: boolean
  readonly fullscreen: boolean
  /** Switches full screen (a web page allows it right after a key press or click). Resolves with whether it did. */
  setFullscreen(on: boolean): Promise<boolean>
  /** The actions a Settings screen offers to change, with their keys now (the character's and those the game reads). */
  controls(): SettingsControl[]
  /** Gives an action a key or controller button (`code`: "KeyK", "GamepadY", "Mouse1"); a direction takes a `way`. Another action that had it swaps. */
  rebind(action: string, code: string, way?: 'up' | 'down' | 'left' | 'right'): SettingsRebind
  /** The game's own keys again. */
  resetControls(): void
  /** Which actions `controls()` lists (null: automatic). */
  showControls(actions: string[] | null): void
  /** A value kept with the settings (not the save): `game.settings.get('subtitles', true)`. */
  get<T = unknown>(key: string, fallback?: T): T
  set(key: string, value: unknown): void
  /** Everything back to the game's defaults: volumes, keys and kept values. */
  reset(): void
}

/** How `game.loadScene` changes scenes. */
export interface SceneLoadOptions {
  /** Fade out and in: true (a short black fade), seconds, or `{ seconds, color }`. Default: no fade. */
  fade?: boolean | number | { seconds?: number; color?: string }
  /**
   * A transition out and in (instead of `fade`): a kind (`'iris'`, the scene's own color and times), a picture
   * (`'art/swirl.png'`: dark parts are covered first), one of your own (`game.transition.add`),
   * `true` (the scene's own: GameRules' "Scene change"), or options. See engine_reference "gameplay".
   */
  transition?: boolean | TransitionName | TransitionOptions
}

/** The kinds of scene transition; also the path of a project picture (dark parts are covered first) or the name of one of your own (`game.transition.add`). */
export type TransitionName = 'fade' | 'dissolve' | 'iris' | 'wipe' | 'pixelate' | 'shutter' | (string & {})

/** A scene transition; what is left out comes from the scene's own (GameRules' "Scene change"). */
export interface TransitionOptions {
  /** 'fade' | 'dissolve' (dots; whole art pixels in pixel art) | 'iris' (a circle closes on `at`) | 'wipe' | 'pixelate' | 'shutter' (blinds), a picture's path, a name given to `game.transition.add`, or 'none' (a cut). */
  kind?: TransitionName | 'none'
  /** Hex color the view is covered with. Default black. */
  color?: string
  /** Seconds out and back in, together (half each). */
  seconds?: number
  /** Seconds going out (covering) and coming in, each. */
  out?: number
  in?: number
  /** 'smooth' (default) | 'linear' | 'both' (gentle at both ends) | 'steps' (a few even steps, retro). */
  ease?: 'smooth' | 'linear' | 'both' | 'steps'
  /** Iris, wipe, shutter, a picture: a soft edge (dithered in pixel art) or a hard one. Default soft. */
  edge?: 'soft' | 'hard'
  /** Wipe, shutter: the way the color moves. Default 'right'. */
  direction?: 'right' | 'left' | 'up' | 'down' | 'up-right' | 'up-left' | 'down-right' | 'down-left'
  /** Wipe, shutter: the way as an angle (degrees clockwise from right on screen), instead of `direction`. */
  angle?: number
  /** Iris: where it closes and opens: 'player' (default), 'center', an object (or its name or id), or a point of the view `{ x, y }` (0..1 from the top-left). */
  at?: 'player' | 'center' | Entity | string | { x: number; y: number } | { object: string }
}

/**
 * `game.transition`: cover the view and uncover it yourself (a death that closes an iris on the
 * player, a cut to another place in the same scene). Runs on real time, so it plays while paused.
 *   await game.transition.out('iris'); player.position.copy(start); await game.transition.in()
 * Transitions of your own: a picture's path wherever a kind goes ('art/swirl.png': its dark parts are covered
 * first), or one drawn by code, then usable by name everywhere (GameRules' and Teleport's `transition` too):
 *   game.transition.add('ink', (context, { p, width, height, color, x, y }) => {
 *     context.fillStyle = color
 *     for (const b of blots) { context.beginPath(); context.arc(b.x * width, b.y * height, p * b.r * width, 0, 7); context.fill() }
 *   })
 */
export interface ScreenTransition {
  /** Covers the view (the scene's transition, a kind, or options). Resolves once covered. */
  out(transition?: TransitionName | TransitionOptions): Promise<void>
  /** Uncovers it (the same way it was covered, unless told otherwise). Resolves once clear. */
  in(transition?: TransitionName | TransitionOptions): Promise<void>
  /** Whether the view is covered (or being covered) now. */
  readonly covered: boolean
  /** Adds (or replaces) a transition drawn by your code: called each frame with an empty canvas over the view. At p 1 the view is always all `color`. */
  add(name: string, draw: (context: CanvasRenderingContext2D, moment: TransitionMoment) => void): void
}

/** One frame of a transition you draw. */
export interface TransitionMoment {
  /** 'out': covering, p rises 0 to 1; 'in': uncovering, p falls 1 to 0. */
  phase: 'out' | 'in'
  p: number
  /** The canvas over the view, device pixels. */
  width: number
  height: number
  /** Device pixels per CSS pixel; per art pixel in pixel art, else 0. */
  scale: number
  artPixel: number
  color: string
  /** Where the transition's `at` is (default the player), device pixels. */
  x: number
  y: number
  /** A picture of the view as covering began (null coming in). */
  view: CanvasImageSource | null
}

export interface Events {
  /** Calls `handler` for every `emit(name)`. Returns a function that unsubscribes. */
  on(name: string, handler: (payload: any) => void): () => void
  once(name: string, handler: (payload: any) => void): () => void
  emit(name: string, payload?: unknown): void
}

/** An entity in the same shape as in scene files (transform in DEGREES, arrays), plus optional children. */
export interface EntitySpec {
  /** Optional; must not exist yet. Generated when omitted. */
  id?: string
  name?: string
  enabled?: boolean
  transform?: {
    position?: [number, number, number]
    rotation?: [number, number, number]
    scale?: [number, number, number]
  }
  components?: ZodInput<typeof ComponentsSchema>
  children?: EntitySpec[]
}

export interface SpawnOptions {
  /** Parent entity (default: the scene root, or the source's parent when cloning). */
  parent?: Entity | null
  /** Local position, overriding the spec's transform ([x, y, z] in meters works too). */
  position?: Vector3 | [number, number, number]
  /** Local rotation, overriding the spec's transform ([x, y, z] is in DEGREES, like scene files). */
  rotation?: Quaternion | Euler | [number, number, number]
  /** Local scale: a number multiplies the spec's scale; a vector or [x, y, z] replaces it. */
  scale?: Vector3 | [number, number, number] | number
  /** Name of the new entity (default: the spec's or the object's name). */
  name?: string
}

export interface Game {
  readonly projectName: string
  /** Project-relative path of the running scene. */
  readonly scenePath: string
  /** The running scene's `mode`: in '2d' scenes physics runs on the z = 0 plane and Z is only draw order. */
  readonly sceneMode: SceneMode
  readonly scene: Scene
  readonly renderer: WebGLRenderer
  /** The camera being rendered. */
  readonly camera: PerspectiveCamera | OrthographicCamera
  /** Renders from another camera: an entity with a `camera` component, or any three.js camera. */
  setCamera(camera: Entity | PerspectiveCamera | OrthographicCamera): void
  /**
   * Draws the frame yourself instead of the engine: split screen, a minimap or mirror, portals (render targets), a pass of
   * your own before or after the scene, or a whole renderer of your own (raymarching, a canvas picture). `frame.view()` draws the
   * engine's picture with its look and effects, from any camera into any part of the screen, as often as you like:
   * `game.onDraw((f) => { f.view(playerOne, { x: 0, y: 0, width: 0.5, height: 1 }); f.view(playerTwo, { x: 0.5, y: 0, width: 0.5, height: 1 }) })`.
   * Returns what ends it; ends with the calling behavior's object.
   */
  onDraw(draw: (frame: import('./own-draw').DrawFrame) => void): () => void
  /**
   * World point under the pointer on the plane z = `planeZ` (default 0, the 2D game plane), seen from the
   * current camera. Writes into `target` when given. Aim and click-to-move in 2D.
   */
  pointerToWorld(target?: Vector3, planeZ?: number): Vector3
  readonly time: Time
  readonly input: Input
  readonly physics: Physics
  readonly events: Events

  /** Every entity in the scene (a new array each call). */
  readonly entities: readonly Entity[]
  getEntity(id: string): Entity | null
  /** First entity with this name. */
  findByName(name: string): Entity | null
  findByTag(tag: string): Entity[]
  findByBehavior(behavior: Behavior<any, any> | string): Entity[]
  /**
   * Creates an entity from scene-format data, clones an existing entity, or places a reusable
   * object by its path (`game.spawn('assets/objects/crate', { position: [0, 2, 0] })`; the
   * `.object.json` may be left out; behavior params of type `object` hold such a path).
   * Behaviors run `setup` and `start` before it returns; `entity.destroy()` removes it again.
   */
  spawn(source: EntitySpec | Entity | string, options?: SpawnOptions): Entity

  /** Calls `fn` once after `seconds` of game time. Returns a cancel function. */
  after(seconds: number, fn: () => void): () => void
  /** Calls `fn` every `seconds` of game time. Returns a cancel function. */
  every(seconds: number, fn: () => void): () => void
  /**
   * Changes values smoothly over game time with an easing curve: numbers, vectors, rotations
   * (quaternions slerp), colors. `game.tween(entity.position, { y: '+=1' }, { seconds: 0.4, ease: 'backOut' })`,
   * `game.tween(entity.scale, 1, { from: 0, ease: 'backOut' })` (pop in), `game.tween(entity.sprite, { opacity: 0 })`,
   * `game.tween(entity.light, { intensity: 0 })`, a bob: `{ repeat: true, yoyo: true, ease: 'sineInOut' }`.
   * Starts from where the value is; a new tween of the same value takes over (no stop needed). It is dropped
   * when its object is destroyed; moving an object with a body carries what stands on it. `await` it, or
   * `stop()`, `finish()`, `pause()`. Options and eases: engine_reference "tweens".
   */
  tween<T extends object>(target: T, to: TweenTo<T>, options?: TweenOptions<T>): Tween
  /**
   * Steps one after another, as one tween: tweens written in the list, seconds to wait, functions
   * to call, and lists that run together. `game.chain([game.tween(lid.rotation, { x: -1.2 }), 0.5, () => game.sound.play('chime')], { repeat: 1 })`.
   */
  chain(steps: readonly TweenStep[], options?: TweenGroupOptions): Tween
  /** Steps that run together, as one tween (ends with the longest). Same steps as `chain`. */
  parallel(steps: readonly TweenStep[], options?: TweenGroupOptions): Tween
  /**
   * The player of a Sequence object (the object, its id or name): its timeline made in the editor
   * or written as a `sequence` component. `await game.sequence('door-opens')?.play()`, `stop()`,
   * `seek(1.5)`, `time`, `skip()`; `play({ holdPlayer: true, skip: 'pause' })` for a cutscene. Null when
   * the object has no sequence. See engine_reference "sequences".
   */
  sequence(target: Entity | string): SequencePlayer | null

  /** HTML layer over the game view for HUD and menus. It ignores the mouse; set `pointer-events: auto` on clickable elements. */
  readonly ui: HTMLElement
  /** Adds HTML (a string or an element) to `ui`; it is removed when the calling behavior's entity is destroyed. */
  addUI(content: string | HTMLElement): HTMLElement
  /**
   * Menus, HUD panels and screens written as UI documents (`ui/<name>.ui.json`, drawn in the look of the
   * built-in screens; the user moves, sizes and restyles them by hand): `open('ui/shop.ui.json')`, `close()`,
   * `toggle`, `isOpen`, `node(file, id)` (read or change what a node shows), `data.set(key, value)` (what
   * `data.<key>` paths read), `on(event, fn)` (a button's event), `widget(name, render)`. See engine_reference "ui".
   */
  readonly screens: Screens
  /**
   * Switches to another scene (project-relative path). The current scene is destroyed first.
   * `{ fade: true }` fades out and in (seconds, or `{ seconds, color }`); `{ transition: 'iris' }` (or true, or
   * options: dissolve, wipe, pixelate, shutter...) plays a transition, the scene's own colors and times unless
   * given. The new scene shows only when it is built.
   */
  loadScene(path: string, options?: SceneLoadOptions): Promise<void>
  /**
   * Adds another scene's objects to the running one, under one new object that is returned: rooms and chunks that
   * stream in, a level inside a level, a shared HUD or lighting set. `const room = await game.addScene('scenes/room.scene.json',
   * { position: [20, 0, 0] })`; `room.destroy()` takes it all out again. As often as you like. The scene's own sky, look,
   * gravity and music are not used, and the camera stays (its cameras are there for `game.setCamera`). For objects made
   * many times, a reusable object with `spawn` is lighter.
   */
  addScene(path: string, options?: SpawnOptions): Promise<Entity>
  /**
   * Makes what your code will spawn or play later ready now, so the first explosion or the first of a new kind of enemy
   * does not stall a frame: `game.preload(['effects/burst.effect.json', 'assets/objects/crab', 'sounds/hit.sound.json'])`,
   * in `start()` or during a calm moment. Takes effects, reusable objects (with the pictures, models, effects and sounds
   * they use), sprites, pictures, models and sounds. What the scene's objects and parameters name is ready without it.
   */
  preload(names: string | readonly string[]): Promise<void>
  /** Covering and uncovering the view yourself: `await game.transition.out('iris')`, then `game.transition.in()`. */
  readonly transition: ScreenTransition
  /**
   * Pauses the game: game time stands still (no physics, timers, `update`), the world goes quiet
   * and the music soft, the mouse is let go. Behaviors' `pausedUpdate(dt)` still run (a menu).
   * GameRules opens its pause menu with the pause action by itself; call this for a menu of your own.
   */
  pause(): void
  /** Resumes after `pause()`. Keys pressed while paused are forgotten (the key that closes a menu doesn't jump). */
  resume(): void
  /** True while the game is paused by `pause()` (or GameRules' pause menu). */
  readonly paused: boolean
  /** Saved progress: `game.save.set('bestTime', 42)`, `get('bestTime', 0)`, `write()`, `continue()`, `clear()`. */
  readonly save: SaveData
  /** The player's settings, kept apart from the save: `settings.setVolume('music', 0.5)`, `rebind('jump', 'KeyK')`, `setFullscreen(true)`, `get`/`set`. */
  readonly settings: GameSettings
  /** URL of a project file (e.g. "assets/hero.glb") for loaders and fetch. */
  url(path: string): string
  /** The 3D world's time of day (turns the sun; sky, fog and shadows follow) and rendering quality. */
  readonly sky: SkyControl
  /** 2D scenes with layers: each layer live (opacity, tint, mix, parallax, drift, offset, light, fill, blur, haze, `fade(to, seconds)`); see engine_reference "layers". */
  readonly layers: Layers2D
  /** The scene's terrain (its first one), or null: `game.terrain?.heightAt(x, z)`, `layerAt(x, z)`, `raycast(origin, direction)`. */
  readonly terrain: Terrain | null
  /** The scene's tilemap (its first one), or null: `game.tilemap?.infoAt(x, y)`, `findPath(from, to)`, `places('building')`, `setTerrain(x, y, 'path')`. */
  readonly tilemap: Tilemap | null
  /** The scene's 2D water: `surfaceAt(x)` (bobbing), `depthAt(x, y)`, `contains(x, y)`, `splash(x, y, strength)`, `wave(x, y, velocity)`. */
  readonly water: Water
  /**
   * A shared material for a reference ("builtin:mossy-stone", a .material.json
   * file, an image), with its layers: `entity.mesh.material = game.material('builtin:snowy-rock')`.
   * Shared by everything that uses it: do not change its values. Decals are
   * objects with a `decal` component: `game.spawn({ components: { decal: { image: 'builtin:scorch' } } })`.
   */
  material(ref: string): MeshStandardMaterial
  /** Particle effects: `game.effects.spawn('explosion', position)` (one-shots clean themselves up), attach to objects and bones, `wind`. */
  readonly effects: Effects
  /** Sound: `game.sound.play('coin')`, `play('explosion', { at: position })`, footsteps, group volumes (see engine_reference "sound"). */
  readonly sound: Sounds
  /** Music: `game.music.play('assets/music/theme.ogg')`, `fadeTo(track, seconds)`, `stop()`. */
  readonly music: Music
  /**
   * The project's controls (sliders.json, the editor's Tuning panel): `game.sliders.get('grass')`,
   * `on('grass', (value) => ...)`, `set('grass', 0.5)` (for this run, e.g. a
   * settings menu), `onPress('respawn', () => ...)` for its buttons. What a slider drives
   * follows by itself; read it in code to make a slider change anything else.
   */
  readonly sliders: Sliders
  /**
   * Screen filters drawn over the whole picture after the built-in look (the project's
   * `filters/*.filter.json` and your own): `game.look.addFilter('wobble', { fragment, uniforms: { amount: 0.5 } })`,
   * `game.look.filter('crt')?.set('amount', 0.3)`, `.enabled = false`. GLSL contract: engine_reference "filters".
   */
  readonly look: LookControl
  /** The player's counters and items for the whole run: `game.inventory.add('coins')`, `has('gold key')`, `on('coins', fn)` (see engine_reference "gameplay"). */
  readonly inventory: Inventory
  /**
   * The project's tables (`data/*.data.json`, the Data screen): `game.data.get('weapons', 'iron-sword').attack`,
   * `rows('enemies')`, `find`, `where`, `follow(row, 'upgradesTo')`, `set` (for this run, saved), `on` (see engine_reference "data").
   */
  readonly data: GameData
  /**
   * The project's inventories (`data/*.inventory.json`): `game.inventories.get('bag').add('items/potion', 3)`,
   * `get('equipment').equip('weapons/iron-sword')`, `.stat('attack', 1)`; saved with the game's progress (see engine_reference "data").
   */
  readonly inventories: Inventories
  /** Where characters can walk (3D: the baked navmesh): `game.nav.path(from, to)`, `reachable`, `closest`, `randomPoint` (see engine_reference "navigation"). */
  readonly nav: Navigation
}

/**
 * Where characters can walk. In 3D scenes the engine bakes a navmesh from the
 * static colliders (walls, buildings, terrain, trees; not triggers or moving
 * things) once something asks, and keeps it up to date when they change
 * (a door opening, a wall destroyed). Enemy and Companion walk it and steer
 * around each other. Until it is ready (`status` 'loading' or 'baking'), and
 * in 2D, the answers come from a simpler grid search.
 */
export interface Navigation {
  /** 'off' (2D), 'loading', 'baking', 'ready', or 'failed' (the grid search answers instead). */
  readonly status: 'off' | 'loading' | 'baking' | 'ready' | 'failed'
  /** Resolves true once the navmesh is ready (false: there won't be one). */
  ready(): Promise<boolean>
  /** A walkable route: corner points from `from` to `to` (the last is `to`, or the nearest point to it that can be reached); null when there is no way at all. */
  path(from: Vector3, to: Vector3): Vector3[] | null
  /** True when a walker can get from `from` all the way to `to`. */
  reachable(from: Vector3, to: Vector3): boolean
  /** The nearest walkable point within `reach` m (default 2), or null. */
  closest(point: Vector3, reach?: number): Vector3 | null
  /** A random walkable point within `radius` m of `around` (wandering, spawning), or null. */
  randomPoint(around: Vector3, radius: number): Vector3 | null
  /** Bakes the navmesh again (moved walls are noticed by themselves; this is for anything else). */
  rebuild(): void
}

/** Default export of the optional `game.ts`: runs once before the first scene loads. May be async. */
export type GameSetup = (game: Game) => void | (() => void) | Promise<void | (() => void)>

/**
 * Public types of the engine runtime (what game code sees through `engine`).
 *
 * Conventions at runtime (they differ from scene files on purpose):
 *   - angles are RADIANS (scene files store degrees)
 *   - vectors are THREE.Vector3 / THREE.Quaternion (scene files store arrays)
 *   - units are meters, seconds, kilograms; Y is up; -Z is forward
 */
import type RAPIER from '@dimforge/rapier3d-compat'
import type {
  BufferGeometry,
  Euler,
  Group,
  Light,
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
import type { BodyKind, ColliderShape, ComponentsSchema } from '@shared/scene'

export type { BodyKind, ColliderShape } from '@shared/scene'

// --- parameters ------------------------------------------------------------------

interface ParamCommon {
  /** Shown instead of the parameter key. Plain words, e.g. "Jump height". */
  label?: string
  /** One plain sentence saying what the parameter changes in the game. */
  description?: string
  /** Parameters with the same group are shown together under that heading. */
  group?: string
}

/** A tunable parameter. The editor shows it as a control on the behavior's card. */
export type ParamSpecInput =
  | (ParamCommon & { type: 'number'; default: number; min?: number; max?: number; step?: number; unit?: string })
  | (ParamCommon & { type: 'boolean'; default: boolean })
  | (ParamCommon & { type: 'string'; default: string; multiline?: boolean })
  | (ParamCommon & {
      type: 'select'
      default: string
      options: readonly (string | { readonly value: string; readonly label: string })[]
    })
  /** Hex color string like "#ffcc00". */
  | (ParamCommon & { type: 'color'; default: string })
  | (ParamCommon & { type: 'vec3'; default: readonly [number, number, number] })
  /** Another entity of the scene; the value is that Entity (or null). Default is always null. */
  | (ParamCommon & { type: 'entity'; default?: null })
  /** A keyboard key or mouse button code: "Space", "KeyE", "ShiftLeft", "Mouse0". */
  | (ParamCommon & { type: 'key'; default: string })

export type ParamSpecs = Record<string, ParamSpecInput>

type SelectValue<O> = O extends string ? O : O extends { readonly value: infer V } ? V : never

/** Runtime value of a parameter: number, boolean, string, Vector3 (vec3), Entity | null (entity). */
export type ParamValue<S> = S extends { type: 'number' }
  ? number
  : S extends { type: 'boolean' }
    ? boolean
    : S extends { type: 'select'; options: readonly (infer O)[] }
      ? SelectValue<O>
      : S extends { type: 'vec3' }
        ? Vector3
        : S extends { type: 'entity' }
          ? Entity | null
          : S extends { type: 'string' | 'color' | 'key' }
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
  /** This entity's collider started touching `other`'s solid collider. */
  onCollisionEnter?(other: Entity): void
  onCollisionExit?(other: Entity): void
  /** This entity entered a trigger collider, or `other` entered this entity's trigger. */
  onTriggerEnter?(other: Entity): void
  onTriggerExit?(other: Entity): void
  /** The entity (or its scene) is being destroyed. Undo anything not created through the engine. */
  destroy?(): void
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
   * Runs once when the entity is created. Keep private state in local
   * variables and return the hooks, plus any functions other behaviors may
   * call through `entity.get(...)`.
   */
  setup(context: BehaviorContext<P>): I | void
}

declare const behaviorBrand: unique symbol

/** A behavior definition, created by `defineBehavior`. */
export interface Behavior<P extends ParamSpecs = ParamSpecs, I extends BehaviorHooks = BehaviorHooks> {
  readonly name: string
  readonly description: string
  readonly params: P
  readonly setup: (context: BehaviorContext<P>) => I | void
  readonly [behaviorBrand]: true
}

/** What `entity.get(SomeBehavior)` returns: the object returned by its `setup`. */
export type BehaviorApi<B> = B extends Behavior<any, infer I> ? I : never

// --- entities ---------------------------------------------------------------------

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
  readonly light: Light | null
  readonly camera: PerspectiveCamera | OrthographicCamera | null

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
  /** Spawns a copy (components, behaviors with their parameters, current transform, children). */
  clone(options?: SpawnOptions): Entity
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
  /** Steepest slope it can walk up, in RADIANS. Default 45° (Math.PI / 4). */
  maxSlope?: number
  /** Stays glued to the ground when walking down slopes and steps up to this distance, in meters. Default 0.3. */
  snapToGround?: number
  /** Pushes dynamic bodies it walks into. Default true. */
  pushBodies?: boolean
}

/** Moves an entity with a collider the way a game character moves: blocked by walls, sliding along them, climbing slopes and steps. */
export interface Character {
  readonly entity: Entity
  /**
   * Moves by `velocity * dt` (velocity in m/s, world space), resolving
   * collisions. Call it once per `fixedUpdate`. Gravity is not applied for
   * you: add it to your vertical velocity.
   */
  move(velocity: Vector3, dt: number): void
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
  /** Entities whose colliders overlap a sphere (world space, radius in meters). */
  overlapSphere(center: Vector3, radius: number, options?: QueryOptions): Entity[]
  /** Entities whose colliders overlap a box; `size` is its full width, height and depth. */
  overlapBox(center: Vector3, size: Vector3, rotation?: Quaternion, options?: QueryOptions): Entity[]
  /**
   * Turns an entity with a (non-trigger) collider into a character moved by
   * `character.move()`. Its body becomes kinematic (a dynamic body is an
   * error). Calling it again returns the same character.
   */
  addCharacter(entity: Entity, options?: CharacterOptions): Character
  /** The Rapier world and module, for joints, custom shapes and anything else. */
  readonly world: RAPIER.World
  readonly RAPIER: typeof RAPIER
}

// --- input -----------------------------------------------------------------------

/**
 * Codes: keyboard `KeyboardEvent.code` ("KeyW", "Space", "ShiftLeft",
 * "ArrowUp", "Digit1", "Escape"), mouse "Mouse0" (left), "Mouse1" (middle),
 * "Mouse2" (right), gamepad "GamepadA", "GamepadB", "GamepadX", "GamepadY",
 * "GamepadLB", "GamepadRB", "GamepadLT", "GamepadRT", "GamepadBack",
 * "GamepadStart", "GamepadLS", "GamepadRS", "GamepadUp", "GamepadDown",
 * "GamepadLeft", "GamepadRight".
 */
export interface Input {
  /** Held right now. */
  down(code: string): boolean
  /** Went down since the last frame (in `fixedUpdate`: since the last fixed step). */
  pressed(code: string): boolean
  /** Went up since the last frame (in `fixedUpdate`: since the last fixed step). */
  released(code: string): boolean
  /** Movement intent: x = right, y = forward, length at most 1. From WASD, arrow keys and the left stick. */
  readonly move: Vector2
  /** Look movement in pixels since the last frame (in `fixedUpdate`: since the last fixed step): x = right, y = down. From the mouse while the pointer is locked, and the right stick. */
  readonly look: Vector2
  /** Mouse wheel since the last frame (in `fixedUpdate`: since the last fixed step); positive = scrolled down / towards the user. */
  readonly wheel: number
  /** Pointer position in CSS pixels from the top-left of the game view. */
  readonly pointer: Vector2
  /** Pointer position in normalized device coordinates (-1..1, y up), for THREE.Raycaster. */
  readonly pointerNdc: Vector2
  readonly pointerLocked: boolean
  /** Captures the mouse for mouse-look (hides the cursor). Works right after a click, e.g. when `pressed('Mouse0')`. Esc releases it. */
  lockPointer(): void
  unlockPointer(): void
  /** The first connected gamepad (standard mapping), for anything beyond the codes above. */
  readonly gamepad: Gamepad | null
}

// --- game ------------------------------------------------------------------------

export interface Time {
  /** Seconds since the last frame, scaled by `scale` (0 while the game is paused). */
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
  /** Local position, overriding the spec's transform. */
  position?: Vector3
  /** Local rotation, overriding the spec's transform. */
  rotation?: Quaternion | Euler
}

export interface Game {
  readonly projectName: string
  /** Project-relative path of the running scene. */
  readonly scenePath: string
  readonly scene: Scene
  readonly renderer: WebGLRenderer
  /** The camera being rendered. */
  readonly camera: PerspectiveCamera | OrthographicCamera
  /** Renders from another camera: an entity with a `camera` component, or any three.js camera. */
  setCamera(camera: Entity | PerspectiveCamera | OrthographicCamera): void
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
  /** Creates an entity from scene-format data, or clones an existing entity. Behaviors run `setup` and `start` before it returns. */
  spawn(source: EntitySpec | Entity, options?: SpawnOptions): Entity

  /** Calls `fn` once after `seconds` of game time. Returns a cancel function. */
  after(seconds: number, fn: () => void): () => void
  /** Calls `fn` every `seconds` of game time. Returns a cancel function. */
  every(seconds: number, fn: () => void): () => void

  /** HTML layer over the game view for HUD and menus. It ignores the mouse; set `pointer-events: auto` on clickable elements. */
  readonly ui: HTMLElement
  /** Adds HTML (a string or an element) to `ui`; it is removed when the calling behavior's entity is destroyed. */
  addUI(content: string | HTMLElement): HTMLElement
  /** Switches to another scene (project-relative path). The current scene is destroyed first. */
  loadScene(path: string): Promise<void>
  /** URL of a project file (e.g. "assets/hero.glb") for loaders and fetch. */
  url(path: string): string
}

/** Default export of the optional `game.ts`: runs once before the first scene loads. May be async. */
export type GameSetup = (game: Game) => void | (() => void) | Promise<void | (() => void)>

/**
 * The running scene: entities built from a scene document (or spawned at
 * runtime), their three.js objects, physics bodies and behavior instances,
 * and the per-frame hook dispatch. Has no DOM or WebGL dependency, so it runs
 * in tests under Node.
 */
import { removeWaterArea, syncWaterArea, type WaterAreaView } from './water/area'
import type { WaterSystem } from './water/system'
import type { WaterBodyApi } from './water/api'
import {
  Euler,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
  type Box3,
  type BufferGeometry,
  type Light,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import { defaultLayerId, sceneLayers } from '@shared/layers2d/ops'
import { resolveParams } from '@shared/behavior'
import type { ErrorOrigin, GameSnapshot, SnapshotEntity, SpawnOrigin } from '@shared/play'
import { SNAPSHOT_ENTITY_LIMIT } from '@shared/play'
import {
  BEHAVIORS_KEY,
  ComponentsSchema,
  EntitySchema,
  type CameraComponent,
  type Components,
  type LightComponent,
  type Entity as SceneEntity,
  type MeshComponent,
  type ModelComponent,
  type SceneDoc,
  type SpriteComponent,
} from '@shared/scene'
import type { Behavior, BehaviorHooks, EditChange, Entity, EntitySpec, Game, SpawnOptions, BreakApartOptions } from './api'
import { HOOK_NAMES, isBehavior, suspiciousHookNames, type HookName, type Registry, type RegisteredBehavior } from './behaviors'
import { createLiveParams, type LiveParams } from './params'
import type { ModelShape, SpriteBox } from './physics/colliders'
import { BodyImpl, type CollisionEvent, type PhysicsEntity, type PhysicsWorld } from './physics/world'
import { applyLightComponent, applyMeshComponent, createLight } from './render/look'
import type { PrimitiveLibrary } from './render/primitives'
import { pixelPerfectFit, type SpriteAssets, type SpriteView } from './render/sprites'
import { currentOwner, swapOwner, type ErrorReporter, type Owner } from './scope'
import { livePhase } from './live-phase'
import { SpriteImpl } from './sprite'
import { ModelImpl } from './model'
import { fitPoint, type ModelAssets } from './render/models'
import type { MaterialLibrary } from './render/materials/library'
import type { SurfaceSystem } from './render/surfaces/system'
import { TerrainImpl, type TerrainAssets } from './terrain/runtime'
import { TilemapImpl, type TilemapAssets } from './tilemap/runtime'
import type { AtlasMaker } from './tilemap/atlas-cache'
import { EffectImpl, type EffectContext, type EffectsManager } from './effects/runtime'
import type { Effects, SpawnedEffect } from './effects/api'
import type { EntitySound, SoundSystem } from './sound/system'
import type { SoundPlayer } from './sound/api'
import type { HealthApi } from './gameplay/types'
import { SILENT_PLAYER } from './sound/silent'
import { endNavigation, stepNavigation } from './nav'
import { PathImpl } from './path'
import { pathOf } from '@shared/path/format'
import { refOf, traceOf } from './trace'
import { JointSystem } from './physics/joints'
import { specSourceIds } from './spec-sources'
import { jointOf } from '@shared/joint/format'
import { normalizeObjectPath } from '@shared/objects/format'
import { sameEffect } from '@shared/effects/refs'
import { HandMove, WATCH_SECONDS, clonePose, emptyPose, readPose, type Channel } from './hand-moves'
import { SwaySystem } from './sway'
import type { SwayWind } from '@shared/sway'
import { wornSpecFor } from './gear'

/** Components the engine interprets; everything else is custom data. */
/** Behaviors the editor may add to an object of the running game (they only change how things are drawn); others start the next time the game starts. */
const LIVE_ADDED_BEHAVIORS: ReadonlySet<string> = new Set(['ScreenStyle'])
const BUILTIN_KEYS = new Set(['mesh', 'sprite', 'model', 'light', 'camera', 'body', 'collider', 'terrain', 'tilemap', 'effect', 'sound', 'water', BEHAVIORS_KEY])

const _v = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _m = new Matrix4()
const _euler = new Euler()
const _before = emptyPose()
const _after = emptyPose()
const FORWARD = new Vector3(0, 0, -1)
const RIGHT = new Vector3(1, 0, 0)
const UP = new Vector3(0, 1, 0)

export interface WorldServices {
  physics: PhysicsWorld
  registry: Registry
  primitives: PrimitiveLibrary
  /** Images and sprite sheets of sprite components. */
  sprites: SpriteAssets
  /** glTF models of model components (optional: without it, models show nothing). */
  models?: ModelAssets
  /** Materials named by mesh components (optional: without it, meshes use their plain color). */
  materials?: MaterialLibrary
  /** Decals, model material overrides, paint masks and ground blending (optional). */
  surfaces?: SurfaceSystem
  /** Terrain files of terrain components (optional: without it, terrains show nothing). */
  terrains?: TerrainAssets
  /** Map files of tilemap components (optional: without it, tilemaps show nothing). */
  tilemaps?: TilemapAssets
  /** Effect files and the effects host (optional: without it, effect components show nothing). */
  effects?: EffectContext
  /** Sound (optional: without it, sound components and entity.sound are silent). */
  sound?: SoundSystem
  /** Project file URLs (terrain layer images and scattered models). */
  url?(path: string): string
  game: Game
  /** Reports an error once per call site. */
  report: ErrorReporter
  /** Reports a problem with the scene or project that does not stop anything. */
  warn(message: string, origin?: ErrorOrigin): void
  /** Told when the editor changed parts the game keeps elsewhere (live edits during Play; runtime/game.ts). */
  edits?: {
    /** A camera's settings changed (the view refits when it is the one in use). */
    cameraChanged?(entity: EntityImpl): void
    /** Its sequence changed (a playing one goes on with it). */
    sequenceChanged?(entity: EntityImpl): void
    /** Where its code-made UI sits changed (`uiPlace`). */
    uiPlaced?(entity: EntityImpl): void
  }
}

// --- behavior instances ------------------------------------------------------------------

export class BehaviorInstance implements Owner {
  hooks: BehaviorHooks & Record<string, unknown> = {}
  failed = false
  disposed = false
  /**
   * Its own code read where its object is (position, rotation, scale) while it started (`setup` or
   * `start`): it may keep that as its start. Moved by hand, such a behavior without `edited` starts again.
   */
  readStart = false
  /** Objects it made while it started (made again when it starts again). */
  readonly startSpawns: EntityImpl[] = []
  private disposers: (() => void)[] = []

  constructor(
    readonly behavior: RegisteredBehavior,
    readonly entity: EntityImpl,
    readonly params: LiveParams,
    private readonly report: ErrorReporter,
  ) {}

  get name(): string {
    return this.behavior.info.name
  }

  get live(): boolean {
    return !this.failed && !this.disposed
  }

  own(dispose: () => void): void {
    if (this.disposed) dispose()
    else this.disposers.push(dispose)
  }

  fail(error: unknown, hook: string): void {
    if (this.failed || this.disposed) return
    // Stop calling this behavior on this entity; report once.
    this.failed = true
    this.entity.world.markDirty()
    this.report(error, { behavior: this.name, hook, entityId: this.entity.id, entityName: this.entity.name })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const list = this.disposers
    this.disposers = []
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        list[i]!()
      } catch {
        // Keep cleaning up.
      }
    }
  }
}

// --- entities ----------------------------------------------------------------------------

export class EntityImpl implements Entity, PhysicsEntity {
  readonly object3D = new Group()
  mesh: Mesh<BufferGeometry, MeshStandardMaterial> | null = null
  light: (Light & { shadows: boolean }) | null = null
  camera: PerspectiveCamera | OrthographicCamera | null = null
  sprite: SpriteImpl | null = null
  model: ModelImpl | null = null
  terrain: TerrainImpl | null = null
  tilemap: TilemapImpl | null = null
  /** The `effect` component's player (`entity.effect`). */
  effect: EffectImpl | null = null
  /** The `path` component's route (`entity.path`). */
  path: PathImpl | null = null
  /** Its sounds (`entity.sound`), made on first use or by a sound component. */
  soundPlayer: EntitySound | null = null
  body: BodyImpl | null = null
  parentEntity: EntityImpl | null = null
  readonly childEntities: EntityImpl[] = []
  readonly instances: BehaviorInstance[] = []
  destroyed = false
  /** What made it while the game ran (null: an object of the scene file, or one the editor added). */
  origin: SpawnOrigin | null = null
  /** Which part of its reusable object it is a copy of (the id in the file); null for anything else. */
  originalId: string | null = null
  private _enabled: boolean
  private _active = false
  private _name: string

  constructor(
    readonly world: SceneWorld,
    readonly id: string,
    name: string,
    enabled: boolean,
    /** Source data: built-in components as loaded, custom data as it is now. */
    readonly components: Record<string, unknown>,
  ) {
    this._name = name
    this._enabled = enabled
    this.object3D.name = name
    this.object3D.userData.entityId = id
    this.object3D.visible = enabled
  }

  get api(): Entity {
    return this
  }

  /** `entity.sound`: the sound component and sounds played from this object. */
  get sound(): SoundPlayer {
    if (this.soundPlayer) return this.soundPlayer
    const system = this.world.services.sound
    if (!system || this.destroyed) return SILENT_PLAYER
    return (this.soundPlayer = system.entitySound(this))
  }

  meshComponent(): MeshComponent | undefined {
    return this.components.mesh as MeshComponent | undefined
  }

  spriteBox(): SpriteBox | null {
    const sprite = this.sprite
    if (!sprite || sprite.view.state !== 'ready') return null
    const view = sprite.view
    // The drawn body only when asked (an `auto` collider, the placement lint): it may read the sheet's pixels once.
    return { ...view.layout, get fit() { return view.autoFit() } }
  }

  modelShape(): ModelShape | null {
    const view = this.model?.view
    const template = view?.model
    if (!view || !template || view.state !== 'ready') return null
    const box = view.localBounds()
    const fit = view.fit
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      skinned: template.skinned,
      ...(template.skinned ? { standing: boundsArrays(view.standingBounds()) } : {}),
      triangles: () => {
        const source = template.collisionTriangles()
        const vertices = new Float32Array(source.vertices.length)
        for (let i = 0; i < vertices.length; i += 3) vertices.set(fitPoint(fit, source.vertices[i]!, source.vertices[i + 1]!, source.vertices[i + 2]!), i)
        return { vertices, indices: source.indices }
      },
    }
  }

  get name(): string {
    return this._name
  }
  set name(value: string) {
    this._name = String(value)
    this.object3D.name = this._name
  }

  get layer(): string {
    for (let o: Object3D | null = this.object3D; o; o = o.parent) {
      const id = o.userData.layer2d
      if (typeof id === 'string') return id
    }
    return this.world.defaultLayer
  }
  set layer(value: string) {
    if (typeof value !== 'string' || !value) throw new TypeError('entity.layer needs the id of one of the scene\'s layers, like "foreground".')
    this.object3D.userData.layer2d = value
  }

  get enabled(): boolean {
    return this._enabled
  }
  set enabled(value: boolean) {
    value = Boolean(value)
    if (value === this._enabled || this.destroyed) return
    this._enabled = value
    this.object3D.visible = value
    this.world.refreshActive(this)
  }

  get active(): boolean {
    return this._active
  }

  /** Recomputes `active` from the parent; returns true when it changed. */
  updateActive(): boolean {
    const next = !this.destroyed && this._enabled && (this.parentEntity ? this.parentEntity._active : true)
    if (next === this._active) return false
    this._active = next
    return true
  }

  get parent(): Entity | null {
    return this.parentEntity
  }

  get children(): readonly Entity[] {
    return this.childEntities
  }

  setParent(parent: Entity | null, keepWorldTransform = true): void {
    this.world.reparent(this, parent as EntityImpl | null, keepWorldTransform)
  }

  get position(): Vector3 {
    this.world.noteRead(this)
    return this.object3D.position
  }
  get rotation(): Euler {
    this.world.noteRead(this)
    return this.object3D.rotation
  }
  get quaternion(): Quaternion {
    this.world.noteRead(this)
    return this.object3D.quaternion
  }
  get scale(): Vector3 {
    this.world.noteRead(this)
    return this.object3D.scale
  }

  getWorldPosition(target = new Vector3()): Vector3 {
    this.world.noteRead(this)
    return this.object3D.getWorldPosition(target)
  }

  getWorldQuaternion(target = new Quaternion()): Quaternion {
    this.world.noteRead(this)
    return this.object3D.getWorldQuaternion(target)
  }

  getForward(target = new Vector3()): Vector3 {
    return target.copy(FORWARD).applyQuaternion(this.object3D.getWorldQuaternion(_q))
  }

  getRight(target = new Vector3()): Vector3 {
    return target.copy(RIGHT).applyQuaternion(this.object3D.getWorldQuaternion(_q))
  }

  getUp(target = new Vector3()): Vector3 {
    return target.copy(UP).applyQuaternion(this.object3D.getWorldQuaternion(_q))
  }

  lookAt(target: Vector3 | Entity): void {
    const point = target instanceof Vector3 ? _s.copy(target) : (target as Entity).getWorldPosition(_s)
    const object = this.object3D
    object.updateWorldMatrix(true, false)
    _v.setFromMatrixPosition(object.matrixWorld)
    if (_v.distanceToSquared(point) < 1e-12) return
    // Like a camera: -Z points at the target.
    _m.lookAt(_v, point, UP)
    object.quaternion.setFromRotationMatrix(_m)
    const parent = object.parent
    if (parent) {
      _m.extractRotation(parent.matrixWorld)
      _q.setFromRotationMatrix(_m)
      object.quaternion.premultiply(_q.invert())
    }
  }

  get collider() {
    return this.body?.collider ?? null
  }

  /** The `joint` component's connection (physics/joints.ts). */
  get joint() {
    return this.world.joints.of(this)
  }

  /** `entity.water`: its Water area, or its tile map's living water. */
  get water(): WaterBodyApi | null {
    const body = (this.object3D.userData.waterArea as WaterAreaView | undefined)?.body ?? this.tilemap?.view.water.body ?? null
    const system = (this.world.services.game as unknown as { water?: WaterSystem }).water
    return body && system ? system.of(body) : null
  }

  data<T = any>(key: string): T | undefined {
    return this.components[key] as T | undefined
  }

  setData(key: string, value: unknown): void {
    if (BUILTIN_KEYS.has(key)) {
      throw new Error(`entity.setData("${key}", ...): "${key}" is a built-in component. Change it through the entity instead (e.g. entity.mesh, entity.body).`)
    }
    if (key === 'tags') {
      this.world.setTags(this, value)
      return
    }
    this.components[key] = value
  }

  get tags(): readonly string[] {
    const tags = this.components.tags
    return Array.isArray(tags) ? (tags.filter((t) => typeof t === 'string') as string[]) : []
  }

  hasTag(tag: string): boolean {
    const tags = this.components.tags
    return Array.isArray(tags) && tags.includes(tag)
  }

  addTag(tag: string): void {
    if (!this.hasTag(tag)) this.world.setTags(this, [...this.tags, tag])
  }

  removeTag(tag: string): void {
    if (this.hasTag(tag)) this.world.setTags(this, this.tags.filter((t) => t !== tag))
  }

  get behaviors(): readonly string[] {
    return this.instances.map((i) => i.name)
  }

  /** The Health behavior's API (gameplay kit), or null. */
  get health(): HealthApi | null {
    return (this.get('Health') as HealthApi | null) ?? null
  }

  get(behavior: Behavior<any, any> | string): any {
    const name = typeof behavior === 'string' ? behavior : isBehavior(behavior) ? behavior.name : null
    if (name === null) throw new TypeError('entity.get(behavior) needs a behavior name or an imported behavior definition.')
    for (const instance of this.instances) {
      if (instance.name === name) return instance.live ? instance.hooks : null
    }
    return null
  }

  destroy(): void {
    this.world.destroyEntity(this)
  }

  breakApart(effect = 'pixel-burst', options: BreakApartOptions = {}): SpawnedEffect {
    if (this.destroyed) throw new Error(`entity.breakApart(): "${this.name}" was destroyed.`)
    if (options !== null && typeof options !== 'object') throw new TypeError('entity.breakApart(effect, { keep, size, color }): options is an object.')
    const manager = this.world.services.game.effects as Effects & Partial<Pick<EffectsManager, 'breakApart'>>
    if (typeof manager?.breakApart !== 'function') throw new Error('entity.breakApart(): effects are not available here.')
    const sprite = this.sprite
    return manager.breakApart(
      effect,
      this.object3D,
      { size: options.size, color: options.color },
      // The sprite loses its pixels as they fly.
      (share) => {
        if (sprite && !this.destroyed) sprite.dissolve = share
      },
      () => {
        if (this.destroyed) return
        if (options.keep) {
          if (sprite) sprite.dissolve = 1
        } else this.destroy()
      },
    )
  }

  clone(options?: SpawnOptions): Entity {
    if (this.destroyed) throw new Error(`entity.clone(): "${this.name}" was destroyed.`)
    return this.world.spawn(this, options)
  }

  toJSON(): string {
    return `Entity(${this.id})`
  }
}

// --- the scene ---------------------------------------------------------------------------

/** Degrees from a quaternion, XYZ order. */
function eulerDegrees(q: Quaternion): [number, number, number] {
  _euler.setFromQuaternion(q, 'XYZ')
  return [MathUtils.radToDeg(_euler.x), MathUtils.radToDeg(_euler.y), MathUtils.radToDeg(_euler.z)]
}

function round(value: number, digits = 4): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}

const jsonClone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

/** The parameter whose value names this reusable object (a string, or a list holding it), or null. */
function paramNaming(values: Readonly<Record<string, unknown>>, template: string): string | null {
  const same = (value: unknown) => typeof value === 'string' && value !== '' && normalizeObjectPath(value) === template
  for (const [key, value] of Object.entries(values)) {
    if (same(value) || (Array.isArray(value) && value.some(same))) return key
  }
  return null
}

export class SceneWorld {
  /** Holds every entity's object. Its world matrix is always the identity. */
  readonly root = new Group()
  readonly entities = new Map<string, EntityImpl>()
  /** 2D layers: where objects without a layer of their own are drawn (set on load). */
  defaultLayer = 'world'
  private readonly tagIndex = new Map<string, Set<EntityImpl>>()
  private readonly updaters: BehaviorInstance[] = []
  private readonly fixedUpdaters: BehaviorInstance[] = []
  private readonly lateUpdaters: BehaviorInstance[] = []
  /** Behaviors with a `pausedUpdate` (menus that run while the game is paused). */
  private readonly pausedUpdaters: BehaviorInstance[] = []
  private readonly collisionListeners = new Set<BehaviorInstance>()
  private dirty = false
  /** The behavior whose `setup` or `start` runs now (reads of its own object's place are noted). */
  private starting: BehaviorInstance | null = null
  /** Objects moved by hand, watched for a moment after the game goes on (behaviors that pull them back; hand-moves.ts). */
  private handMoves: Map<EntityImpl, HandMove> | null = null
  /**
   * Told when a behavior pulled its object back to where it was before a hand move (it kept its start
   * without hearing `edited`): it was started again at the new place (`restarted` false: it could not
   * start). Set by the editor's edit host (runtime/edit/host.ts).
   */
  onSnapBack: ((entity: EntityImpl, behavior: string, source: string | undefined, restarted: boolean) => void) | null = null
  /** Behaviors found pulling their object back, started again after the hooks of this pass. */
  private snapBacks: { instance: BehaviorInstance; move: HandMove; channels: Channel[] }[] = []
  private entityList: EntityImpl[] | null = null
  private spawnCounter = 0
  private readonly missingBehaviors = new Set<string>()
  /** Entities with a camera component, in document order. */
  readonly cameraEntities: EntityImpl[] = []
  /** Entities with a sprite component. */
  private readonly spriteEntities = new Set<EntityImpl>()
  /** Entities with a model component. */
  private readonly modelEntities = new Set<EntityImpl>()
  /** Entities with a terrain component. */
  readonly terrainEntities = new Set<EntityImpl>()
  /** Entities with a tilemap component. */
  readonly tilemapEntities = new Set<EntityImpl>()
  /** Entities with an effect component. */
  readonly effectEntities = new Set<EntityImpl>()
  /** Game time effects have not been stepped by yet (they step right before drawing, with current matrices). */
  private effectTime = 0
  /** Wind and touch: sprites with `sway` and the plant tiles of maps with `sway` (sway.ts). */
  readonly sway = new SwaySystem()

  /** Joints of `joint` components (physics/joints.ts). */
  readonly joints: JointSystem

  constructor(readonly services: WorldServices) {
    this.root.name = 'Entities'
    this.root.userData.identityRoot = true
    this.joints = new JointSystem({
      physics: services.physics,
      entity: (id) => {
        const entity = this.entities.get(id)
        return entity && !entity.destroyed ? entity : null
      },
      warn: (entity, message) => services.warn(`"${entity.name}" ${message}`, { entityId: entity.id, entityName: entity.name }),
    })
    services.physics.joints = this.joints
  }

  markDirty(): void {
    this.dirty = true
  }

  /** An object's place was read: by the behavior of its own that is starting, it may be kept as its start. */
  noteRead(entity: EntityImpl): void {
    const starting = this.starting
    if (starting !== null && starting.entity === entity) starting.readStart = true
  }

  // --- building ---------------------------------------------------------------------------

  /** Builds every entity of a scene document, then runs their behaviors' setup and start. */
  load(doc: SceneDoc): void {
    this.defaultLayer = defaultLayerId(sceneLayers(doc))
    this.createAll(doc.entities, null)
  }

  /**
   * Loads the images and sheets of a scene's sprites (failures included), so
   * sprites show and `auto` colliders fit their frames from the first frame.
   */
  preload(doc: SceneDoc, preview?: AtlasMaker): Promise<void> {
    // Materials start loading now, beside the rest: their shaders wait for them (GameRenderer.precompile).
    for (const { components } of doc.entities) if (components.mesh?.material) this.services.materials?.get(components.mesh.material, components.mesh.shape === 'plane')
    const paths = new Set<string>()
    const models = new Set<string>()
    const terrainFiles = new Set<string>()
    const effectFiles = new Set<string>()
    const tilemapFiles = new Set<string>()
    for (const entity of doc.entities) {
      const image = entity.components.sprite?.image
      if (image) paths.add(image)
      const file = entity.components.model?.file
      if (file) models.add(file)
      const terrain = entity.components.terrain?.file
      if (terrain) terrainFiles.add(terrain)
      const tilemap = (entity.components as { tilemap?: { file?: string } }).tilemap?.file
      if (tilemap) tilemapFiles.add(tilemap)
      const effect = (entity.components.effect as { effect?: unknown } | undefined)?.effect
      if (typeof effect === 'string') effectFiles.add(effect)
    }
    const sprites = this.services.sprites.whenSettled(paths)
    const loaded = this.services.models && models.size ? this.services.models.whenSettled(models) : Promise.resolve()
    const terrains = this.services.terrains && terrainFiles.size ? this.services.terrains.whenSettled(terrainFiles) : Promise.resolve()
    const effects = this.services.effects && effectFiles.size ? this.services.effects.assets.whenSettled(effectFiles) : Promise.resolve()
    const tilemaps = this.services.tilemaps && tilemapFiles.size ? this.services.tilemaps.whenSettled(tilemapFiles, preview) : Promise.resolve()
    return Promise.all([sprites, loaded, terrains, effects, tilemaps]).then(() => undefined)
  }

  /** Creates entities (flat list with `parent` ids; unknown parents attach under `parentOverride` or the root). */
  private createAll(list: readonly SceneEntity[], parentOverride: EntityImpl | null, options?: SpawnOptions, aliases?: ReadonlyMap<string, string>, origin?: SpawnOrigin, attachToExisting = false): EntityImpl[] {
    const created: EntityImpl[] = []
    const local = new Map<string, EntityImpl>()
    const parts = origin?.template && aliases ? new Map([...aliases].map(([original, id]) => [id, original])) : null
    for (const source of list) {
      const entity = this.createEntity(source)
      // Before behaviors run: their setup may look at it.
      if (origin) entity.origin = origin
      if (parts) entity.originalId = parts.get(source.id) ?? null
      created.push(entity)
      local.set(source.id, entity)
    }
    // Parenting (parents may come after their children in the list). Roots go under `parentOverride`;
    // objects the editor adds may hang from objects already in the game.
    for (let i = 0; i < list.length; i++) {
      const source = list[i]!
      const existing = attachToExisting && source.parent !== null ? this.entities.get(source.parent) : undefined
      const parent = source.parent !== null ? (local.get(source.parent) ?? (existing && !existing.destroyed && !local.has(existing.id) ? existing : null)) : parentOverride
      this.link(created[i]!, parent)
    }
    const first = created[0]
    if (first && options) {
      const { position, rotation, scale } = options
      if (Array.isArray(position)) first.object3D.position.set(position[0], position[1], position[2])
      else if (position) first.object3D.position.copy(position)
      if (Array.isArray(rotation)) first.object3D.rotation.set(MathUtils.degToRad(rotation[0]), MathUtils.degToRad(rotation[1]), MathUtils.degToRad(rotation[2]), 'XYZ')
      else if (rotation) {
        if (rotation instanceof Quaternion) first.object3D.quaternion.copy(rotation)
        else first.object3D.rotation.copy(rotation)
      }
      if (typeof scale === 'number') first.object3D.scale.multiplyScalar(scale)
      else if (Array.isArray(scale)) first.object3D.scale.set(scale[0], scale[1], scale[2])
      else if (scale) first.object3D.scale.copy(scale)
      if (typeof options.name === 'string' && options.name) first.name = options.name
    }
    const createdSet = new Set(created)
    for (const entity of created) {
      // A cached looping effect simulates its first particles immediately.
      // World-space particles need the entire parent chain and spawn overrides.
      const effect = (entity.components as Components).effect
      if (effect) this.addEffect(entity, effect)
      if (!entity.parentEntity || !createdSet.has(entity.parentEntity)) this.updateActiveTree(entity)
    }
    this.root.updateMatrixWorld(true)

    for (const entity of created) {
      const components = entity.components as Components
      entity.body = this.services.physics.attach(entity, components.body, components.collider)
      if (entity.terrain) {
        entity.terrain.start()
        entity.body ??= entity.terrain.body
      }
      if (entity.tilemap) {
        entity.tilemap.start()
        entity.body ??= entity.tilemap.body
      }
    }
    // Joints once every body of the batch exists (before behaviors, so `entity.joint` is there in setup).
    this.joints.created(created, aliases)

    const instances: BehaviorInstance[] = []
    for (const entity of created) this.attachBehaviors(entity, instances)
    for (const instance of instances) this.startInstance(instance)
    return created
  }

  private createEntity(source: SceneEntity): EntityImpl {
    if (this.entities.has(source.id)) throw new Error(`An entity with id "${source.id}" already exists.`)
    const components = jsonClone(source.components) as Record<string, unknown>
    const entity = new EntityImpl(this, source.id, source.name, source.enabled, components)
    const { position, rotation, scale } = source.transform
    const object = entity.object3D
    object.position.set(position[0], position[1], position[2])
    object.rotation.set(MathUtils.degToRad(rotation[0]), MathUtils.degToRad(rotation[1]), MathUtils.degToRad(rotation[2]), 'XYZ')
    object.scale.set(scale[0], scale[1], scale[2])
    // 2D layers: the layer compositor reads it (render/layers2d); game code changes it with entity.layer.
    if (source.layer) object.userData.layer2d = source.layer

    const c = components as Components
    if (c.mesh) this.addMesh(entity, c.mesh)
    if (c.light) this.addLight(entity, c.light)
    if (c.sprite) this.addSprite(entity, c.sprite as SpriteComponent)
    if (c.model) this.addModel(entity, c.model as ModelComponent)
    if (c.terrain && this.services.terrains) {
      entity.terrain = new TerrainImpl(entity, c.terrain, {
        assets: this.services.terrains,
        physics: this.services.physics,
        models: this.services.models,
        url: (path) => this.services.url?.(path) ?? path,
        warn: (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }),
      })
      object.add(entity.terrain.object)
      this.terrainEntities.add(entity)
    }
    if (c.tilemap && this.services.tilemaps) {
      entity.tilemap = new TilemapImpl(entity, c.tilemap, {
        assets: this.services.tilemaps,
        physics: this.services.physics,
        spawn: (spec, parent) => this.spawn(spec, { parent }, { tilemap: entity.id }),
        destroy: (e) => this.destroyEntity(e as EntityImpl),
        read: async (path) => {
          try {
            const r = await fetch(this.services.url?.(path) ?? path, { cache: 'no-store' })
            return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
          } catch {
            return null
          }
        },
        warn: (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }),
      })
      object.add(entity.tilemap.object)
      this.tilemapEntities.add(entity)
    }
    if ((c as { water?: unknown }).water) syncWaterArea(object, (c as { water?: unknown }).water, entity.id)
    if ((c as { sound?: unknown }).sound && this.services.sound) entity.soundPlayer = this.services.sound.entitySound(entity)
    const path = pathOf(components)
    if (path) entity.path = new PathImpl(object, path)
    if (c.camera) {
      entity.camera = createCamera(c.camera)
      entity.camera.userData.entityId = entity.id
      object.add(entity.camera)
      this.cameraEntities.push(entity)
    }
    this.services.surfaces?.apply({ id: entity.id, object, components: c, mesh: entity.mesh, model: entity.model?.view ?? null })
    this.entities.set(entity.id, entity)
    this.entityList = null
    const tags = components.tags
    if (Array.isArray(tags)) for (const tag of tags) if (typeof tag === 'string') this.indexTag(entity, tag)
    return entity
  }

  // Parts made from components (on creation, and again when the editor changes them during Play).

  private addMesh(entity: EntityImpl, component: MeshComponent): void {
    // A named material is shared (MaterialLibrary); otherwise the mesh has its own plain one.
    const material = component.material && this.services.materials ? this.services.materials.get(component.material, component.shape === 'plane') : new MeshStandardMaterial()
    const mesh = new Mesh(this.services.primitives.get(component.shape), material)
    mesh.userData.entityId = entity.id
    applyMeshComponent(mesh, material, component)
    entity.object3D.add(mesh)
    entity.mesh = mesh
  }

  private addLight(entity: EntityImpl, component: LightComponent): void {
    const { light, target } = createLight(component.kind)
    light.userData.entityId = entity.id
    applyLightComponent(light, component)
    entity.object3D.add(light)
    if (target) entity.object3D.add(target)
    // createLight gave it `shadows` (game code's switch for 2D shadows).
    entity.light = light as Light & { shadows: boolean }
  }

  private addSprite(entity: EntityImpl, component: SpriteComponent): void {
    const physics = this.services.physics
    const rayFrom = new Vector3()
    const rayDown = new Vector3(0, -1, 0)
    const sprite = new SpriteImpl(this.services.sprites, component, {
      name: entity.name,
      // Stepping legs of layered characters stand on whatever is below (tiles, platforms, terrain).
      groundBelow: (x, y, maxDistance) => {
        rayFrom.set(x, y, entity.object3D.matrixWorld.elements[14]!)
        const hit = physics.raycast(rayFrom, rayDown, maxDistance, { exclude: entity })
        return hit ? hit.point.y : null
      },
      spriteChanged: () => {
        if (entity.body && !entity.destroyed) this.services.physics.refitCollider(entity.body)
      },
      warn: (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }),
      // Gear (runtime/gear.ts): an item of game data as this character wears it.
      gear: (item, slot) => wornSpecFor(this.services.game, item, slot),
    })
    sprite.object.userData.entityId = entity.id
    entity.object3D.add(sprite.object)
    entity.sprite = sprite
    this.spriteEntities.add(entity)
  }

  private addModel(entity: EntityImpl, component: ModelComponent): void {
    if (!this.services.models) return
    const model = new ModelImpl(this.services.models, component, {
      name: entity.name,
      modelChanged: () => {
        if (entity.body && !entity.destroyed) this.services.physics.refitCollider(entity.body)
      },
      warn: (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }),
      entity,
    }, entity.id)
    entity.object3D.add(model.view.object)
    entity.model = model
    this.modelEntities.add(entity)
  }

  private addEffect(entity: EntityImpl, component: unknown): void {
    if (!this.services.effects) return
    entity.effect = new EffectImpl(entity.object3D, component, this.services.effects, () => entity.model)
    this.effectEntities.add(entity)
  }

  private link(entity: EntityImpl, parent: EntityImpl | null): void {
    const previous = entity.parentEntity
    if (previous) {
      const index = previous.childEntities.indexOf(entity)
      if (index >= 0) previous.childEntities.splice(index, 1)
    }
    entity.parentEntity = parent
    if (parent) parent.childEntities.push(entity)
    ;(parent ? parent.object3D : this.root).add(entity.object3D)
  }

  private attachBehaviors(entity: EntityImpl, out: BehaviorInstance[], only?: ReadonlySet<string>): void {
    const attached = (entity.components as Components).behaviors
    if (!attached) return
    for (const [name, stored] of Object.entries(attached)) {
      if (only && !only.has(name)) continue
      const registered = this.services.registry.byName.get(name)
      if (!registered) {
        if (!this.missingBehaviors.has(name)) {
          this.missingBehaviors.add(name)
          this.services.report(
            `Entity "${entity.name}" uses behavior "${name}", but no file defines it. Create behaviors/${name}.ts exporting defineBehavior({ name: '${name}', ... }), or fix the name in the scene file.`,
            { behavior: name, hook: 'attach', entityId: entity.id, entityName: entity.name },
          )
        }
        continue
      }
      const params = createLiveParams(registered.info, stored, (id) => this.getEntity(id), (id) => {
        const sliders = (this.services.game as { sliders?: { has(id: string): boolean; get(id: string): unknown } }).sliders
        return sliders?.has(id) ? sliders.get(id) : null
      })
      const instance = new BehaviorInstance(registered, entity, params, this.services.report)
      entity.instances.push(instance)
      if (this.setUp(instance)) out.push(instance)
    }
  }

  /** Runs a behavior's `setup` and lists its hooks. Returns false when it failed. */
  private setUp(instance: BehaviorInstance): boolean {
    const { entity, name } = instance
    const previous = swapOwner(instance)
    const starting = this.starting
    this.starting = instance
    livePhase.depth++
    let result: unknown
    try {
      result = instance.behavior.definition.setup({ entity, params: instance.params.values as never, game: this.services.game })
    } catch (error) {
      instance.fail(error, 'setup')
      return false
    } finally {
      livePhase.depth--
      this.starting = starting
      swapOwner(previous)
    }
    if (result !== undefined && (typeof result !== 'object' || result === null)) {
      instance.fail(new TypeError(`setup() must return an object of hooks (or nothing), but returned ${result === null ? 'null' : typeof result}.`), 'setup')
      return false
    }
    if (result) {
      instance.hooks = result as BehaviorInstance['hooks']
      for (const { key, hook } of suspiciousHookNames(result)) {
        this.services.warn(`Behavior "${name}" returned "${key}", which the engine never calls. Did you mean "${hook}"?`, {
          behavior: name,
          hook: key,
          entityId: entity.id,
          entityName: entity.name,
        })
      }
      for (const hook of HOOK_NAMES) {
        const fn = instance.hooks[hook]
        if (fn !== undefined && typeof fn !== 'function') {
          this.services.warn(`Behavior "${name}": "${hook}" must be a function.`, { behavior: name, hook, entityId: entity.id, entityName: entity.name })
        }
      }
    }
    const hooks = instance.hooks
    if (typeof hooks.update === 'function') this.updaters.push(instance)
    if (typeof hooks.fixedUpdate === 'function') this.fixedUpdaters.push(instance)
    if (typeof hooks.lateUpdate === 'function') this.lateUpdaters.push(instance)
    if (typeof hooks.pausedUpdate === 'function') this.pausedUpdaters.push(instance)
    if (hooks.onCollisionEnter || hooks.onCollisionExit || hooks.onTriggerEnter || hooks.onTriggerExit) this.collisionListeners.add(instance)
    return true
  }

  /** Calls `start` (reads of its object's place are noted, as in `setup`). */
  private startInstance(instance: BehaviorInstance): void {
    const starting = this.starting
    this.starting = instance
    livePhase.depth++
    try {
      this.callHook(instance, 'start')
    } finally {
      livePhase.depth--
      this.starting = starting
    }
  }

  /**
   * Starts every running copy of these behaviors again on its object (Play in the editor: a live
   * number their `setup` read was changed). Returns how many started again and how many could not.
   */
  restartBehaviors(names: readonly string[]): { restarted: number; failed: number } {
    const wanted = new Set(names)
    let restarted = 0
    let failed = 0
    for (const entity of [...this.entities.values()]) {
      if (entity.destroyed) continue
      for (const instance of [...entity.instances]) {
        if (!instance.live || !wanted.has(instance.name)) continue
        if (this.restartInstance(instance)) restarted++
        else failed++
      }
    }
    return { restarted, failed }
  }

  /**
   * Starts a behavior again on its object, with the same settings (its object was moved by hand and it
   * may have kept where it started without an `edited` hook to hear it): `destroy`, what it subscribed to
   * and what it made while starting go; then `setup` and `start` run again where the object is now.
   * Returns false when it could not start again (it stays stopped until the game starts again).
   */
  private restartInstance(old: BehaviorInstance): boolean {
    const entity = old.entity
    const index = entity.instances.indexOf(old)
    if (index < 0 || !old.live || entity.destroyed) return false
    this.callHook(old, 'destroy')
    old.dispose()
    for (const made of old.startSpawns) if (!made.destroyed) this.destroyEntity(made)
    this.dirty = true
    const instance = new BehaviorInstance(old.behavior, entity, old.params, this.services.report)
    entity.instances[index] = instance
    this.compact()
    if (!this.setUp(instance)) return false
    this.startInstance(instance)
    if (this.dirty) this.compact()
    return instance.live
  }

  // --- hooks ------------------------------------------------------------------------------

  private callHook(instance: BehaviorInstance, hook: HookName, arg?: unknown): void {
    const fn = instance.hooks[hook] as ((arg?: unknown) => void) | undefined
    if (typeof fn !== 'function' || !instance.live) return
    const previous = swapOwner(instance)
    try {
      fn.call(instance.hooks, arg)
    } catch (error) {
      instance.fail(error, hook)
    } finally {
      swapOwner(previous)
    }
  }

  private run(list: BehaviorInstance[], hook: 'update' | 'fixedUpdate' | 'lateUpdate' | 'pausedUpdate', dt: number): void {
    const watched = hook === 'pausedUpdate' ? null : this.handMoves
    for (let i = 0, n = list.length; i < n; i++) {
      const instance = list[i]!
      if (!instance.live || !instance.entity.active) continue
      const move = watched?.get(instance.entity)
      if (move?.armed && !move.done) this.callWatched(instance, hook, dt, move)
      else this.callHook(instance, hook, dt)
    }
    if (this.dirty) this.compact()
    if (this.snapBacks.length) this.restartSnapBacks()
  }

  /** Runs a hook of an object moved by hand a moment ago, noting whether it pulled the object back. */
  private callWatched(instance: BehaviorInstance, hook: HookName, dt: number, move: HandMove): void {
    const object = instance.entity.object3D
    readPose(object, _before)
    this.callHook(instance, hook, dt)
    const channels = move.observe(instance, _before, readPose(object, _after))
    if (channels.length === 0) return
    move.done = true
    this.snapBacks.push({ instance, move, channels })
  }

  /**
   * Behaviors that pulled their object back to where it was before a hand move: the object goes back
   * where the person put it (the channels pulled back) and the behavior starts again there, once.
   */
  private restartSnapBacks(): void {
    const list = this.snapBacks
    this.snapBacks = []
    for (const { instance, move, channels } of list) {
      const entity = instance.entity
      this.handMoves?.delete(entity)
      if (entity.destroyed || !instance.live) continue
      const object = entity.object3D
      if (channels.includes('position')) object.position.copy(move.to.position)
      if (channels.includes('rotation')) object.quaternion.copy(move.to.quaternion)
      if (channels.includes('scale')) object.scale.copy(move.to.scale)
      this.followMoved(entity)
      const restarted = this.restartInstance(instance)
      this.onSnapBack?.(entity, instance.name, instance.behavior.info.source, restarted)
    }
    if (this.handMoves?.size === 0) this.handMoves = null
  }

  /** Game time passes for the hand-move watch (once a frame): a watch ends after its moment. */
  private ageHandMoves(dt: number): void {
    const moves = this.handMoves
    if (moves === null) return
    for (const [entity, move] of moves) {
      if (!move.armed) continue
      move.time += dt
      if (move.done || move.time > WATCH_SECONDS || entity.destroyed) moves.delete(entity)
    }
    if (moves.size === 0) this.handMoves = null
  }

  /** Starts (or carries on) watching an object moved by hand: `before` is its local pose before this change. */
  private watchHandMove(entity: EntityImpl, before: { position: Vector3; quaternion: Quaternion; scale: Vector3 }, final: boolean): void {
    const moves = (this.handMoves ??= new Map())
    const now = readPose(entity.object3D, emptyPose())
    const known = moves.get(entity)
    // Moved again before the game went on (a drag's steps, a second move while paused): still one move from where it was.
    if (known && known.time === 0 && !known.done) known.moveTo(now, final)
    else {
      const move = new HandMove(clonePose(before), now)
      move.armed = final
      moves.set(entity, move)
    }
    const move = moves.get(entity)!
    if (move.channels().length === 0) moves.delete(entity)
    if (moves.size === 0) this.handMoves = null
  }

  fixedUpdate(dt: number): void {
    // 3D navigation: a slice of navmesh baking, then the crowd plans this step (runtime/nav).
    stepNavigation(this.services.game, dt)
    this.run(this.fixedUpdaters, 'fixedUpdate', dt)
  }

  update(dt: number): void {
    this.run(this.updaters, 'update', dt)
    this.ageHandMoves(dt)
  }

  lateUpdate(dt: number): void {
    this.run(this.lateUpdaters, 'lateUpdate', dt)
  }

  /** While the game is paused (`game.pause()`): only these run, with real seconds. */
  pausedUpdate(dt: number): void {
    this.run(this.pausedUpdaters, 'pausedUpdate', dt)
  }

  /** Advances sprite animations by `dt` seconds of game time (after `update`, so `play()` there shows this frame). */
  animateSprites(dt: number): void {
    if (!(dt > 0)) return
    this.sway.advance(dt)
    for (const entity of this.spriteEntities) {
      if (entity.active) entity.sprite!.view.update(dt)
    }
  }

  /** What is known about the clips of characters' motion libraries (tens of milliseconds each, once) is found while the scene loads, not when they first move. */
  prepareModels(): void {
    for (const entity of this.modelEntities) {
      const view = entity.model!.view
      for (const library of view.model?.motion?.libraries ?? []) {
        try {
          if (library.source) library.facts()
        } catch {
          // Told where the clips are used.
        }
      }
      view.driver?.prepare?.()
    }
  }

  /** Advances model animations by `dt` seconds of game time, then moves entities attached to bones. */
  animateModels(dt: number): void {
    if (this.modelEntities.size === 0) return
    for (const entity of this.modelEntities) {
      if (entity.active && dt > 0) entity.model!.view.update(dt)
    }
    for (const entity of this.modelEntities) if (entity.active) entity.model!.updateFollowers()
  }

  /** Sprites of active objects (sway; "Pixel-art motion" snaps them while drawing: render/sprites/art-motion.ts). */
  *activeSpriteViews(): Generator<SpriteView> {
    for (const entity of this.spriteEntities) if (entity.active) yield entity.sprite!.view
  }

  /** Turns billboard sprites towards the camera. World matrices must be up to date. */
  faceCamera(camera: PerspectiveCamera | OrthographicCamera): void {
    for (const entity of this.spriteEntities) {
      const view = entity.sprite!.view
      if (view.component.billboard !== 'none' && entity.active) view.faceCamera(camera)
    }
  }

  /** Terrains pick their level of detail and scattered things for the camera; `time` (seconds) animates wind and water. */
  prepareTerrains(camera: PerspectiveCamera | OrthographicCamera, renderer: WebGLRenderer | null, time: number): void {
    for (const entity of this.terrainEntities) if (entity.active) entity.terrain!.prepare(camera, renderer, time)
  }

  /** A project file changed: terrains reload layer materials, images and models made from it. */
  terrainFileChanged(path: string): void {
    for (const entity of this.terrainEntities) entity.terrain!.view.reloadFile(path)
  }

  /** Rebuilds terrain colliders after terrain tiles reloaded. */
  flushTerrainPhysics(): void {
    for (const entity of this.terrainEntities) entity.terrain!.flushPhysics()
  }

  /** Effects: game time passes (called with the frame's delta, after animations); disabled effects stop. */
  animateEffects(dt: number): void {
    if (!this.services.effects) return
    if (dt > 0) this.effectTime += dt
    for (const entity of this.effectEntities) {
      const effect = entity.effect!
      effect.follow()
      if (effect.view) effect.view.object.visible = entity.active
    }
  }

  /** Effects step by the time that passed and copy their particles for `camera`. Call right before drawing (matrices current). */
  stepEffects(): number {
    const dt = Math.min(0.1, this.effectTime)
    this.effectTime = 0
    const effects = this.services.effects
    if (!effects) return 0
    if (dt > 0) effects.host.step(dt)
    return dt
  }

  /**
   * Swaying sprites lean with `wind` and bend where things move through them; tile maps get the
   * same wind and movers for their plants. Call right before drawing (matrices current).
   */
  prepareSway(wind: SwayWind, topDown: boolean, near?: { x: number; y: number }): void {
    if (!this.spriteEntities.size && !this.tilemapEntities.size) return
    this.sway.update(this.activeSpriteViews(), wind, topDown, true, near)
    for (const entity of this.tilemapEntities) entity.tilemap!.view.swayField = this.sway.field
  }

  /** Tilemaps build the chunks in view, step animated tiles and catch their colliders up. */
  prepareTilemaps(camera: PerspectiveCamera | OrthographicCamera | null, time: number): void {
    for (const entity of this.tilemapEntities) if (entity.active) entity.tilemap!.prepare(camera, time)
  }

  /** Colliders of changed tilemap chunks (before a physics step). */
  /** Some tile map is still loading, or waits for an outside tileset (what its cells mean is not known yet). */
  get tilemapsLoading(): boolean {
    for (const entity of this.tilemapEntities) if (entity.active && (!entity.tilemap!.loaded || entity.tilemap!.loadingTilesets)) return true
    return false
  }

  flushTilemapPhysics(): void {
    for (const entity of this.tilemapEntities) if (entity.active) entity.tilemap!.flushPhysics()
  }

  /** The first tilemap of the scene (game.tilemap). */
  firstTilemap(): TilemapImpl | null {
    for (const entity of this.tilemapEntities) if (entity.active) return entity.tilemap
    return null
  }

  /** The first terrain of the scene (game.terrain). */
  firstTerrain(): TerrainImpl | null {
    for (const entity of this.terrainEntities) if (entity.active) return entity.terrain
    return null
  }

  /** Only during an explicit replay run. Ordinary Play keeps its normal trace budget. */
  recordContacts = false

  /** Delivers a physics step's collision and trigger events to both entities' behaviors. */
  dispatchCollisions(events: readonly CollisionEvent[]): void {
    if (events.length === 0) return
    if (this.recordContacts) {
      const trace = traceOf(this.services.game)
      if (trace) for (const { a, b, trigger, started } of events) {
        const swap = trigger && a.collider?.component.trigger && !b.collider?.component.trigger
        trace.record({
          kind: 'contact', event: trigger ? (started ? 'entered' : 'left') : (started ? 'touched' : 'separated from'),
          source: refOf((swap ? b : a).entity as EntityImpl), target: refOf((swap ? a : b).entity as EntityImpl),
        })
      }
    }
    if (this.collisionListeners.size === 0) return
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!
      const a = event.a.entity as EntityImpl
      const b = event.b.entity as EntityImpl
      const hook: HookName = event.trigger
        ? event.started
          ? 'onTriggerEnter'
          : 'onTriggerExit'
        : event.started
          ? 'onCollisionEnter'
          : 'onCollisionExit'
      this.deliver(a, b, hook)
      this.deliver(b, a, hook)
    }
    if (this.dirty) this.compact()
  }

  private deliver(target: EntityImpl, other: EntityImpl, hook: HookName): void {
    if (target.destroyed || other.destroyed) return
    // Exit events still reach an entity that was just disabled, so it can clean up.
    if (!target.active && (hook === 'onCollisionEnter' || hook === 'onTriggerEnter')) return
    for (const instance of target.instances) {
      if (instance.live && instance.hooks[hook]) this.callHook(instance, hook, other)
    }
  }

  private compact(): void {
    this.dirty = false
    const keep = (list: BehaviorInstance[]) => {
      let j = 0
      for (let i = 0; i < list.length; i++) {
        const instance = list[i]!
        if (instance.live) list[j++] = instance
      }
      list.length = j
    }
    keep(this.updaters)
    keep(this.fixedUpdaters)
    keep(this.lateUpdaters)
    keep(this.pausedUpdaters)
    for (const instance of this.collisionListeners) if (!instance.live) this.collisionListeners.delete(instance)
  }

  // --- activation & hierarchy ---------------------------------------------------------------

  refreshActive(entity: EntityImpl): void {
    this.updateActiveTree(entity)
  }

  private updateActiveTree(entity: EntityImpl): void {
    if (!entity.updateActive()) return
    if (entity.body) this.services.physics.setEnabled(entity.body, entity.active)
    for (const child of entity.childEntities) this.updateActiveTree(child)
  }

  reparent(entity: EntityImpl, parent: EntityImpl | null, keepWorld: boolean): void {
    if (entity.destroyed) throw new Error(`setParent: "${entity.name}" was destroyed.`)
    if (parent !== null && !(parent instanceof EntityImpl)) throw new TypeError('setParent(parent) needs an entity or null.')
    if (parent?.destroyed) throw new Error(`setParent: the new parent "${parent.name}" was destroyed.`)
    for (let p: EntityImpl | null = parent; p; p = p.parentEntity) {
      if (p === entity) throw new Error(`setParent: "${entity.name}" cannot be moved under itself or one of its children.`)
    }
    if (parent === entity.parentEntity) return
    const target = parent ? parent.object3D : this.root
    if (keepWorld) {
      this.root.updateMatrixWorld()
      target.attach(entity.object3D)
    }
    this.link(entity, parent)
    this.updateActiveTree(entity)
    if (entity.body) this.services.physics.reparented(entity.body)
  }

  // --- tags ---------------------------------------------------------------------------------

  private indexTag(entity: EntityImpl, tag: string): void {
    let set = this.tagIndex.get(tag)
    if (!set) this.tagIndex.set(tag, (set = new Set()))
    set.add(entity)
  }

  setTags(entity: EntityImpl, value: unknown): void {
    if (!Array.isArray(value) || value.some((t) => typeof t !== 'string')) {
      throw new TypeError('Tags must be an array of strings, e.g. ["enemy", "flying"].')
    }
    for (const tag of entity.tags) this.tagIndex.get(tag)?.delete(entity)
    entity.components.tags = [...new Set(value as string[])]
    for (const tag of entity.tags) this.indexTag(entity, tag)
  }

  // --- spawning -----------------------------------------------------------------------------

  private nextId(base: string): string {
    const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'entity'
    let id: string
    do id = `${slug}-${++this.spawnCounter}`
    while (this.entities.has(id))
    return id
  }

  /** Scene-format data of an existing entity and its subtree, with its current transform and data. */
  private specOf(entity: EntityImpl): EntitySpec {
    const object = entity.object3D
    const spec: EntitySpec = {
      name: entity.name,
      enabled: entity.enabled,
      transform: {
        position: [object.position.x, object.position.y, object.position.z],
        rotation: eulerDegrees(object.quaternion),
        scale: [object.scale.x, object.scale.y, object.scale.z],
      },
      components: jsonClone(entity.components) as EntitySpec['components'],
      children: entity.childEntities.filter((c) => !c.destroyed).map((c) => this.specOf(c)),
    }
    // Joints within the copy connect the new parts to each other (physics/joints.ts).
    specSourceIds.set(spec, entity.id)
    return spec
  }

  /** Flattens a spec tree into validated scene entities with fresh ids (`aliases`: original id -> new id, for joints). */
  private flatten(spec: EntitySpec, parentId: string | null, out: SceneEntity[], aliases?: Map<string, string>): void {
    if (!spec || typeof spec !== 'object') throw new TypeError('game.spawn(spec) needs an object like { name, components: { mesh: { shape: "box" } } }.')
    const { children, id, ...rest } = spec
    if (id !== undefined && this.entities.has(id)) throw new Error(`game.spawn: an entity with id "${id}" already exists. Leave out "id" to get a new one.`)
    const entityId = id ?? this.nextId(spec.name ?? 'entity')
    const parsed = EntitySchema.safeParse({ ...rest, id: entityId, parent: parentId })
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')
      throw new Error(`game.spawn: invalid entity data (${issues}). Use the scene-file format: transform in degrees, components like in scene files.`)
    }
    out.push(parsed.data)
    const original = specSourceIds.get(spec) ?? id
    if (aliases && original !== undefined) aliases.set(original, entityId)
    for (const child of children ?? []) this.flatten(child, entityId, out, aliases)
  }

  /** Play in the editor: what the game makes keeps the call stack that made it (`origin.stack`, mapped to file and line by the editor). */
  recordSpawnStacks = false
  /** Hears of objects game code makes while running (the editability check, runtime/reach.ts). */
  onSpawned: ((entity: EntityImpl) => void) | null = null

  /**
   * Makes an object from a spec or a copy of an entity. `made`: what the engine knows of where it comes from
   * (the reusable object it is a copy of, the tile map placing it); the rest of its origin (the behavior
   * whose code runs now, the clone's source) is found here.
   */
  spawn(source: EntitySpec | Entity, options?: SpawnOptions, made?: { template?: string; tilemap?: string }): Entity {
    const origin = this.spawnOrigin(source, made)
    let spec: EntitySpec
    let parent: EntityImpl | null = null
    if (source instanceof EntityImpl) {
      if (source.destroyed) throw new Error(`game.spawn: cannot clone "${source.name}", it was destroyed.`)
      spec = this.specOf(source)
      parent = source.parentEntity
    } else {
      spec = source as EntitySpec
    }
    if (options?.parent !== undefined) parent = (options.parent as EntityImpl | null) ?? null
    if (parent?.destroyed) throw new Error(`game.spawn: the parent "${parent.name}" was destroyed.`)
    const flat: SceneEntity[] = []
    const aliases = new Map<string, string>()
    this.flatten(spec, null, flat, aliases)
    const created = this.createAll(flat, parent, options, aliases, origin)
    // Made by a behavior while it starts: made again (not twice) when it starts again.
    if (created[0]) this.onSpawned?.(created[0])
    const maker = currentOwner()
    if (maker instanceof BehaviorInstance && maker === this.starting && created[0]) maker.startSpawns.push(created[0])
    return created[0]!
  }

  /**
   * Where an effect game code spawns comes from: the behavior running now (and its setting naming the
   * effect, "hitEffect"), else the game's own code; the call stack in Play in the editor.
   */
  effectOrigin(effect: string): SpawnOrigin {
    const owner = currentOwner()
    const maker = owner instanceof BehaviorInstance ? owner : null
    const origin: SpawnOrigin = {
      by: maker ? { entityId: maker.entity.id, entityName: maker.entity.name, behavior: maker.name, ...(maker.behavior.info.source ? { source: maker.behavior.info.source } : {}) } : null,
    }
    if (maker) {
      const values = maker.params.values as Record<string, unknown>
      const param = Object.keys(values).find((key) => typeof values[key] === 'string' && values[key] !== '' && sameEffect(values[key] as string, effect))
      if (param) origin.param = param
    }
    if (this.recordSpawnStacks) {
      const stack = new Error().stack
      if (stack) origin.stack = stack.length > 4000 ? stack.slice(0, 4000) : stack
    }
    return origin
  }

  /** Where a spawned object comes from: the behavior running now (else the game's own code), and what `made` says. */
  private spawnOrigin(source: EntitySpec | Entity, made: { template?: string; tilemap?: string } | undefined): SpawnOrigin {
    const owner = currentOwner()
    const maker = owner instanceof BehaviorInstance ? owner : null
    const origin: SpawnOrigin = {
      by: maker ? { entityId: maker.entity.id, entityName: maker.entity.name, behavior: maker.name, ...(maker.behavior.info.source ? { source: maker.behavior.info.source } : {}) } : null,
    }
    if (made?.template) {
      origin.template = made.template
      const param = maker ? paramNaming(maker.params.values, made.template) : null
      if (param) origin.param = param
    }
    if (source instanceof EntityImpl) origin.clonedFrom = source.id
    if (made?.tilemap) origin.tilemap = made.tilemap
    if (this.recordSpawnStacks) {
      const stack = new Error().stack
      if (stack) origin.stack = stack.length > 4000 ? stack.slice(0, 4000) : stack
    }
    return origin
  }

  // --- destruction --------------------------------------------------------------------------

  destroyEntity(entity: EntityImpl): void {
    if (entity.destroyed) return
    for (const child of [...entity.childEntities]) this.destroyEntity(child)
    for (let i = entity.instances.length - 1; i >= 0; i--) this.callHook(entity.instances[i]!, 'destroy')
    for (const instance of entity.instances) instance.dispose()
    entity.destroyed = true
    entity.updateActive()
    // Joints it holds or is held by let go before its body goes.
    this.joints.gone(entity)
    if (entity.body) {
      this.services.physics.detach(entity.body)
      entity.body = null
    }
    const parent = entity.parentEntity
    if (parent) {
      const index = parent.childEntities.indexOf(entity)
      if (index >= 0) parent.childEntities.splice(index, 1)
    }
    entity.object3D.removeFromParent()
    if (entity.mesh && !entity.mesh.material.userData.sharedMaterial) entity.mesh.material.dispose()
    if (entity.sprite) {
      entity.sprite.dispose()
      this.spriteEntities.delete(entity)
    }
    if (entity.model) {
      entity.model.dispose()
      this.modelEntities.delete(entity)
    }
    if (entity.effect) {
      entity.effect.dispose()
      this.effectEntities.delete(entity)
    }
    if (entity.soundPlayer) {
      this.services.sound?.entityGone(entity.soundPlayer)
      entity.soundPlayer = null
    }
    if (entity.terrain) {
      entity.terrain.dispose()
      this.terrainEntities.delete(entity)
    }
    if (entity.tilemap) {
      entity.tilemap.dispose()
      this.tilemapEntities.delete(entity)
    }
    entity.light?.dispose()
    removeWaterArea(entity.object3D)
    this.services.surfaces?.remove(entity.id)
    for (const tag of entity.tags) this.tagIndex.get(tag)?.delete(entity)
    const cameraIndex = this.cameraEntities.indexOf(entity)
    if (cameraIndex >= 0) this.cameraEntities.splice(cameraIndex, 1)
    this.entities.delete(entity.id)
    traceOf(this.services.game)?.noteGone(entity.id, entity.name)
    this.entityList = null
    this.dirty = true
  }

  /** Destroys everything (scene change or shutdown). */
  destroyAll(): void {
    // The scene ends: its navmesh and crowd are freed.
    endNavigation(this.services.game)
    this.handMoves = null
    this.snapBacks = []
    for (const entity of [...this.entities.values()]) if (!entity.parentEntity) this.destroyEntity(entity)
    for (const entity of [...this.entities.values()]) this.destroyEntity(entity)
    this.compact()
  }

  // --- lookups ------------------------------------------------------------------------------

  get list(): readonly EntityImpl[] {
    return (this.entityList ??= [...this.entities.values()])
  }

  getEntity(id: string): EntityImpl | null {
    return this.entities.get(id) ?? null
  }

  findByName(name: string): EntityImpl | null {
    for (const entity of this.entities.values()) if (entity.name === name) return entity
    return null
  }

  findByTag(tag: string): EntityImpl[] {
    const set = this.tagIndex.get(tag)
    return set ? [...set] : []
  }

  findByBehavior(behavior: Behavior<any, any> | string): EntityImpl[] {
    const name = typeof behavior === 'string' ? behavior : behavior?.name
    const out: EntityImpl[] = []
    for (const entity of this.entities.values()) {
      if (entity.instances.some((i) => i.name === name && i.live)) out.push(entity)
    }
    return out
  }

  // --- live edits (the editor changes the running game; runtime/edit) ---------------------------

  /** Calls the `edited` hook of the object's behaviors (all of them, or only `behavior`): the user changed it by hand. */
  notifyEdited(entity: EntityImpl, change: EditChange, behavior?: string): void {
    if (entity.destroyed) return
    for (const instance of [...entity.instances]) {
      if (behavior === undefined || instance.name === behavior) this.callHook(instance, 'edited', change)
    }
    if (this.dirty) this.compact()
  }

  /**
   * The editor moved, turned or sized an object: its local transform takes these values (relative to
   * what it hangs from in the game), physics follows at once (moving bodies stop there, characters
   * stand there, joints are made again where both sides are now) and its behaviors hear `edited`.
   * `final`: the drag ended (resting bodies around wake up).
   */
  setTransform(entity: EntityImpl, pose: { position?: Vector3; quaternion?: Quaternion; scale?: Vector3 }, final = true): { later: string[] } {
    if (entity.destroyed) return { later: [] }
    const object = entity.object3D
    const before = { position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone() }
    if (pose.position) object.position.copy(pose.position)
    if (pose.quaternion) object.quaternion.copy(pose.quaternion)
    if (pose.scale) object.scale.copy(pose.scale)
    this.followMoved(entity)
    if (final) this.services.physics.wakeAll()
    this.watchHandMove(entity, before, final)
    this.notifyEdited(entity, { transform: before })
    // Behaviors that kept where it started without hearing `edited` start again from here (the drag's end).
    let failed = false
    if (final && (pose.position || pose.quaternion || pose.scale)) {
      for (const instance of [...entity.instances]) {
        if (!instance.live || !instance.readStart || typeof instance.hooks.edited === 'function') continue
        if (!this.restartInstance(instance)) failed = true
      }
    }
    return { later: failed ? [BEHAVIORS_KEY] : [] }
  }

  /** Physics, joints and surfaces follow an object (and what hangs from it) moved by hand. */
  private followMoved(entity: EntityImpl): void {
    const physics = this.services.physics
    entity.object3D.updateWorldMatrix(true, true)
    const moved = new Set<EntityImpl>()
    const visit = (e: EntityImpl) => {
      if (e.destroyed) return
      moved.add(e)
      for (const child of e.childEntities) visit(child)
    }
    visit(entity)
    for (const e of moved) {
      const body = e.body
      if (body) {
        const o = e.object3D
        // What shows is where it is now: no blend from an earlier step.
        if (body.shown) {
          body.shown = false
          body.simPosition.copy(o.position)
          body.prevPosition.copy(o.position)
          body.simQuaternion.copy(o.quaternion)
          body.prevQuaternion.copy(o.quaternion)
        }
        physics.applyEntityPose(body)
        if (body.kind === 'dynamic') body.stop()
        // Characters show exactly where they were put; their next move frees them from what they touch.
        if (body.character) physics.placeCharacter(body)
      }
      this.services.surfaces?.moved(e.id)
    }
    for (const joint of [...this.joints.joints.values()]) {
      if (moved.has(joint.owner as EntityImpl) || (joint.targetEntity && moved.has(joint.targetEntity as EntityImpl))) this.joints.rebuild(joint)
    }
  }

  /**
   * The editor changed an object's components (a value per changed key; null or undefined: removed), its
   * name, whether it is enabled, or its 2D layer (null: none). `previous`: those components as the editor
   * had them before, when known: sprites and models then change only what changed, so an animation game
   * code plays goes on. Returns what changed and what shows only the next time the game starts.
   */
  setComponents(
    entity: EntityImpl,
    components: Readonly<Record<string, unknown>>,
    previous: Readonly<Record<string, unknown>> | null = null,
    extra: { name?: string; enabled?: boolean; layer?: string | null } = {},
  ): { changed: string[]; later: string[] } {
    const changed: string[] = []
    const later: string[] = []
    if (entity.destroyed) return { changed, later }
    if (typeof extra.name === 'string') {
      entity.name = extra.name
      changed.push('name')
    }
    if (extra.layer !== undefined) {
      if (typeof extra.layer === 'string' && extra.layer) entity.object3D.userData.layer2d = extra.layer
      else delete entity.object3D.userData.layer2d
      changed.push('layer')
    }
    let look = false
    for (const [key, raw] of Object.entries(components)) {
      try {
        const value = raw === null || raw === undefined ? undefined : this.checkedComponent(key, raw)
        const result = this.applyComponent(entity, key, value, previous?.[key])
        if (result === 'later') later.push(key)
        else changed.push(key)
        if (key === 'mesh' || key === 'model' || key === 'surface' || key === 'decal') look = true
      } catch (error) {
        this.services.warn(`"${entity.name}": the change to "${key}" could not be shown while playing (${error instanceof Error ? error.message : String(error)}); it shows the next time the game starts.`, { entityId: entity.id, entityName: entity.name })
        later.push(key)
      }
    }
    if (look) this.services.surfaces?.apply({ id: entity.id, object: entity.object3D, components: entity.components as Components, mesh: entity.mesh, model: entity.model?.view ?? null })
    if (typeof extra.enabled === 'boolean') {
      entity.enabled = extra.enabled
      changed.push('enabled')
    }
    // Behaviors whose parameters changed heard it already (`params`).
    const parts = changed.filter((key) => key !== BEHAVIORS_KEY)
    if (parts.length) this.notifyEdited(entity, { components: parts })
    return { changed, later }
  }

  /** A component as the scene format reads it (defaults filled); throws with the reason when it is not valid. */
  private checkedComponent(key: string, value: unknown): unknown {
    const parsed = ComponentsSchema.safeParse({ [key]: value })
    if (!parsed.success) throw new Error(parsed.error.issues.slice(0, 2).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return (parsed.data as Record<string, unknown>)[key]
  }

  /** An earlier value read as the scene format reads it (defaults filled, so they never count as changes), or null when unknown or not valid. */
  private parsedOrNull(key: string, value: unknown): unknown {
    if (value === undefined || value === null) return null
    try {
      return this.checkedComponent(key, value)
    } catch {
      return null
    }
  }

  /** Applies one component to a live object; 'later' when it can only show the next time the game starts. */
  private applyComponent(entity: EntityImpl, key: string, value: unknown, previous: unknown): 'done' | 'later' {
    const c = entity.components as Record<string, unknown>
    const set = () => {
      if (value === undefined) delete c[key]
      else c[key] = jsonClone(value)
    }
    const physics = this.services.physics
    switch (key) {
      case 'mesh':
        this.editMesh(entity, value as MeshComponent | undefined)
        set()
        if (entity.body?.collider) physics.rebuildCollider(entity.body, entity.body.collider.component)
        return 'done'
      case 'light':
        this.editLight(entity, value as LightComponent | undefined)
        set()
        return 'done'
      case 'sprite': {
        const sprite = value as SpriteComponent | undefined
        if (!sprite) {
          if (entity.sprite) {
            entity.sprite.dispose()
            entity.sprite = null
            this.spriteEntities.delete(entity)
          }
          set()
        } else if (!entity.sprite) {
          set()
          this.addSprite(entity, c.sprite as SpriteComponent)
        } else {
          entity.sprite.applyEdit(changedFields(this.parsedOrNull(key, previous), sprite) as Partial<SpriteComponent>)
        }
        if (entity.body?.collider) physics.refitCollider(entity.body)
        return 'done'
      }
      case 'model': {
        const model = value as ModelComponent | undefined
        if (!model) {
          if (entity.model) {
            entity.model.dispose()
            entity.model = null
            this.modelEntities.delete(entity)
          }
          set()
        } else if (!entity.model) {
          set()
          this.addModel(entity, c.model as ModelComponent)
        } else {
          entity.model.applyEdit(changedFields(this.parsedOrNull(key, previous), model) as Partial<ModelComponent>)
        }
        if (entity.body?.collider) physics.refitCollider(entity.body)
        return 'done'
      }
      case 'camera': {
        const camera = value as CameraComponent | undefined
        const current = c.camera as CameraComponent | undefined
        // A camera added or taken away, or another projection: the game picks its cameras as it starts.
        if (!camera || !current || !entity.camera || camera.projection !== current.projection) return 'later'
        set()
        updateCamera(entity.camera, camera)
        this.services.edits?.cameraChanged?.(entity)
        return 'done'
      }
      case 'body':
      case 'collider': {
        // Ground made of tiles or terrain keeps the body it builds itself.
        if (entity.terrain || entity.tilemap) return 'later'
        if (entity.body?.character && key === 'body' && !value) return 'later'
        const hadBody = !!c.body
        set()
        this.editPhysics(entity, key, hadBody)
        return 'done'
      }
      case 'effect':
        if (entity.effect) {
          entity.effect.dispose()
          entity.effect = null
          this.effectEntities.delete(entity)
        }
        set()
        if (value !== undefined) this.addEffect(entity, c.effect)
        return 'done'
      case 'water':
        set()
        syncWaterArea(entity.object3D, value, entity.id)
        return 'done'
      case 'terrain':
      case 'tilemap':
        // Their files and settings are read as the game starts.
        return 'later'
      case 'path':
        if (value === undefined) {
          delete c.path
          entity.path = null
        } else this.setPath(entity.id, value)
        return 'done'
      case 'joint':
        this.setJoint(entity.id, value ?? null)
        return 'done'
      case 'sequence':
        this.setSequence(entity.id, value ?? null)
        this.services.edits?.sequenceChanged?.(entity)
        return 'done'
      case BEHAVIORS_KEY:
        return this.editBehaviors(entity, (value ?? {}) as Record<string, Record<string, unknown>>, previous as Record<string, Record<string, unknown>> | undefined)
      case 'tags':
        this.setTags(entity, value ?? [])
        return 'done'
      case 'sound':
        set()
        if (value !== undefined && !entity.soundPlayer && this.services.sound) entity.soundPlayer = this.services.sound.entitySound(entity)
        return 'done'
      case 'uiPlace':
        set()
        this.services.edits?.uiPlaced?.(entity)
        return 'done'
      default:
        // Surfaces, decals, links and custom data are read from the components as they are now.
        set()
        return 'done'
    }
  }

  private editMesh(entity: EntityImpl, component: MeshComponent | undefined): void {
    const mesh = entity.mesh
    if (!component) {
      if (mesh) {
        mesh.removeFromParent()
        if (!mesh.material.userData.sharedMaterial) mesh.material.dispose()
        entity.mesh = null
      }
      return
    }
    if (!mesh) {
      this.addMesh(entity, component)
      return
    }
    const geometry = this.services.primitives.get(component.shape)
    if (mesh.geometry !== geometry) mesh.geometry = geometry
    // A named material is shared (MaterialLibrary); otherwise the mesh has its own plain one.
    const wanted = component.material && this.services.materials ? this.services.materials.get(component.material, component.shape === 'plane') : null
    const current = mesh.material
    if (wanted && current !== wanted) {
      if (!current.userData.sharedMaterial) current.dispose()
      mesh.material = wanted
    } else if (!wanted && current.userData.sharedMaterial) mesh.material = new MeshStandardMaterial()
    applyMeshComponent(mesh, mesh.material, component)
  }

  private editLight(entity: EntityImpl, component: LightComponent | undefined): void {
    const current = (entity.components as Components).light
    if (entity.light && (!component || component.kind !== current?.kind)) {
      const light = entity.light
      // A spot or directional light aims at its target object, which hangs next to it.
      const target = (light as { target?: Object3D }).target
      light.removeFromParent()
      if (target && target.parent === entity.object3D) target.removeFromParent()
      light.dispose()
      entity.light = null
    }
    if (!component) return
    if (!entity.light) this.addLight(entity, component)
    else applyLightComponent(entity.light, component)
  }

  /** The body or collider component changed: the body takes the new settings, or is made again when it must be. */
  private editPhysics(entity: EntityImpl, key: 'body' | 'collider', hadBody: boolean): void {
    const physics = this.services.physics
    const c = entity.components as Components
    const body = entity.body
    entity.object3D.updateWorldMatrix(true, false)
    if (!c.body && !c.collider) {
      if (body) {
        this.joints.gone(entity)
        physics.detach(body)
        entity.body = null
      }
      return
    }
    // A body appears, or its component comes or goes (a collider alone makes a static body): it is made again.
    if (!body || (key === 'body' && hadBody !== !!c.body)) {
      if (body) physics.detach(body)
      entity.body = physics.attach(entity, c.body, c.collider)
    } else if (key === 'collider') {
      physics.rebuildCollider(body, c.collider ?? null)
    } else if (c.body) {
      body.kind = c.body.kind
      body.mass = c.body.mass
      body.gravityScale = c.body.gravityScale
      body.linearDamping = c.body.linearDamping
      body.angularDamping = c.body.angularDamping
      body.lockRotation = c.body.lockRotation
      body.wakeUp()
    }
    // Joints it holds or is held by are made again with its body as it is now.
    for (const joint of [...this.joints.joints.values()]) if (joint.owner === entity || joint.targetEntity === entity) this.joints.rebuild(joint)
  }

  /** Behaviors' settings changed: running ones take them at once; behaviors added or taken away come with the next start. */
  private editBehaviors(entity: EntityImpl, next: Record<string, Record<string, unknown>>, previous: Record<string, Record<string, unknown>> | undefined): 'done' | 'later' {
    const running = new Set(entity.instances.map((i) => i.name))
    let later = false
    // A behavior that only styles what is drawn (Screen style, added by the first hand edit of a screen's place) starts at once; others next play.
    const live = new Set(Object.keys(next).filter((name) => !running.has(name) && LIVE_ADDED_BEHAVIORS.has(name)))
    if (live.size) {
      const behaviors = { ...((entity.components as Components).behaviors ?? {}) } as Record<string, Record<string, unknown>>
      for (const name of live) behaviors[name] = jsonClone(next[name] ?? {})
      ;(entity.components as Record<string, unknown>)[BEHAVIORS_KEY] = behaviors
      const added: BehaviorInstance[] = []
      this.attachBehaviors(entity, added, live)
      for (const instance of added) this.startInstance(instance)
      for (const instance of added) running.add(instance.name)
    }
    for (const name of Object.keys(next)) if (!running.has(name)) later = true
    for (const name of running) if (!(name in next)) later = true
    for (const [name, params] of Object.entries(next)) {
      if (!running.has(name)) continue
      const before = previous?.[name] ?? ((entity.components as Components).behaviors?.[name] as Record<string, unknown> | undefined) ?? {}
      const keys = changedKeys(before, params)
      if (!keys.length) continue
      this.setParams(entity.id, name, params)
      this.notifyEdited(entity, { params: keys }, name)
    }
    return later ? 'later' : 'done'
  }

  /** The editor added objects to the scene during Play (ids kept; ones already here are left as they are). Returns those made. */
  addEntities(list: readonly SceneEntity[]): EntityImpl[] {
    const fresh: SceneEntity[] = []
    for (const raw of list) {
      const parsed = EntitySchema.safeParse(raw)
      if (!parsed.success) {
        this.services.warn(`An object added in the editor could not be made while playing: ${parsed.error.issues[0]?.message ?? 'not valid'}.`)
        continue
      }
      if (!this.entities.has(parsed.data.id) && !fresh.some((e) => e.id === parsed.data.id)) fresh.push(parsed.data)
    }
    if (!fresh.length) return []
    return this.createAll(fresh, null, undefined, undefined, undefined, true)
  }

  /** The editor removed objects from the scene during Play (with what hangs from them); unknown ids are skipped. */
  removeEntities(ids: readonly string[]): void {
    for (const id of ids) {
      const entity = this.entities.get(id)
      if (entity && !entity.destroyed) this.destroyEntity(entity)
    }
    if (this.dirty) this.compact()
  }

  // --- host requests ------------------------------------------------------------------------

  /** The editor changed a Path's points or settings during Play: followers use the new route at once. */
  setPath(entityId: string, component: unknown): boolean {
    const entity = this.entities.get(entityId)
    const path = pathOf({ path: component })
    if (!entity || !path) return false
    entity.components.path = jsonClone(path)
    if (entity.path) entity.path.set(path)
    else entity.path = new PathImpl(entity.object3D, path)
    return true
  }

  /**
   * The editor changed an object's sequence during Play (or removed it: null): the component is
   * replaced (the game's Sequences pick it up). Returns the object, or null when there is none.
   */
  setSequence(entityId: string, component: unknown): Entity | null {
    const entity = this.entities.get(entityId)
    if (!entity || entity.destroyed) return null
    if (component === null || component === undefined || typeof component !== 'object') delete (entity.components as Record<string, unknown>).sequence
    else (entity.components as Record<string, unknown>).sequence = jsonClone(component)
    return entity
  }

  /** The editor changed a joint's settings during Play (or removed it: null): it is remade where both sides are now. */
  setJoint(entityId: string, component: unknown): boolean {
    const entity = this.entities.get(entityId)
    if (!entity || entity.destroyed) return false
    if (component === null || component === undefined) {
      this.joints.set(entity, null)
      return true
    }
    const joint = jointOf({ joint: component })
    if (!joint) return false
    this.joints.set(entity, joint)
    return true
  }

  /** Applies the editor's parameter overrides to a running behavior. Returns false when there is no such behavior. */
  setParams(entityId: string, behavior: string, params: Record<string, unknown>): boolean {
    const entity = this.entities.get(entityId)
    if (!entity) return false
    const instance = entity.instances.find((i) => i.name === behavior)
    if (!instance) return false
    const stored = params && typeof params === 'object' ? jsonClone(params) : {}
    const attached = ((entity.components as Components).behaviors ??= {})
    attached[behavior] = stored
    instance.params.update(stored)
    return true
  }

  /** Like `setParams`, for a change made by hand while the game is paused: the behavior also hears `edited` with what changed. */
  editParams(entityId: string, behavior: string, params: Record<string, unknown>): boolean {
    const entity = this.entities.get(entityId)
    const before = ((entity?.components as Components | undefined)?.behaviors?.[behavior] ?? {}) as Record<string, unknown>
    const keys = changedKeys(before, params && typeof params === 'object' ? params : {})
    if (!entity || !this.setParams(entityId, behavior, params)) return false
    if (keys.length) this.notifyEdited(entity, { params: keys }, behavior)
    return true
  }

  /** Resolved values for every attached behavior (for tests and debugging). */
  resolvedParams(entityId: string, behavior: string): Record<string, unknown> | null {
    const entity = this.entities.get(entityId)
    const instance = entity?.instances.find((i) => i.name === behavior)
    if (!entity || !instance) return null
    return resolveParams(instance.behavior.info, (entity.components as Components).behaviors?.[behavior])
  }

  /** Select before copying transforms, animation and physics across the frame boundary. */
  private snapshotTargets(watch?: readonly string[]): { selected: Iterable<EntityImpl>; truncated: boolean } {
    const limit = SNAPSHOT_ENTITY_LIMIT
    if (watch?.length) {
      const wanted = new Set(watch)
      const firstNames = new Set<string>()
      const required = new Set<EntityImpl>()
      const matches: EntityImpl[] = []
      let overflow = false
      // Names can repeat and change during play. Scan once, preserving scene order when everything fits.
      // Reserve exact ids and a representative for each name, even after hundreds of identically named props.
      for (const entity of this.entities.values()) {
        const byId = wanted.has(entity.id)
        const byName = wanted.has(entity.name)
        if (!byId && !byName) continue
        if (byId || !firstNames.has(entity.name)) required.add(entity)
        if (byName) firstNames.add(entity.name)
        if (matches.length < limit) matches.push(entity)
        else overflow = true
      }
      if (!overflow) return { selected: matches, truncated: false }
      return { selected: new Set([...required, ...matches]), truncated: true }
    }
    if (this.entities.size <= limit) return { selected: this.entities.values(), truncated: false }

    // Same stable priority as a full sort, but only rank each object once and keep bounded buckets.
    const characters: EntityImpl[] = []
    const active: EntityImpl[] = []
    const scenery: EntityImpl[] = []
    for (const entity of this.entities.values()) {
      if (entity.hasTag('player') || entity.instances.some((i) => /Character$|^Enemy$|Patroller|Wanderer/.test(i.name))) {
        characters.push(entity)
        if (characters.length === limit) break
      } else if (entity.instances.length || (entity.body && entity.body.kind !== 'static')) {
        if (active.length < limit) active.push(entity)
      } else if (scenery.length < limit) scenery.push(entity)
    }
    return { selected: [...characters, ...active, ...scenery], truncated: true }
  }

  snapshot(scene: string, time: number, frame: number, paused: boolean, watch?: readonly string[]): GameSnapshot {
    const entities: SnapshotEntity[] = []
    const { selected, truncated } = this.snapshotTargets(watch)
    for (const entity of selected) {
      if (entities.length >= SNAPSHOT_ENTITY_LIMIT) break
      entity.object3D.updateWorldMatrix(true, false)
      entity.object3D.matrixWorld.decompose(_v, _q, _s)
      const rotation = eulerDegrees(_q)
      const item: SnapshotEntity = {
        id: entity.id,
        name: entity.name,
        enabled: entity.enabled,
        position: [round(_v.x), round(_v.y), round(_v.z)],
        rotation: [round(rotation[0], 2), round(rotation[1], 2), round(rotation[2], 2)],
        behaviors: entity.instances.map((i) => i.name),
      }
      if (entity.body) {
        const v = entity.body.velocity
        item.velocity = [round(v.x), round(v.y), round(v.z)]
      }
      const animator = entity.model?.animatorIfAny
      if (animator) item.animator = { state: animator.state, action: animator.action, clips: animator.weights().map((w) => `${w.clip} ${w.weight}${w.layer === 'base' ? '' : ` (${w.layer})`}`) }
      const sprite = entity.sprite
      if (sprite && (sprite.animation || sprite.direction || sprite.flipX)) item.sprite = { animation: sprite.animation, ...(sprite.direction ? { direction: sprite.direction } : {}), ...(sprite.flipX ? { flipX: true } : {}) }
      if (entity.origin) item.madeBy = madeByOf(entity.origin)
      entities.push(item)
    }
    return { scene, time: round(time, 3), frame, paused, entities, truncated }
  }
}

/** An origin as play reports show it: without the call stack (long, and only the editor can read it). */
function madeByOf(origin: SpawnOrigin): SpawnOrigin {
  const { stack: _stack, ...rest } = origin
  return rest
}

function boundsArrays(box: Box3): { min: [number, number, number]; max: [number, number, number] } {
  return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] }
}

/** Keys whose values differ (JSON) between two plain objects. */
function changedKeys(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
}

/** The settings of a component that changed (removed ones as undefined); all of them when the earlier value is unknown. */
function changedFields(previous: unknown, next: object): Record<string, unknown> {
  if (!previous || typeof previous !== 'object') return { ...next }
  const out: Record<string, unknown> = {}
  for (const key of changedKeys(previous as Record<string, unknown>, next as Record<string, unknown>)) out[key] = (next as Record<string, unknown>)[key]
  return out
}

/** A camera object takes new settings of the same projection (the view refits it to its size). */
function updateCamera(camera: PerspectiveCamera | OrthographicCamera, component: CameraComponent): void {
  camera.near = component.near
  camera.far = component.far
  if (camera instanceof PerspectiveCamera) camera.fov = component.fov
  else {
    const s = component.orthoSize
    camera.left = -s
    camera.right = s
    camera.top = s
    camera.bottom = -s
  }
  camera.updateProjectionMatrix()
}

function createCamera(component: CameraComponent): PerspectiveCamera | OrthographicCamera {
  if (component.projection === 'orthographic') {
    const s = component.orthoSize
    return new OrthographicCamera(-s, s, s, -s, component.near, component.far)
  }
  return new PerspectiveCamera(component.fov, 1, component.near, component.far)
}

/**
 * Fits a camera to a view of `widthPx` x `heightPx` device pixels. Orthographic
 * cameras show `2 * orthoSize` world units vertically (width follows the
 * aspect); pixel-perfect ones use the largest whole zoom that still shows
 * that much (see pixelPerfectFit), so art pixels cover whole screen pixels.
 */
export function fitCameraToView(camera: PerspectiveCamera | OrthographicCamera, widthPx: number, heightPx: number, component?: CameraComponent): void {
  // "Pixel-art motion": art pixels per world unit sprites step by (0 off); FollowCamera2D reads it.
  camera.userData.artPixelMotion = component?.projection === 'orthographic' && component.pixelPerfect && component.pixelArtMotion ? component.pixelsPerUnit : 0
  if (camera instanceof OrthographicCamera && component?.projection === 'orthographic' && component.pixelPerfect) {
    const fit = pixelPerfectFit(widthPx, heightPx, component.orthoSize, component.pixelsPerUnit)
    camera.left = -fit.halfWidth
    camera.right = fit.halfWidth
    camera.top = fit.halfHeight
    camera.bottom = -fit.halfHeight
    camera.updateProjectionMatrix()
    return
  }
  fitCameraToAspect(camera, widthPx / Math.max(1, heightPx), component)
}

/** Updates a camera's projection for a viewport aspect ratio, using its camera component's settings when it has one. */
export function fitCameraToAspect(camera: PerspectiveCamera | OrthographicCamera, aspect: number, component?: CameraComponent): void {
  if (camera instanceof PerspectiveCamera) {
    camera.aspect = aspect
  } else {
    // A camera made in code keeps the height its first fit gave it: fitted again (each resize), its zoom must not count twice.
    const fitted = camera.userData.fittedHalf as number | undefined
    const half = component?.orthoSize ?? (fitted !== undefined && camera.top === fitted && camera.bottom === -fitted ? fitted : (camera.top - camera.bottom) / 2 / Math.max(camera.zoom, 1e-6))
    camera.userData.fittedHalf = half
    camera.left = -half * aspect
    camera.right = half * aspect
    camera.top = half
    camera.bottom = -half
  }
  camera.updateProjectionMatrix()
}

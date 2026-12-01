/**
 * The running scene: entities built from a scene document (or spawned at
 * runtime), their three.js objects, physics bodies and behavior instances,
 * and the per-frame hook dispatch. Has no DOM or WebGL dependency, so it runs
 * in tests under Node.
 */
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
import type { ErrorOrigin, GameSnapshot, SnapshotEntity } from '@shared/play'
import { SNAPSHOT_ENTITY_LIMIT } from '@shared/play'
import {
  BEHAVIORS_KEY,
  EntitySchema,
  type CameraComponent,
  type Components,
  type Entity as SceneEntity,
  type MeshComponent,
  type ModelComponent,
  type SceneDoc,
  type SpriteComponent,
} from '@shared/scene'
import type { Behavior, BehaviorHooks, Entity, EntitySpec, Game, SpawnOptions } from './api'
import { HOOK_NAMES, isBehavior, suspiciousHookNames, type HookName, type Registry, type RegisteredBehavior } from './behaviors'
import { createLiveParams, type LiveParams } from './params'
import type { ModelShape, SpriteBox } from './physics/colliders'
import { BodyImpl, type CollisionEvent, type PhysicsEntity, type PhysicsWorld } from './physics/world'
import { applyLightComponent, applyMeshComponent, createLight } from './render/look'
import type { PrimitiveLibrary } from './render/primitives'
import { pixelPerfectFit, type SpriteAssets } from './render/sprites'
import { swapOwner, type ErrorReporter, type Owner } from './scope'
import { SpriteImpl } from './sprite'
import { ModelImpl } from './model'
import { fitPoint, type ModelAssets } from './render/models'
import type { MaterialLibrary } from './render/materials/library'
import type { SurfaceSystem } from './render/surfaces/system'
import { TerrainImpl, type TerrainAssets } from './terrain/runtime'
import { TilemapImpl, type TilemapAssets } from './tilemap/runtime'
import { EffectImpl, type EffectContext } from './effects/runtime'
import { SplatImpl } from './render/splats/entity'
import type { SplatSystem } from './render/splats/system'
import { SplatWorld } from './splats/world'
import { collisionAssetsFor, type SplatCollisionAssets } from './splats/assets'
import { updatePlaySplatLighting } from './splats/lighting'
import { normalizeSplat } from '@shared/splat/component'
import type { EntitySound, SoundSystem } from './sound/system'
import type { SoundPlayer } from './sound/api'
import type { HealthApi } from './gameplay/types'
import { SILENT_PLAYER } from './sound/silent'
import { endNavigation, stepNavigation } from './nav'
import { PathImpl } from './path'
import { pathOf } from '@shared/path/format'
import { traceOf } from './trace'
import { JointSystem } from './physics/joints'
import { specSourceIds } from './spec-sources'
import { jointOf } from '@shared/joint/format'

/** Components the engine interprets; everything else is custom data. */
const BUILTIN_KEYS = new Set(['mesh', 'sprite', 'model', 'light', 'camera', 'body', 'collider', 'terrain', 'tilemap', 'effect', 'sound', 'splat', BEHAVIORS_KEY])

const _v = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _m = new Matrix4()
const _euler = new Euler()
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
  /** Gaussian splats of splat components, drawn together (runtime/render/splats; optional: without it, splats show nothing). */
  splatRender?: SplatSystem
  /** Sound (optional: without it, sound components and entity.sound are silent). */
  sound?: SoundSystem
  /** Project file URLs (terrain layer images and scattered models). */
  url?(path: string): string
  /** Splat collision files (optional: by default read through `url`). */
  splats?: SplatCollisionAssets
  game: Game
  /** Reports an error once per call site. */
  report: ErrorReporter
  /** Reports a problem with the scene or project that does not stop anything. */
  warn(message: string, origin?: ErrorOrigin): void
}

// --- behavior instances ------------------------------------------------------------------

export class BehaviorInstance implements Owner {
  hooks: BehaviorHooks & Record<string, unknown> = {}
  failed = false
  disposed = false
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
  light: Light | null = null
  camera: PerspectiveCamera | OrthographicCamera | null = null
  sprite: SpriteImpl | null = null
  model: ModelImpl | null = null
  terrain: TerrainImpl | null = null
  tilemap: TilemapImpl | null = null
  /** A splat's collision, footstep surfaces and light (runtime/splats). */
  splatWorld: SplatWorld | null = null
  /** The `effect` component's player (`entity.effect`). */
  effect: EffectImpl | null = null
  /** The `splat` component's splat (`entity.splat`). */
  splat: SplatImpl | null = null
  /** The `path` component's route (`entity.path`). */
  path: PathImpl | null = null
  /** Its sounds (`entity.sound`), made on first use or by a sound component. */
  soundPlayer: EntitySound | null = null
  body: BodyImpl | null = null
  parentEntity: EntityImpl | null = null
  readonly childEntities: EntityImpl[] = []
  readonly instances: BehaviorInstance[] = []
  destroyed = false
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
    return this.object3D.position
  }
  get rotation(): Euler {
    return this.object3D.rotation
  }
  get quaternion(): Quaternion {
    return this.object3D.quaternion
  }
  get scale(): Vector3 {
    return this.object3D.scale
  }

  getWorldPosition(target = new Vector3()): Vector3 {
    return this.object3D.getWorldPosition(target)
  }

  getWorldQuaternion(target = new Quaternion()): Quaternion {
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
  preload(doc: SceneDoc): Promise<void> {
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
    const tilemaps = this.services.tilemaps && tilemapFiles.size ? this.services.tilemaps.whenSettled(tilemapFiles) : Promise.resolve()
    // Splat collision: the player must not fall through the floor on the first frame.
    const splatFiles = doc.entities.flatMap((e) => ((e.components as { splat?: { file?: unknown; collision?: unknown } }).splat?.collision !== false && typeof (e.components as { splat?: { file?: unknown } }).splat?.file === 'string' ? [(e.components as { splat: { file: string } }).splat.file] : []))
    const splatAssets = this.services.splats ?? (this.services.url ? collisionAssetsFor(this.services.url, (m) => this.services.warn(m)) : null)
    const splats = splatFiles.length && splatAssets ? splatAssets.whenSettled(splatFiles) : Promise.resolve()
    return Promise.all([sprites, loaded, terrains, effects, tilemaps, splats]).then(() => undefined)
  }

  /** Creates entities (flat list with `parent` ids; unknown parents attach under `parentOverride` or the root). */
  private createAll(list: readonly SceneEntity[], parentOverride: EntityImpl | null, options?: SpawnOptions, aliases?: ReadonlyMap<string, string>): EntityImpl[] {
    const created: EntityImpl[] = []
    const local = new Map<string, EntityImpl>()
    for (const source of list) {
      const entity = this.createEntity(source)
      created.push(entity)
      local.set(source.id, entity)
    }
    // Parenting (parents may come after their children in the list). Roots go under `parentOverride`.
    for (let i = 0; i < list.length; i++) {
      const source = list[i]!
      const parent = source.parent !== null ? (local.get(source.parent) ?? null) : parentOverride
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
      if (entity.splatWorld) {
        entity.splatWorld.start()
        entity.body ??= entity.splatWorld.body
      }
    }
    // Joints once every body of the batch exists (before behaviors, so `entity.joint` is there in setup).
    this.joints.created(created, aliases)

    const instances: BehaviorInstance[] = []
    for (const entity of created) this.attachBehaviors(entity, instances)
    for (const instance of instances) this.callHook(instance, 'start')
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
    if (c.mesh) {
      // A named material is shared (MaterialLibrary); otherwise the mesh has its own plain one.
      const material = c.mesh.material && this.services.materials ? this.services.materials.get(c.mesh.material, c.mesh.shape === 'plane') : new MeshStandardMaterial()
      const mesh = new Mesh(this.services.primitives.get(c.mesh.shape), material)
      mesh.userData.entityId = entity.id
      applyMeshComponent(mesh, material, c.mesh)
      object.add(mesh)
      entity.mesh = mesh
    }
    if (c.light) {
      const { light, target } = createLight(c.light.kind)
      light.userData.entityId = entity.id
      applyLightComponent(light, c.light)
      object.add(light)
      if (target) object.add(target)
      entity.light = light
    }
    if (c.sprite) {
      const sprite = new SpriteImpl(this.services.sprites, c.sprite as SpriteComponent, {
        name: entity.name,
        spriteChanged: () => {
          if (entity.body && !entity.destroyed) this.services.physics.refitCollider(entity.body)
        },
        warn: (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }),
      })
      sprite.object.userData.entityId = entity.id
      object.add(sprite.object)
      entity.sprite = sprite
      this.spriteEntities.add(entity)
    }
    if (c.model && this.services.models) {
      const model = new ModelImpl(this.services.models, c.model as ModelComponent, {
        name: entity.name,
        modelChanged: () => {
          if (entity.body && !entity.destroyed) this.services.physics.refitCollider(entity.body)
        },
        warn: (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }),
        entity,
      }, entity.id)
      object.add(model.view.object)
      entity.model = model
      this.modelEntities.add(entity)
    }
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
    const splat = (c as { splat?: unknown }).splat ? normalizeSplat((c as { splat?: unknown }).splat) : null
    const splatAssets = this.services.splats ?? (this.services.url ? collisionAssetsFor(this.services.url) : null)
    if (splat && splatAssets) {
      const warn = (message: string) => this.services.warn(message, { entityId: entity.id, entityName: entity.name })
      entity.splatWorld = new SplatWorld(entity, splat, { physics: this.services.physics, assets: splatAssets, warn })
    }
    if (c.tilemap && this.services.tilemaps) {
      entity.tilemap = new TilemapImpl(entity, c.tilemap, {
        assets: this.services.tilemaps,
        physics: this.services.physics,
        spawn: (spec, parent) => this.spawn(spec, { parent }),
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
    if (c.effect && this.services.effects) {
      entity.effect = new EffectImpl(object, c.effect, this.services.effects, () => entity.model)
      this.effectEntities.add(entity)
    }
    if ((c as { sound?: unknown }).sound && this.services.sound) entity.soundPlayer = this.services.sound.entitySound(entity)
    if ((c as { splat?: unknown }).splat && this.services.splatRender) {
      entity.splat = new SplatImpl(this.services.splatRender, object, (c as { splat?: unknown }).splat, entity.id, () => this.services.game.time.elapsed, (message) => this.services.warn(message, { entityId: entity.id, entityName: entity.name }))
    }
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

  private attachBehaviors(entity: EntityImpl, out: BehaviorInstance[]): void {
    const attached = (entity.components as Components).behaviors
    if (!attached) return
    for (const [name, stored] of Object.entries(attached)) {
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
      const previous = swapOwner(instance)
      let result: unknown
      try {
        result = registered.definition.setup({ entity, params: params.values as never, game: this.services.game })
      } catch (error) {
        instance.fail(error, 'setup')
        continue
      } finally {
        swapOwner(previous)
      }
      if (result !== undefined && (typeof result !== 'object' || result === null)) {
        instance.fail(new TypeError(`setup() must return an object of hooks (or nothing), but returned ${result === null ? 'null' : typeof result}.`), 'setup')
        continue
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
      out.push(instance)
    }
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
    for (let i = 0, n = list.length; i < n; i++) {
      const instance = list[i]!
      if (!instance.live || !instance.entity.active) continue
      this.callHook(instance, hook, dt)
    }
    if (this.dirty) this.compact()
  }

  fixedUpdate(dt: number): void {
    // 3D navigation: a slice of navmesh baking, then the crowd plans this step (runtime/nav).
    stepNavigation(this.services.game, dt)
    this.run(this.fixedUpdaters, 'fixedUpdate', dt)
  }

  update(dt: number): void {
    this.run(this.updaters, 'update', dt)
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
    for (const entity of this.spriteEntities) {
      if (entity.active) entity.sprite!.view.update(dt)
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
    // Splats: light for meshes inside them and their contact shadows (runtime/splats/lighting.ts).
    updatePlaySplatLighting(this, camera, time)
  }

  /** A project file changed: terrains reload layer materials, images and models made from it. */
  terrainFileChanged(path: string): void {
    for (const entity of this.terrainEntities) entity.terrain!.view.reloadFile(path)
  }

  /** A project file changed: splats whose collision it is reload it (a rebuild while playing reaches the game). */
  splatFileChanged(path: string): void {
    for (const entity of this.entities.values()) entity.splatWorld?.fileChanged(path)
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

  /** Tilemaps build the chunks in view, step animated tiles and catch their colliders up. */
  prepareTilemaps(camera: PerspectiveCamera | OrthographicCamera | null, time: number): void {
    for (const entity of this.tilemapEntities) if (entity.active) entity.tilemap!.prepare(camera, time)
  }

  /** Colliders of changed tilemap chunks (before a physics step). */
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

  /** Delivers a physics step's collision and trigger events to both entities' behaviors. */
  dispatchCollisions(events: readonly CollisionEvent[]): void {
    if (events.length === 0 || this.collisionListeners.size === 0) return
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
    if (entity.body) this.services.physics.markTeleport(entity.body)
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

  spawn(source: EntitySpec | Entity, options?: SpawnOptions): Entity {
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
    const created = this.createAll(flat, parent, options, aliases)
    return created[0]!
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
    if (entity.splat) {
      entity.splat.dispose()
      entity.splat = null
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
    if (entity.splatWorld) {
      entity.splatWorld.dispose()
      entity.splatWorld = null
    }
    entity.light?.dispose()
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

  /** Resolved values for every attached behavior (for tests and debugging). */
  resolvedParams(entityId: string, behavior: string): Record<string, unknown> | null {
    const entity = this.entities.get(entityId)
    const instance = entity?.instances.find((i) => i.name === behavior)
    if (!entity || !instance) return null
    return resolveParams(instance.behavior.info, (entity.components as Components).behaviors?.[behavior])
  }

  snapshot(scene: string, time: number, frame: number, paused: boolean): GameSnapshot {
    const entities: SnapshotEntity[] = []
    let count = 0
    // Within the limit, what a play test watches comes first: characters and the player, then objects
    // with behaviors or moving bodies, then scenery (a dressed map has hundreds of props).
    const rank = (e: { instances: { name: string }[]; body?: { kind: string } | null; hasTag?: (t: string) => boolean }) =>
      e.instances.some((i) => /Character$|^Enemy$|Patroller|Wanderer/.test(i.name)) || e.hasTag?.('player') ? 0 : e.instances.length || (e.body && e.body.kind !== 'static') ? 1 : 2
    const ordered = this.entities.size > SNAPSHOT_ENTITY_LIMIT ? [...this.entities.values()].sort((a, b) => rank(a as never) - rank(b as never)) : this.entities.values()
    for (const entity of ordered) {
      count++
      if (entities.length >= SNAPSHOT_ENTITY_LIMIT) continue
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
      entities.push(item)
    }
    return { scene, time: round(time, 3), frame, paused, entities, truncated: count > entities.length }
  }
}

function boundsArrays(box: Box3): { min: [number, number, number]; max: [number, number, number] } {
  return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] }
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
    const half = component?.orthoSize ?? (camera.top - camera.bottom) / 2 / Math.max(camera.zoom, 1e-6)
    camera.left = -half * aspect
    camera.right = half * aspect
    camera.top = half
    camera.bottom = -half
  }
  camera.updateProjectionMatrix()
}

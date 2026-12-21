/**
 * `entity.model`: the game-code face of a model component. Wraps the shared
 * `ModelView` (render/models) and keeps the entity's component data in step,
 * so `clone()` and snapshots see the current file, animation and tint.
 * Also moves entities attached to bones (`attach`), after animations each frame.
 */
import { Box3, Matrix4, Quaternion, Vector3, type Object3D } from 'three'
import type { ModelComponent } from '@shared/scene'
import type { AnimationBlendOptions, AnimationEvent, AnimationLayer, AnimationMask, CharacterAnimator, Entity, Model, ModelPlayOptions } from './api'
import { CharacterAnimator as Animator, ModelView, type MaskInput, type ModelAssets } from './render/models'
import { CharacterAnimatorApi, LayerApi, owned, unitScaleOf } from './animator'
import { currentOwner, runAs } from './scope'

export interface ModelHost {
  readonly name: string
  /** The model finished loading or changed file: refit an `auto` collider. */
  modelChanged(): void
  warn(message: string): void
  /** The entity showing the model (the animator needs its facing and scale). */
  entity?: Entity
}

interface Follower {
  entity: Entity
  bone: string
  offset: Matrix4
}

const _m = new Matrix4()
const _parent = new Matrix4()
const _box = new Box3()
const _q = new Quaternion()
const _s = new Vector3()

export class ModelImpl implements Model {
  readonly view: ModelView
  private readonly followers: Follower[] = []
  private readonly _size = new Vector3()
  private readonly layerApis = new Map<string, LayerApi>()
  private animatorApi: CharacterAnimatorApi | null = null

  constructor(
    assets: ModelAssets,
    /** The entity's `components.model` object (kept up to date for clone). */
    private readonly data: ModelComponent,
    private readonly host: ModelHost,
    entityId: string,
  ) {
    this.view = new ModelView(assets, {
      entityId,
      // Loaded, failed or reloaded: the bounds may have changed.
      onChange: () => host.modelChanged(),
      onProblem: (_view, message) => host.warn(`Entity "${host.name}" model: ${message}.`),
    })
    this.view.apply(data)
  }

  private sync(): void {
    const c = this.view.component
    this.data.file = c.file
    this.data.speed = c.speed
    this.data.color = c.color
    const name = this.view.animation
    this.data.animation = name
    // A clone restarts what plays now.
    this.data.autoplay = name ? this.view.playing || (this.data.autoplay && !this.view.finished && !this.view.model) : this.data.autoplay
  }

  /**
   * The editor changed these settings of the model component during Play: they apply over what shows
   * now (an animation game code plays goes on unless the change is about the animation itself).
   */
  applyEdit(changed: Partial<ModelComponent>): void {
    const next: Record<string, unknown> = { ...this.view.component, ...changed }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    this.view.apply(next as ModelComponent)
    for (const [key, value] of Object.entries(changed)) {
      if (value === undefined) delete (this.data as Record<string, unknown>)[key]
      else (this.data as Record<string, unknown>)[key] = value
    }
    this.sync()
  }

  get file(): string {
    return this.view.component.file
  }
  set file(path: string) {
    if (typeof path !== 'string') throw new TypeError('model.file must be a project-relative path string like "assets/hero.glb".')
    // Another file has other parts: it shows whole.
    if (path !== this.view.component.file) {
      delete this.view.component.part
      delete this.data.part
    }
    this.view.setFile(path)
    this.sync()
  }

  get ready(): boolean {
    return this.view.state === 'ready'
  }
  get error(): string | null {
    return this.view.error
  }

  play(name: string, options: ModelPlayOptions = {}): boolean {
    if (typeof name !== 'string' || !name) throw new TypeError('model.play(name) needs an animation name of the model, e.g. "Run". See model.animations.')
    let onFinish = options.onFinish
    if (onFinish !== undefined) {
      if (typeof onFinish !== 'function') throw new TypeError('model.play(name, { onFinish }): onFinish must be a function.')
      const owner = currentOwner()
      const fn = onFinish
      if (owner) onFinish = () => void runAs(owner, 'model onFinish', fn)
    }
    const ok = this.view.play(name, { fade: options.fade, loop: options.loop, speed: options.speed, restart: options.restart, onFinish })
    this.sync()
    return ok
  }

  stop(): void {
    this.view.stop()
    this.sync()
  }

  rest(): void {
    this.view.rest()
    this.sync()
  }

  get animation(): string {
    return this.view.animation
  }
  get animations(): readonly string[] {
    return this.view.clips.map((c) => c.name)
  }
  get clips(): readonly { readonly name: string; readonly duration: number }[] {
    return this.view.clips
  }
  get time(): number {
    return this.view.time
  }
  set time(seconds: number) {
    this.view.time = seconds
  }
  get duration(): number {
    return this.view.duration
  }
  get playing(): boolean {
    return this.view.playing
  }
  get finished(): boolean {
    return this.view.finished
  }

  get speed(): number {
    return this.view.component.speed
  }
  set speed(value: number) {
    const speed = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
    this.view.apply({ ...this.view.component, speed })
    this.sync()
  }

  get color(): string {
    return this.view.component.color
  }
  set color(value: string) {
    if (typeof value !== 'string' || !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
      throw new TypeError(`model.color must be a hex color like "#ff8800" (got ${JSON.stringify(value)}).`)
    }
    this.view.apply({ ...this.view.component, color: value })
    this.sync()
  }

  get opacity(): number {
    return this.view.opacity
  }
  set opacity(value: number) {
    if (typeof value !== 'number' || Number.isNaN(value)) throw new TypeError(`model.opacity must be a number from 0 to 1 (got ${JSON.stringify(value)}).`)
    this.view.opacity = value
  }

  get bones(): readonly string[] {
    return this.view.bones
  }

  bone(name: string): Object3D | null {
    return this.view.bone(String(name))
  }

  boneWorldPosition(name: string, target = new Vector3()): Vector3 | null {
    const bone = this.view.bone(String(name))
    return bone ? bone.getWorldPosition(target) : null
  }

  boneWorldQuaternion(name: string, target = new Quaternion()): Quaternion | null {
    const bone = this.view.bone(String(name))
    return bone ? bone.getWorldQuaternion(target) : null
  }

  attach(entity: Entity, bone: string): void {
    if (!entity || typeof entity !== 'object' || !('object3D' in entity)) throw new TypeError('model.attach(entity, bone) needs an entity and a bone name.')
    if (typeof bone !== 'string' || !bone) throw new TypeError('model.attach(entity, bone): bone must be a bone name, e.g. "Hand.R". See model.bones.')
    if (this.view.model && !this.view.bone(bone)) {
      const bones = this.view.bones
      throw new Error(`model.attach: the model has no bone "${bone}"${bones.length ? ` (it has: ${bones.slice(0, 40).join(', ')}${bones.length > 40 ? ', ...' : ''})` : ' (it has no skeleton)'}.`)
    }
    if (entity.body?.kind === 'dynamic') this.host.warn(`Entity "${entity.name}" has a dynamic body; physics moves it, so attaching it to a bone does not hold it.`)
    this.detach(entity)
    const object = entity.object3D
    object.updateMatrix()
    this.followers.push({ entity, bone, offset: object.matrix.clone() })
  }

  detach(entity: Entity): void {
    const index = this.followers.findIndex((f) => f.entity === entity)
    if (index >= 0) this.followers.splice(index, 1)
  }

  /** Moves attached entities onto their bones (after animations, before lateUpdate). */
  updateFollowers(): void {
    if (this.followers.length === 0) return
    for (let i = this.followers.length - 1; i >= 0; i--) {
      const f = this.followers[i]!
      if (f.entity.destroyed) {
        this.followers.splice(i, 1)
        continue
      }
      const bone = this.view.bone(f.bone)
      if (!bone) continue
      bone.updateWorldMatrix(true, false)
      _m.multiplyMatrices(bone.matrixWorld, f.offset)
      const object = f.entity.object3D
      const parent = object.parent
      if (parent) {
        parent.updateWorldMatrix(true, false)
        _parent.copy(parent.matrixWorld).invert()
        _m.premultiply(_parent)
      }
      _m.decompose(object.position, object.quaternion, object.scale)
    }
  }

  get size(): Vector3 {
    if (!this.view.model) return this._size.set(0, 0, 0)
    return this.view.localBounds(_box).getSize(this._size)
  }

  get object(): Object3D | null {
    return this.view.instance
  }

  // --- character animation -------------------------------------------------------------------

  get animator(): CharacterAnimator {
    if (!this.animatorApi) {
      const entity = this.host.entity
      if (!entity) throw new Error('model.animator needs the model to be on an entity.')
      const animator = new Animator(this.view, { unitScale: unitScaleOf(entity, () => this.view.fit.scale) })
      this.animatorApi = new CharacterAnimatorApi(animator, entity)
    }
    return this.animatorApi
  }

  /** The character animator when one was made (snapshots), else null. */
  get animatorIfAny(): CharacterAnimatorApi | null {
    return this.animatorApi
  }

  layer(name: string, options: { mask?: AnimationMask; mode?: 'override' | 'additive'; weight?: number } = {}): AnimationLayer {
    if (typeof name !== 'string' || !name) throw new TypeError('model.layer(name) needs a layer name, e.g. "upper".')
    let api = this.layerApis.get(name)
    if (!api) {
      const layer = this.view.stack.layer(name, { mask: options.mask as MaskInput | undefined, mode: options.mode, weight: options.weight })
      api = new LayerApi(layer)
      this.layerApis.set(name, api)
    }
    return api
  }

  blend(weights: Readonly<Record<string, number>>, options?: AnimationBlendOptions): boolean {
    return this.layer('base').blend(weights, options)
  }

  on(event: string, fn: (event: AnimationEvent) => void): () => void {
    if (typeof event !== 'string' || typeof fn !== 'function') throw new TypeError('model.on(event, fn) needs an event name ("footstep", "hit", "jump", "land") and a function.')
    const off = this.view.stack.on(event, owned(fn, 'animation event'))
    currentOwner()?.own(off)
    return off
  }

  rootMotion(target = new Vector3()): Vector3 {
    this.view.rootDelta(target)
    const object = this.host.entity?.object3D
    if (object) target.applyQuaternion(object.getWorldQuaternion(_q)).multiply(object.getWorldScale(_s))
    return target
  }

  dispose(): void {
    this.animatorApi?.animator.dispose()
    this.followers.length = 0
    this.view.dispose()
  }

  toJSON(): string {
    return `Model(${this.file})`
  }
}

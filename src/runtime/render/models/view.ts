/**
 * The three.js objects of one `model` component, shared by the game runtime
 * and the editor viewport so both draw models identically.
 *
 *   view.object                 add to the entity's object
 *     └ pivot                   turned 180° (front faces -Z), scaled to `height`, moved to `anchor`
 *         └ instance            a copy of the model (own skeleton, shared geometry and materials)
 *
 * Animation: one AnimationMixer per view. `play()` crossfades from what is
 * playing; one-shot clips hold their last frame and report that they
 * finished. Time comes from `update(dt)` only (game time in the runtime;
 * the editor shows a clip's first frame and advances it only while
 * previewing). While a file loads, `play()` is remembered and starts once
 * the model is ready.
 */
import {
  AnimationMixer,
  BoxGeometry,
  Box3,
  Color,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Material,
  type Object3D,
} from 'three'
import { ModelComponentSchema, type ModelComponent } from '@shared/scene'
import { describeClips, type ClipInfo } from './animation'
import type { ModelAsset, ModelAssets } from './assets'
import { fitBounds, modelFit, type ModelFit } from './fit'
import { sanitizeName } from './gltf-info'
import type { ModelTemplate } from './template'
import { AnimationStack } from './anim/stack'
import { CloakChain } from './cloak'
import { HeldBlade } from './grip'
import { ModelGearSet, type ModelWornSpec } from './gear'

export interface ModelPlayOptions {
  /** Seconds to blend from what is playing into this clip. Default 0.2 (0 when nothing plays yet). */
  fade?: number
  /** Repeat the clip. Default true. */
  loop?: boolean
  /** Speed of this clip (multiplied with the component's speed). Default 1. */
  speed?: number
  /** Start over even when this clip is already playing. Default false. */
  restart?: boolean
  /** Called once when a one-shot clip reaches its end (not when interrupted). */
  onFinish?: () => void
}

export interface ModelViewOptions {
  /** Entity id put on every mesh's `userData.entityId` (picking, outlines). */
  entityId?: string
  /** Something visible changed (the model loaded, failed or reloaded). */
  onChange?(view: ModelView): void
  /** Runs `onFinish` callbacks (the runtime reports their errors). */
  runCallback?(fn: () => void): void
  /** A clip ended (one-shot clips only). */
  onFinished?(view: ModelView, clip: string): void
  /** Something is wrong with how the component uses its file (unknown animation). Reported once per message. */
  onProblem?(view: ModelView, message: string): void
}

const DEFAULT_COMPONENT: ModelComponent = ModelComponentSchema.parse({})
const DEFAULT_FADE = 0.2

// Placeholder: a 1 m wire box standing on the origin (no file, or the file failed).
let placeholderGeometry: BoxGeometry | null = null
const placeholderMaterials: Partial<Record<'empty' | 'error', MeshBasicMaterial>> = {}
function placeholder(kind: 'empty' | 'error'): { geometry: BoxGeometry; material: MeshBasicMaterial } {
  placeholderGeometry ??= new BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const material = (placeholderMaterials[kind] ??= new MeshBasicMaterial({
    color: kind === 'error' ? '#ff2bd6' : '#8f96a3',
    wireframe: true,
    toneMapped: false,
  }))
  return { geometry: placeholderGeometry, material }
}

const _tint = new Color()

interface Playing {
  name: string
  clip: AnimationClip
  action: AnimationAction
  loop: boolean
  onFinish: (() => void) | null
}

export class ModelView {
  readonly object = new Group()
  readonly pivot = new Group()
  /** Current component values (a copy; `apply` replaces it). */
  readonly component: ModelComponent = { ...DEFAULT_COMPONENT }
  /** The model copy shown, or null (no file, loading, failed). */
  instance: Object3D | null = null
  /** Placement of the pivot. */
  fit: ModelFit = modelFit(null, 0, 'file')
  private readonly placeholderMesh: Mesh
  private asset: ModelAsset | null = null
  private template: ModelTemplate | null = null
  private unsubscribe: (() => void) | null = null
  private mixer: AnimationMixer | null = null
  private current: Playing | null = null
  private pending: { name: string; options: ModelPlayOptions; paused: boolean } | null = null
  private _finished = false
  private paused = false
  private readonly tinted = new Map<Material, Material>()
  /** How solid the model is drawn (0 invisible, 1 solid); a runtime look like the tint, never saved. */
  private shownOpacity = 1
  private readonly reported = new Set<string>()
  private disposed = false
  /** Layers, blends and the character animator (see anim/stack.ts); replaces the mixer once used. */
  private animStack: AnimationStack | null = null
  private engaged = false
  /** Show a character's standing pose instead of the rest pose when the component has no animation (the editor). */
  private standing = false
  private showingStanding = false
  /** Runs before the stack each frame (the character animator turning intent into blends). */
  driver: { update(dt: number): void; prepare?(): void } | null = null
  /** A cloak's swing on top of the animation (models with `cloak_01`... bones), or null. */
  private cloak: CloakChain | null = null
  /** A blade kept pointing down while clips for empty hands play (the built-in hero's sword), or null. */
  private grip: HeldBlade | null = null
  /** Gear worn (runtime/gear.ts): item models on bones; made when first worn. */
  private gearSet: ModelGearSet | null = null
  private worn: Record<string, ModelWornSpec> = {}

  constructor(
    private readonly assets: ModelAssets,
    private readonly options: ModelViewOptions = {},
  ) {
    this.object.name = 'Model'
    this.pivot.name = 'ModelPivot'
    this.object.add(this.pivot)
    const ph = placeholder('empty')
    this.placeholderMesh = new Mesh(ph.geometry, ph.material)
    this.placeholderMesh.name = 'ModelPlaceholder'
    this.placeholderMesh.userData.entityId = options.entityId
    this.placeholderMesh.userData.modelPlaceholder = true
    this.object.add(this.placeholderMesh)
    this.object.userData.model = this
  }

  // --- state ------------------------------------------------------------------------------

  /** `loading`, `ready`, `empty` (no file) or `error` (see `error`). */
  get state(): ModelAsset['state'] {
    return this.partMissing ? 'error' : (this.asset?.state ?? 'empty')
  }

  get error(): string | null {
    return this.partMissing ? `"${this.component.file}" has no part "${this.component.part}".` : (this.asset?.error ?? null)
  }

  /** The file loaded, but the part of it this object shows is not in it. */
  private get partMissing(): boolean {
    return !!this.component.part && !!this.asset?.data && !this.template
  }

  /** The loaded model (shared by every view of the file), or null. */
  get model(): ModelTemplate | null {
    return this.template
  }

  /** Clips of the file with durations (empty until loaded). */
  get clips(): readonly ClipInfo[] {
    return this.template?.clipInfo ?? []
  }

  /** Name of the clip playing or shown ('' for the rest pose). */
  get animation(): string {
    if (this.engaged) return this.animStack!.base.clip
    return this.current?.name ?? this.pending?.name ?? ''
  }

  /** A clip is advancing (false when paused, stopped, finished or showing the rest pose). */
  get playing(): boolean {
    if (this.engaged) return !this.paused && this.animStack!.base.active && !this.animStack!.base.finished && this.animStack!.base.speed !== 0
    return !!this.current && !this.paused && !this._finished && this.current.action.isRunning()
  }

  /** The last one-shot clip reached its end. */
  get finished(): boolean {
    if (this.engaged) return this.animStack!.base.finished
    return this._finished
  }

  /** Seconds into the current clip (0..duration). */
  get time(): number {
    if (this.engaged) return this.animStack!.base.time
    return this.current?.action.time ?? 0
  }

  set time(seconds: number) {
    if (this.engaged) {
      this.animStack!.base.time = seconds
      this.animStack!.update(0)
      this.afterPose(0)
      return
    }
    const current = this.current
    if (!current || !this.mixer) return
    const duration = current.clip.duration
    let t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
    t = current.loop && duration > 0 ? t % duration : Math.min(t, duration)
    current.action.time = t
    this._finished = false
    this.mixer.update(0)
    this.afterPose(0)
  }

  /** Duration of the current clip in seconds (0 without one). */
  get duration(): number {
    if (this.engaged) return this.animStack!.base.duration
    return this.current?.clip.duration ?? 0
  }

  // --- layers -------------------------------------------------------------------------------

  /**
   * The animation stack (layers, blends, events, root motion). Using it
   * takes over from the single-clip player: `play()` then plays on its base
   * layer, and `rest()` (or `releaseStack()`) hands back.
   */
  get stack(): AnimationStack {
    if (!this.animStack) {
      this.animStack = new AnimationStack({
        clip: (name, inPlace) => this.template?.clip(name, inPlace && this.component.inPlace) ?? null,
        problem: (message) => this.problem(`"${this.component.file}" has ${message}`),
        run: (fn) => (this.options.runCallback ? this.options.runCallback(fn) : fn()),
      })
      if (this.instance) this.animStack.bind(this.instance, this.template?.motion?.mapping ?? null)
    }
    if (!this.engaged) {
      this.engaged = true
      // The mixer lets go of the bones (back to rest) and the stack drives them from now on.
      this.mixer?.stopAllAction()
      this.current = null
      this.pending = null
      this._finished = false
      this.paused = false
      this.showingStanding = false
    }
    return this.animStack
  }

  /** The stack drives the bones. */
  get stackActive(): boolean {
    return this.engaged
  }

  /** Hands the bones back to the single-clip player (rest pose until the next `play`). */
  releaseStack(): void {
    if (!this.engaged) return
    this.engaged = false
    this.animStack!.reset()
    this.paused = false
  }

  /** Root travel of this frame's root-motion clips in the entity's local space (meters before the entity's scale). */
  rootDelta(target = new Vector3()): Vector3 {
    if (!this.engaged) return target.set(0, 0, 0)
    return target.copy(this.animStack!.rootDelta).applyQuaternion(this.pivot.quaternion).multiplyScalar(this.fit.scale)
  }

  // --- component -----------------------------------------------------------------------

  /** Applies a whole component (on creation, or when the editor's document changed). */
  apply(component: ModelComponent): void {
    const previous = { ...this.component }
    const first = this.asset === null
    Object.assign(this.component, component)
    this.component.part = component.part
    if (first || previous.file !== component.file) this.setFile(component.file)
    else if ((previous.part ?? '') !== (component.part ?? '')) this.onAssetChanged(false)
    else if (previous.height !== component.height || previous.anchor !== component.anchor) this.place()
    if (!first && previous.color !== component.color) this.applyTint()
    if (!first && (previous.castShadow !== component.castShadow || previous.receiveShadow !== component.receiveShadow)) this.applyShadows()
    if (!first && previous.lod !== component.lod) this.applyLod()
    if (this.mixer) this.mixer.timeScale = component.speed
    const animationChanged =
      first ||
      previous.animation !== component.animation ||
      previous.autoplay !== component.autoplay ||
      previous.loop !== component.loop ||
      previous.inPlace !== component.inPlace ||
      previous.file !== component.file
    if (animationChanged) this.startComponentAnimation()
  }

  /** Plays (or holds on its first frame) the component's own animation from its start; the rest pose without one. */
  restart(): void {
    this.startComponentAnimation()
  }

  /**
   * Characters (the editor says which: a character behavior, or an animator
   * file) stand in their Standing clip's first pose instead of the file's rest
   * pose (often a T-pose) when the component plays no animation of its own.
   */
  setStanding(on: boolean): void {
    if (on === this.standing) return
    this.standing = on
    if (!this.component.animation && !this.engaged) this.startComponentAnimation()
  }

  private startComponentAnimation(): void {
    // Code drives the stack (layers, the character animator): the component's own animation waits.
    if (this.engaged) return
    const c = this.component
    this.showingStanding = false
    if (!c.animation) {
      const name = (this.standing || this.template?.animatorFile) && this.template ? this.template.standingClip() : null
      if (name && this.pose(name, 0)) {
        this.showingStanding = true
        return
      }
      this.rest()
      return
    }
    this.play(c.animation, { restart: true, fade: 0, loop: c.loop })
    if (!c.autoplay) this.pause()
  }

  /** Switches to another model file (project-relative path). */
  setFile(path: string): void {
    this.component.file = path
    const asset = this.assets.get(path)
    if (asset === this.asset) return this.onAssetChanged(false)
    this.unsubscribe?.()
    this.asset = asset
    this.unsubscribe = asset.subscribe(() => this.onAssetChanged())
    this.onAssetChanged(false)
  }

  private onAssetChanged(notify = true): void {
    if (this.disposed) return
    const whole = this.asset?.data ?? null
    const data = this.component.part && whole ? whole.part(this.component.part) : whole
    if (this.component.part && whole && !data) this.problem(this.error!)
    if (data !== this.template) {
      // Remember what plays so the new copy continues it.
      const replay = this.current && !this.showingStanding
        ? { name: this.current.name, options: { loop: this.current.loop, onFinish: this.current.onFinish ?? undefined, restart: true, fade: 0 }, paused: this.paused, time: this.current.action.time }
        : this.pending
          ? { ...this.pending, time: 0 }
          : null
      this.clearInstance()
      this.template = data
      if (data) {
        const instance = data.instantiate()
        instance.traverse((object) => {
          const mesh = object as Mesh
          if (!mesh.isMesh) return
          mesh.userData.entityId = this.options.entityId
          // Bounds come from the view (skinned geometry boxes are bind-pose boxes).
          mesh.userData.modelMesh = true
        })
        this.instance = instance
        this.pivot.add(instance)
        this.cloak = CloakChain.attach(instance)
        this.grip = data.bladeBone ? HeldBlade.attach(instance, data.bladeBone) : null
        this.gearSet?.set(instance, data, this.worn)
        this.animStack?.bind(instance, data.motion?.mapping ?? null)
        this.mixer = new AnimationMixer(instance)
        this.mixer.timeScale = this.component.speed
        this.mixer.addEventListener('finished', this.onMixerFinished)
        this.applyTint()
        this.applyShadows()
        this.applyLod()
        this.pending = null
        if (replay) {
          if (this.play(replay.name, replay.options)) {
            if (replay.time) this.time = replay.time
            if (replay.paused) this.pause()
          }
        } else if (!this.component.animation && (this.standing || data.animatorFile)) this.startComponentAnimation()
      } else if (replay) {
        this.pending = { name: replay.name, options: replay.options, paused: replay.paused }
      }
    }
    this.place()
    this.refreshPlaceholder()
    if (notify) this.options.onChange?.(this)
  }

  private clearInstance(): void {
    this.animStack?.bind(null)
    if (this.mixer) {
      this.mixer.removeEventListener('finished', this.onMixerFinished)
      this.mixer.stopAllAction()
      if (this.instance) this.mixer.uncacheRoot(this.instance)
      this.mixer = null
    }
    this.current = null
    this._finished = false
    this.paused = false
    this.cloak = null
    this.grip = null
    if (this.instance) {
      this.instance.removeFromParent()
      this.instance = null
    }
    for (const clone of this.tinted.values()) clone.dispose()
    this.tinted.clear()
  }

  private refreshPlaceholder(): void {
    const state = this.state
    const show = !this.instance && (state === 'empty' || state === 'error')
    this.placeholderMesh.visible = show
    if (show) this.placeholderMesh.material = placeholder(state === 'error' ? 'error' : 'empty').material
  }

  /** Pivot placement from the rest-pose bounds, `height` and `anchor`. */
  private place(): void {
    const t = this.template
    this.fit = modelFit(t ? t.bounds : null, this.component.height, this.component.anchor)
    this.pivot.position.set(this.fit.position[0], this.fit.position[1], this.fit.position[2])
    this.pivot.rotation.set(0, this.fit.yaw, 0)
    this.pivot.scale.setScalar(this.fit.scale)
    this.pivot.updateMatrix()
  }

  /** Simpler versions far away (models/lod.ts) unless the component turns them off. */
  private applyLod(): void {
    const off = this.component.lod === false
    this.instance?.traverse((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      if (off) mesh.userData.noLod = true
      else delete mesh.userData.noLod
    })
  }

  private applyShadows(): void {
    const { castShadow, receiveShadow } = this.component
    this.instance?.traverse((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = castShadow
      mesh.receiveShadow = receiveShadow
    })
  }

  /** How solid the model is drawn: 0 invisible to 1 solid (see-through in between). */
  get opacity(): number {
    return this.shownOpacity
  }
  set opacity(value: number) {
    const next = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1
    if (next === this.shownOpacity) return
    this.shownOpacity = next
    this.applyTint()
  }

  /** Tints (and fades) a copy of each material; white and solid use the shared materials again. */
  private applyTint(): void {
    const instance = this.instance
    if (!instance) return
    const white = /^#f{3}(?:f{3})?$/i.test(this.component.color)
    const solid = this.shownOpacity >= 1
    const originals = new Map<Material, Material>()
    for (const [original, clone] of this.tinted) originals.set(clone, original)
    _tint.set(white ? '#ffffff' : this.component.color)
    const swap = (material: Material): Material => {
      const original = originals.get(material) ?? material
      if (white && solid) return original
      let clone = this.tinted.get(original)
      if (!clone) {
        clone = original.clone()
        this.tinted.set(original, clone)
      }
      const colored = clone as Material & { color?: Color }
      const base = (original as Material & { color?: Color }).color
      if (colored.color && base) colored.color.copy(base).multiply(_tint)
      // Faded: drawn see-through (switching to and from blending needs a new shader).
      const transparent = original.transparent || !solid
      if (clone.transparent !== transparent) {
        clone.transparent = transparent
        clone.needsUpdate = true
      }
      clone.opacity = original.opacity * this.shownOpacity
      clone.visible = original.visible && this.shownOpacity > 0.01
      return clone
    }
    instance.traverse((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material)
    })
    // Back to the shared materials: the copies are kept (with their compiled shaders) for the next tint or fade,
    // so a character the camera fades again and again never stalls on a shader; they go with the model.
  }

  // --- playback ---------------------------------------------------------------------------

  /**
   * Plays a clip. Calling it again with the clip already playing does nothing
   * (safe every frame) unless `restart` is set. Returns false when the file
   * has no such clip.
   */
  play(name: string, options: ModelPlayOptions = {}): boolean {
    this.showingStanding = false
    if (this.engaged) {
      const ok = this.animStack!.base.play(name, { fade: options.fade, loop: options.loop, speed: options.speed, restart: options.restart, onFinish: options.onFinish ?? null, then: 'hold' })
      if (ok) this.paused = false
      return ok || !this.template
    }
    const template = this.template
    const mixer = this.mixer
    if (!template || !mixer) {
      if (this.pending?.name !== name || options.restart) this.pending = { name, options, paused: false }
      return true
    }
    const clip = template.clip(name, this.component.inPlace)
    if (!clip) {
      const known = template.clipInfo
      this.problem(`"${this.component.file}" has no animation "${name}"${known.length ? ` (it has: ${describeClips(known.slice(0, 30))}${known.length > 30 ? `, and ${known.length - 30} more` : ''})` : ' (it has no animations)'}`)
      return false
    }
    const loop = options.loop ?? true
    const speed = Number.isFinite(options.speed) ? Math.max(0, options.speed!) : 1
    const current = this.current
    if (!options.restart && current && current.clip === clip && current.loop === loop && !this.paused && !this._finished) {
      current.action.timeScale = speed
      if (options.onFinish) current.onFinish = options.onFinish
      return true
    }
    const action = mixer.clipAction(clip)
    const fade = current && current.action !== action ? Math.max(0, options.fade ?? DEFAULT_FADE) : 0
    action.reset()
    action.setLoop(loop ? LoopRepeat : LoopOnce, Infinity)
    action.clampWhenFinished = true
    action.timeScale = speed
    action.setEffectiveWeight(1)
    action.play()
    if (current && current.action !== action) {
      current.action.paused = false
      if (fade > 0) current.action.crossFadeTo(action, fade, false)
      else current.action.stop()
    }
    // Other actions still fading out from earlier switches keep fading; anything else stops.
    this.current = { name: clip.name, clip, action, loop, onFinish: options.onFinish ?? null }
    this.pending = null
    this.paused = false
    this._finished = false
    mixer.update(0)
    return true
  }

  /** Holds the pose shown (the clip stays selected; `resume()` continues it). */
  pause(): void {
    if (this.engaged) {
      this.paused = true
      return
    }
    if (this.pending) this.pending.paused = true
    if (!this.current) return
    this.current.action.paused = true
    this.paused = true
  }

  resume(): void {
    if (this.engaged) {
      this.paused = false
      return
    }
    if (this.pending) this.pending.paused = false
    if (!this.current) return
    this.current.action.paused = false
    this.paused = false
  }

  /** Stops on the pose shown (like pause, but `playing` stays false until the next `play`). */
  stop(): void {
    this.pause()
    if (this.current) this.current.onFinish = null
  }

  /** Stops every clip and shows the model's rest pose. */
  rest(): void {
    this.releaseStack()
    this.pending = null
    this.current = null
    this.paused = false
    this._finished = false
    if (this.mixer) {
      // Deactivating actions restores the bones' original (rest) transforms.
      this.mixer.stopAllAction()
      this.mixer.update(0)
    }
  }

  /** Shows `time` seconds into a clip, paused (editor poses, bakes). False when there is no such clip. */
  pose(name: string, time: number): boolean {
    if (!this.play(name, { restart: true, fade: 0, loop: true })) return false
    this.pause()
    this.time = time
    return true
  }

  private readonly onMixerFinished = (event: { action: AnimationAction }) => {
    const current = this.current
    if (!current || event.action !== current.action) return
    this._finished = true
    const fn = current.onFinish
    current.onFinish = null
    this.options.onFinished?.(this, current.name)
    if (fn) {
      if (this.options.runCallback) this.options.runCallback(fn)
      else fn()
    }
  }

  /** Advances animations by `dt` seconds. Returns true when the pose may have changed. */
  update(dt: number): boolean {
    if (this.engaged) {
      if (this.paused || !(dt > 0)) return false
      this.driver?.update(dt)
      const moved = this.animStack!.update(dt)
      this.afterPose(dt)
      return moved || !!this.cloak
    }
    const mixer = this.mixer
    if (!mixer || !(dt > 0) || !this.current) return false
    mixer.update(dt)
    this.afterPose(dt)
    return true
  }

  /** Is a clip that holds the blade itself (an attack, the block) showing? */
  private bladeClipShowing(): boolean {
    if (!this.engaged) return !HeldBlade.holds(this.current?.name ?? '')
    let showing = false
    for (const layer of this.animStack!.layers) layer.forEachWeight((clip, weight) => {
      if (weight > 0.3 && !HeldBlade.holds(clip)) showing = true
    })
    return showing
  }

  /** What moves on top of the animation: the held blade, then the cloak (dt 0: a still pose). */
  private afterPose(dt: number): void {
    if (this.grip) {
      const holds = !this.bladeClipShowing()
      if (dt > 0) this.grip.update(dt, holds)
      else this.grip.settle(holds)
    }
    if (dt > 0) this.cloak?.update(dt)
    else this.cloak?.settle()
  }

  // --- gear -------------------------------------------------------------------------------

  /** Shows items' models on bones (slot -> the item's worn model and the slot's `shows`); {} takes all off. */
  setGear(worn: Record<string, ModelWornSpec>): void {
    this.worn = { ...worn }
    if (!this.gearSet && !Object.keys(worn).length) return
    this.gearSet ??= new ModelGearSet(this.assets, (message) => this.problem(message))
    this.gearSet.set(this.instance, this.template, this.worn)
  }

  /** What is worn now (slot -> item). */
  get gear(): Record<string, string> {
    return this.gearSet?.items ?? {}
  }

  // --- bones and bounds ---------------------------------------------------------------------

  /** A bone or named node of the model (three's spelling or the file's), or null. */
  bone(name: string): Object3D | null {
    const instance = this.instance
    if (!instance || !name) return null
    return instance.getObjectByName(name) ?? instance.getObjectByName(sanitizeName(name)) ?? null
  }

  /** Bone names of the model (empty until loaded). */
  get bones(): readonly string[] {
    return this.template?.bones ?? []
  }

  /** Rest-pose bounds in the entity's local space (the placeholder's box without a model). */
  localBounds(target = new Box3()): Box3 {
    const t = this.template
    if (!t || t.bounds.isEmpty()) return target.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5))
    const b = fitBounds(this.fit, t.bounds)
    return target.set(new Vector3(...b.min), new Vector3(...b.max))
  }

  /** Bounds standing as a character (see ModelTemplate.standingBounds) in the entity's local space; the rest bounds for other models. */
  standingBounds(target = new Box3()): Box3 {
    const t = this.template
    if (!t || t.bounds.isEmpty()) return this.localBounds(target)
    const b = fitBounds(this.fit, t.standingBounds())
    return target.set(new Vector3(...b.min), new Vector3(...b.max))
  }

  /** Whether a clip exists (exact name, or ignoring case). */
  hasClip(name: string): boolean {
    return !!this.template && this.template.hasClip(name)
  }

  private problem(message: string): void {
    if (this.reported.has(message)) return
    this.reported.add(message)
    this.options.onProblem?.(this, message)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribe?.()
    this.unsubscribe = null
    this.gearSet?.dispose()
    this.clearInstance()
    this.object.removeFromParent()
  }
}

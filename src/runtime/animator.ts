/**
 * Game-code faces of the model's animation stack and character animator
 * (`entity.model.layer(...)`, `entity.model.animator`): world-space intent
 * turned into the animator's local frame, callbacks run as the behavior
 * that registered them (errors reported like any hook's).
 */
import { Quaternion, Vector3 } from 'three'
import type { AnimationBlendOptions, AnimationLayer, AnimationMask, AnimationPlayOptions, CharacterAnimator, CharacterState, Entity } from './api'
import type { AnimationLayer as StackLayer, CharacterAnimator as Animator, MaskInput } from './render/models'
import { currentOwner, runAs } from './scope'

/** Runs `fn` as the behavior that is calling now (so its errors are reported and it stops with it). */
export function owned<A extends unknown[]>(fn: (...args: A) => void, hook: string): (...args: A) => void {
  const owner = currentOwner()
  return owner ? (...args: A) => void runAs(owner, hook, () => fn(...args)) : fn
}

export class LayerApi implements AnimationLayer {
  constructor(private readonly layer: StackLayer) {}
  get name(): string {
    return this.layer.name
  }
  get mask(): AnimationMask {
    return this.layer.mask as AnimationMask
  }
  set mask(value: AnimationMask) {
    this.layer.mask = value as MaskInput
  }
  get mode(): 'override' | 'additive' {
    return this.layer.mode
  }
  get weight(): number {
    return this.layer.weight
  }
  set weight(value: number) {
    this.layer.weight = value
  }
  fadeTo(weight: number, seconds?: number): void {
    this.layer.fadeTo(weight, seconds)
  }
  get lowerBody(): number {
    return this.layer.lowerBody
  }
  set lowerBody(value: number) {
    this.layer.lowerBody = value
  }
  play(clip: string, options: AnimationPlayOptions = {}): boolean {
    if (typeof clip !== 'string' || !clip) throw new TypeError('layer.play(clip) needs an animation name of the model. See model.animations.')
    const onFinish = options.onFinish ? owned(options.onFinish, 'animation onFinish') : undefined
    return this.layer.play(clip, { ...options, onFinish })
  }
  blend(weights: Readonly<Record<string, number>>, options?: AnimationBlendOptions): boolean {
    if (!weights || typeof weights !== 'object') throw new TypeError('layer.blend(weights) needs clip weights like { Walk: 0.7, Run: 0.3 }.')
    return this.layer.blend(weights, options)
  }
  stop(fade?: number): void {
    this.layer.stop(fade)
  }
  get clip(): string {
    return this.layer.clip
  }
  get time(): number {
    return this.layer.time
  }
  set time(value: number) {
    this.layer.time = value
  }
  get duration(): number {
    return this.layer.duration
  }
  get speed(): number {
    return this.layer.speed
  }
  set speed(value: number) {
    this.layer.speed = value
  }
  get finished(): boolean {
    return this.layer.finished
  }
  toJSON(): string {
    return `AnimationLayer(${this.name})`
  }
}

const _q = new Quaternion()
const _v = new Vector3()
const _s = new Vector3()

export class CharacterAnimatorApi implements CharacterAnimator {
  constructor(
    readonly animator: Animator,
    private readonly entity: Entity,
  ) {}

  move(velocity: Vector3): void {
    if (!velocity || typeof velocity.x !== 'number') throw new TypeError('animator.move(velocity) needs a THREE.Vector3 in m/s (world space).')
    // Into the entity's frame: forward is its -Z, right its +X.
    this.entity.object3D.getWorldQuaternion(_q).invert()
    _v.set(velocity.x, 0, velocity.z).applyQuaternion(_q)
    this.animator.move(-_v.z, _v.x)
  }
  get grounded(): boolean {
    return this.animator.grounded
  }
  set grounded(value: boolean) {
    this.animator.grounded = !!value
  }
  get verticalSpeed(): number {
    return this.animator.verticalSpeed
  }
  set verticalSpeed(value: number) {
    this.animator.verticalSpeed = Number.isFinite(value) ? value : 0
  }
  get crouching(): boolean {
    return this.animator.crouching
  }
  set crouching(value: boolean) {
    this.animator.crouching = !!value
  }
  get swimming(): boolean {
    return this.animator.swimming
  }
  set swimming(value: boolean) {
    this.animator.swimming = !!value
  }
  jump(): void {
    this.animator.jump()
  }
  do(action: string, options: { speed?: number; body?: 'auto' | 'upper' | 'full'; onEnd?: () => void } = {}): boolean {
    if (typeof action !== 'string' || !action) throw new TypeError("animator.do(action) needs an action name: 'attack', 'roll', 'cast', 'interact' or one from the animator file.")
    return this.animator.do(action, { ...options, onEnd: options.onEnd ? owned(options.onEnd, 'animator onEnd') : undefined })
  }
  hold(action: string, on: boolean, at?: number): void {
    if (typeof action !== 'string' || !action) throw new TypeError("animator.hold(action, on) needs an action name, such as 'block'.")
    this.animator.hold(action, !!on, at)
  }
  hit(options?: { heavy?: boolean }): boolean {
    return this.animator.hit(options)
  }
  die(): void {
    this.animator.die()
  }
  revive(): void {
    this.animator.revive()
  }
  get state(): CharacterState {
    return this.animator.state
  }
  get action(): string {
    return this.animator.currentAction
  }
  get locked(): boolean {
    return this.animator.locked
  }
  get dead(): boolean {
    return this.animator.isDead
  }
  speedOf(gait: 'walk' | 'run' | 'sprint' | 'sneak' | 'swim'): number {
    return this.animator.speedOf(gait)
  }
  get clips(): Readonly<Record<string, readonly string[]>> {
    const setup = this.animator.setup
    if (!setup) return {}
    const out: Record<string, readonly string[]> = { ...setup.clips }
    for (const [name, def] of Object.entries(setup.actions)) out[name] = def.clips
    return out
  }
  get warnings(): readonly string[] {
    return this.animator.setup?.warnings ?? []
  }
  weights(): { clip: string; layer: string; weight: number }[] {
    return this.animator.weights()
  }
  toJSON(): string {
    return `CharacterAnimator(${this.state})`
  }
}

/** Meters per model unit for an entity's model right now. */
export function unitScaleOf(entity: Entity, fitScale: () => number): () => number {
  return () => fitScale() * Math.abs(entity.object3D.getWorldScale(_s).y || 1)
}

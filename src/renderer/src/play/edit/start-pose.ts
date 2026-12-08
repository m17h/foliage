/**
 * Where an object is in the paused game, in the scene file's terms (design
 * §1.8). The game reports poses relative to what an object hangs from in the
 * game (`EntityPose`); the scene file keeps them relative to the file's
 * parent. They differ only when game code hung the object elsewhere.
 *
 * - `startFromGame`: the local transform that would make the game's pose the
 *   object's start ("Start here", and the start of a drag on the handles).
 * - `scenePoseOf`: the pose relative to the file's parent (local channels and
 *   that parent's world matrix), what the handles drag.
 * - `withChannels`: a pose after the editor set some channels (what the game
 *   does on `set-transform`), so the handles follow at once.
 *
 * Pure (three.js math only).
 */
import { Box3, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { EntityPose, Mat4 } from '@shared/play'
import type { Entity, Transform, Vec3 } from '@shared/scene'

const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _e = new Euler()
const _box = new Box3()

/** Tidy numbers for the scene file (4 decimals, as the handles write them). */
const tidy = (n: number) => {
  const v = Math.round(n * 1e4) / 1e4
  return v === 0 || !Number.isFinite(v) ? 0 : v
}
const tidyVec = (v: readonly number[]): Vec3 => [tidy(v[0]!), tidy(v[1]!), tidy(v[2]!)]

export function matrixOf(m: Mat4 | undefined | null): Matrix4 {
  const out = new Matrix4()
  if (m && m.length === 16 && m.every(Number.isFinite)) out.fromArray(m)
  return out
}

export function composeLocal(t: { position: readonly number[]; rotation: readonly number[]; scale: readonly number[] }, out = new Matrix4()): Matrix4 {
  _e.set(MathUtils.degToRad(t.rotation[0]!), MathUtils.degToRad(t.rotation[1]!), MathUtils.degToRad(t.rotation[2]!), 'XYZ')
  return out.compose(_p.set(t.position[0]!, t.position[1]!, t.position[2]!), _q.setFromEuler(_e), _s.set(t.scale[0]!, t.scale[1]!, t.scale[2]!))
}

export function worldMatrixOf(pose: EntityPose, out = new Matrix4()): Matrix4 {
  const w = pose.world
  return out.compose(_p.set(...w.position), _q.set(...w.quaternion), _s.set(...w.scale))
}

function decompose(m: Matrix4): Transform {
  m.decompose(_p, _q, _s)
  _e.setFromQuaternion(_q, 'XYZ')
  return {
    position: tidyVec([_p.x, _p.y, _p.z]),
    rotation: tidyVec([MathUtils.radToDeg(_e.x), MathUtils.radToDeg(_e.y), MathUtils.radToDeg(_e.z)]),
    scale: tidyVec([_s.x, _s.y, _s.z]),
  }
}

/**
 * The pose relative to the scene file's parent: its local channels and that parent's world matrix.
 * `docParentWorld`: the file parent's world matrix from the scene file, used when the game has no such
 * parent (it was destroyed while playing).
 */
export function scenePoseOf(pose: EntityPose, docParentWorld?: Matrix4 | null): { local: Transform; parentWorld: Matrix4 } {
  if (pose.sceneParent === undefined) {
    return { local: { position: tidyVec(pose.local.position), rotation: tidyVec(pose.local.rotation), scale: tidyVec(pose.local.scale) }, parentWorld: matrixOf(pose.parentWorld) }
  }
  const parentWorld = pose.sceneParentWorld ? matrixOf(pose.sceneParentWorld) : (docParentWorld?.clone() ?? new Matrix4())
  const local = parentWorld.clone().invert().multiply(worldMatrixOf(pose))
  return { local: decompose(local), parentWorld }
}

/** "Start here": the scene file's transform that makes where the object is in the game its start. */
export function startFromGame(pose: EntityPose, docParentWorld?: Matrix4 | null): Transform {
  return scenePoseOf(pose, docParentWorld).local
}

/** How far an object must be from its start to count as moved during play (meters, degrees, share of its scale). */
export const MOVED_TOLERANCE = { position: 0.03, rotation: 1, scale: 0.01 } as const

export interface MovedOptions {
  /**
   * Its own behaviors animate it in place (a pickup that bobs and spins, a wisp drifting around its
   * start): only a move well past that counts (`animatedReach`, or 0.3 m), turns and sizes never.
   */
  animated?: boolean
  /** How far its own animation may take it from its start (meters; default the larger of 0.3 m and a quarter of its size). */
  animatedReach?: number
}

/**
 * Whether the live pose is clearly somewhere else than the saved start: past 3 cm, 1° or 1 % of its
 * scale (what the game does on its own when placing things, like a character's small gap to the
 * ground, stays under that), and for things their own behaviors animate in place, past their reach.
 */
export function movedDuringPlay(saved: Transform, live: Transform, options: MovedOptions = {}): boolean {
  if (options.animated) {
    const reach = Math.max(MOVED_TOLERANCE.position, options.animatedReach ?? 0.3)
    return Math.hypot(saved.position[0]! - live.position[0]!, saved.position[1]! - live.position[1]!, saved.position[2]! - live.position[2]!) > reach
  }
  for (let i = 0; i < 3; i++) {
    if (Math.abs(saved.position[i]! - live.position[i]!) > MOVED_TOLERANCE.position) return true
    if (Math.abs(angleDelta(saved.rotation[i]!, live.rotation[i]!)) > MOVED_TOLERANCE.rotation && !sameRotation(saved.rotation, live.rotation)) return true
    if (Math.abs(saved.scale[i]! - live.scale[i]!) > MOVED_TOLERANCE.scale * Math.max(1, Math.abs(saved.scale[i]!))) return true
  }
  return false
}

/** How an object's own behaviors may move it (`movedDuringPlay`'s options): any behavior may animate it in place. */
export function movedOptionsOf(entity: Pick<Entity, 'components'>, pose: EntityPose | null | undefined): MovedOptions {
  const behaviors = Object.keys((entity.components as { behaviors?: Record<string, unknown> }).behaviors ?? {})
  if (!behaviors.length) return {}
  const b = pose?.bounds
  const size = b ? Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) : 0
  return { animated: true, animatedReach: Math.max(0.3, size * 0.25) }
}

/** Numbers as the scene file keeps a start made by hand in the paused game: centimeters (or `step`), tenths of a degree, hundredths of scale. */
export function roundedStart(t: Transform, step = 0.01): Transform {
  const at = (n: number, s: number) => {
    const v = Math.round(n / s) * s
    const fixed = Number(v.toFixed(6))
    return fixed === 0 ? 0 : fixed
  }
  return {
    position: t.position.map((n) => at(n, step)) as Vec3,
    rotation: t.rotation.map((n) => at(n, 0.1)) as Vec3,
    scale: t.scale.map((n) => at(n, 0.01)) as Vec3,
  }
}

const angleDelta = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180

/** Two Euler triples that turn the same way (XYZ has two solutions for every turn). */
function sameRotation(a: readonly number[], b: readonly number[]): boolean {
  const qa = new Quaternion().setFromEuler(new Euler(...(a.map((d) => MathUtils.degToRad(d)) as Vec3), 'XYZ'))
  const qb = new Quaternion().setFromEuler(new Euler(...(b.map((d) => MathUtils.degToRad(d)) as Vec3), 'XYZ'))
  return Math.abs(qa.dot(qb)) > Math.cos(MathUtils.degToRad(0.05))
}

/**
 * The pose after the editor set these local channels (relative to the scene file's parent, as
 * `set-transform` sends them): what the game shows next, computed here so the handles never wait.
 */
export function withChannels(pose: EntityPose, channels: { position?: readonly number[]; rotation?: readonly number[]; scale?: readonly number[] }, docParentWorld?: Matrix4 | null): EntityPose {
  if (!channels.position && !channels.rotation && !channels.scale) return pose
  const scene = scenePoseOf(pose, docParentWorld)
  const local = {
    position: channels.position ?? scene.local.position,
    rotation: channels.rotation ?? scene.local.rotation,
    scale: channels.scale ?? scene.local.scale,
  }
  const before = worldMatrixOf(pose)
  const world = scene.parentWorld.clone().multiply(composeLocal(local))
  world.decompose(_p, _q, _s)
  const next: EntityPose = {
    ...pose,
    world: { position: [_p.x, _p.y, _p.z], quaternion: [_q.x, _q.y, _q.z, _q.w], scale: [_s.x, _s.y, _s.z] },
  }
  // The game's own local channels: relative to what it hangs from in the game.
  next.local = decompose(matrixOf(pose.parentWorld).invert().multiply(world))
  if (pose.bounds) {
    // What it shows moved with it.
    const delta = world.clone().multiply(before.invert())
    _box.min.set(...pose.bounds.min)
    _box.max.set(...pose.bounds.max)
    _box.applyMatrix4(delta)
    next.bounds = { min: [_box.min.x, _box.min.y, _box.min.z], max: [_box.max.x, _box.max.y, _box.max.z] }
  }
  return next
}

export interface TidySteps {
  /** Position step for values the handle set without snapping (meters): centimeters, or a pixel in pixel-art 2D. */
  position: number
  /** The handle snapped (its values are on the snapping grid already): only float noise is taken off. */
  snapped: boolean
}

/**
 * What a drag of the handles on the paused game writes: the axes the handle moved, tidied (snapped values
 * as they are, free ones to centimeters or whole pixels, tenths of a degree, hundredths of scale); axes it
 * did not move keep the saved value when the game has them there anyway (a crate resting 0.1 mm lower
 * must not write 0.3999), else take where the game has them (the channel's new start).
 */
export function tidyDragged(patch: Partial<Transform>, start: Transform, saved: Transform | null | undefined, steps: TidySteps): Partial<Transform> {
  const out: Partial<Transform> = {}
  const keys = ['position', 'rotation', 'scale'] as const
  const step = { position: steps.position, rotation: 0.1, scale: 0.01 }
  const tolerance = { position: MOVED_TOLERANCE.position, rotation: MOVED_TOLERANCE.rotation, scale: MOVED_TOLERANCE.scale }
  const round = (n: number, s: number) => {
    const v = Number((Math.round(n / s) * s).toFixed(6))
    return v === 0 ? 0 : v
  }
  const noise = (n: number) => {
    const v = Number(n.toFixed(6))
    return v === 0 ? 0 : v
  }
  for (const key of keys) {
    const value = patch[key]
    if (!value) continue
    out[key] = value.map((n, i) => {
      const from = start[key][i]!
      if (Math.abs(n - from) > 1e-6) return steps.snapped ? noise(n) : round(n, step[key])
      const was = saved?.[key][i]
      const near = was !== undefined && (key === 'rotation' ? Math.abs(angleDelta(was, from)) : Math.abs(was - from)) <= tolerance[key]
      return near ? was! : round(from, step[key])
    }) as Vec3
  }
  return out
}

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
import type { Transform, Vec3 } from '@shared/scene'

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

/** Whether the live pose differs from the saved transform by more than 1 mm, 0.1° or 0.1 % of scale. */
export function movedDuringPlay(saved: Transform, live: Transform): boolean {
  for (let i = 0; i < 3; i++) {
    if (Math.abs(saved.position[i]! - live.position[i]!) > 1e-3) return true
    if (Math.abs(angleDelta(saved.rotation[i]!, live.rotation[i]!)) > 0.1 && !sameRotation(saved.rotation, live.rotation)) return true
    if (Math.abs(saved.scale[i]! - live.scale[i]!) > 1e-3 * Math.max(1, Math.abs(saved.scale[i]!))) return true
  }
  return false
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

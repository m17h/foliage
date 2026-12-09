/**
 * Particles under a point of the paused game (design: docs/design/2026-12-08-effects-yours.md E0.2).
 * Particles are drawn by the GPU from the simulation's own numbers, so they are hit here from those
 * numbers: a ray against each particle that shows (as big as it is drawn, and never smaller than a
 * few pixels, so a spark can be clicked), front to back, one hit per effect.
 *
 * Each hit says who plays it: an object's own `effect` component (the click selects that object),
 * or an effect game code spawned (`game.effects.spawn`: shown as made while playing, with what
 * spawned it). Same rules in 2D and 3D: the ray comes from the camera the game draws with.
 */
import { Box3, Matrix4, Ray, Sphere, Vector3, type Object3D } from 'three'
import type { SpawnOrigin } from '@shared/play'
import type { EffectView } from '../effects/view'
import { lut, PARTICLE, PARTICLE_STRIDE } from '../effects/sim'
import type { AnyCamera } from '../edit-link'

/** The smallest a particle counts as for a click, in pixels across (a one-pixel spark is still clickable). */
export const PARTICLE_MIN_PIXELS = 10
/** Particles fainter than this are passed over (faded in or out: nothing shows). */
const MIN_OPACITY = 0.06

/** What plays an effect (runtime/effects/runtime.ts `EffectPlayback`), as the click needs it. */
interface PlaybackLike {
  readonly name: string
  readonly anchor: Object3D
  readonly view: EffectView | null
  /** Spawned by game code: its pick id and where it comes from. */
  readonly pickId?: string
  readonly origin?: SpawnOrigin | null
}

export interface ParticleHit {
  view: EffectView
  playback: PlaybackLike
  /** The effect it plays (`builtin:<id>` or a project path). */
  ref: string
  /** Spawned by game code (not an object's effect component). */
  spawned: boolean
  distance: number
  point: Vector3
}

const _ray = new Ray()
const _inverse = new Matrix4()
const _center = new Vector3()
const _toward = new Vector3()
const _sphere = new Sphere()

/** World units one pixel spans at `distance` along the view (orthographic: the same everywhere). */
function worldPerPixel(camera: AnyCamera, distance: number, viewHeight: number): number {
  const ortho = camera as { isOrthographicCamera?: boolean; top: number; bottom: number; zoom: number }
  if (ortho.isOrthographicCamera) return (ortho.top - ortho.bottom) / Math.max(1e-6, ortho.zoom) / viewHeight
  const persp = camera as { fov: number; zoom: number }
  return (2 * Math.max(distance, 1e-3) * Math.tan(((persp.fov ?? 50) * Math.PI) / 360)) / Math.max(1e-6, persp.zoom ?? 1) / viewHeight
}

/** Every effect playing under `root` that shows (component and spawned). */
function playbacks(root: Object3D): PlaybackLike[] {
  const out: PlaybackLike[] = []
  const visit = (o: Object3D) => {
    if (!o.visible || o.userData.weatherPart) return
    const playback = o.userData.effectPlayback as PlaybackLike | undefined
    if (playback?.view) out.push(playback)
    for (const child of o.children) visit(child)
  }
  visit(root)
  return out
}

/**
 * The effects whose particles are under the ray, nearest first (one hit each). `viewHeight`: the view's
 * height in pixels (how small a particle may be and still count).
 */
export function pickParticles(root: Object3D, camera: AnyCamera, ray: Ray, viewHeight: number): ParticleHit[] {
  const out: ParticleHit[] = []
  const height = viewHeight > 0 ? viewHeight : 600
  for (const playback of playbacks(root)) {
    const view = playback.view!
    if (!view.object.visible) continue
    // Quick out: the ray misses everything it drew last frame (with room for the smallest click size).
    if (view.hasBounds) {
      _sphere.copy(view.bounds)
      const along = Math.max(0, _toward.subVectors(_sphere.center, ray.origin).dot(ray.direction))
      _sphere.radius += (PARTICLE_MIN_PIXELS / 2) * worldPerPixel(camera, along, height)
      if (!ray.intersectsSphere(_sphere)) continue
    }
    const parent = view.object.parent ?? view.object
    parent.updateWorldMatrix(true, false)
    let best = Infinity
    const bestPoint = new Vector3()
    for (const sim of view.sim.emitters) {
      if (sim.count === 0) continue
      // Local emitters keep their particles in the object's own space: the ray goes there instead.
      let r = ray
      let scale = 1
      if (sim.local) {
        _inverse.copy(parent.matrixWorld).invert()
        r = _ray.copy(ray).applyMatrix4(_inverse)
        scale = new Vector3().setFromMatrixScale(parent.matrixWorld).x || 1
        r.direction.normalize()
      }
      const d = sim.data
      for (let i = 0; i < sim.count; i++) {
        const o = i * PARTICLE_STRIDE
        const life = d[o + PARTICLE.LIFE]!
        const t = life > 0 ? Math.min(1, d[o + PARTICLE.LIVED]! / life) : 1
        if (lut(sim.opacityLut, t) < MIN_OPACITY) continue
        _center.set(d[o + PARTICLE.X]!, d[o + PARTICLE.Y]!, d[o + PARTICLE.Z]!)
        const along = _toward.subVectors(_center, r.origin).dot(r.direction)
        if (along <= 0) continue
        const worldAlong = along * scale
        if (worldAlong >= best) continue
        const drawn = Math.abs(d[o + PARTICLE.SIZE]! * lut(sim.sizeLut, t)) * 0.5
        const radius = Math.max(drawn * 0.8, ((PARTICLE_MIN_PIXELS / 2) * worldPerPixel(camera, worldAlong, height)) / scale)
        const off = _toward.lengthSq() - along * along
        if (off > radius * radius) continue
        best = worldAlong
        bestPoint.copy(_center)
        if (sim.local) bestPoint.applyMatrix4(parent.matrixWorld)
      }
    }
    if (best === Infinity) continue
    const spawned = typeof playback.pickId === 'string'
    out.push({ view, playback, ref: playback.name, spawned, distance: best, point: bestPoint })
  }
  return out.sort((a, b) => a.distance - b.distance)
}

/** World bounds of the particles an effect drew last (null: nothing alive). */
export function particleBounds(view: EffectView): Box3 | null {
  if (!view.hasBounds) return null
  const { center, radius } = view.bounds
  return new Box3(center.clone().subScalar(radius), center.clone().addScalar(radius))
}

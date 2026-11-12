/**
 * Small math helpers: tidy numbers for scene files and Euler conversion with
 * continuity, so values written back by gizmos stay readable and diffable.
 */
import { Euler, MathUtils, Quaternion } from 'three'
import type { Vec3 } from '@shared/scene'

const DECIMALS = 1e4

/** Rounds to 4 decimals and normalizes -0 to 0. */
export function clean(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * DECIMALS) / DECIMALS
  return rounded === 0 ? 0 : rounded
}

export function cleanVec3(x: number, y: number, z: number): Vec3 {
  return [clean(x), clean(y), clean(z)]
}

export function vec3Equal(a: readonly number[], b: readonly number[]): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
}

/** Rounds `value` to the nearest multiple of `step` (no-op when step <= 0). */
export function snapTo(value: number, step: number): number {
  if (!(step > 0)) return value
  return Math.round(value / step) * step
}

const _euler = new Euler()

/** Brings `angle` (degrees) to the equivalent value closest to `reference`. */
function nearestEquivalent(angle: number, reference: number): number {
  return angle + Math.round((reference - angle) / 360) * 360
}

/**
 * Converts a quaternion to XYZ Euler degrees, choosing among the equivalent
 * solutions the one closest to `reference` (usually the previous value). This
 * keeps a rotation that is dragged past 180° continuous instead of flipping
 * to an equivalent but surprising triple.
 */
export function quaternionToEulerDegrees(q: Quaternion, reference: readonly number[]): Vec3 {
  _euler.setFromQuaternion(q, 'XYZ')
  const x = MathUtils.radToDeg(_euler.x)
  const y = MathUtils.radToDeg(_euler.y)
  const z = MathUtils.radToDeg(_euler.z)
  const rx = reference[0] ?? 0
  const ry = reference[1] ?? 0
  const rz = reference[2] ?? 0

  // XYZ Euler angles have two solutions: (x, y, z) and (x+180, 180-y, z+180).
  const a: Vec3 = [nearestEquivalent(x, rx), nearestEquivalent(y, ry), nearestEquivalent(z, rz)]
  const b: Vec3 = [
    nearestEquivalent(x + 180, rx),
    nearestEquivalent(180 - y, ry),
    nearestEquivalent(z + 180, rz),
  ]
  const da = Math.abs(a[0] - rx) + Math.abs(a[1] - ry) + Math.abs(a[2] - rz)
  const db = Math.abs(b[0] - rx) + Math.abs(b[1] - ry) + Math.abs(b[2] - rz)
  const best = db < da - 1e-6 ? b : a
  return cleanVec3(best[0], best[1], best[2])
}

const _q = new Quaternion()

export function eulerDegreesToQuaternion(rotation: readonly number[], target: Quaternion = _q): Quaternion {
  _euler.set(
    MathUtils.degToRad(rotation[0] ?? 0),
    MathUtils.degToRad(rotation[1] ?? 0),
    MathUtils.degToRad(rotation[2] ?? 0),
    'XYZ',
  )
  return target.setFromEuler(_euler)
}

/** Frame-rate independent exponential smoothing factor. */
export function damp(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt)
}

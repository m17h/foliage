/**
 * Where the sun is: time of day <-> sun direction <-> the rotation of the
 * light entity that is the sun. Pure math, shared by the inspector, the
 * agent tools and the game runtime.
 *
 * World axes: +X is east, -Z is north, +Y is up (`heading` turns the whole
 * path around +Y). The sun follows the arc of a mid-latitude spring day:
 * it rises in the east a little after 5:00, stands 62° high in the south at
 * noon and sets in the west a little before 19:00.
 *
 * A light entity shines along its local -Z axis; its `rotation` is XYZ Euler
 * degrees like every entity's.
 */

export type Vec3 = [number, number, number]

const LATITUDE = (40 * Math.PI) / 180
const DECLINATION = (12 * Math.PI) / 180
const DEG = Math.PI / 180

/** Unit vector from the ground toward the sun at `hours` (0-24). */
export function sunDirectionForTime(hours: number, headingDeg = 0): Vec3 {
  const h = (((hours - 12) / 24) * Math.PI * 2)
  const sl = Math.sin(LATITUDE)
  const cl = Math.cos(LATITUDE)
  const sd = Math.sin(DECLINATION)
  const cd = Math.cos(DECLINATION)
  const up = sl * sd + cl * cd * Math.cos(h)
  const east = -cd * Math.sin(h)
  const north = cl * sd - sl * cd * Math.cos(h)
  return rotateY([east, up, -north], headingDeg * DEG)
}

/**
 * The hour (0-24) whose sun is nearest to `direction` (from the ground toward
 * the sun). Exact for directions on the sun's path.
 */
export function timeForSunDirection(direction: Vec3, headingDeg = 0): number {
  const [x, y, z] = normalize(rotateY(direction, -headingDeg * DEG))
  const east = x
  const up = y
  const north = -z
  const h = Math.atan2(-east, up * Math.cos(LATITUDE) - north * Math.sin(LATITUDE))
  const hours = 12 + (h / (Math.PI * 2)) * 24
  return ((hours % 24) + 24) % 24
}

/** XYZ Euler degrees that make a light (shining along local -Z) shine along `lightDirection`. No roll. */
export function rotationForLightDirection(lightDirection: Vec3): Vec3 {
  const [dx, dy, dz] = normalize(lightDirection)
  const pitch = Math.asin(clamp(dy, -1, 1))
  const yaw = Math.atan2(-dx, -dz)
  const sy = Math.sin(yaw)
  const cy = Math.cos(yaw)
  const sp = Math.sin(pitch)
  const cp = Math.cos(pitch)
  // Matrix Ry(yaw) * Rx(pitch), decomposed as XYZ Euler angles (three.js convention).
  const m13 = sy * cp
  const x = Math.atan2(sp, cy * cp)
  const y = Math.asin(clamp(m13, -1, 1))
  const z = Math.atan2(-sy * sp, cy)
  return [round(x / DEG), round(y / DEG), round(z / DEG)]
}

/** Direction a light with XYZ Euler `rotation` (degrees) shines along (its local -Z). */
export function lightDirectionForRotation(rotation: readonly number[]): Vec3 {
  const sx = Math.sin((rotation[0] ?? 0) * DEG)
  const cx = Math.cos((rotation[0] ?? 0) * DEG)
  const sy = Math.sin((rotation[1] ?? 0) * DEG)
  const cy = Math.cos((rotation[1] ?? 0) * DEG)
  return [-sy, sx * cy, -cx * cy]
}

/** Rotation of the sun light for an hour of the day: it shines from the sun toward the ground. */
export function sunRotationForTime(hours: number, headingDeg = 0): Vec3 {
  const sun = sunDirectionForTime(hours, headingDeg)
  // At night the light still points from the sun (below the horizon); the renderer shines the moon instead.
  return rotationForLightDirection([-sun[0], -sun[1], -sun[2]])
}

/** "14:30" for 14.5. */
export function formatTimeOfDay(hours: number): string {
  const minutes = Math.round((((hours % 24) + 24) % 24) * 60) % (24 * 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

// --- small vector helpers ------------------------------------------------------------

export function normalize(v: readonly number[]): Vec3 {
  const l = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0) || 1
  return [(v[0] ?? 0) / l, (v[1] ?? 0) / l, (v[2] ?? 0) / l]
}

function rotateY(v: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** Rounds to 0.01° so documents stay readable. */
function round(v: number): number {
  const r = Math.round(v * 100) / 100
  return Object.is(r, -0) ? 0 : r
}

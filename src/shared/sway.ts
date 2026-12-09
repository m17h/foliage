/**
 * Wind and touch for 2D (a sprite's optional `sway`, and plant tiles of maps
 * with `sway`): bushes, flowers and trees lean with the scene's wind, gusts
 * run across the scene so neighbours move one after another, a small breeze
 * keeps them alive when there is no wind, and things walking through push
 * them aside; they spring back with a little overshoot. Hanging things
 * (banners, vines, lanterns on chains) swing from their top.
 *
 * Everything here is pure (unit tested): the setting, the wind a plant feels
 * at a place and moment (`windBend`), the spring it follows (`stepSway`),
 * the push of nearby movers (`touchPush`), and how far each row of the art
 * moves (`swayRowShift`, written again in GLSL in
 * runtime/render/sprites/sway.ts: pixel art moves in whole art pixels per row
 * band, rows nearer the anchor less; smooth art bends smoothly).
 *
 * Bend units: 0 upright, 1 a full lean (the top moves `swayReach` art pixels).
 */
import { z } from 'zod'

/** Where the art is held: `bottom` its base stays put (plants), `top` it hangs (banners, vines, lanterns), `whole` it bobs as one. */
export const SWAY_ANCHORS = ['bottom', 'top', 'whole'] as const
export type SwayAnchor = (typeof SWAY_ANCHORS)[number]

export const SWAY_ANCHOR_LABELS: Record<SwayAnchor, string> = {
  bottom: 'Its base (plants)',
  top: 'Its top (hanging)',
  whole: 'Bobs as a whole',
}

export const SpriteSwaySchema = z.object({
  /** How far it moves: 0 still, 0.5 a plant, 1 a lot, 2 at most. */
  amount: z.number().min(0).max(2).default(0.5),
  anchor: z.enum(SWAY_ANCHORS).default('bottom'),
  /** How much things passing through push it aside: 0 not at all .. 1 fully. */
  touch: z.number().min(0).max(1).default(0.6),
  /** 0 soft and slow (tall grass, a long banner) .. 1 stiff and quick (a small shrub). */
  stiffness: z.number().min(0).max(1).default(0.5),
  /** How fast its own flutter is (1 normal). */
  speed: z.number().min(0.1).max(4).default(1),
  /** An effect played where something pushes through it (leaves, dust); none without. */
  rustle: z.string().min(1).max(300).optional(),
})
export type SpriteSway = z.infer<typeof SpriteSwaySchema>

export const DEFAULT_SWAY: SpriteSway = SpriteSwaySchema.parse({})

/** The sway with `change` applied (turned on with the defaults when there was none). */
export function nextSway(current: SpriteSway | undefined, change: Partial<SpriteSway>): SpriteSway {
  const next: SpriteSway = { ...DEFAULT_SWAY, ...current, ...change }
  if (!next.rustle) delete next.rustle
  return SpriteSwaySchema.parse(next)
}

// --- wind ---------------------------------------------------------------------------------------

/** The wind as sway reads it: strength 0..1 and its direction on the 2D plane (x right, y up: north). */
export interface SwayWind {
  strength: number
  dirX: number
  dirY: number
}

export const CALM_WIND: SwayWind = { strength: 0, dirX: 1, dirY: 0 }

/**
 * The wind of the scene (runtime/effects/wind.ts: x east and z south in m/s, strength 0..1) on the
 * 2D plane: x stays x, north (-z) is up.
 */
export function swayWindOf(wind: { x: number; z: number; strength: number } | null | undefined): SwayWind {
  if (!wind || !(wind.strength > 0)) return CALM_WIND
  const len = Math.hypot(wind.x, wind.z)
  if (!(len > 1e-6)) return { strength: Math.min(1, wind.strength), dirX: 0, dirY: 0 }
  return { strength: Math.min(1, wind.strength), dirX: wind.x / len, dirY: -wind.z / len }
}

/** Amplitude of the breeze plants keep when there is no wind (bend units). */
export const IDLE_BREEZE = 0.45
/** World units between gusts running across the scene. */
const GUST_SPACING = 14

/** How fast gusts run across the scene (world units per second) at wind strength `s`. */
export function gustSpeed(s: number): number {
  return 1.5 + 5 * s
}

const TAU = Math.PI * 2

/** A phase 0..2π from a place, so a field of bushes never moves as one. */
export function swayPhase(x: number, y: number): number {
  let h = Math.imul(Math.round(x * 16) | 0, 0x9e3779b1) ^ Math.imul(Math.round(y * 16) | 0, 0x85ebca6b)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return ((h >>> 0) / 4294967296) * TAU
}

export interface WindParts {
  /** Steady lean downwind. */
  lean: number
  /** A gust passing (waves running with the wind). */
  gust: number
  /** Its own flutter. */
  flutter: number
}

/**
 * The bend the wind asks for at time `t` (seconds) at world place (x, y): a steady lean downwind,
 * gusts running across the scene with the wind (neighbours bend one after another, never in
 * lockstep) and a flutter of its own at its own phase, faster in stronger wind. With no wind only a
 * small breeze is left.
 */
export function windParts(t: number, x: number, y: number, wind: SwayWind, phase: number, speed = 1): WindParts {
  const s = Math.min(1, Math.max(0, wind.strength))
  const side = Math.abs(wind.dirX) < 0.15 ? 0.3 : wind.dirX
  const lean = s * 0.85 * wind.dirX
  const len = Math.hypot(wind.dirX, wind.dirY)
  const ux = len > 1e-3 ? wind.dirX / len : 1
  const uy = len > 1e-3 ? wind.dirY / len : 0
  const along = x * ux + y * uy
  const travel = gustSpeed(s)
  const wave = 0.5 + 0.5 * Math.sin((TAU / GUST_SPACING) * (along - travel * t))
  // Gusts come and go over the scene, sharp at their front.
  const swell = 0.55 + 0.45 * Math.sin(0.23 * t + along * 0.031 + 1.3)
  const gust = s * 1.1 * wave * wave * swell * side
  const w = TAU * (0.45 + 0.5 * s) * speed
  const amp = IDLE_BREEZE * (1 - s) + (0.3 + 0.4 * wave) * s
  const flutter = amp * (0.75 * Math.sin(w * t + phase) + 0.25 * Math.sin(w * 2.31 * t + phase * 1.7))
  return { lean, gust, flutter }
}

/** Total of `windParts`. A plant's spring follows the lean and gusts (and touch); its flutter is added on top. */
export function windBend(t: number, x: number, y: number, wind: SwayWind, phase: number, speed = 1): number {
  const p = windParts(t, x, y, wind, phase, speed)
  return p.lean + p.gust + p.flutter
}

// --- spring -------------------------------------------------------------------------------------

export interface SwaySpring {
  bend: number
  velocity: number
}

/** Frequency (Hz) of the spring: soft things swing slowly, hanging things slower still. */
export function swayFrequency(stiffness: number, anchor: SwayAnchor): number {
  const k = Math.min(1, Math.max(0, stiffness))
  return anchor === 'top' ? 0.45 + 0.9 * k : 0.7 + 1.8 * k
}

/** Most a plant bends (bend units). */
export const MAX_BEND = 3

/**
 * Steps a spring toward `target` by `dt` seconds. Lightly damped: after a push it springs back
 * past upright and settles (hanging things swing longer).
 */
export function stepSway(spring: SwaySpring, target: number, dt: number, stiffness: number, anchor: SwayAnchor): void {
  if (!(dt > 0)) return
  const w0 = TAU * swayFrequency(stiffness, anchor)
  const zeta = anchor === 'top' ? 0.16 : 0.38
  let left = Math.min(dt, 0.25)
  while (left > 1e-7) {
    const h = Math.min(left, 1 / 120)
    const a = w0 * w0 * (target - spring.bend) - 2 * zeta * w0 * spring.velocity
    spring.velocity += a * h
    spring.bend += spring.velocity * h
    left -= h
  }
  if (spring.bend > MAX_BEND) {
    spring.bend = MAX_BEND
    spring.velocity = Math.min(0, spring.velocity)
  } else if (spring.bend < -MAX_BEND) {
    spring.bend = -MAX_BEND
    spring.velocity = Math.max(0, spring.velocity)
  }
}

/**
 * Something pushing through holds a plant over (it follows the mover at once, not as a slow spring):
 * moves the spring most of the way to `held` this step, unless it is already further over. Once
 * the mover lets go, the spring takes it back past upright.
 */
export function holdSway(spring: SwaySpring, held: number, dt: number): void {
  if (!(dt > 0) || held === 0) return
  const gap = held - spring.bend
  if (gap * held <= 0) return
  const k = Math.min(1, dt * 16)
  spring.bend += gap * k
  spring.velocity = (gap * k) / dt * 0.25
}

// --- touch --------------------------------------------------------------------------------------

/** A box on the 2D plane: center x, bottom y, half width, height (world units). */
export interface SwayBox {
  x: number
  bottom: number
  halfW: number
  height: number
}

/** Something moving near plants: its box and velocity (world units per second). */
export interface SwayMover extends SwayBox {
  vx: number
  vy: number
}

/** Most movers a frame looks at (the nearest). */
export const MAX_SWAY_MOVERS = 16

/**
 * How hard movers push a plant (bend units, signed: + to the right). Away from a mover's middle,
 * most when it is part way in, plus a little along its motion; nothing once it is past. Side view:
 * the boxes overlap; seen from above: the mover's feet are at the plant's base.
 */
export function touchPush(plant: SwayBox, movers: readonly SwayMover[], topDown: boolean): number {
  let push = 0
  for (const m of movers) {
    const reach = plant.halfW * 0.8 + m.halfW * 0.7
    if (!(reach > 0)) continue
    const dx = plant.x - m.x
    const a = Math.abs(dx)
    if (a >= reach) continue
    if (topDown) {
      const feet = m.bottom
      if (feet < plant.bottom - Math.max(0.15, plant.height * 0.15) || feet > plant.bottom + plant.height * 0.45) continue
    } else if (m.bottom > plant.bottom + plant.height || m.bottom + m.height < plant.bottom) continue
    const dir = dx !== 0 ? Math.sign(dx) : m.vx >= 0 ? 1 : -1
    const near = Math.min(1, a / (0.3 * reach))
    const edge = Math.min(1, (reach - a) / (0.3 * reach))
    const motion = Math.max(-1, Math.min(1, m.vx / 3))
    push += 1.6 * edge * (0.65 * dir * near + 0.35 * motion)
  }
  return Math.max(-2.2, Math.min(2.2, push))
}

// --- how far the art moves ----------------------------------------------------------------------

/** How far the art's far end moves at a bend of 1, in art pixels, for art `height` pixels tall. */
export function swayReach(amount: number, anchor: SwayAnchor, height: number): number {
  const h = Math.max(1, height)
  if (anchor === 'whole') return amount * Math.max(1, h * 0.06)
  return amount * Math.max(3, h * (anchor === 'top' ? 0.22 : 0.2))
}

/** Up and down of bobbing things (`whole`), art pixels. */
export function swayBob(t: number, amount: number, height: number, wind: SwayWind, phase: number, speed = 1): number {
  const s = Math.min(1, Math.max(0, wind.strength))
  return amount * Math.max(1, height * 0.05) * (0.5 + 0.5 * s) * Math.sin(TAU * 0.55 * speed * t + phase * 1.3)
}

/** Share of the far end's movement a place on the art gets: 0 at the anchor, 1 at the far end. */
export function swayWeight(t: number, anchor: SwayAnchor): number {
  const k = Math.min(1, Math.max(0, t))
  if (anchor === 'whole') return 1
  return anchor === 'bottom' ? k * Math.sqrt(k) : Math.pow(k, 1.15)
}

/**
 * How far art row `row` (0 = bottom row) of art `height` pixels moves when its far end moves
 * `shift` pixels: pixel art in whole pixels (row bands; the rows by the anchor stay), smooth art
 * exactly. The GLSL in runtime/render/sprites/sway.ts does the same per pixel.
 */
export function swayRowShift(row: number, height: number, shift: number, anchor: SwayAnchor, pixel: boolean): number {
  const h = Math.max(1, height)
  const y = pixel ? Math.floor(row) + 0.5 : row
  const t = anchor === 'bottom' ? y / h : 1 - y / h
  const s = shift * swayWeight(t, anchor)
  return pixel ? Math.floor(s + 0.5) : s
}

/** Anchor index the shader reads (1 bottom, 2 top, 3 whole; 0 not swaying). */
export function swayAnchorIndex(anchor: SwayAnchor): number {
  return SWAY_ANCHORS.indexOf(anchor) + 1
}

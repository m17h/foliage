/**
 * Legs that step by themselves (spiders, crabs, insects, four-legged
 * animals). Each foot is the end of a lower leg part; the existing two-bone
 * IK (`reach`) turns the leg so the foot lands where this module puts it.
 *
 *   sheets  (the editor, contact sheets, a character drawn from its sheet):
 *           a steady gait at the animation's ground speed. Feet slide back
 *           exactly as fast as the ground passes while planted and swing
 *           forward in alternating groups; loops hold a whole number of
 *           steps so they join up.
 *   live    (a running game): every foot stays where it was put in the
 *           world, and steps to a spot ahead of where it rests once it is
 *           `stride` away, never while the other group is stepping. In side
 *           view the spot is found on the ground below (the game casts a
 *           ray); in the air the legs hang at rest.
 * The body bobs a little while feet are in the air. Pure and deterministic.
 */
import type { RigLegs, Vec2 } from './format'
import type { Pose } from './evaluate'

/** Where each foot is in the rest pose (frame pixels) and the part that bobs. */
export interface LegFrame {
  rest: Vec2[]
  body: string | null
}

export function legGroup(legs: RigLegs, index: number): number {
  return legs.groups?.[index] ?? index % 2
}

const smooth = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)))

/**
 * The gait of a sheet: foot offsets (reach) and body bob at `time` seconds,
 * moving at `speed` px/s (0 stands still), in a loop of `loopSeconds` (0 for
 * a one-off).
 */
export function gaitAt(legs: RigLegs, speed: number, time: number, loopSeconds: number): { reach: Vec2[]; bob: number } {
  const n = legs.feet.length
  const still = { reach: legs.feet.map(() => [0, 0] as Vec2), bob: 0 }
  if (!(Math.abs(speed) > 0.01) || n === 0) return still
  const v = Math.abs(speed)
  const travel = 2 * legs.stride
  let cycle = travel / v + legs.stepTime
  if (loopSeconds > 0) cycle = loopSeconds / Math.max(1, Math.round(loopSeconds / cycle))
  const swing = Math.min(legs.stepTime, cycle * 0.45)
  const planted = cycle - swing
  const half = (v * planted) / 2
  const sign = speed < 0 ? -1 : 1
  const lift = legs.ground === 'top' ? legs.lift * 0.5 : legs.lift
  let raised = 0
  const reach = legs.feet.map((_, i) => {
    const phase = (((time / cycle + legGroup(legs, i) * 0.5) % 1) + 1) % 1
    const at = phase * cycle
    if (at < planted) return [sign * (half - (at / planted) * 2 * half), 0] as Vec2
    const s = (at - planted) / swing
    const up = Math.sin(Math.PI * s)
    raised += up
    return [sign * (-half + 2 * half * smooth(s)), -lift * up] as Vec2
  })
  return { reach, bob: -legs.bob * Math.min(1, raised / Math.max(1, n / 2)) }
}

/** Writes foot offsets and the body bob into a pose (feet need a parent: the IK's upper bone). */
export function applyGait(pose: Pose, legs: RigLegs, reach: readonly Vec2[], bob: number, body: string | null, pixel: boolean, bends?: readonly number[]): void {
  const round = (v: number) => (pixel ? Math.round(v) : Math.round(v * 100) / 100)
  legs.feet.forEach((foot, i) => {
    const state = pose[foot]
    if (state && reach[i]) state.reach = [round(reach[i]![0]), round(reach[i]![1])]
    if (state && bends?.[i]) state.bend = bends[i]!
  })
  if (body && bob && pose[body]) pose[body]!.y = round(pose[body]!.y + bob)
}

// --- live --------------------------------------------------------------------------------

interface Foot {
  /** Where the foot is (frame pixels). */
  at: Vec2
  stepping: { from: Vec2; to: Vec2; t: number } | null
}

export interface LegStepInput {
  dt: number
  /** Where a point of the previous step's frame is now; null the first time. */
  carry: ((x: number, y: number) => Vec2) | null
  /** Ground height (frame y) at a frame x near `y`, or null when there is none within `depth` pixels (side view). */
  ground?: ((x: number, y: number, depth: number) => number | null) | null
  /** The character's velocity in frame pixels per second (where it is heading). */
  velocity: Vec2
  /** Feet stay where they are (game code paused them). */
  paused: boolean
}

/** Live stepping feet of one character. */
export class LegStepper {
  private feet: Foot[] = []
  private bobNow = 0
  private lean = 0

  constructor(private readonly legs: RigLegs) {}

  reset(): void {
    this.feet = []
  }

  /** Foot offsets from their rest spots and the body's offset for this step. */
  step(frame: LegFrame, input: LegStepInput): { reach: Vec2[]; bob: number } {
    const legs = this.legs
    const n = legs.feet.length
    const dt = Math.max(0, Math.min(0.1, input.dt))
    const fresh = this.feet.length !== n
    if (fresh) this.feet = frame.rest.map((r) => ({ at: [r[0], r[1]], stepping: null }))
    // Planted feet stay where they are in the world.
    if (input.carry) {
      for (const foot of this.feet) {
        foot.at = input.carry(foot.at[0], foot.at[1])
        if (foot.stepping) foot.stepping.from = input.carry(foot.stepping.from[0], foot.stepping.from[1])
      }
    }
    const side = legs.ground === 'side'
    const reachLimit = Math.max(legs.stride * 2.5, 5)
    // Where each foot steps to: ahead of its rest spot by what the body covers during the step,
    // plus most of a stride, so it then stays planted as long as it can; on the ground.
    const speed = Math.hypot(input.velocity[0], side ? 0 : input.velocity[1])
    const moving = speed > 1
    // `remaining`: share of the step still to go (the body keeps moving while the foot is in the air).
    const ahead = (v: number, remaining: number) => (moving ? Math.max(-legs.stride * 3, Math.min(legs.stride * 3, v * legs.stepTime * remaining)) + (v / speed) * legs.stride * 0.8 : 0)
    const lead: Vec2 = [ahead(input.velocity[0], 1), side ? 0 : ahead(input.velocity[1], 1)]
    let hits = 0
    const snap = (r: Vec2, spot: Vec2): Vec2 => {
      if (side && input.ground) {
        const y = input.ground(spot[0], r[1], reachLimit)
        if (y !== null) {
          hits++
          return [spot[0], y]
        }
      }
      return spot
    }
    const home = frame.rest.map((r) => snap(r, [r[0], r[1]]))
    const wanted = frame.rest.map((r) => snap(r, [r[0] + lead[0], r[1] + lead[1]]))
    const airborne = side && !!input.ground && hits === 0
    // The first time, feet start where they stand.
    if (fresh && !airborne) this.feet.forEach((f, i) => (f.at = [home[i]![0], home[i]![1]]))
    if (airborne) {
      // In the air: the legs hang at rest.
      const k = 1 - Math.exp(-14 * dt)
      this.feet.forEach((foot, i) => {
        foot.stepping = null
        foot.at = [foot.at[0] + (frame.rest[i]![0] - foot.at[0]) * k, foot.at[1] + (frame.rest[i]![1] - foot.at[1]) * k]
      })
    } else if (!input.paused) {
      const busy = [0, 1].map((g) => this.feet.some((f, i) => f.stepping && legGroup(legs, i) === g))
      // Feet too far from home step, a group at a time (the one most out of place first); when the
      // body stops, feet left out of place shuffle back under it.
      const need = this.feet.map((f, i) => (f.stepping ? 0 : Math.hypot(f.at[0] - home[i]![0], f.at[1] - home[i]![1])))
      const limit = moving ? legs.stride : Math.min(legs.stride, Math.max(0.75, legs.stride * 0.3))
      const worst = [0, 1].map((g) => Math.max(0, ...need.filter((_, i) => legGroup(legs, i) === g)))
      const order = worst[0]! >= worst[1]! ? [0, 1] : [1, 0]
      for (const g of order) {
        // Groups take turns, unless feet are left far behind (a sudden dash).
        if (busy[g] || worst[g]! <= limit || (busy[1 - g] && worst[g]! <= legs.stride * 1.6)) continue
        this.feet.forEach((foot, i) => {
          if (legGroup(legs, i) !== g || need[i]! < limit * 0.35) return
          foot.stepping = { from: [foot.at[0], foot.at[1]], to: wanted[i]!, t: 0 }
        })
        busy[g] = true
        break
      }
    }
    // Move stepping feet along an arc.
    let raised = 0
    const lift = side ? legs.lift : legs.lift * 0.5
    this.feet.forEach((foot, i) => {
      const s = foot.stepping
      if (!s) return
      // Aim where the foot should land now (the body may have sped up, stopped or turned).
      const r = frame.rest[i]!
      let to: Vec2 = [r[0] + ahead(input.velocity[0], 1 - s.t), r[1] + (side ? 0 : ahead(input.velocity[1], 1 - s.t))]
      if (side && input.ground) {
        const y = input.ground(to[0], r[1], reachLimit)
        if (y !== null) to = [to[0], y]
      }
      s.to = to
      s.t = Math.min(1, s.t + dt / legs.stepTime)
      const u = smooth(s.t)
      const up = Math.sin(Math.PI * s.t)
      raised += up
      foot.at = [s.from[0] + (s.to[0] - s.from[0]) * u, s.from[1] + (s.to[1] - s.from[1]) * u - lift * up]
      if (s.t >= 1) {
        foot.at = [s.to[0], s.to[1]]
        foot.stepping = null
      }
    })
    // The body bobs while feet are up and follows the ground a little (slopes, steps).
    const targetBob = -legs.bob * Math.min(1, raised / Math.max(1, n / 2))
    this.bobNow += (targetBob - this.bobNow) * (1 - Math.exp(-20 * dt))
    let lean = 0
    if (side && !airborne) {
      let sum = 0
      this.feet.forEach((f, i) => (sum += f.stepping ? f.stepping.to[1] - frame.rest[i]![1] : f.at[1] - frame.rest[i]![1]))
      lean = Math.max(-legs.stride * 2, Math.min(legs.stride * 2, (sum / Math.max(1, n)) * 0.6))
    }
    this.lean += (lean - this.lean) * (1 - Math.exp(-10 * dt))
    const reach = this.feet.map((f, i) => {
      // Never further than the leg can reach comfortably from rest.
      let dx = f.at[0] - frame.rest[i]![0]
      let dy = f.at[1] - frame.rest[i]![1]
      const d = Math.hypot(dx, dy)
      if (d > reachLimit * 1.5) {
        dx *= (reachLimit * 1.5) / d
        dy *= (reachLimit * 1.5) / d
      }
      return [dx, dy] as Vec2
    })
    return { reach, bob: this.bobNow + this.lean }
  }
}

/**
 * Which way each knee bends (the IK's `bend`): the way the leg is drawn at
 * rest, or for a straight leg away from the body's middle (spiders, crabs).
 */
export function kneeBends(legs: RigLegs, hip: (foot: string) => Vec2 | null, knee: (foot: string) => Vec2 | null, end: (foot: string) => Vec2, middleX: number): number[] {
  return legs.feet.map((foot) => {
    const h = hip(foot)
    const k = knee(foot)
    const e = end(foot)
    if (!h || !k) return 1
    const cross = (k[0] - h[0]) * (e[1] - h[1]) - (k[1] - h[1]) * (e[0] - h[0])
    if (Math.abs(cross) > 0.5) return cross > 0 ? 1 : -1
    return e[0] >= middleX ? 1 : -1
  })
}

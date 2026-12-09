/**
 * Motion a character makes by itself on top of its animations: chains that
 * follow, wave and hang, legs that step and parts that breathe.
 *
 * Two drivers share the same solvers (chains.ts, legs.ts):
 *   - `applyMotion` bakes it into an animation's ticks for sprite sheets, as
 *     if the character moved at the animation's ground speed (`speed`);
 *     loops repeat whole waves, steps and breaths and are simulated a few
 *     times over so the first and last frames join up;
 *   - `RigMotion` runs it live, one step per game frame, as the object
 *     really moves (and on the real ground, for legs in side view).
 */
import type { PlacedPart } from './compose'
import type { Pose } from './evaluate'
import { applyChainPose, ChainSim, loopedSpeed, stepChain, waveBends, type ChainLayout, type ExpandedRig } from './chains'
import { applyGait, gaitAt, kneeBends, LegStepper, type LegFrame } from './legs'
import { restPose } from './evaluate'
import type { RigAnimation, RigDoc, RigPart, RigView, Vec2 } from './format'
import { apply } from './raster'

/** What the solvers need from the composer, for one (expanded) rig. */
export interface MotionContext {
  expanded: ExpandedRig
  place(pose: Pose): Record<string, PlacedPart>
  /** Where the end of a part is in the rest pose (frame pixels). */
  restEnd(part: RigPart): Vec2
  /** End of a part relative to its joint, in its own pixels. */
  end(part: RigPart): Vec2
}

/** Whether a rig moves by itself (chains, legs or breathing parts). */
export function hasMotion(rig: Pick<RigDoc, 'parts' | 'legs'>): boolean {
  return !!rig.legs || rig.parts.some((p) => (p.chain && p.chain.count >= 2) || p.flex?.breathe)
}

/** Whether a rig needs to be drawn live in a game to react to the world (chains that follow or hang, legs). */
export function movesLive(rig: Pick<RigDoc, 'parts' | 'legs'>): boolean {
  return !!rig.legs || rig.parts.some((p) => p.chain && p.chain.count >= 2 && (p.chain.follow || p.chain.hang || p.chain.wave))
}

/** Gravity of hanging chains in frame pixels / s² (scaled to the art: about 3 g). */
export function chainGravity(rig: Pick<RigDoc, 'pixelsPerUnit'>): number {
  return 9.81 * rig.pixelsPerUnit * 3
}

/** Direction a character moves in when it faces a view (sheets of top-down characters). */
export function viewHeading(view: RigView | null | undefined): Vec2 {
  switch (view) {
    case 'down':
      return [0, 1]
    case 'up':
      return [0, -1]
    case 'left':
      return [-1, 0]
    case 'down-right':
      return [Math.SQRT1_2, Math.SQRT1_2]
    case 'down-left':
      return [-Math.SQRT1_2, Math.SQRT1_2]
    case 'up-right':
      return [Math.SQRT1_2, -Math.SQRT1_2]
    case 'up-left':
      return [-Math.SQRT1_2, -Math.SQRT1_2]
    default:
      return [1, 0]
  }
}

/** Joints of a chain in a placed frame: its part's joint, every segment's, then the tip's end. */
export function chainJoints(ctx: MotionContext, layout: ChainLayout, placed: Record<string, PlacedPart>): Vec2[] | null {
  const out: Vec2[] = []
  for (const name of layout.names) {
    const p = placed[name]
    if (!p) return null
    out.push([p.pivot[0], p.pivot[1]])
  }
  const lastName = layout.names[layout.names.length - 1]!
  const last = ctx.expanded.rig.parts.find((p) => p.name === lastName)!
  const e = ctx.end(last)
  const m = placed[lastName]!.matrix
  const [dx, dy] = apply(m, e[0], e[1])
  out.push([placed[lastName]!.pivot[0] + dx, placed[lastName]!.pivot[1] + dy])
  return out
}

const directionsOf = (joints: Vec2[]) => joints.slice(1).map((j, i) => (Math.atan2(j[1] - joints[i]![1], j[0] - joints[i]![0]) * 180) / Math.PI)

/** Knee directions of a rig's stepping legs (as drawn), cached per rig. */
const bendCache = new WeakMap<RigDoc, number[]>()
function legBends(ctx: MotionContext): number[] {
  const rig = ctx.expanded.rig
  let out = bendCache.get(rig)
  if (out) return out
  const placed = ctx.place(restPose(rig))
  const parentOf = (foot: string) => rig.parts.find((p) => p.name === foot)?.parent ?? null
  const body = bodyOf(rig)
  out = kneeBends(rig.legs!, (f) => placed[parentOf(f) ?? '']?.pivot ?? null, (f) => placed[f]?.pivot ?? null, (f) => ctx.restEnd(rig.parts.find((p) => p.name === f)!), body && placed[body] ? placed[body]!.pivot[0] : rig.size[0] / 2)
  bendCache.set(rig, out)
  return out
}

function bodyOf(rig: RigDoc): string | null {
  return rig.legs?.body ?? rig.parts.find((p) => p.parent === null)?.name ?? null
}

/**
 * Bakes self-motion into the ticks of an animation (null: the rest pose
 * shown alone). `poses` are of the expanded rig, one per tick at `fps`.
 */
export function applyMotion(ctx: MotionContext, anim: RigAnimation | null, poses: Pose[], view: RigView | null = null): void {
  const rig = ctx.expanded.rig
  const n = poses.length
  if (!n || !hasMotion(rig)) return
  const fps = anim?.fps ?? 10
  const loop = anim ? anim.loop && n > 1 : false
  const seconds = n / fps
  const speed = anim?.speed ?? 0
  const heading = viewHeading(view)
  const pixel = rig.style === 'pixel'

  // Chains, one after another (a chain can hang from another's part).
  for (const layout of ctx.expanded.chains) {
    const chain = layout.chain
    const segments = layout.names.length
    const waveSpeed = chain.wave ? (loop ? loopedSpeed(chain.wave.speed, seconds) : chain.wave.speed) : 0
    const looped = chain.wave ? { ...chain, wave: { ...chain.wave, speed: waveSpeed } } : chain
    const joints = poses.map((pose) => chainJoints(ctx, layout, ctx.place(pose)))
    if (joints.some((j) => !j)) continue
    let directions: (number[] | null)[] = poses.map(() => null)
    if (chain.follow || chain.hang) {
      const sim = new ChainSim()
      const SUB = 6
      const h = 1 / fps / SUB
      const shift = speed * h
      const carry = shift ? (x: number, y: number): Vec2 => [x - heading[0] * shift, y - heading[1] * shift] : null
      const cycles = loop ? 4 : 1
      directions = poses.map(() => null)
      for (let c = 0; c < cycles; c++) {
        for (let i = 0; i < n; i++) {
          let out: number[] | null = null
          for (let s = 0; s < SUB; s++) out = stepChain(sim, chain, { targets: joints[i]!, dt: h, carry, gravity: chainGravity(rig) })
          if (c === cycles - 1) directions[i] = out
        }
      }
      if (!loop && directions.length) directions[0] = null
    }
    for (let i = 0; i < n; i++) {
      const bends = waveBends(looped, segments, i / fps)
      applyChainPose(poses[i]!, layout, directions[i] ?? null, directionsOf(joints[i]!), bends, pixel)
    }
  }

  // Legs: a steady gait at the ground speed.
  if (rig.legs) {
    const body = bodyOf(rig)
    for (let i = 0; i < n; i++) {
      const g = gaitAt(rig.legs, speed, i / fps, loop ? seconds : 0)
      const reach = g.reach.map(([along, up]) => [heading[0] * along, heading[1] * along + up] as Vec2)
      applyGait(poses[i]!, rig.legs, reach, g.bob, body, pixel, legBends(ctx))
    }
  }

  // Breathing.
  for (const part of rig.parts) {
    const b = part.flex?.breathe
    if (!b || rig.style !== 'smooth') continue
    const rate = loop ? loopedSpeed(b.speed, seconds) : b.speed
    for (let i = 0; i < n; i++) {
      const state = poses[i]![part.name]
      if (state) state.breath = Math.sin(2 * Math.PI * rate * (i / fps))
    }
  }
}

/** Input of one live step. */
export interface LiveStep {
  /** Seconds since the last step. */
  dt: number
  /** Where a point of the previous step's frame is now (the object moved or turned); null the first time. */
  carry: ((x: number, y: number) => Vec2) | null
  /** The object's velocity in frame pixels per second. */
  velocity: Vec2
  /** Ground below a frame point in side view (frame y), or null; omitted where there is no ground to find. */
  ground?: ((x: number, y: number, depth: number) => number | null) | null
}

/** A character's self-motion in a running game. One per object. */
export class RigMotion {
  private sims = new Map<string, ChainSim>()
  private steppers = new Map<string, LegStepper>()
  private time = 0
  /** Chain part -> wave strength (1 as made, 0 still). */
  readonly waves = new Map<string, number>()
  /** Feet stay where they are. */
  legsPaused = false

  /** Forget where everything was (the object jumped somewhere else). */
  reset(): void {
    for (const sim of this.sims.values()) sim.reset()
    for (const stepper of this.steppers.values()) stepper.reset()
  }

  /** Changes `pose` (of the expanded rig) for this moment. */
  step(ctx: MotionContext, pose: Pose, input: LiveStep): void {
    const rig = ctx.expanded.rig
    const pixel = rig.style === 'pixel'
    const dt = Math.max(0, Math.min(0.1, input.dt))
    this.time += dt
    const placed = ctx.expanded.chains.length ? ctx.place(pose) : null
    for (const layout of ctx.expanded.chains) {
      const joints = chainJoints(ctx, layout, placed!)
      if (!joints) continue
      let sim = this.sims.get(layout.base)
      if (!sim) this.sims.set(layout.base, (sim = new ChainSim()))
      let directions: number[] | null = null
      const subs = layout.chain.hang ? 2 : 1
      for (let s = 0; s < subs; s++) directions = stepChain(sim, layout.chain, { targets: joints, dt: dt / subs, carry: s === 0 ? input.carry : null, gravity: chainGravity(rig) })
      const bends = waveBends(layout.chain, layout.names.length, this.time, this.waves.get(layout.base) ?? 1)
      applyChainPose(pose, layout, directions, directionsOf(joints), bends, pixel)
    }
    if (rig.legs) {
      const key = rig.legs.feet.join(',')
      let stepper = this.steppers.get(key)
      if (!stepper) this.steppers.set(key, (stepper = new LegStepper(rig.legs)))
      const frame: LegFrame = { rest: rig.legs.feet.map((f) => ctx.restEnd(rig.parts.find((p) => p.name === f)!)), body: bodyOf(rig) }
      const result = stepper.step(frame, { dt, carry: input.carry, ground: input.ground, velocity: input.velocity, paused: this.legsPaused })
      applyGait(pose, rig.legs, result.reach, result.bob, frame.body, pixel, legBends(ctx))
    }
    if (rig.style === 'smooth') {
      for (const part of rig.parts) {
        const b = part.flex?.breathe
        const state = pose[part.name]
        if (b && state) state.breath = Math.sin(2 * Math.PI * b.speed * this.time)
      }
    }
  }
}

/**
 * Chains: a part repeated as a row of segments (tails, tentacles, snakes,
 * scarves, ropes of hair, worm bodies) that moves by itself.
 *
 * A chain part is expanded into ordinary parts before placing and drawing
 * ("tail", "tail#2", "tail#3"...), each hanging from the end of the one
 * before, so everything the composer does for parts (whole-pixel joints,
 * RotSprite turning, outlines with no line at joints, normals, picking)
 * works for segments too. Expanded segments are appended after the rig's
 * own parts, so part indices (the owner buffer) stay those of the file.
 *
 * Motion is a small solver over the joints of the chain:
 *   follow  joints stay where they are in the world and are dragged along
 *           by the segment before them (follow-the-leader), bending at most
 *           `maxBend` per joint, slowly straightening to the drawn shape;
 *   hang    joints have weight: gravity, springiness towards the drawn
 *           shape, damping and the character's own motion (position based
 *           dynamics, stable at any step);
 *   wave    a travelling sine wave of joint bends, stronger at the tip,
 *           added on top of whatever the chain does.
 * The same step runs for sprite sheets (the character "moves" at the
 * animation's ground speed) and live in a running game (it moves as the
 * object really moves). Pure and deterministic.
 */
import type { RigChain, RigDoc, RigPart, RigSource, Vec2 } from './format'
import { restState, type Pose } from './evaluate'
import type { PixelImage } from './image'

/** Separator of segment names: "tail#3" is the third segment of "tail". */
export const SEGMENT_MARK = '#'

export function segmentName(base: string, index: number): string {
  return index <= 1 ? base : `${base}${SEGMENT_MARK}${index}`
}

/** "tail#3" -> { base: "tail", index: 3 }; null for an ordinary part name. */
export function parseSegment(name: string): { base: string; index: number } | null {
  const at = name.lastIndexOf(SEGMENT_MARK)
  if (at <= 0) return null
  const index = Number(name.slice(at + 1))
  return Number.isInteger(index) && index >= 2 ? { base: name.slice(0, at), index } : null
}

/** How a chain was laid out from its part. */
export interface ChainLayout {
  base: string
  chain: RigChain
  /** Segment names, the part itself first. */
  names: string[]
  /** Direction of the chain in the part's own image (unit vector). */
  axis: Vec2
  /** Joint-to-joint distance in the first segment's pixels. */
  spacing: number
}

export interface ExpandedRig {
  rig: RigDoc
  /** Index into the original `parts` for every expanded part. */
  source: number[]
  /** Draw sort key for every expanded part (segments sit right behind or in front of their chain's part). */
  sortIndex: number[]
  chains: ChainLayout[]
}

export type ImageSize = (source: RigSource) => Pick<PixelImage, 'width' | 'height'> | null

const len = (v: Vec2) => Math.hypot(v[0], v[1])

/**
 * Direction and length of a part along its body, in its own image: towards
 * its "end" point, else its only child's joint, else from the joint through
 * the middle of the picture to its far edge (down when the joint is in the
 * middle).
 */
export function partAxis(rig: Pick<RigDoc, 'parts'>, part: RigPart, image: Pick<PixelImage, 'width' | 'height'> | null, pivot: Vec2): { axis: Vec2; length: number } {
  const end = part.points.end
  if (end) {
    const d: Vec2 = [end[0] - pivot[0], end[1] - pivot[1]]
    const l = len(d)
    if (l > 0.25) return { axis: [d[0] / l, d[1] / l], length: l }
  }
  if (!part.chain) {
    const kids = rig.parts.filter((p) => p.parent === part.name)
    if (kids.length === 1) {
      const l = len(kids[0]!.at)
      if (l > 0.25) return { axis: [kids[0]!.at[0] / l, kids[0]!.at[1] / l], length: l }
    }
  }
  if (!image) return { axis: [0, 1], length: 1 }
  const c: Vec2 = [image.width / 2 - pivot[0], image.height / 2 - pivot[1]]
  let axis: Vec2 = len(c) < 0.5 ? [0, 1] : [c[0] / len(c), c[1] / len(c)]
  // Snap near-straight directions so a picture drawn straight gives a straight chain.
  if (Math.abs(axis[0]) < 0.2) axis = [0, Math.sign(axis[1]) || 1]
  else if (Math.abs(axis[1]) < 0.2) axis = [Math.sign(axis[0]) || 1, 0]
  let length = 0
  for (const [x, y] of [[0, 0], [image.width, 0], [0, image.height], [image.width, image.height]] as const) {
    length = Math.max(length, (x - pivot[0]) * axis[0] + (y - pivot[1]) * axis[1])
  }
  return { axis, length: Math.max(1, length) }
}

/** Picture of segment `index` (1-based) of a chain part. */
export function segmentSource(part: RigPart, index: number): RigSource {
  const chain = part.chain!
  if (index <= 1) return part.image
  if (index === chain.count && chain.tip) return chain.tip
  const images = chain.images ?? []
  return images.length ? images[Math.min(images.length - 1, index - 2)]! : part.image
}

/**
 * The rig with chain parts expanded into segments (the same object when it
 * has none). `size` gives image sizes (for default spacing and the joints of
 * other pictures); `pivotOf` the joint of the part's own picture.
 */
export function expandRig(rig: RigDoc, size: ImageSize, pivotOf: (part: RigPart) => Vec2): ExpandedRig {
  const chainParts = rig.parts.filter((p) => p.chain && p.chain.count >= 2)
  const plain = { rig, source: rig.parts.map((_, i) => i), sortIndex: rig.parts.map((_, i) => i), chains: [] }
  if (!chainParts.length) return plain
  const parts = [...rig.parts]
  const source = rig.parts.map((_, i) => i)
  const sortIndex = rig.parts.map((_, i) => i)
  const chains: ChainLayout[] = []
  const taken = new Set(rig.parts.map((p) => p.name))
  for (const part of chainParts) {
    const chain = part.chain!
    const baseIndex = rig.parts.indexOf(part)
    const image = part.image ? size(part.image) : null
    const pivot = pivotOf(part)
    const { axis, length } = partAxis(rig, part, image, pivot)
    const smooth = rig.style === 'smooth'
    const spacing = chain.spacing ?? Math.max(1, smooth ? length * 0.85 : Math.round(length) - 1)
    const names = [part.name]
    const taper = chain.taper ?? 1
    const scaleAt = (i: number) => 1 + (taper - 1) * (chain.count > 1 ? (i - 1) / (chain.count - 1) : 0)
    for (let i = 2; i <= chain.count; i++) {
      const name = segmentName(part.name, i)
      if (taken.has(name)) break
      taken.add(name)
      const src = segmentSource(part, i)
      let segPivot: Vec2 = pivot
      if (typeof src === 'object' && src.pivot) segPivot = src.pivot
      else if (src !== part.image) {
        const own = size(src)
        if (own && image && image.width > 0 && image.height > 0) segPivot = [(pivot[0] / image.width) * own.width, (pivot[1] / image.height) * own.height]
        if (rig.style === 'pixel') segPivot = [Math.round(segPivot[0] * 2) / 2, Math.round(segPivot[1] * 2) / 2]
      }
      const r = scaleAt(i) / scaleAt(i - 1)
      const seg: RigPart = {
        name,
        parent: names[names.length - 1]!,
        image: src,
        pivot: segPivot,
        at: [axis[0] * spacing, axis[1] * spacing],
        rotation: 0,
        scale: [r, r],
        order: part.order,
        variants: {},
        points: {},
        visible: part.visible,
        outline: part.outline,
      }
      if (part.tint) seg.tint = part.tint
      if (part.flex) seg.flex = part.flex
      // The tip's own end, for game code (point("tail#6.end")) and IK.
      if (i === chain.count) {
        const own = size(src)
        if (own) {
          const a = partAxis(rig, { ...seg, points: {} }, own, segPivot)
          seg.points = { end: [segPivot[0] + a.axis[0] * a.length, segPivot[1] + a.axis[1] * a.length] }
        }
      }
      parts.push(seg)
      source.push(baseIndex)
      sortIndex.push(baseIndex + (chain.tipInFront ? i : -i) / 1000)
      names.push(name)
    }
    chains.push({ base: part.name, chain, names, axis, spacing })
  }
  return { rig: { ...rig, parts }, source, sortIndex, chains }
}

/** Adds rest states for segments the pose does not have (they follow their chain part's look). */
export function withSegments(expanded: ExpandedRig, pose: Pose): Pose {
  if (!expanded.chains.length) return pose
  let out = pose
  for (const layout of expanded.chains) {
    const base = pose[layout.base]
    for (let i = 1; i < layout.names.length; i++) {
      const name = layout.names[i]!
      if (out[name]) continue
      if (out === pose) out = { ...pose }
      const part = expanded.rig.parts.find((p) => p.name === name)!
      const state = restState(part)
      if (base) {
        state.order = base.order
        state.visible = base.visible
      }
      out[name] = state
    }
  }
  return out
}

// --- motion ------------------------------------------------------------------------------

/** Moving joints of one chain (frame pixels). */
export class ChainSim {
  x: number[] = []
  y: number[] = []
  vx: number[] = []
  vy: number[] = []
  ready = false

  reset(): void {
    this.ready = false
  }
}

export interface ChainStepInput {
  /** Joints the animation puts the chain at: [0] the part's joint ... [n] the tip's end. */
  targets: Vec2[]
  /** Seconds of this step. */
  dt: number
  /** Where a point of the previous step's frame is now (the character moved); null keeps points in place. */
  carry: ((x: number, y: number) => Vec2) | null
  /** Pull of gravity in frame pixels / s² at `hang.gravity` 1. */
  gravity: number
}

const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180
const DEG = 180 / Math.PI

/**
 * One step of a chain's follow / hang motion. Returns the direction (degrees,
 * clockwise from +x) of every segment, or null when the chain only waves
 * (it then keeps the animation's shape).
 */
export function stepChain(sim: ChainSim, chain: RigChain, input: ChainStepInput): number[] | null {
  const { targets, dt } = input
  const n = targets.length - 1
  if (n < 1 || (!chain.follow && !chain.hang)) return null
  if (!sim.ready || sim.x.length !== n + 1) {
    sim.x = targets.map((t) => t[0])
    sim.y = targets.map((t) => t[1])
    sim.vx = new Array(n + 1).fill(0)
    sim.vy = new Array(n + 1).fill(0)
    sim.ready = true
  }
  const lengths: number[] = [0]
  for (let k = 1; k <= n; k++) lengths.push(Math.max(0.01, Math.hypot(targets[k]![0] - targets[k - 1]![0], targets[k]![1] - targets[k - 1]![1])))
  // The part's own segment only swings when the chain hangs; a following chain trails from it.
  const free = chain.hang ? 1 : 2
  const { x, y, vx, vy } = sim
  x[0] = targets[0]![0]
  y[0] = targets[0]![1]
  for (let k = 1; k < free && k <= n; k++) {
    x[k] = targets[k]![0]
    y[k] = targets[k]![1]
    vx[k] = vy[k] = 0
  }
  // Points stay where they are in the world while the character moves.
  if (input.carry) {
    for (let k = free; k <= n; k++) {
      const [cx, cy] = input.carry(x[k]!, y[k]!)
      x[k] = cx
      y[k] = cy
    }
  }
  const h = Math.max(1e-4, Math.min(0.1, dt))
  if (chain.hang) {
    const g = chain.hang.gravity * input.gravity
    const pull = chain.hang.stiffness * chain.hang.stiffness * 260
    const keep = Math.exp(-chain.hang.damping * 9 * h)
    for (let k = free; k <= n; k++) {
      const ax = (targets[k]![0] - x[k]!) * pull
      const ay = (targets[k]![1] - y[k]!) * pull + g
      vx[k] = (vx[k]! + ax * h) * keep
      vy[k] = (vy[k]! + ay * h) * keep
    }
  }
  const px = x.slice()
  const py = y.slice()
  if (chain.hang) {
    for (let k = free; k <= n; k++) {
      x[k] = x[k]! + vx[k]! * h
      y[k] = y[k]! + vy[k]! * h
    }
  }
  if (chain.follow && !chain.hang) {
    // Slowly back to the drawn shape.
    const back = 1 - Math.exp(-chain.follow.straighten * 10 * h)
    for (let k = free; k <= n; k++) {
      x[k] = x[k]! + (targets[k]![0] - x[k]!) * back
      y[k] = y[k]! + (targets[k]![1] - y[k]!) * back
    }
  }
  // Lengths, then bends (each joint at most maxBend from the segment before; the first from the animation).
  const maxBend = chain.follow ? chain.follow.maxBend : 160
  for (let k = 1; k <= n; k++) {
    let dx = x[k]! - x[k - 1]!
    let dy = y[k]! - y[k - 1]!
    let d = Math.hypot(dx, dy)
    if (d < 1e-6) {
      dx = targets[k]![0] - targets[k - 1]![0]
      dy = targets[k]![1] - targets[k - 1]![1]
      d = Math.hypot(dx, dy) || 1
    }
    let angle = Math.atan2(dy, dx) * DEG
    const before = k === 1 ? Math.atan2(targets[1]![1] - targets[0]![1], targets[1]![0] - targets[0]![0]) * DEG : Math.atan2(y[k - 1]! - y[k - 2]!, x[k - 1]! - x[k - 2]!) * DEG
    const turn = wrap(angle - before)
    if (Math.abs(turn) > maxBend) angle = before + Math.sign(turn) * maxBend
    const r = angle / DEG
    x[k] = x[k - 1]! + Math.cos(r) * lengths[k]!
    y[k] = y[k - 1]! + Math.sin(r) * lengths[k]!
  }
  if (chain.hang) {
    // Position based dynamics: the velocity is what the constraints left of the move.
    for (let k = free; k <= n; k++) {
      vx[k] = (x[k]! - px[k]!) / h
      vy[k] = (y[k]! - py[k]!) / h
    }
  }
  const out: number[] = []
  for (let k = 1; k <= n; k++) out.push(Math.atan2(y[k]! - y[k - 1]!, x[k]! - x[k - 1]!) * DEG)
  return out
}

/**
 * Joint bends of a chain's wave at a time (seconds): index 0 turns the part
 * itself a little, index i (1..n-1) the joint between segment i and i+1.
 */
export function waveBends(chain: RigChain, segments: number, time: number, strength = 1): number[] {
  const wave = chain.wave
  const out = new Array<number>(segments).fill(0)
  if (!wave || !wave.amplitude || !strength) return out
  for (let i = 0; i < segments; i++) {
    const along = segments > 1 ? i / (segments - 1) : 1
    const weight = i === 0 ? 0.25 : 0.3 + 0.7 * along
    out[i] = wave.amplitude * strength * weight * Math.sin(2 * Math.PI * (wave.speed * time - i / wave.length))
  }
  return out
}

/** Wave speed that repeats a whole number of times in a loop of `seconds` (so looping sheets join up). */
export function loopedSpeed(speed: number, seconds: number): number {
  if (!speed || !(seconds > 0)) return speed
  const cycles = Math.round(speed * seconds) || Math.sign(speed)
  return cycles / seconds
}

/** Writes simulated directions and wave bends into a pose's rotations (pixel rigs: whole degrees). */
export function applyChainPose(pose: Pose, layout: ChainLayout, directions: number[] | null, current: number[], bends: number[], pixel: boolean): void {
  const round = (v: number) => (pixel ? Math.round(v) : Math.round(v * 100) / 100)
  const names = layout.names
  for (let i = 0; i < names.length; i++) {
    const state = pose[names[i]!]
    if (!state) continue
    let add = bends[i] ?? 0
    if (directions) {
      if (i === 0) add += wrap(directions[0]! - current[0]!)
      else add += wrap(directions[i]! - directions[i - 1]!) - wrap(current[i]! - current[i - 1]!)
    }
    if (add) state.rot = round(state.rot + add)
  }
}

/**
 * Samples one AnimationClip onto an AnimRig's flat pose arrays without
 * allocating: each track keeps three's own interpolant (its result buffer
 * and last-keyframe cache are reused every call).
 */
import { PropertyBinding, type AnimationClip, type Interpolant } from 'three'
import type { AnimRig } from './rig'

/** A pose of every node of a rig: position, quaternion and scale, flat. */
export class Pose {
  readonly t: Float32Array
  readonly r: Float32Array
  readonly s: Float32Array
  constructor(readonly count: number) {
    this.t = new Float32Array(count * 3)
    this.r = new Float32Array(count * 4)
    this.s = new Float32Array(count * 3)
  }
  copy(other: Pose): this {
    this.t.set(other.t)
    this.r.set(other.r)
    this.s.set(other.s)
    return this
  }
  setRest(rig: AnimRig): this {
    this.t.set(rig.restT)
    this.r.set(rig.restR)
    this.s.set(rig.restS)
    return this
  }
}

const POSITION = 0
const QUATERNION = 1
const SCALE = 2

export class ClipSampler {
  readonly duration: number
  private readonly node: Int32Array
  private readonly kind: Uint8Array
  private readonly interpolants: Interpolant[]
  /** Nodes this clip animates (1) or leaves alone (0). */
  readonly touched: Uint8Array
  /** Pose at time 0 (reference of additive playback), made on first use. */
  private ref: Pose | null = null

  constructor(
    readonly clip: AnimationClip,
    readonly rig: AnimRig,
  ) {
    this.duration = clip.duration
    const node: number[] = []
    const kind: number[] = []
    const interpolants: Interpolant[] = []
    this.touched = new Uint8Array(rig.count)
    for (const track of clip.tracks) {
      const parsed = PropertyBinding.parseTrackName(track.name)
      const i = rig.find(parsed.nodeName)
      if (i < 0) continue
      const k = parsed.propertyName === 'position' ? POSITION : parsed.propertyName === 'quaternion' ? QUATERNION : parsed.propertyName === 'scale' ? SCALE : -1
      if (k < 0 || track.times.length === 0) continue
      node.push(i)
      kind.push(k)
      // Set by setInterpolation (linear, step or smooth); not in the typings.
      interpolants.push((track as unknown as { createInterpolant(): Interpolant }).createInterpolant())
      this.touched[i] = 1
    }
    this.node = Int32Array.from(node)
    this.kind = Uint8Array.from(kind)
    this.interpolants = interpolants
  }

  /** Writes the clip at `time` (seconds, clamped) into `out`; nodes it does not animate get the rest pose. */
  sample(time: number, out: Pose): Pose {
    out.setRest(this.rig)
    const t = time < 0 ? 0 : time > this.duration ? this.duration : time
    const { node, kind, interpolants } = this
    for (let j = 0; j < interpolants.length; j++) {
      const v = interpolants[j]!.evaluate(t)
      const i = node[j]!
      switch (kind[j]) {
        case POSITION:
          out.t[i * 3] = v[0]!
          out.t[i * 3 + 1] = v[1]!
          out.t[i * 3 + 2] = v[2]!
          break
        case QUATERNION:
          out.r[i * 4] = v[0]!
          out.r[i * 4 + 1] = v[1]!
          out.r[i * 4 + 2] = v[2]!
          out.r[i * 4 + 3] = v[3]!
          break
        default:
          out.s[i * 3] = v[0]!
          out.s[i * 3 + 1] = v[1]!
          out.s[i * 3 + 2] = v[2]!
      }
    }
    return out
  }

  /** The first frame (what additive playback subtracts). */
  reference(): Pose {
    if (!this.ref) {
      this.ref = new Pose(this.rig.count)
      this.sample(0, this.ref)
    }
    return this.ref
  }
}

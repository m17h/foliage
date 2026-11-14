/**
 * The animation stack of one model copy: layers of clips blended into one
 * pose per frame, written onto the bones. It replaces the single-clip
 * AnimationMixer of a ModelView once game code (or the character animator)
 * asks for more than one clip at a time.
 *
 *   base layer        what `play()` uses; the whole body
 *   other layers      on top, in creation order: `override` (replaces the
 *                     pose under the layer's mask by its weight: an attack on
 *                     the upper body) or `additive` (adds the clip's change
 *                     from its first frame: breathing, a flinch, aim offsets)
 *
 * Each layer plays one motion at a time: a clip, or a weighted blend of
 * clips (optionally synchronized: the clips share one cycle, aligned on the
 * left foot's plant, so blending walk and run never crosses the feet).
 * Changing motion crossfades over `fade` seconds along a curve. A one-shot
 * either holds its last frame or returns (the base layer to what played
 * before, another layer by fading out).
 *
 * Time comes only from `update(dt)` (game time: pause and time scale
 * apply). Events (footsteps, the hit of an attack, your own) fire from the
 * dominant clip of each layer. Root motion: clips played with `rootMotion`
 * report the horizontal travel of the skeleton's root (`rootDelta`, model
 * space) instead of moving the model away from its entity.
 *
 * Per frame nothing is allocated: poses are flat typed arrays, clips are
 * sampled with three's interpolants, motions come from a pool.
 */
import { PropertyBinding, Vector3, type AnimationClip, type Interpolant, type Object3D } from 'three'
import type { HumanoidMapping } from '@shared/motion'
import { makeInPlace, rootTravel } from '../animation'
import { analyzeClip, type ClipAnalysis } from './analysis'
import { AnimRig, type MaskInput } from './rig'
import { ClipSampler, Pose } from './sampler'

export type FadeCurve = 'linear' | 'smooth' | 'easeIn' | 'easeOut'
export type LayerMode = 'override' | 'additive'

export function ease(curve: FadeCurve, x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x
  switch (curve) {
    case 'linear':
      return t
    case 'easeIn':
      return t * t
    case 'easeOut':
      return 1 - (1 - t) * (1 - t)
    default:
      return t * t * (3 - 2 * t)
  }
}

export interface LayerPlayOptions {
  /** Seconds to blend from what the layer plays. Default 0.2 (0 when it plays nothing yet). */
  fade?: number
  /** Shape of the blend. Default 'smooth'. */
  curve?: FadeCurve
  /** Repeat. Default true. */
  loop?: boolean
  /** Playback speed (negative plays backward). Default 1. */
  speed?: number
  /** Start over even when this clip already plays. Default false. */
  restart?: boolean
  /** Seconds into the clip to start from. Default 0 (the end when playing backward). */
  from?: number
  /** After a one-shot: 'hold' its last frame, or 'return' (base: to what played before; other layers: fade out). Default: 'hold' on the base layer, 'return' elsewhere. */
  then?: 'hold' | 'return'
  /** Seconds to blend back when returning. Default: `fade`. */
  fadeOut?: number
  /**
   * Returning: play to the end, hold the last frame this many seconds, then
   * blend back (the whole clip shows; a press during the hold continues without
   * a dip). Without it the blend back overlaps the clip's last `fadeOut` seconds.
   */
  hold?: number
  /** Report the root's travel (`rootDelta`) instead of keeping the clip in place. Default false. */
  rootMotion?: boolean
  /** Called once when a one-shot reaches its end (not when interrupted). */
  onFinish?: (() => void) | null
}

export interface BlendOptions {
  /** Keep the clips' cycles in step (walk, run...). Default true. */
  sync?: boolean
  fade?: number
  curve?: FadeCurve
  /** Playback speed of the blend. Default 1. */
  speed?: number
  loop?: boolean
  rootMotion?: boolean
}

export interface AnimationEvent {
  /** "footstep", "hit" or a name set with `addEvent`. */
  name: string
  clip: string
  layer: string
  /** For footsteps: which foot. */
  foot: 'left' | 'right' | null
}

export interface StackHost {
  /** A clip of the model by name: in place (horizontal root motion removed) or as authored. */
  clip(name: string, inPlace: boolean): AnimationClip | null
  /** Something is wrong (unknown clip). */
  problem?(message: string): void
  /** Runs callbacks (onFinish, event listeners) so their errors are reported. */
  run?(fn: () => void): void
}

/** One clip on one rig, with its analysis, events and root-motion track. */
interface ClipData {
  name: string
  duration: number
  sampler: ClipSampler
  clip: AnimationClip
  events: { name: string; at: number; foot: 'left' | 'right' | null }[]
  /** A walking or running cycle (it steps and travels): sets the pace of synchronized blends. */
  gait: boolean
  root: { node: number; interp: Interpolant; x0: number; z0: number; x1: number; z1: number } | null
}

interface Entry {
  name: string
  data: ClipData | null
  target: number
  norm: number
  time: number
  prev: number
  phase: number
}

class Motion {
  entries: Entry[] = []
  count = 0
  key = ''
  sync = false
  phase = 0
  loop = true
  speed = 1
  weight = 0
  fadeFrom = 0
  fade = 0
  fadeT = 0
  curve: FadeCurve = 'smooth'
  then: 'hold' | 'return' = 'hold'
  fadeOut = 0.2
  /** Seconds to hold the last frame before returning (-1: return while it ends). */
  hold = -1
  heldFor = 0
  rootMotion = false
  onFinish: (() => void) | null = null
  finished = false
  returning = false
  /** What to go back to after a one-shot on the base layer. */
  back: { names: string[]; targets: number[]; sync: boolean; loop: boolean; speed: number; rootMotion: boolean; phase: number } | null = null

  entry(i: number): Entry {
    let e = this.entries[i]
    if (!e) {
      e = { name: '', data: null, target: 0, norm: 0, time: 0, prev: 0, phase: 0 }
      this.entries[i] = e
    }
    return e
  }
}

const DEFAULT_FADE = 0.2
const EPS = 1e-4

export class AnimationLayer {
  readonly motions: Motion[] = []
  /** Weight of the whole layer 0..1 (its fade target is `target`). */
  private w: number
  private wFrom: number
  private wTo: number
  private wFade = 0
  private wT = 0
  private wCurve: FadeCurve = 'smooth'
  private maskInput: MaskInput
  private maskArray: Float32Array | null = null
  private legs = 1
  /** @internal The layer's pose this frame, and how much of it is real (0..1). */
  pose: Pose
  sum = 0

  constructor(
    private readonly stack: AnimationStack,
    readonly name: string,
    readonly mode: LayerMode,
    mask: MaskInput,
    weight: number,
  ) {
    this.maskInput = mask
    this.w = this.wFrom = this.wTo = weight
    this.pose = new Pose(stack.rig?.count ?? 0)
  }

  // --- configuration ---------------------------------------------------------------------

  /** Which bones the layer moves: 'full', 'upperBody', 'lowerBody', 'arms', 'leftArm', 'rightArm', 'head', 'spine', bone names, or bone weights. */
  get mask(): MaskInput {
    return this.maskInput
  }
  set mask(value: MaskInput) {
    this.maskInput = value
    this.maskArray = null
  }

  /** How much the legs follow this layer, 0..1 (1 = as the mask says). Lets a full-body action give the legs back while running. */
  get lowerBody(): number {
    return this.legs
  }
  set lowerBody(value: number) {
    const v = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1
    if (v !== this.legs) {
      this.legs = v
      this.maskArray = null
    }
  }

  /** Weight of the layer right now. Setting it jumps; use `fadeTo` to blend. */
  get weight(): number {
    return this.w
  }
  set weight(value: number) {
    this.w = this.wFrom = this.wTo = clamp01(value)
    this.wFade = 0
  }

  /** Blends the layer's weight to `weight` over `seconds`. */
  fadeTo(weight: number, seconds = DEFAULT_FADE, curve: FadeCurve = 'smooth'): void {
    this.wFrom = this.w
    this.wTo = clamp01(weight)
    this.wFade = Math.max(0, seconds)
    this.wT = 0
    this.wCurve = curve
    if (this.wFade === 0) this.w = this.wTo
  }

  /** @internal Per-node weights (mask × lower-body share). */
  maskWeights(): Float32Array | null {
    const rig = this.stack.rig
    if (!rig) return null
    if (!this.maskArray || this.maskArray.length !== rig.count) {
      const base = rig.mask(this.maskInput)
      const out = new Float32Array(base)
      if (this.legs < 1) for (let i = 0; i < out.length; i++) out[i] = out[i]! * (1 - rig.legs[i]! * (1 - this.legs))
      this.maskArray = out
    }
    return this.maskArray
  }

  // --- playing -------------------------------------------------------------------------------

  private get current(): Motion | null {
    return this.motions[this.motions.length - 1] ?? null
  }

  /** Plays one clip, crossfading from what the layer plays. Repeating the playing clip does nothing (safe every frame) unless `restart`. False when the model has no such clip. */
  play(clip: string, options: LayerPlayOptions = {}): boolean {
    const rootMotion = options.rootMotion ?? false
    const data = this.stack.clipData(clip, rootMotion)
    if (this.stack.bound && !data) return false
    const loop = options.loop ?? true
    const speed = Number.isFinite(options.speed) ? options.speed! : 1
    const cur = this.current
    if (!options.restart && cur && !cur.returning && cur.count === 1 && cur.entries[0]!.name === clip && cur.loop === loop && cur.rootMotion === rootMotion && !(cur.finished && !loop)) {
      cur.speed = speed
      if (options.onFinish !== undefined) cur.onFinish = options.onFinish
      if (!this.isBase && this.wTo < 1) this.fadeTo(1, options.fade ?? DEFAULT_FADE, options.curve)
      return true
    }
    const m = this.push(options.fade, options.curve)
    const e = m.entry(0)
    m.count = 1
    e.name = clip
    e.data = data
    e.target = e.norm = 1
    const duration = data?.duration ?? 0
    e.time = e.prev = options.from !== undefined && Number.isFinite(options.from) ? Math.min(Math.max(0, options.from), duration) : speed < 0 ? duration : 0
    e.phase = 0
    m.key = clip
    m.sync = false
    m.loop = loop
    m.speed = speed
    m.rootMotion = rootMotion
    m.then = options.then ?? (this.isBase ? 'hold' : 'return')
    m.fadeOut = Math.max(0, options.fadeOut ?? options.fade ?? DEFAULT_FADE)
    m.hold = options.hold !== undefined && Number.isFinite(options.hold) ? Math.max(0, options.hold) : -1
    m.heldFor = 0
    m.onFinish = options.onFinish ?? null
    if (!this.isBase) this.fadeTo(1, options.fade ?? DEFAULT_FADE, options.curve)
    return true
  }

  /**
   * Plays a weighted mix of clips (`{ Walk: 0.7, Run: 0.3 }`). Calling it
   * again with the same clips changes the weights without a new crossfade
   * (call it every frame). Weights are normalized.
   */
  blend(weights: Readonly<Record<string, number>>, options: BlendOptions = {}): boolean {
    const names = BLEND_NAMES
    const targets = BLEND_WEIGHTS
    names.length = 0
    targets.length = 0
    for (const name in weights) {
      names.push(name)
      targets.push(weights[name]!)
    }
    return this.blendClips(names, targets, options)
  }

  /** `blend` without an object: clip names and their weights in two arrays (reuse them every frame). */
  blendClips(names: readonly string[], weights: ArrayLike<number>, options: BlendOptions = {}): boolean {
    const n = names.length
    if (n === 0) return false
    const sync = options.sync ?? true
    const rootMotion = options.rootMotion ?? false
    const loop = options.loop ?? true
    const cur = this.current
    let same = !!cur && !cur.returning && cur.count === n && cur.sync === sync && cur.loop === loop && cur.rootMotion === rootMotion
    if (same) for (let i = 0; i < n; i++) if (cur!.entries[i]!.name !== names[i]) same = false
    const m = same ? cur! : this.push(options.fade, options.curve)
    if (!same) {
      m.count = n
      m.sync = sync
      m.loop = loop
      m.rootMotion = rootMotion
      m.then = 'hold'
      m.onFinish = null
      // Continue the cycle of the blend this replaces (no foot jump when one more clip joins).
      m.phase = cur && cur.sync ? cur.phase : 0
      let key = ''
      for (let i = 0; i < n; i++) {
        const e = m.entry(i)
        e.name = names[i]!
        e.data = this.stack.clipData(e.name, rootMotion)
        e.time = e.prev = 0
        e.phase = sync ? (this.stack.analysisOf(e.data)?.phase ?? 0) : 0
        key += (i ? '+' : '') + e.name
      }
      m.key = key
      if (!this.isBase) this.fadeTo(1, options.fade ?? DEFAULT_FADE, options.curve)
    }
    m.speed = Number.isFinite(options.speed) ? options.speed! : 1
    let total = 0
    for (let i = 0; i < n; i++) {
      const w = Math.max(0, Number.isFinite(weights[i]!) ? weights[i]! : 0)
      m.entries[i]!.target = w
      total += w
    }
    for (let i = 0; i < n; i++) m.entries[i]!.norm = total > 0 ? m.entries[i]!.target / total : 1 / n
    return true
  }

  /** Stops the layer: the base layer holds its pose; others fade out. */
  stop(fade = DEFAULT_FADE): void {
    if (this.isBase) {
      const cur = this.current
      if (cur) cur.speed = 0
      return
    }
    this.fadeTo(0, fade)
  }

  /** Starts a new motion, fading out the others. */
  private push(fade: number | undefined, curve: FadeCurve | undefined): Motion {
    const prev = this.current
    // Interrupted: its onFinish never runs.
    if (prev && !prev.returning) prev.onFinish = null
    const m = this.stack.takeMotion()
    const empty = !prev || (!this.isBase && this.w <= EPS)
    m.fade = empty ? 0 : Math.max(0, fade ?? DEFAULT_FADE)
    m.fadeT = 0
    m.curve = curve ?? 'smooth'
    m.weight = m.fade > 0 ? 0 : 1
    m.finished = false
    m.returning = false
    m.hold = -1
    m.heldFor = 0
    m.back = null
    if (empty) {
      for (const old of this.motions) this.stack.giveMotion(old)
      this.motions.length = 0
    } else {
      for (const old of this.motions) old.fadeFrom = old.weight
      if (m.fade === 0) {
        for (const old of this.motions) this.stack.giveMotion(old)
        this.motions.length = 0
      }
    }
    // A one-shot on the base layer remembers what to return to.
    if (this.isBase && prev && !prev.returning && (prev.loop || prev.then === 'hold')) {
      m.back = {
        names: prev.entries.slice(0, prev.count).map((e) => e.name),
        targets: prev.entries.slice(0, prev.count).map((e) => e.target),
        sync: prev.sync,
        loop: prev.loop,
        speed: prev.speed,
        rootMotion: prev.rootMotion,
        phase: prev.phase,
      }
    } else if (this.isBase && prev?.back) m.back = prev.back
    this.motions.push(m)
    return m
  }

  private get isBase(): boolean {
    return this === this.stack.base
  }

  // --- state --------------------------------------------------------------------------------

  /** The clip with the most weight ('' when the layer plays nothing). */
  get clip(): string {
    const e = this.dominant()
    return e ? e.name : ''
  }

  /** Seconds into the dominant clip. */
  get time(): number {
    return this.dominant()?.time ?? 0
  }
  set time(seconds: number) {
    const m = this.current
    if (!m) return
    for (let i = 0; i < m.count; i++) {
      const e = m.entries[i]!
      const d = e.data?.duration ?? 0
      const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
      e.time = e.prev = m.loop && d > 0 ? t % d : Math.min(t, d)
    }
    if (m.sync) m.phase = 0
    m.finished = false
  }

  get duration(): number {
    return this.dominant()?.data?.duration ?? 0
  }

  /** Playback speed of the current motion. */
  get speed(): number {
    return this.current?.speed ?? 1
  }
  set speed(value: number) {
    const m = this.current
    if (m) m.speed = Number.isFinite(value) ? value : 1
  }

  /** The current one-shot reached its end. */
  get finished(): boolean {
    return this.current?.finished ?? false
  }

  /** Something plays with weight on this layer. */
  get active(): boolean {
    return this.motions.length > 0 && (this.isBase || this.w > EPS)
  }

  /** Current weight of each clip of the layer, including clips fading out, times the layer weight. Calls `fn` for each. */
  forEachWeight(fn: (clip: string, weight: number) => void): void {
    const lw = this.isBase ? 1 : this.w
    for (const m of this.motions) for (let i = 0; i < m.count; i++) {
      const w = m.weight * m.entries[i]!.norm * lw
      if (w > 0.005) fn(m.entries[i]!.name, w)
    }
  }

  private dominant(): Entry | null {
    let best: Entry | null = null
    let bw = -1
    for (const m of this.motions) for (let i = 0; i < m.count; i++) {
      const w = m.weight * m.entries[i]!.norm
      if (w > bw) {
        bw = w
        best = m.entries[i]!
      }
    }
    return best
  }

  // --- per frame ----------------------------------------------------------------------------

  /** @internal Re-resolves clips after the model changed. */
  rebind(): void {
    this.maskArray = null
    for (const m of this.motions) for (let i = 0; i < m.count; i++) {
      const e = m.entries[i]!
      e.data = this.stack.clipData(e.name, m.rootMotion)
      if (m.sync) e.phase = this.stack.analysisOf(e.data)?.phase ?? 0
    }
  }

  /** @internal Advances fades and times; fires events; adds root motion. */
  advance(dt: number): void {
    // Layer weight.
    if (this.wFade > 0 && this.wT < this.wFade) {
      this.wT += dt
      this.w = this.wFrom + (this.wTo - this.wFrom) * ease(this.wCurve, this.wT / this.wFade)
    } else this.w = this.wTo
    if (!this.isBase && this.w <= EPS && this.wTo <= EPS && this.motions.length) {
      const last = this.current!
      if (last.onFinish && !last.finished) {
        const fn = last.onFinish
        last.onFinish = null
        this.stack.call(fn)
      }
      for (const m of this.motions) this.stack.giveMotion(m)
      this.motions.length = 0
      return
    }
    const cur = this.current
    if (!cur) return
    // Crossfade.
    if (cur.fade > 0 && cur.fadeT < cur.fade) {
      cur.fadeT += dt
      const p = ease(cur.curve, cur.fadeT / cur.fade)
      cur.weight = p
      for (let i = 0; i < this.motions.length - 1; i++) this.motions[i]!.weight = this.motions[i]!.fadeFrom * (1 - p)
      if (p >= 1) this.dropOld()
    } else {
      cur.weight = 1
      if (this.motions.length > 1) this.dropOld()
    }
    // Times (motions fading out keep moving).
    let dominant: Entry | null = null
    let bw = 0
    for (const m of this.motions) {
      this.advanceMotion(m, dt)
      for (let i = 0; i < m.count; i++) {
        const w = m.weight * m.entries[i]!.norm
        if (w > bw) {
          bw = w
          dominant = m.entries[i]!
        }
      }
    }
    const lw = this.isBase ? 1 : this.w
    if (dominant && dominant.data && lw > 0.3) this.stack.fireEvents(dominant, this.name, cur.loop || cur.sync)
    for (const m of this.motions) if (m.rootMotion) this.stack.addRootMotion(m, lw * (this.isBase ? 1 : this.legs))
    // One-shots: hold, return or report the end.
    if (!cur.loop && !cur.returning) {
      const e = cur.entries[0]
      const d = e?.data?.duration ?? 0
      const forward = cur.speed >= 0
      const left = forward ? d - (e?.time ?? 0) : (e?.time ?? 0)
      let back = false
      if (cur.then === 'return' && e?.data) {
        if (cur.hold >= 0) {
          if (cur.finished) cur.heldFor += dt
          back = cur.finished && cur.heldFor >= cur.hold
        } else back = left <= cur.fadeOut * Math.abs(cur.speed || 1) + 1e-6
      }
      if (back) {
        cur.returning = true
        if (this.isBase) this.returnTo(cur)
        else this.fadeTo(0, cur.fadeOut)
      }
    }
  }

  private returnTo(m: Motion): void {
    const back = m.back
    if (!back) return
    const next = this.push(m.fadeOut, m.curve)
    next.count = back.names.length
    next.sync = back.sync
    next.loop = back.loop
    next.speed = back.speed
    next.rootMotion = back.rootMotion
    next.then = 'hold'
    next.phase = back.phase
    next.back = null
    let key = ''
    for (let i = 0; i < next.count; i++) {
      const e = next.entry(i)
      e.name = back.names[i]!
      e.data = this.stack.clipData(e.name, back.rootMotion)
      e.target = back.targets[i]!
      e.time = e.prev = 0
      e.phase = back.sync ? (this.stack.analysisOf(e.data)?.phase ?? 0) : 0
      key += (i ? '+' : '') + e.name
    }
    let total = 0
    for (let i = 0; i < next.count; i++) total += next.entries[i]!.target
    for (let i = 0; i < next.count; i++) next.entries[i]!.norm = total > 0 ? next.entries[i]!.target / total : 1 / next.count
    next.key = key
  }

  private dropOld(): void {
    const keep = this.motions[this.motions.length - 1]!
    for (let i = 0; i < this.motions.length - 1; i++) {
      const old = this.motions[i]!
      // A one-shot that handed back on its own has finished, even if its last frames faded away.
      if (old.returning && old.onFinish) {
        const fn = old.onFinish
        old.onFinish = null
        this.stack.call(fn)
      }
      this.stack.giveMotion(old)
    }
    this.motions.length = 0
    this.motions.push(keep)
  }

  private advanceMotion(m: Motion, dt: number): void {
    const step = dt * m.speed
    if (m.sync && m.count > 0) {
      // One shared cycle: its rate is the weighted mean of the clips' rates.
      // Gaits (clips with steps) set the pace; a standing clip only counts when nothing else has weight.
      let rate = 0
      let gaitWeight = 0
      for (let i = 0; i < m.count; i++) {
        const e = m.entries[i]!
        const d = e.data?.duration ?? 0
        if (d > 0 && e.data!.gait && e.norm > 0) {
          rate += e.norm / d
          gaitWeight += e.norm
        }
      }
      if (gaitWeight > EPS) rate /= gaitWeight
      else
        for (let i = 0; i < m.count; i++) {
          const d = m.entries[i]!.data?.duration ?? 0
          if (d > 0) rate += m.entries[i]!.norm / d
        }
      m.phase += step * rate
      m.phase -= Math.floor(m.phase)
      for (let i = 0; i < m.count; i++) {
        const e = m.entries[i]!
        const d = e.data?.duration ?? 0
        e.prev = e.time
        let p = m.phase + e.phase
        p -= Math.floor(p)
        e.time = p * d
      }
      return
    }
    for (let i = 0; i < m.count; i++) {
      const e = m.entries[i]!
      const d = e.data?.duration ?? 0
      e.prev = e.time
      if (d <= 0) continue
      let t = e.time + step
      if (m.loop) {
        t -= Math.floor(t / d) * d
      } else if (t >= d || t <= 0) {
        t = t >= d ? d : 0
        if (!m.finished && step !== 0 && i === 0) {
          m.finished = true
          if (m.onFinish) {
            const fn = m.onFinish
            m.onFinish = null
            this.stack.call(fn)
          }
        }
      }
      e.time = t
    }
  }

  /** @internal Weighted pose of the layer into `this.pose` (normalized), `sum` = how much is real. */
  evaluate(scratch: Pose): void {
    const pose = this.pose
    const rig = this.stack.rig!
    const n = rig.count
    const t = pose.t
    const r = pose.r
    const s = pose.s
    t.fill(0)
    r.fill(0)
    s.fill(0)
    let sum = 0
    const additive = this.mode === 'additive'
    for (const m of this.motions) {
      if (m.weight <= EPS) continue
      for (let k = 0; k < m.count; k++) {
        const e = m.entries[k]!
        const w = m.weight * e.norm
        if (w <= EPS || !e.data) continue
        e.data.sampler.sample(e.time, scratch)
        sum += w
        const st = scratch.t
        const sr = scratch.r
        const ss = scratch.s
        if (additive) {
          // Change from the clip's first frame.
          const ref = e.data.sampler.reference()
          const rt = ref.t
          const rr = ref.r
          for (let i = 0; i < n; i++) {
            const i3 = i * 3
            const i4 = i * 4
            t[i3] = t[i3]! + (st[i3]! - rt[i3]!) * w
            t[i3 + 1] = t[i3 + 1]! + (st[i3 + 1]! - rt[i3 + 1]!) * w
            t[i3 + 2] = t[i3 + 2]! + (st[i3 + 2]! - rt[i3 + 2]!) * w
            // dq = conj(ref) * sample
            const ax = -rr[i4]!
            const ay = -rr[i4 + 1]!
            const az = -rr[i4 + 2]!
            const aw = rr[i4 + 3]!
            const bx = sr[i4]!
            const by = sr[i4 + 1]!
            const bz = sr[i4 + 2]!
            const bw = sr[i4 + 3]!
            let qx = ax * bw + aw * bx + ay * bz - az * by
            let qy = ay * bw + aw * by + az * bx - ax * bz
            let qz = az * bw + aw * bz + ax * by - ay * bx
            let qw = aw * bw - ax * bx - ay * by - az * bz
            if (qw < 0) {
              qx = -qx
              qy = -qy
              qz = -qz
              qw = -qw
            }
            r[i4] = r[i4]! + qx * w
            r[i4 + 1] = r[i4 + 1]! + qy * w
            r[i4 + 2] = r[i4 + 2]! + qz * w
            r[i4 + 3] = r[i4 + 3]! + qw * w
          }
          continue
        }
        for (let i = 0; i < n * 3; i++) {
          t[i] = t[i]! + st[i]! * w
          s[i] = s[i]! + ss[i]! * w
        }
        for (let i = 0; i < n; i++) {
          const i4 = i * 4
          // Same hemisphere as what is accumulated (or the first sample).
          const dot = r[i4]! * sr[i4]! + r[i4 + 1]! * sr[i4 + 1]! + r[i4 + 2]! * sr[i4 + 2]! + r[i4 + 3]! * sr[i4 + 3]!
          const sw = dot < 0 ? -w : w
          r[i4] = r[i4]! + sr[i4]! * sw
          r[i4 + 1] = r[i4 + 1]! + sr[i4 + 1]! * sw
          r[i4 + 2] = r[i4 + 2]! + sr[i4 + 2]! * sw
          r[i4 + 3] = r[i4 + 3]! + sr[i4 + 3]! * sw
        }
      }
    }
    this.sum = Math.min(1, sum)
    if (sum <= EPS) return
    const inv = 1 / sum
    for (let i = 0; i < n * 3; i++) {
      t[i] = t[i]! * inv
      s[i] = s[i]! * inv
    }
    for (let i = 0; i < n; i++) normalizeQuat(r, i * 4)
  }
}

const BLEND_NAMES: string[] = []
const BLEND_WEIGHTS: number[] = []

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
}

function normalizeQuat(r: Float32Array, i: number): void {
  const l = Math.hypot(r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!)
  if (l < 1e-8) {
    r[i] = 0
    r[i + 1] = 0
    r[i + 2] = 0
    r[i + 3] = 1
    return
  }
  r[i] = r[i]! / l
  r[i + 1] = r[i + 1]! / l
  r[i + 2] = r[i + 2]! / l
  r[i + 3] = r[i + 3]! / l
}

const _event: AnimationEvent = { name: '', clip: '', layer: '', foot: null }

export class AnimationStack {
  rig: AnimRig | null = null
  private root: Object3D | null = null
  readonly base: AnimationLayer
  readonly layers: AnimationLayer[] = []
  /** Horizontal travel of the skeleton root this frame from root-motion clips (model space, file units). */
  readonly rootDelta = new Vector3()
  private readonly clips = new Map<string, ClipData | null>()
  private readonly userEvents = new Map<string, { name: string; at: number }[]>()
  private readonly listeners = new Map<string, ((event: AnimationEvent) => void)[]>()
  private readonly pool: Motion[] = []
  private final: Pose | null = null
  private scratch: Pose | null = null
  private touched: Uint8Array | null = null
  private readonly reported = new Set<string>()

  constructor(private readonly host: StackHost) {
    this.base = new AnimationLayer(this, 'base', 'override', 'full', 1)
    this.layers.push(this.base)
  }

  /** A model copy is attached (or detached with null): clips are found again by name. */
  bind(root: Object3D | null, mapping?: HumanoidMapping | null): void {
    this.root = root
    this.clips.clear()
    this.rig = root ? new AnimRig(root, mapping) : null
    const n = this.rig?.count ?? 0
    this.final = root ? new Pose(n) : null
    this.scratch = root ? new Pose(n) : null
    this.touched = root ? new Uint8Array(n) : null
    for (const layer of this.layers) {
      layer.pose = new Pose(n)
      layer.rebind()
    }
  }

  get bound(): boolean {
    return this.rig !== null
  }

  /** A layer by name, created on first use on top of the others (options apply when it is created). */
  layer(name: string, options: { mask?: MaskInput; mode?: LayerMode; weight?: number } = {}): AnimationLayer {
    if (name === 'base') return this.base
    let layer = this.layers.find((l) => l.name === name)
    if (!layer) {
      layer = new AnimationLayer(this, name, options.mode ?? 'override', options.mask ?? 'full', options.weight ?? 0)
      this.layers.push(layer)
    }
    return layer
  }

  /** Calls `fn` for each event of this name ("footstep", "hit", your own; "*" for all). Returns a function that stops it. */
  on(name: string, fn: (event: AnimationEvent) => void): () => void {
    const list = this.listeners.get(name) ?? []
    list.push(fn)
    this.listeners.set(name, list)
    return () => {
      const i = list.indexOf(fn)
      if (i >= 0) list.splice(i, 1)
    }
  }

  /** Adds an event to a clip at `at` seconds (e.g. the frame a sword connects). */
  addEvent(clip: string, name: string, at: number): void {
    const list = this.userEvents.get(clip) ?? []
    if (!list.some((e) => e.name === name && Math.abs(e.at - at) < 1e-4)) list.push({ name, at })
    this.userEvents.set(clip, list)
    for (const key of [clip, `${clip}|rm`]) {
      const data = this.clips.get(key)
      if (data && !data.events.some((e) => e.name === name && Math.abs(e.at - at) < 1e-4)) {
        data.events.push({ name, at, foot: null })
        data.events.sort((a, b) => a.at - b.at)
      }
    }
  }

  /** How a clip moves (speed, footsteps, jumps, strike), or null when unknown. */
  analysis(clip: string): ClipAnalysis | null {
    return this.analysisOf(this.clipData(clip, false))
  }

  /** @internal */
  analysisOf(data: ClipData | null): ClipAnalysis | null {
    if (!data || !this.rig || !this.root) return null
    return analysisFor(data.clip, this.rig, this.root)
  }

  /** @internal The clip on this rig (cached), or null. */
  clipData(name: string, rootMotion: boolean): ClipData | null {
    const key = rootMotion ? `${name}|rm` : name
    if (this.clips.has(key)) return this.clips.get(key)!
    if (!this.rig || !this.root) return null
    const raw = this.host.clip(name, false)
    let data: ClipData | null = null
    if (raw) {
      let clip = this.host.clip(name, true) ?? raw
      let root: ClipData['root'] = null
      if (rootMotion) {
        // The bone that travels: the skeleton's top bone, else the hips.
        const tops: string[] = []
        for (let i = 0; i < this.rig.count; i++) if (this.rig.parent[i]! < 0) tops.push(this.rig.names[i]!)
        const pelvis = this.rig.slot.get('pelvis')
        let mover = tops.find((t) => rootTravel(raw, [t]) > 1e-3) ?? null
        if (!mover && pelvis !== undefined && rootTravel(raw, [this.rig.names[pelvis]!]) > 1e-3) {
          mover = this.rig.names[pelvis]!
          clip = makeInPlace(raw, [mover])
        }
        const track = mover
          ? raw.tracks.find((t) => {
              const parsed = PropertyBinding.parseTrackName(t.name)
              return parsed.nodeName === mover && parsed.propertyName === 'position'
            })
          : undefined
        if (mover && track) {
          const interp = (track as unknown as { createInterpolant(): Interpolant }).createInterpolant()
          const v = track.values
          root = { node: this.rig.find(mover), interp, x0: v[0]!, z0: v[2]!, x1: v[v.length - 3]!, z1: v[v.length - 1]! }
        }
      }
      const sampler = new ClipSampler(clip, this.rig)
      const touched = this.touched!
      for (let i = 0; i < touched.length; i++) if (sampler.touched[i]) touched[i] = 1
      const analysis = analysisFor(this.host.clip(name, true) ?? raw, this.rig, this.root)
      data = { name, duration: clip.duration, sampler, clip, events: [], root, gait: !!analysis && analysis.speed > 0 && analysis.footsteps.length >= 2 }
      for (const f of analysis?.footsteps ?? []) data.events.push({ name: 'footstep', at: f.at, foot: f.foot })
      if (analysis?.strike != null && isAttackName(name)) data.events.push({ name: 'hit', at: analysis.strike, foot: null })
      for (const e of this.userEvents.get(name) ?? []) {
        // A clip's own "hit" replaces the estimated one.
        if (e.name === 'hit') data.events = data.events.filter((x) => x.name !== 'hit')
        data.events.push({ name: e.name, at: e.at, foot: null })
      }
      data.events.sort((a, b) => a.at - b.at)
    } else this.problem(`no animation "${name}"`)
    this.clips.set(key, data)
    return data
  }

  /** @internal */
  takeMotion(): Motion {
    return this.pool.pop() ?? new Motion()
  }

  /** @internal */
  giveMotion(m: Motion): void {
    m.onFinish = null
    m.back = null
    for (const e of m.entries) e.data = null
    if (this.pool.length < 32) this.pool.push(m)
  }

  /** @internal */
  call(fn: () => void): void {
    if (this.host.run) this.host.run(fn)
    else fn()
  }

  private problem(message: string): void {
    if (this.reported.has(message)) return
    this.reported.add(message)
    this.host.problem?.(message)
  }

  /** @internal Fires the events an entry crossed this frame. */
  fireEvents(e: Entry, layer: string, wraps: boolean): void {
    const data = e.data!
    if (data.events.length === 0 || (this.listeners.size === 0)) return
    const a = e.prev
    const b = e.time
    if (a === b) return
    const d = data.duration
    const forward = wraps ? (b - a + d) % d < d / 2 : b > a
    for (const ev of data.events) {
      let crossed: boolean
      if (forward) crossed = b >= a ? ev.at > a && ev.at <= b : ev.at > a || ev.at <= b
      else crossed = b <= a ? ev.at < a && ev.at >= b : ev.at < a || ev.at >= b
      if (!crossed) continue
      this.emit(ev.name, data.name, layer, ev.foot)
    }
  }

  /** Fires an event to the listeners (the character animator's "jump" and "land"). */
  emit(name: string, clip: string, layer: string, foot: 'left' | 'right' | null = null): void {
    const specific = this.listeners.get(name)
    const all = this.listeners.get('*')
    if (!specific?.length && !all?.length) return
    _event.name = name
    _event.clip = clip
    _event.layer = layer
    _event.foot = foot
    if (specific) for (let i = 0; i < specific.length; i++) this.callEvent(specific[i]!)
    if (all) for (let i = 0; i < all.length; i++) this.callEvent(all[i]!)
  }

  private callEvent(fn: (event: AnimationEvent) => void): void {
    if (this.host.run) this.host.run(() => fn(_event))
    else fn(_event)
  }

  /** @internal Adds the root travel of a root-motion motion this frame. */
  addRootMotion(m: Motion, layerWeight: number): void {
    for (let i = 0; i < m.count; i++) {
      const e = m.entries[i]!
      const root = e.data?.root
      if (!root) continue
      const w = m.weight * e.norm * layerWeight
      if (w <= EPS) continue
      const d = e.data!.duration
      const v1 = root.interp.evaluate(e.time)
      const x1 = v1[0]!
      const z1 = v1[2]!
      const v0 = root.interp.evaluate(e.prev)
      let dx = x1 - v0[0]!
      let dz = z1 - v0[2]!
      // Wrapped past the end of a loop: add one cycle's travel.
      if (m.loop && d > 0) {
        if (m.speed > 0 && e.time < e.prev) {
          dx += root.x1 - root.x0
          dz += root.z1 - root.z0
        } else if (m.speed < 0 && e.time > e.prev) {
          dx -= root.x1 - root.x0
          dz -= root.z1 - root.z0
        }
      }
      this.rootDelta.x += dx * w
      this.rootDelta.z += dz * w
    }
  }

  /** Advances every layer by `dt` seconds and writes the blended pose onto the bones. False when nothing is bound or playing. */
  update(dt: number): boolean {
    this.rootDelta.set(0, 0, 0)
    const rig = this.rig
    if (!rig || !this.final || !this.scratch) return false
    const step = dt > 0 && Number.isFinite(dt) ? dt : 0
    let any = false
    for (const layer of this.layers) {
      layer.advance(step)
      if (layer.active) any = true
    }
    if (!any) return false
    this.evaluate()
    this.write()
    return true
  }

  /** Blends the layers into the final pose (without advancing time). */
  evaluate(): Pose | null {
    const rig = this.rig
    const final = this.final
    const scratch = this.scratch
    if (!rig || !final || !scratch) return null
    const n = rig.count
    final.setRest(rig)
    const ft = final.t
    const fr = final.r
    const fs = final.s
    for (const layer of this.layers) {
      if (!layer.active) continue
      layer.evaluate(scratch)
      const lw = (layer === this.base ? 1 : layer.weight) * layer.sum
      if (lw <= EPS) continue
      const mask = layer === this.base ? null : layer.maskWeights()
      const lt = layer.pose.t
      const lr = layer.pose.r
      const ls = layer.pose.s
      if (layer.mode === 'additive') {
        for (let i = 0; i < n; i++) {
          const w = lw * (mask ? mask[i]! : 1)
          if (w <= EPS) continue
          const i3 = i * 3
          const i4 = i * 4
          ft[i3] = ft[i3]! + lt[i3]! * w
          ft[i3 + 1] = ft[i3 + 1]! + lt[i3 + 1]! * w
          ft[i3 + 2] = ft[i3 + 2]! + lt[i3 + 2]! * w
          // q = q * nlerp(identity, dq, w)
          let dx = lr[i4]! * w
          let dy = lr[i4 + 1]! * w
          let dz = lr[i4 + 2]! * w
          let dw = 1 - w + lr[i4 + 3]! * w
          const l = Math.hypot(dx, dy, dz, dw) || 1
          dx /= l
          dy /= l
          dz /= l
          dw /= l
          const ax = fr[i4]!
          const ay = fr[i4 + 1]!
          const az = fr[i4 + 2]!
          const aw = fr[i4 + 3]!
          fr[i4] = ax * dw + aw * dx + ay * dz - az * dy
          fr[i4 + 1] = ay * dw + aw * dy + az * dx - ax * dz
          fr[i4 + 2] = az * dw + aw * dz + ax * dy - ay * dx
          fr[i4 + 3] = aw * dw - ax * dx - ay * dy - az * dz
        }
        continue
      }
      if (layer === this.base && lw >= 1 - EPS) {
        final.copy(layer.pose)
        continue
      }
      for (let i = 0; i < n; i++) {
        const w = lw * (mask ? mask[i]! : 1)
        if (w <= EPS) continue
        const i3 = i * 3
        const i4 = i * 4
        const k = 1 - w
        ft[i3] = ft[i3]! * k + lt[i3]! * w
        ft[i3 + 1] = ft[i3 + 1]! * k + lt[i3 + 1]! * w
        ft[i3 + 2] = ft[i3 + 2]! * k + lt[i3 + 2]! * w
        fs[i3] = fs[i3]! * k + ls[i3]! * w
        fs[i3 + 1] = fs[i3 + 1]! * k + ls[i3 + 1]! * w
        fs[i3 + 2] = fs[i3 + 2]! * k + ls[i3 + 2]! * w
        const dot = fr[i4]! * lr[i4]! + fr[i4 + 1]! * lr[i4 + 1]! + fr[i4 + 2]! * lr[i4 + 2]! + fr[i4 + 3]! * lr[i4 + 3]!
        const sw = dot < 0 ? -w : w
        fr[i4] = fr[i4]! * k + lr[i4]! * sw
        fr[i4 + 1] = fr[i4 + 1]! * k + lr[i4 + 1]! * sw
        fr[i4 + 2] = fr[i4 + 2]! * k + lr[i4 + 2]! * sw
        fr[i4 + 3] = fr[i4 + 3]! * k + lr[i4 + 3]! * sw
        normalizeQuat(fr, i4)
      }
    }
    return final
  }

  private write(): void {
    const rig = this.rig!
    const final = this.final!
    const touched = this.touched!
    const { t, r, s } = final
    for (let i = 0; i < rig.count; i++) {
      if (!touched[i]) continue
      const node = rig.nodes[i]!
      node.position.set(t[i * 3]!, t[i * 3 + 1]!, t[i * 3 + 2]!)
      node.quaternion.set(r[i * 4]!, r[i * 4 + 1]!, r[i * 4 + 2]!, r[i * 4 + 3]!)
      node.scale.set(s[i * 3]!, s[i * 3 + 1]!, s[i * 3 + 2]!)
    }
  }

  /** Puts every driven bone back in its rest pose and forgets every motion. */
  reset(): void {
    for (const layer of this.layers) {
      for (const m of layer.motions) this.giveMotion(m)
      layer.motions.length = 0
      if (layer !== this.base) layer.weight = 0
    }
    const rig = this.rig
    if (rig && this.touched) {
      for (let i = 0; i < rig.count; i++) {
        if (!this.touched[i]) continue
        const node = rig.nodes[i]!
        node.position.fromArray(rig.restT, i * 3)
        node.quaternion.fromArray(rig.restR, i * 4)
        node.scale.fromArray(rig.restS, i * 3)
      }
    }
    this.rootDelta.set(0, 0, 0)
  }
}

const ATTACK_WORDS = /attack|sword|punch|jab|cross|hook|slash|swing|stab|strike|combo|melee|kick|scratch|throw|shoot|spell|cast|axe|spear/i
function isAttackName(name: string): boolean {
  return ATTACK_WORDS.test(name)
}

/** Analyses are per clip and skeleton layout (shared by every copy of a model). */
const analyses = new WeakMap<AnimationClip, ClipAnalysis>()
function analysisFor(clip: AnimationClip, rig: AnimRig, root: Object3D): ClipAnalysis | null {
  let a = analyses.get(clip)
  if (!a) {
    a = analyzeClip(clip, rig, root)
    analyses.set(clip, a)
  }
  return a
}

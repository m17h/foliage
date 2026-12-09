/**
 * The particle simulation of one playing effect: emitters spawn particles
 * from their shapes, forces move them, the ground stops or bounces them,
 * sub-emitters fire on death / collision / birth, and ribbons record where
 * particles went. Runs on the CPU over flat typed arrays (one pool per
 * emitter, swap-remove on death, no allocation per frame) and has no
 * three.js or DOM dependency: the same code runs in the game, the editor,
 * contact sheets and unit tests, and a seed makes it repeat exactly.
 *
 * Why the CPU: effects need things that are awkward on the GPU without
 * compute shaders (sub-emitters, ground collision against the terrain,
 * ribbons, per-particle events), and the measured cost is small: see
 * the benchmark in sim.test.ts (about 80 ns per particle per step on the
 * development machine with every force and ground collision on: 20,000
 * particles in 1.6 ms; 50 typical effects are a few thousand). Weather, which needs
 * many more particles everywhere, is drawn procedurally on the GPU instead
 * (./weather.ts).
 */
import { curveTable, gradientStops, gradientTable, LUT_SIZE, lut, makeRecolor, rangeOf, recolorGradient, seededRandom } from '@shared/effects/curves'
import type { EffectDoc, Emitter } from '@shared/effects/format'
import type { PlaneGround } from './plane'
import type { PictureSource } from './source'

/** Ground height under a world point, or null when there is none (falls forever). */
export type GroundFn = (x: number, z: number) => number | null

export interface SimOptions {
  /** Multiplies every rate and burst. */
  amount?: number
  /** Multiplies sizes, shapes, speeds and forces (a bigger fire). */
  size?: number
  /** Recolors the effect around this color. */
  color?: string
  /** Overrides the effect's looping. */
  loop?: boolean
  seed?: number
  /** Pixel art: gradients keep at most this many colors (0 smooth). */
  colorSteps?: number
  /** The object's own picture, for parts that come from it (`shape: "picture"`). Without it they come from a small ball. */
  source?: PictureSource | null
}

export interface SimFrame {
  /** Object (emitter) world matrix, column-major (three's Matrix4.elements). */
  matrix: ArrayLike<number>
  /** Scene wind, world m/s (x, z). */
  windX: number
  windZ: number
  ground: GroundFn | null
  /** 2D side view: what is solid in the picture's plane (tiles, fixed objects); used instead of `ground`. */
  plane?: PlaneGround | null
  /** 2D top-down: particles that hit the ground land back on the line they started on (a fake height). */
  height?: boolean
  /** Where beams go (world point); null or omitted: each beam's own `to`. */
  target?: ArrayLike<number> | null
}

interface SubLink {
  target: number
  on: 0 | 1 | 2
  countMin: number
  countMax: number
  chance: number
  inherit: number
}

const EVENT_INDEX = { death: 0, collide: 1, birth: 2 } as const

/** Share of particles spawned at the scene's Quality (the host sets it: Low 0.5, Medium 0.75, High 1). */
export const effectBudget = { scale: 1 }

/** What happened since the host last looked (`EffectSim.impacts`): the effect started playing, a burst fired. */
export const IMPACT_START = 1
export const IMPACT_BURST = 2

/** Floats per particle in the pool. */
const P_X = 0, P_Y = 1, P_Z = 2, P_VX = 3, P_VY = 4, P_VZ = 5, P_LIVED = 6, P_LIFE = 7, P_SIZE = 8, P_ROT = 9, P_SPIN = 10, P_RAND = 11, P_MIX = 12, P_TRAIL = 13, P_FLOOR = 14, P_COLOR = 15
export const PARTICLE_STRIDE = 16

/** Picture parts without a picture (a 3D model, an empty object) come from a ball, at most this many at once. */
export const PICTURE_FALLBACK_COUNT = 64

/** What a part draws: particles, beams (each "particle" one beam), or the object's trail. */
export const KIND_PARTICLES = 0
export const KIND_BEAM = 1
export const KIND_RIBBON = 2
/** Floats per sample of an object trail: where the object was, the band's other edge, when. */
export const RIBBON_STRIDE = 7
/** Seconds a beam takes to fade once its effect stops (stopped, or a one-shot's cycle ended). */
const BEAM_STOP_FADE = 0.12

/** One emitter's compiled settings and its pool. */
export class EmitterSim {
  readonly name: string
  readonly def: Emitter
  /** KIND_PARTICLES, KIND_BEAM or KIND_RIBBON. */
  readonly kind: number
  /** Beams start where the object is now, so their start is kept in the object's space. */
  readonly local: boolean
  readonly triggered: boolean
  /** Particle data, PARTICLE_STRIDE floats each. */
  readonly data: Float32Array
  count = 0
  readonly capacity: number
  readonly sizeLut: Float32Array
  readonly opacityLut: Float32Array
  readonly colorLut: Float32Array
  readonly mixColor: [number, number, number] | null
  readonly mixAmount: number
  /** Palette colors (linear RGB, 3 per color), one picked per particle. */
  readonly palette: Float32Array | null
  /** Ribbon points per particle (0 without a trail). */
  readonly trailPoints: number
  readonly trail: Float32Array | null
  readonly trailColorLut: Float32Array | null
  readonly trailStep: number
  readonly subs: SubLink[] = []
  /** Object trails: samples (RIBBON_STRIDE numbers each, newest first) and how many there are. */
  readonly ribbon: Float64Array | null
  ribbonCount = 0
  /** Object trails: where the trail's point and edge were last step (x, y, z, ex, ey, ez), and whether known. */
  readonly ribbonPrev = new Float64Array(6)
  ribbonPrevKnown = false
  readonly lifetime: [number, number]
  readonly speed: [number, number]
  readonly startSize: [number, number]
  readonly rotation: [number, number]
  readonly spin: [number, number]
  readonly turbulence: { strength: number; scale: number; speed: number }
  carry = 0
  meterCarry = 0
  /** Picture parts with a break time: cells owed but not yet sent. */
  breakCarry = 0
  /** Particles emitted this frame by bursts (lights that flash). */
  burstFlash = 0
  private readonly dirX: number
  private readonly dirY: number
  private readonly dirZ: number

  constructor(def: Emitter, recolor: ((hex: string) => string) | null, colorSteps: number, triggered: boolean, sizeScale: number) {
    this.def = def
    this.name = def.name
    this.kind = def.beam ? KIND_BEAM : def.ribbon ? KIND_RIBBON : KIND_PARTICLES
    // Pieces of a picture stay where they broke off.
    this.local = (def.space === 'local' && def.shape.type !== 'picture') || this.kind === KIND_BEAM
    this.triggered = triggered
    this.capacity = def.max
    this.data = new Float32Array(this.capacity * PARTICLE_STRIDE)
    this.sizeLut = curveTable(def.sizeOverLife)
    this.opacityLut = curveTable(def.opacity)
    this.colorLut = gradientTable(gradientStops(recolorGradient(def.color, recolor)), colorSteps)
    if (def.palette) {
      const colors = def.palette.map((c) => gradientStops(recolorGradient(c, recolor))[0]!)
      this.palette = new Float32Array(colors.flatMap((c) => [c[1], c[2], c[3]]))
    } else this.palette = null
    if (def.colorVariation) {
      const stops = gradientStops(recolorGradient(def.colorVariation.color, recolor))
      const first = stops[0]!
      this.mixColor = [first[1], first[2], first[3]]
      this.mixAmount = def.colorVariation.amount
    } else {
      this.mixColor = null
      this.mixAmount = 0
    }
    const trail = def.render.trail
    this.trailPoints = trail ? trail.points : 0
    this.trail = trail ? new Float32Array(this.capacity * trail.points * 3) : null
    this.trailColorLut = trail?.color ? gradientTable(gradientStops(recolorGradient(trail.color, recolor)), colorSteps) : null
    this.trailStep = trail ? trail.length / (trail.points - 1) : 0
    this.ribbon = def.ribbon ? new Float64Array(def.ribbon.points * RIBBON_STRIDE) : null
    this.lifetime = rangeOf(def.lifetime)
    const s = sizeScale
    const speed = rangeOf(def.speed)
    this.speed = [speed[0] * s, speed[1] * s]
    const size = rangeOf(def.size)
    this.startSize = [size[0] * s, size[1] * s]
    this.rotation = rangeOf(def.rotation)
    this.spin = rangeOf(def.spin)
    const t = def.forces.turbulence
    this.turbulence = typeof t === 'number' ? { strength: t, scale: 1, speed: 1 } : { strength: t.strength, scale: t.scale, speed: t.speed }
    const d = def.direction
    const len = Math.hypot(d[0], d[1], d[2]) || 1
    this.dirX = d[0] / len
    this.dirY = d[1] / len
    this.dirZ = d[2] / len
  }

  /** Emission direction (unit, local). */
  get direction(): [number, number, number] {
    return [this.dirX, this.dirY, this.dirZ]
  }
}

const DEG = Math.PI / 180

/**
 * A playing effect. `step(dt, frame)` advances it; the arrays of `emitters`
 * hold what to draw. `playing` emitters spawn; `stop()` lets particles live
 * out, `clear()` removes them.
 */
export class EffectSim {
  readonly doc: EffectDoc
  readonly emitters: EmitterSim[]
  readonly loop: boolean
  readonly amount: number
  readonly sizeScale: number
  /** Seconds since play began. */
  time = 0
  /** Seconds into the current cycle. */
  cycleTime = 0
  cycles = 0
  playing = true
  /** Light level 0..1 for effects whose light follows bursts. */
  flash = 0
  /** IMPACT_START | IMPACT_BURST since the host last cleared it: the effect's `impact` plays on these. */
  impacts = 0
  /** How the effect is recolored (the component's color), and the pixel-art color steps: views color beams with them too. */
  readonly recolor: ((hex: string) => string) | null
  readonly colorSteps: number
  /** The object's own picture (parts with `shape: "picture"`). */
  readonly source: PictureSource | null
  /** The next step that plays is the start of a play. */
  private starting = true
  private readonly random: () => number
  private prevX = 0
  private prevY = 0
  private prevZ = 0
  private hasPrev = false
  private velX = 0
  private velY = 0
  private velZ = 0
  /** Inverse of the last world matrix (for converting between local and world emitters). */
  private readonly matrix = new Float64Array(16)
  private readonly firedBursts: Set<number> = new Set()

  constructor(doc: EffectDoc, options: SimOptions = {}) {
    this.doc = doc
    this.loop = options.loop ?? doc.loop
    this.amount = options.amount ?? 1
    this.sizeScale = options.size ?? 1
    this.random = seededRandom(options.seed ?? 1)
    this.source = options.source ?? null
    const recolor = makeRecolor(doc.color, options.color)
    this.recolor = recolor
    this.colorSteps = options.colorSteps ?? 0
    const triggered = new Set(doc.emitters.flatMap((e) => e.subEmitters.map((s) => s.emitter)))
    this.emitters = doc.emitters.map((e) => new EmitterSim(e, recolor, options.colorSteps ?? 0, triggered.has(e.name), this.sizeScale))
    const index = new Map(this.emitters.map((e, i) => [e.name, i]))
    this.emitters.forEach((e) => {
      for (const sub of e.def.subEmitters) {
        const [countMin, countMax] = rangeOf(sub.count)
        e.subs.push({ target: index.get(sub.emitter)!, on: EVENT_INDEX[sub.on], countMin, countMax, chance: sub.chance, inherit: sub.inherit })
      }
    })
  }

  /** Total particles alive. */
  get alive(): number {
    let n = 0
    // An object trail still showing counts as one.
    for (const e of this.emitters) n += e.count + (e.ribbonCount > 1 ? 1 : 0)
    return n
  }

  /** True once a one-shot effect finished and its last particle died. */
  get finished(): boolean {
    return !this.playing && this.alive === 0
  }

  /** Stops spawning; particles alive finish their lives. */
  stop(): void {
    this.playing = false
  }

  /** Starts over (a fresh cycle) and spawns again. */
  restart(): void {
    this.playing = true
    this.starting = true
    this.cycleTime = 0
    this.cycles = 0
    this.firedBursts.clear()
    if (this.source && !this.source.once) this.source.emitted = 0
  }

  clear(): void {
    for (const e of this.emitters) {
      e.count = 0
      e.carry = 0
      e.meterCarry = 0
      e.breakCarry = 0
      e.ribbonCount = 0
    }
  }

  /** Emits `count` particles from every emitter that is not a sub-emitter, now (one-shot bursts from code). */
  burst(count: number, frame: SimFrame): void {
    this.capture(frame)
    for (let i = 0; i < this.emitters.length; i++) {
      const e = this.emitters[i]!
      if (e.triggered || e.kind === KIND_RIBBON) continue
      // One beam per burst is a beam (a burst of 20 beams is a burst of light no one wants).
      this.spawnFromShape(i, e.kind === KIND_BEAM ? Math.min(1, count) : Math.round(count * this.amount), 0, 0)
      e.burstFlash += count
    }
    this.flash = 1
    if (count > 0) this.impacts |= IMPACT_BURST
  }

  /** Runs `seconds` of the effect at once in small steps (prewarm, previews). */
  warm(seconds: number, frame: SimFrame, step = 1 / 30): void {
    let left = seconds
    while (left > 1e-6) {
      const dt = Math.min(step, left)
      this.step(dt, frame)
      left -= dt
    }
  }

  private capture(frame: SimFrame): void {
    const m = frame.matrix
    for (let i = 0; i < 16; i++) this.matrix[i] = m[i]!
    const target = frame.target
    this.hasTarget = !!target
    if (target) {
      this.target[0] = target[0]!
      this.target[1] = target[1]!
      this.target[2] = target[2]!
    }
    this.plane = frame.plane ?? null
    this.heightMode = !!frame.height
  }

  /** The beams' target this step (world), when one is set. */
  private readonly target = new Float64Array(3)
  private hasTarget = false
  private plane: PlaneGround | null = null
  private heightMode = false

  /** Where a beam part's beams end now (world): the target, else its own `to` from the object. */
  beamEnd(index: number, out: Float64Array | number[]): void {
    const e = this.emitters[index]!
    if (this.hasTarget) {
      out[0] = this.target[0]!
      out[1] = this.target[1]!
      out[2] = this.target[2]!
      return
    }
    const to = e.def.beam?.to ?? [0, 0, 0]
    const s = this.sizeScale
    this.toWorld(to[0] * s, to[1] * s, to[2] * s, this.tmpP)
    out[0] = this.tmpP[0]!
    out[1] = this.tmpP[1]!
    out[2] = this.tmpP[2]!
  }

  /** The object's world matrix as of the last step. */
  get objectMatrix(): Float64Array {
    return this.matrix
  }

  /** Advances by `dt` seconds. */
  step(dt: number, frame: SimFrame): void {
    if (!(dt > 0)) return
    this.capture(frame)
    const m = this.matrix
    const ox = m[12]!
    const oy = m[13]!
    const oz = m[14]!
    if (this.hasPrev) {
      this.velX = (ox - this.prevX) / dt
      this.velY = (oy - this.prevY) / dt
      this.velZ = (oz - this.prevZ) / dt
    }
    const moved = this.hasPrev ? Math.hypot(ox - this.prevX, oy - this.prevY, oz - this.prevZ) : 0
    // Teleports (respawns, editor moves) do not leave a trail of particles.
    const travel = moved > 50 ? 0 : moved
    const fromX = this.hasPrev && moved <= 50 ? this.prevX : ox
    const fromY = this.hasPrev && moved <= 50 ? this.prevY : oy
    const fromZ = this.hasPrev && moved <= 50 ? this.prevZ : oz
    this.prevX = ox
    this.prevY = oy
    this.prevZ = oz
    this.hasPrev = true

    for (const e of this.emitters) e.burstFlash = 0
    // 1. Move what is alive (before spawning, so new particles start where they are born).
    for (let i = 0; i < this.emitters.length; i++) this.simulate(i, dt, frame)

    // 2. Spawn.
    const duration = this.doc.duration
    const previous = this.cycleTime
    this.time += dt
    if (this.playing) {
      if (this.starting) {
        this.starting = false
        this.impacts |= IMPACT_START
      }
      let now = previous + dt
      for (let i = 0; i < this.emitters.length; i++) {
        const e = this.emitters[i]!
        if (e.triggered || e.kind === KIND_RIBBON) continue
        const def = e.def
        const start = def.delay
        const end = def.duration !== undefined ? def.delay + def.duration : Infinity
        // Continuous rate over the part of this step inside [start, end).
        const a = Math.max(previous, start)
        const b = Math.min(now, end, this.loop ? Infinity : duration)
        const breakTime = def.shape.type === 'picture' ? def.shape.breakTime : undefined
        if (breakTime) {
          // The whole picture breaks off over its break time, from when the part starts.
          if (b > a) {
            const total = this.source ? this.source.count : PICTURE_FALLBACK_COUNT
            e.breakCarry += (total * (b - a)) / breakTime
            const n = Math.floor(e.breakCarry)
            e.breakCarry -= n
            if (n > 0) this.spawnFromShape(i, n, 0, dt, fromX, fromY, fromZ)
          }
        } else if (b > a && def.rate > 0) {
          e.carry += def.rate * this.amount * effectBudget.scale * (b - a)
          const n = Math.floor(e.carry)
          e.carry -= n
          if (n > 0) this.spawnFromShape(i, n, 0, dt, fromX, fromY, fromZ)
        }
        if (def.ratePerMeter > 0 && travel > 0 && now >= start && now < end) {
          e.meterCarry += def.ratePerMeter * this.amount * effectBudget.scale * travel
          const n = Math.floor(e.meterCarry)
          e.meterCarry -= n
          if (n > 0) this.spawnFromShape(i, n, 0, dt, fromX, fromY, fromZ)
        }
        // Bursts whose time falls in this step.
        this.fireBursts(i, previous, now)
      }
      if (now >= duration) {
        if (this.loop) {
          // Next cycle: bursts fire again.
          while (now >= duration) now -= duration
          this.cycles++
          this.firedBursts.clear()
          // The new cycle's start falls in this step too.
          for (let i = 0; i < this.emitters.length; i++) if (!this.emitters[i]!.triggered && this.emitters[i]!.kind !== KIND_RIBBON) this.fireBursts(i, 0, now + 1e-9)
        } else {
          this.playing = false
          now = duration
        }
      }
      this.cycleTime = now
    }

    // Object trails record where the object went.
    for (const e of this.emitters) if (e.kind === KIND_RIBBON) this.record(e, dt, moved > 50)

    // Light envelope for burst lights.
    let flashed = 0
    for (const e of this.emitters) flashed += e.burstFlash
    const fade = this.doc.light?.fade ?? 0.4
    this.flash = flashed > 0 ? 1 : this.flash * Math.exp(-dt / fade)
  }

  /**
   * An object trail (`ribbon` part): while the effect plays (in the part's time) and the trail's point moves
   * at least `minSpeed`, the newest sample follows the object and a new one is kept every
   * length / (points - 1) seconds; samples older than the trail's length go (one is kept past it so the
   * view can cut the end at the exact length, and the end shrinks smoothly).
   */
  private record(e: EmitterSim, dt: number, teleported: boolean): void {
    const def = e.def.ribbon!
    const data = e.ribbon!
    const now = this.time
    const S = RIBBON_STRIDE
    if (teleported) {
      e.ribbonCount = 0
      e.ribbonPrevKnown = false
    }
    const s = this.sizeScale
    const off = e.def.shape.offset
    this.toWorld(off[0] * s, off[1] * s, off[2] * s, this.tmpP)
    const px = this.tmpP[0]!, py = this.tmpP[1]!, pz = this.tmpP[2]!
    let ex = px, ey = py, ez = pz
    if (def.edge) {
      this.toWorld(def.edge[0] * s, def.edge[1] * s, def.edge[2] * s, this.tmpP)
      ex = this.tmpP[0]!
      ey = this.tmpP[1]!
      ez = this.tmpP[2]!
    }
    const prev = e.ribbonPrev
    // The faster of the trail's point and its edge (a blade's tip moves faster than the hand).
    const speed = e.ribbonPrevKnown ? Math.max(Math.hypot(px - prev[0]!, py - prev[1]!, pz - prev[2]!), Math.hypot(ex - prev[3]!, ey - prev[4]!, ez - prev[5]!)) / dt : 0
    prev[0] = px
    prev[1] = py
    prev[2] = pz
    prev[3] = ex
    prev[4] = ey
    prev[5] = ez
    const wasKnown = e.ribbonPrevKnown
    e.ribbonPrevKnown = true
    const start = e.def.delay
    const end = e.def.duration !== undefined ? start + e.def.duration : Infinity
    const on = this.playing && this.cycleTime >= start && this.cycleTime < end
    const write = (k: number) => {
      const o = k * S
      data[o] = px
      data[o + 1] = py
      data[o + 2] = pz
      data[o + 3] = ex
      data[o + 4] = ey
      data[o + 5] = ez
      data[o + 6] = now
    }
    if (on && (def.minSpeed <= 0 || (wasKnown && speed >= def.minSpeed))) {
      if (e.ribbonCount === 0) {
        write(0)
        write(1)
        e.ribbonCount = 2
      } else if (data[6]! - data[S + 6]! >= def.length / (def.points - 1)) {
        // The newest point is far enough from the last one kept: it is kept, and a new newest follows the object.
        data.copyWithin(S, 0, (def.points - 1) * S)
        e.ribbonCount = Math.min(def.points, e.ribbonCount + 1)
        write(0)
      } else write(0)
    }
    while (e.ribbonCount > 1 && now - data[(e.ribbonCount - 2) * S + 6]! > def.length) e.ribbonCount--
    if (e.ribbonCount === 1) e.ribbonCount = 0
  }

  /** Bursts of emitter `i` whose time falls in [from, to) of the cycle. */
  private fireBursts(i: number, from: number, to: number): void {
    const e = this.emitters[i]!
    const bursts = e.def.bursts
    for (let k = 0; k < bursts.length; k++) {
      const burst = bursts[k]!
      for (let c = 0; c < burst.cycles; c++) {
        const t = burst.time + c * burst.interval
        const key = i * 100_000 + k * 1000 + c
        if (t >= from && t < to && !this.firedBursts.has(key)) {
          this.firedBursts.add(key)
          if (this.random() > burst.chance) continue
          // A picture breaks into all its pieces whatever the quality.
          const count = e.def.shape.type === 'picture' ? burst.count : Math.max(0, Math.round(burst.count * this.amount * (burst.count > 4 ? effectBudget.scale : 1)))
          this.spawnFromShape(i, count, 0, 0)
          e.burstFlash += count
          if (count > 0) this.impacts |= IMPACT_BURST
        }
      }
    }
  }

  /** World position of the object's local point. */
  private toWorld(x: number, y: number, z: number, out: Float64Array): void {
    const m = this.matrix
    out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
    out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
    out[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
  }

  private dirToWorld(x: number, y: number, z: number, out: Float64Array): void {
    const m = this.matrix
    out[0] = m[0]! * x + m[4]! * y + m[8]! * z
    out[1] = m[1]! * x + m[5]! * y + m[9]! * z
    out[2] = m[2]! * x + m[6]! * y + m[10]! * z
  }

  private readonly tmpP = new Float64Array(3)
  private readonly tmpV = new Float64Array(3)
  private readonly tmpQ = new Float64Array(3)

  /**
   * Spawns `n` particles from emitter `index`'s shape. With a previous
   * object position they are spread along the way it moved this step
   * (smooth streams behind fast things), each already aged for its share.
   */
  private spawnFromShape(index: number, n: number, _unused: number, dt: number, fromX?: number, fromY?: number, fromZ?: number): void {
    const e = this.emitters[index]!
    const def = e.def
    const shape = def.shape
    if (shape.type === 'picture') {
      // The object's own picture; without one (or started by another part) a small ball, a few at a time.
      if (!this.atPoint && this.spawnPicture(index, n)) return
      n = Math.min(n, PICTURE_FALLBACK_COUNT)
    }
    const s = this.sizeScale
    const rnd = this.random
    const m = this.matrix
    for (let k = 0; k < n; k++) {
      if (e.count >= e.capacity) return
      // Local position and direction from the shape.
      let px = 0, py = 0, pz = 0
      let dx = e.direction[0], dy = e.direction[1], dz = e.direction[2]
      const r = shape.radius * s
      switch (shape.type) {
        case 'picture':
        case 'sphere': {
          // Uniform direction, radius from the cube root for a filled ball.
          const u = rnd() * 2 - 1
          const phi = rnd() * Math.PI * 2
          const q = Math.sqrt(1 - u * u)
          dx = q * Math.cos(phi)
          dy = u
          dz = q * Math.sin(phi)
          const rr = shape.type === 'picture' ? Math.max(0.05, r * 0.3) * Math.cbrt(rnd()) : shape.surface ? r : r * Math.cbrt(rnd())
          px = dx * rr
          py = dy * rr
          pz = dz * rr
          break
        }
        case 'box': {
          const [sx, sy, sz] = shape.size
          px = (rnd() - 0.5) * sx * s
          py = (rnd() - 0.5) * sy * s
          pz = (rnd() - 0.5) * sz * s
          if (shape.surface) {
            const axis = Math.floor(rnd() * 3)
            const side = rnd() < 0.5 ? -0.5 : 0.5
            if (axis === 0) px = side * sx * s
            else if (axis === 1) py = side * sy * s
            else pz = side * sz * s
          }
          break
        }
        case 'cone': {
          // A disc at the base, directions opening up to `angle` toward the rim.
          const a = rnd() * Math.PI * 2
          const f = shape.surface ? 1 : Math.sqrt(rnd())
          const cx = Math.cos(a)
          const cz = Math.sin(a)
          px = cx * r * f
          pz = cz * r * f
          const tilt = shape.angle * DEG * (shape.surface ? 1 : r > 0 ? f : Math.sqrt(rnd()))
          const st = Math.sin(tilt)
          // Cone around the emitter's direction (Y up unless direction says otherwise).
          const lx = cx * st, ly = Math.cos(tilt), lz = cz * st
          ;[dx, dy, dz] = alignUp(lx, ly, lz, e.direction)
          ;[px, py, pz] = alignUp(px, 0, pz, e.direction)
          break
        }
        case 'disc':
        case 'circle': {
          const a = rnd() * Math.PI * 2
          const f = shape.type === 'circle' || shape.surface ? 1 : Math.sqrt(rnd())
          px = Math.cos(a) * r * f
          pz = Math.sin(a) * r * f
          break
        }
        case 'line': {
          px = (rnd() - 0.5) * shape.size[0] * s
          break
        }
        default:
          break
      }
      px += shape.offset[0] * s
      py += shape.offset[1] * s
      pz += shape.offset[2] * s
      // Spread around the direction (shapes other than sphere and cone).
      if (def.spread > 0 && shape.type !== 'sphere' && shape.type !== 'picture') {
        const spread = def.spread * DEG
        const cosMax = Math.cos(spread)
        const cz = 1 - rnd() * (1 - cosMax)
        const sz = Math.sqrt(Math.max(0, 1 - cz * cz))
        const phi = rnd() * Math.PI * 2
        ;[dx, dy, dz] = alignUp(sz * Math.cos(phi), cz, sz * Math.sin(phi), [dx, dy, dz])
      }
      const speed = e.speed[0] + (e.speed[1] - e.speed[0]) * rnd()
      let vx = dx * speed + def.velocity[0] * s
      let vy = dy * speed + def.velocity[1] * s
      let vz = dz * speed + def.velocity[2] * s
      // A beam stays where it starts on the object.
      if (e.kind === KIND_BEAM) vx = vy = vz = 0

      // Where along this step's motion it was born, and how old it already is.
      const along = n > 1 ? (k + rnd()) / n : rnd()
      const lived = dt * (1 - along)
      let wx: number, wy: number, wz: number
      if (e.local) {
        wx = px
        wy = py
        wz = pz
      } else {
        this.toWorld(px, py, pz, this.tmpP)
        wx = this.tmpP[0]!
        wy = this.tmpP[1]!
        wz = this.tmpP[2]!
        if (fromX !== undefined) {
          // Back along the object's path.
          wx -= (m[12]! - fromX) * (1 - along)
          wy -= (m[13]! - fromY!) * (1 - along)
          wz -= (m[14]! - fromZ!) * (1 - along)
        }
        this.dirToWorld(vx, vy, vz, this.tmpV)
        vx = this.tmpV[0]! + this.velX * def.inherit
        vy = this.tmpV[1]! + this.velY * def.inherit
        vz = this.tmpV[2]! + this.velZ * def.inherit
      }
      this.add(index, wx + vx * lived, wy + vy * lived, wz + vz * lived, vx, vy, vz, lived)
    }
  }

  /** Spawning at a particle (sub-emitters): a picture part comes from a small ball there. */
  private atPoint = false

  /**
   * Picture parts: the next cells of the object's picture, each where it is drawn, as big as it is, in its
   * color, flying along the part's direction (with its spread) or out from the picture's middle (`outward`).
   * False when there is no picture to break.
   */
  private spawnPicture(index: number, n: number): boolean {
    const source = this.source
    const m = source?.matrix()
    if (!source || !m || source.count === 0) return false
    const e = this.emitters[index]!
    const def = e.def
    const s = this.sizeScale
    const rnd = this.random
    if (source.emitted >= source.count) {
      // Every piece went: a loop breaks it again; breaking apart is once.
      if (source.once) return true
      source.emitted = 0
    }
    const ax = m[0]!, ay = m[1]!, az = m[2]!
    const bx = m[4]!, by = m[5]!, bz = m[6]!
    const cx = m[12]!, cy = m[13]!, cz = m[14]!
    const cell = (Math.hypot(ax, ay, az) * source.cellW + Math.hypot(bx, by, bz) * source.cellH) / 2
    const outward = def.shape.outward ?? 0
    const cells = source.cells
    const d = e.data
    const take = Math.min(n, source.count - source.emitted)
    this.dirToWorld(e.direction[0], e.direction[1], e.direction[2], this.tmpQ)
    const ql = Math.hypot(this.tmpQ[0]!, this.tmpQ[1]!, this.tmpQ[2]!) || 1
    const ux = this.tmpQ[0]! / ql, uy = this.tmpQ[1]! / ql, uz = this.tmpQ[2]! / ql
    this.dirToWorld(def.velocity[0] * s, def.velocity[1] * s, def.velocity[2] * s, this.tmpV)
    const pushX = this.tmpV[0]!, pushY = this.tmpV[1]!, pushZ = this.tmpV[2]!
    let sent = 0
    for (let k = 0; k < take; k++) {
      if (e.count >= e.capacity) break
      const o = source.emitted * 3
      source.emitted++
      sent++
      const qx = cells[o]!, qy = cells[o + 1]!
      const wx = cx + ax * qx + bx * qy
      const wy = cy + ay * qx + by * qy
      const wz = cz + az * qx + bz * qy
      let dx = ux, dy = uy, dz = uz
      if (def.spread > 0) {
        const spread = def.spread * DEG
        const cosMax = Math.cos(spread)
        const czz = 1 - rnd() * (1 - cosMax)
        const sz = Math.sqrt(Math.max(0, 1 - czz * czz))
        const phi = rnd() * Math.PI * 2
        ;[dx, dy, dz] = alignUp(sz * Math.cos(phi), czz, sz * Math.sin(phi), [dx, dy, dz])
      }
      if (outward > 0) {
        // Out from the middle of the picture (in its plane), with a little scatter so rows do not fly as lines.
        let ox = ax * qx + bx * qy, oy = ay * qx + by * qy, oz = az * qx + bz * qy
        const ol = Math.hypot(ox, oy, oz)
        if (ol > 1e-6) {
          ox /= ol
          oy /= ol
          oz /= ol
        } else [ox, oy, oz] = [dx, dy, dz]
        dx += (ox - dx) * outward
        dy += (oy - dy) * outward
        dz += (oz - dz) * outward
        const dl = Math.hypot(dx, dy, dz) || 1
        dx /= dl
        dy /= dl
        dz /= dl
      }
      const speed = e.speed[0] + (e.speed[1] - e.speed[0]) * rnd()
      const slot = this.add(index, wx, wy, wz, dx * speed + pushX + this.velX * def.inherit, dy * speed + pushY + this.velY * def.inherit, dz * speed + pushZ + this.velZ * def.inherit, 0)
      if (slot < 0) break
      const p = slot * PARTICLE_STRIDE
      d[p + P_SIZE] = cell
      d[p + P_COLOR] = cells[o + 2]!
    }
    if (sent > 0) source.onProgress?.(Math.min(1, source.emitted / source.count))
    return true
  }

  /** Adds one particle to emitter `index` (position already in the emitter's space). Returns its slot or -1. */
  private add(index: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, lived: number): number {
    const e = this.emitters[index]!
    if (e.count >= e.capacity) return -1
    const rnd = this.random
    const slot = e.count++
    const o = slot * PARTICLE_STRIDE
    const d = e.data
    d[o + P_X] = x
    d[o + P_Y] = y
    d[o + P_Z] = z
    d[o + P_VX] = vx
    d[o + P_VY] = vy
    d[o + P_VZ] = vz
    d[o + P_LIVED] = lived
    d[o + P_LIFE] = Math.max(0.01, e.lifetime[0] + (e.lifetime[1] - e.lifetime[0]) * rnd())
    d[o + P_SIZE] = e.startSize[0] + (e.startSize[1] - e.startSize[0]) * rnd()
    d[o + P_ROT] = (e.rotation[0] + (e.rotation[1] - e.rotation[0]) * rnd()) * DEG
    d[o + P_SPIN] = (e.spin[0] + (e.spin[1] - e.spin[0]) * rnd()) * DEG
    d[o + P_RAND] = rnd()
    d[o + P_MIX] = e.palette ? rnd() : e.mixColor ? rnd() * e.mixAmount : 0
    d[o + P_TRAIL] = 0
    d[o + P_COLOR] = 0
    // Top-down 2D: the line it started on is its ground.
    d[o + P_FLOOR] = y
    if (e.trail) {
      const t = e.trail
      const base = slot * e.trailPoints * 3
      for (let k = 0; k < e.trailPoints; k++) {
        t[base + k * 3] = x
        t[base + k * 3 + 1] = y
        t[base + k * 3 + 2] = z
      }
    }
    if (e.subs.length) this.fire(index, slot, 2)
    return slot
  }

  /** Sub-emitters of emitter `index` for particle `slot` on `event` (0 death, 1 collide, 2 birth). */
  private fire(index: number, slot: number, event: 0 | 1 | 2): void {
    const e = this.emitters[index]!
    const o = slot * PARTICLE_STRIDE
    const d = e.data
    for (const sub of e.subs) {
      if (sub.on !== event) continue
      if (sub.chance < 1 && this.random() > sub.chance) continue
      const target = this.emitters[sub.target]!
      const count = Math.round(sub.countMin + (sub.countMax - sub.countMin) * this.random())
      // Particle position in world space.
      let x = d[o + P_X]!, y = d[o + P_Y]!, z = d[o + P_Z]!
      let vx = d[o + P_VX]! * sub.inherit, vy = d[o + P_VY]! * sub.inherit, vz = d[o + P_VZ]! * sub.inherit
      if (e.kind === KIND_BEAM) {
        // A beam starts other parts where it hits: its end.
        this.beamEnd(index, this.tmpQ)
        ;[x, y, z] = [this.tmpQ[0]!, this.tmpQ[1]!, this.tmpQ[2]!]
        vx = vy = vz = 0
      } else if (e.local) {
        this.toWorld(x, y, z, this.tmpP)
        ;[x, y, z] = [this.tmpP[0]!, this.tmpP[1]!, this.tmpP[2]!]
        this.dirToWorld(vx, vy, vz, this.tmpV)
        ;[vx, vy, vz] = [this.tmpV[0]!, this.tmpV[1]!, this.tmpV[2]!]
      }
      this.spawnAt(sub.target, count, x, y, z, vx, vy, vz)
      target.burstFlash += count
    }
  }

  /** Spawns `count` particles of emitter `index` at a world point (sub-emitters): its shape around that point, its own speeds plus `v`. */
  private spawnAt(index: number, count: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const e = this.emitters[index]!
    const before = e.count
    // Spawn from the shape as if the object were at the point, then move them there.
    const m = this.matrix
    const sx = m[12]!, sy = m[13]!, sz = m[14]!
    m[12] = x
    m[13] = y
    m[14] = z
    const savedLocal = e.local
    ;(e as { local: boolean }).local = false
    this.atPoint = true
    this.spawnFromShape(index, count, 0, 0)
    this.atPoint = false
    ;(e as { local: boolean }).local = savedLocal
    m[12] = sx
    m[13] = sy
    m[14] = sz
    const d = e.data
    for (let slot = before; slot < e.count; slot++) {
      const o = slot * PARTICLE_STRIDE
      d[o + P_VX] = d[o + P_VX]! + vx
      d[o + P_VY] = d[o + P_VY]! + vy
      d[o + P_VZ] = d[o + P_VZ]! + vz
    }
  }

  /** Forces, collisions, ageing and deaths of emitter `index`. */
  private simulate(index: number, dt: number, frame: SimFrame): void {
    const e = this.emitters[index]!
    if (e.count === 0) return
    if (e.kind === KIND_BEAM) {
      this.ageBeams(index, dt)
      return
    }
    const def = e.def
    const f = def.forces
    const s = this.sizeScale
    const d = e.data
    const gravity = f.gravity * s
    const drag = f.drag > 0 ? Math.exp(-f.drag * dt) : 1
    const windK = f.wind > 0 ? 1 - Math.exp(-f.wind * 1.5 * dt) : 0
    const turb = e.turbulence
    const turbK = turb.strength * s * dt
    const freq = 1 / Math.max(0.01, turb.scale * s)
    const tt = this.time * turb.speed
    const [ax, ay, az] = f.acceleration
    const attract = f.attract
    const m = this.matrix
    let atx = 0, aty = 0, atz = 0
    if (attract) {
      if (e.local) [atx, aty, atz] = [attract.point[0] * s, attract.point[1] * s, attract.point[2] * s]
      else {
        this.toWorld(attract.point[0] * s, attract.point[1] * s, attract.point[2] * s, this.tmpP)
        ;[atx, aty, atz] = [this.tmpP[0]!, this.tmpP[1]!, this.tmpP[2]!]
      }
    }
    const orbit = f.orbit * DEG * dt
    const cosO = Math.cos(orbit)
    const sinO = Math.sin(orbit)
    const cx = e.local ? 0 : m[12]!
    const cz = e.local ? 0 : m[14]!
    // Wind in the emitter's space (local emitters: the object's axes; assume upright objects).
    const windX = frame.windX
    const windZ = frame.windZ
    const collide = def.collide
    const ground = frame.ground
    // 2D: top-down lands on the line each particle started on; side view on what is solid in the plane.
    const height = !!frame.height
    const plane = height ? null : (frame.plane ?? null)
    // Local emitters collide with the ground under the object.
    const localGround = collide && !height && !plane && e.local && ground ? (ground(m[12]!, m[14]!) ?? -Infinity) - m[13]! : -Infinity
    const tx = e.local ? m[12]! : 0
    const ty = e.local ? m[13]! : 0
    const trail = e.trail
    const tp = e.trailPoints
    const trailStep = e.trailStep

    let i = 0
    while (i < e.count) {
      const o = i * PARTICLE_STRIDE
      const lived = d[o + P_LIVED]! + dt
      const life = d[o + P_LIFE]!
      if (lived >= life) {
        if (e.subs.length) this.fire(index, i, 0)
        this.remove(index, i)
        continue
      }
      d[o + P_LIVED] = lived
      let vx = d[o + P_VX]!
      let vy = d[o + P_VY]!
      let vz = d[o + P_VZ]!
      let x = d[o + P_X]!
      let y = d[o + P_Y]!
      let z = d[o + P_Z]!
      const x0 = x
      const y0 = y
      vy -= gravity * dt
      vx += ax * dt
      vy += ay * dt
      vz += az * dt
      if (turbK > 0) {
        const r = d[o + P_RAND]! * 6.283
        const fx = x * freq, fy = y * freq, fz = z * freq
        vx += (Math.sin(fy * 1.7 + tt * 1.3 + r) + Math.sin(fz * 2.3 - tt * 0.9)) * turbK
        vy += (Math.sin(fz * 1.9 + tt * 1.1) + Math.sin(fx * 2.1 + tt * 0.7 + r)) * turbK * 0.6
        vz += (Math.sin(fx * 1.3 - tt * 1.2 + r) + Math.sin(fy * 2.7 + tt * 1.7)) * turbK
      }
      if (attract) {
        const ddx = atx - x, ddy = aty - y, ddz = atz - z
        const dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz) + 0.05
        const k = (attract.strength * s * dt) / dist
        vx += ddx * k
        vy += ddy * k
        vz += ddz * k
      }
      if (windK > 0) {
        vx += (windX - vx) * windK
        vz += (windZ - vz) * windK
      }
      vx *= drag
      vy *= drag
      vz *= drag
      x += vx * dt
      y += vy * dt
      z += vz * dt
      if (orbit !== 0) {
        const rx = x - cx
        const rz = z - cz
        x = cx + rx * cosO - rz * sinO
        z = cz + rx * sinO + rz * cosO
        const nvx = vx * cosO - vz * sinO
        vz = vx * sinO + vz * cosO
        vx = nvx
      }
      // A particle that went non-finite (a bad curve or force) is dropped: one NaN drawn into the HDR picture
      // spreads through bloom and blacks out the whole frame.
      if (!(x - x === 0 && y - y === 0 && z - z === 0 && vx - vx === 0 && vy - vy === 0 && vz - vz === 0)) {
        this.remove(index, i)
        continue
      }
      if (collide) {
        // 1 a floor (bounces up), 2 a wall (bounces back), 3 a ceiling or a fall onto a surface missed below, 4 a corner.
        let hit = 0
        let floor = 0
        if (height) {
          if (vy < 0) {
            floor = d[o + P_FLOOR]!
            if (y < floor + collide.offset) hit = 1
          }
        } else if (plane) {
          const wx = x + tx, wy = y + ty, px = x0 + tx, py = y0 + ty
          // Born inside something solid (an effect placed in the ground): it may leave it.
          if (!plane.solid(px, py)) {
            if (vy < 0) {
              const f = plane.floor(wx, py)
              if (f !== null && wy < f + collide.offset) {
                hit = 1
                floor = f - ty
              }
            }
            if (!hit && plane.solid(wx, wy)) {
              const sideways = !plane.solid(px, wy)
              const vertical = !plane.solid(wx, py)
              hit = sideways && !vertical ? 2 : vertical && !sideways ? 3 : 4
            }
          }
        } else if (vy < 0) {
          const f = e.local ? localGround : ground ? ground(x, z) : null
          if (f !== null && f !== -Infinity && y < f + collide.offset) {
            hit = 1
            floor = f
          }
        }
        if (hit) {
          if (hit === 1) y = floor + collide.offset
          if (hit === 2 || hit === 4) x = x0
          if (hit === 3 || hit === 4) y = y0
          if (collide.die) {
            d[o + P_X] = x
            d[o + P_Y] = y
            d[o + P_Z] = z
            if (e.subs.length) {
              this.fire(index, i, 1)
              this.fire(index, i, 0)
            }
            this.remove(index, i)
            continue
          }
          if (hit === 2) {
            vx = -vx * collide.bounce
            vy *= collide.friction
            vz *= collide.friction
          } else if (hit === 4) {
            vx = -vx * collide.bounce
            vy = -vy * collide.bounce
          } else {
            vy = -vy * collide.bounce
            vx *= collide.friction
            vz *= collide.friction
          }
          if (e.subs.length) {
            d[o + P_X] = x
            d[o + P_Y] = y
            d[o + P_Z] = z
            this.fire(index, i, 1)
          }
        }
      }
      d[o + P_X] = x
      d[o + P_Y] = y
      d[o + P_Z] = z
      d[o + P_VX] = vx
      d[o + P_VY] = vy
      d[o + P_VZ] = vz
      d[o + P_ROT] = d[o + P_ROT]! + d[o + P_SPIN]! * dt
      if (trail) {
        // Shift the ribbon by one point every trailStep seconds; the head always follows.
        const base = i * tp * 3
        let acc = d[o + P_TRAIL]! + dt
        if (acc >= trailStep) {
          acc %= trailStep
          trail.copyWithin(base + 3, base, base + (tp - 1) * 3)
        }
        d[o + P_TRAIL] = acc
        trail[base] = x
        trail[base + 1] = y
        trail[base + 2] = z
      }
      i++
    }
  }

  /**
   * Beams only age (they are drawn from the object to the target each frame). A beam lives its lifetime but
   * never past its effect: once the effect stops (or a one-shot's cycle ends) its beams fade quickly, so a
   * steady laser is one beam with a long lifetime that lasts exactly as long as the effect plays.
   */
  private ageBeams(index: number, dt: number): void {
    const e = this.emitters[index]!
    const d = e.data
    const fade = !this.playing
    let i = 0
    while (i < e.count) {
      const o = i * PARTICLE_STRIDE
      const lived = d[o + P_LIVED]! + dt
      if (fade && d[o + P_LIFE]! > lived + BEAM_STOP_FADE) d[o + P_LIFE] = lived + BEAM_STOP_FADE
      if (lived >= d[o + P_LIFE]!) {
        if (e.subs.length) this.fire(index, i, 0)
        this.remove(index, i)
        continue
      }
      d[o + P_LIVED] = lived
      i++
    }
  }

  /** Swap-removes particle `slot` of emitter `index`. */
  private remove(index: number, slot: number): void {
    const e = this.emitters[index]!
    const last = --e.count
    if (slot !== last) {
      e.data.copyWithin(slot * PARTICLE_STRIDE, last * PARTICLE_STRIDE, (last + 1) * PARTICLE_STRIDE)
      if (e.trail) {
        const n = e.trailPoints * 3
        e.trail.copyWithin(slot * n, last * n, (last + 1) * n)
      }
    }
  }
}

/** Rotates a vector given in a frame whose up is +Y into the frame whose up is `up`. */
function alignUp(x: number, y: number, z: number, up: readonly [number, number, number]): [number, number, number] {
  // Normalized here: callers may pass any length (a zero or vertical-but-short vector must not give NaN).
  const ul = Math.hypot(up[0], up[1], up[2])
  if (!(ul > 1e-9)) return [x, y, z]
  const ux = up[0] / ul, uy = up[1] / ul, uz = up[2] / ul
  if (uy > 0.9999) return [x, y, z]
  if (uy < -0.9999) return [x, -y, -z]
  // Rotation taking +Y to `up`: axis = Y x up, angle = acos(uy) (Rodrigues).
  const ax = uz
  const az = -ux
  const len = Math.hypot(ax, az)
  const kx = ax / len
  const kz = az / len
  const c = uy
  const sn = Math.sqrt(Math.max(0, 1 - c * c))
  // v' = v c + (k x v) s + k (k.v)(1 - c), k = (kx, 0, kz)
  const kdv = kx * x + kz * z
  const cxv = [0 * z - kz * y, kz * x - kx * z, kx * y - 0 * x]
  return [x * c + cxv[0]! * sn + kx * kdv * (1 - c), y * c + cxv[1]! * sn, z * c + cxv[2]! * sn + kz * kdv * (1 - c)]
}

/** Reads a particle's life fraction 0..1. */
export function lifeOf(data: Float32Array, slot: number): number {
  const o = slot * PARTICLE_STRIDE
  return data[o + P_LIVED]! / data[o + P_LIFE]!
}

export const PARTICLE = { X: P_X, Y: P_Y, Z: P_Z, VX: P_VX, VY: P_VY, VZ: P_VZ, LIVED: P_LIVED, LIFE: P_LIFE, SIZE: P_SIZE, ROT: P_ROT, SPIN: P_SPIN, RAND: P_RAND, MIX: P_MIX, FLOOR: P_FLOOR, COLOR: P_COLOR } as const
export { LUT_SIZE, lut }

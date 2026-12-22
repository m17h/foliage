/**
 * The engine's synthesizer: renders a sound recipe (`layers`, see ./format)
 * into sample buffers. Pure code with no audio API, so the game, the editor
 * and Node (tests, the wav renders in `.shots/sound`) render exactly the same
 * samples for the same recipe, sample rate and seed.
 *
 * Each layer: a source (noise, tone, struck resonator, crackle, bubbles,
 * birds) -> filters -> envelope, tremolo, swells -> saturation -> gain, mixed
 * at its start time (and repeats). Then the whole sound: reverb, a click-free
 * end, and level normalization. Loops are rendered a little longer and
 * folded with a crossfade, and their reverb runs over two cycles, so they
 * repeat without a seam.
 *
 * Everything is inside one function, `synthCore`, that uses nothing from
 * outside itself: its source text runs as is in a Web Worker (./synth-worker),
 * so games render sounds off the main thread, while this module, tests and
 * Node use the same function directly.
 */
import type { ModalMaterial, SoundDoc, SoundEnvelope, SoundFilter, SoundLayer, SoundRange, SoundSource } from './format'

export interface RenderOptions {
  sampleRate: number
  /** Seed of this rendering (each variant uses another). */
  seed?: number
}

export interface RenderedSound {
  /** One channel (mono) or two (stereo), each `length * sampleRate` samples. */
  channels: Float32Array[]
  sampleRate: number
  loop: boolean
  /** The peak before normalization (0 when silent). */
  rawPeak: number
}

/** The synthesizer. Self-contained on purpose (see above): no references to anything outside it. */
export function synthCore() {
  // --- random ------------------------------------------------------------------------

  /** Small fast seeded generator (mulberry32): 0 <= x < 1. */
  function rng(seed: number): () => number {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  /** A stable number for a text (FNV-1a), used to seed a sound by its name. */
  function hashText(text: string): number {
    let h = 0x811c9dc5
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    return h >>> 0
  }

  function pick(range: SoundRange | undefined, random: () => number, fallback = 0): number {
    if (range === undefined) return fallback
    if (typeof range === 'number') return range
    return range[0] + (range[1] - range[0]) * random()
  }

  /** A log-uniform pick (pitches and times sound even across a range). */
  function pickLog(range: SoundRange, random: () => number): number {
    if (typeof range === 'number') return range
    const a = Math.max(1e-6, Math.min(range[0], range[1]))
    const b = Math.max(1e-6, Math.max(range[0], range[1]))
    return a * Math.pow(b / a, random())
  }

  /** Smooth random movement in 0..1 (value noise with cosine steps), `rate` new values per second. */
  class Wander {
    private a: number
    private b: number
    private t = 0
    constructor(private readonly random: () => number, private readonly rate: number, private readonly sampleRate: number) {
      this.a = random()
      this.b = random()
    }
    next(): number {
      this.t += this.rate / this.sampleRate
      if (this.t >= 1) {
        this.t -= Math.floor(this.t)
        this.a = this.b
        this.b = this.random()
      }
      const k = 0.5 - 0.5 * Math.cos(Math.PI * this.t)
      return this.a + (this.b - this.a) * k
    }
  }

  // --- filters -----------------------------------------------------------------------

  /** RBJ biquad, direct form I. */
  class Biquad {
    b0 = 1
    b1 = 0
    b2 = 0
    a1 = 0
    a2 = 0
    private x1 = 0
    private x2 = 0
    private y1 = 0
    private y2 = 0

    set(type: SoundFilter['type'], frequency: number, q: number, gainDb: number, sampleRate: number): void {
      const f = Math.min(Math.max(frequency, 10), sampleRate * 0.49)
      const w = (2 * Math.PI * f) / sampleRate
      const cos = Math.cos(w)
      const sin = Math.sin(w)
      const alpha = sin / (2 * Math.max(0.05, q))
      const A = Math.pow(10, gainDb / 40)
      let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number
      switch (type) {
        case 'highpass':
          b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha
          break
        case 'bandpass':
          // Constant 0 dB peak gain.
          b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha
          break
        case 'notch':
          b0 = 1; b1 = -2 * cos; b2 = 1; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha
          break
        case 'peak':
          b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A
          break
        case 'lowshelf': {
          const s = 2 * Math.sqrt(A) * alpha
          b0 = A * (A + 1 - (A - 1) * cos + s); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - s)
          a0 = A + 1 + (A - 1) * cos + s; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - s
          break
        }
        case 'highshelf': {
          const s = 2 * Math.sqrt(A) * alpha
          b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s)
          a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s
          break
        }
        default:
          b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha
      }
      this.b0 = b0 / a0
      this.b1 = b1 / a0
      this.b2 = b2 / a0
      this.a1 = a1 / a0
      this.a2 = a2 / a0
    }

    process(x: number): number {
      const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
      this.x2 = this.x1
      this.x1 = x
      this.y2 = this.y1
      // Denormals and runaway values stay out.
      this.y1 = Math.abs(y) < 1e-20 ? 0 : y
      return this.y1
    }
  }

  /** Formants of vowels (an adult voice): [frequency Hz, bandwidth Hz, gain] for the first three. */
  const VOWEL_FORMANTS: Record<string, [number, number, number][]> = {
    a: [[730, 90, 1], [1090, 110, 0.5], [2440, 160, 0.25]],
    e: [[530, 70, 1], [1840, 120, 0.45], [2480, 160, 0.3]],
    i: [[270, 60, 1], [2290, 140, 0.35], [3010, 200, 0.3]],
    o: [[570, 80, 1], [840, 100, 0.55], [2410, 160, 0.15]],
    u: [[300, 60, 1], [870, 100, 0.35], [2240, 160, 0.1]],
  }

  /** A voice's resonances: three band-passes side by side, moved by the cutoff (1000 an adult voice) and from one vowel to another. */
  function applyFormant(buf: Float32Array, filter: SoundFilter, random: () => number, sampleRate: number): void {
    const from = VOWEL_FORMANTS[filter.vowel ?? 'a']!
    const to = VOWEL_FORMANTS[filter.toVowel ?? filter.vowel ?? 'a']!
    const s0 = pickLog(filter.cutoff, random) / 1000
    const s1 = filter.to !== undefined ? pickLog(filter.to, random) / 1000 : s0
    const glide = Math.max(1, (filter.glide !== undefined ? pick(filter.glide, random) : buf.length / sampleRate) * sampleRate)
    const bank = from.map(() => new Biquad())
    const block = 32
    const gains = from.map((f) => f[2])
    for (let i = 0; i < buf.length; i++) {
      if (i % block === 0) {
        const k = Math.min(1, i / glide)
        const scale = s0 * Math.pow(s1 / s0, k)
        for (let j = 0; j < bank.length; j++) {
          const f = (from[j]![0] + (to[j]![0] - from[j]![0]) * k) * scale
          const bw = (from[j]![1] + (to[j]![1] - from[j]![1]) * k) * scale
          gains[j] = from[j]![2] + (to[j]![2] - from[j]![2]) * k
          bank[j]!.set('bandpass', f, Math.max(0.5, f / bw), 0, sampleRate)
        }
      }
      const x = buf[i]!
      let y = 0
      for (let j = 0; j < bank.length; j++) y += bank[j]!.process(x) * gains[j]!
      buf[i] = y * 2
    }
  }

  function applyFilter(buf: Float32Array, filter: SoundFilter, random: () => number, sampleRate: number): void {
    if (filter.type === 'formant') return applyFormant(buf, filter, random, sampleRate)
    const bq = new Biquad()
    const start = pickLog(filter.cutoff, random)
    const end = filter.to !== undefined ? pickLog(filter.to, random) : start
    const glide = filter.glide !== undefined ? pick(filter.glide, random) : buf.length / sampleRate
    const glideSamples = Math.max(1, glide * sampleRate)
    const wander = filter.wander && filter.wander.depth > 0 ? new Wander(random, filter.wander.rate, sampleRate / 32) : null
    const moving = start !== end || !!wander
    const block = 32
    for (let i = 0; i < buf.length; i++) {
      if (i % block === 0 && (moving || i === 0)) {
        const k = Math.min(1, i / glideSamples)
        let f = start * Math.pow(end / start, k)
        if (wander) f *= Math.pow(2, (wander.next() - 0.5) * 2 * filter.wander!.depth)
        bq.set(filter.type, f, filter.q, filter.gain, sampleRate)
      }
      buf[i] = bq.process(buf[i]!)
    }
  }

  // --- sources -----------------------------------------------------------------------

  /** Struck materials: [ratio to the base pitch, ring seconds, gain]. */
  const MATERIAL_MODES: Record<ModalMaterial, [number, number, number][]> = {
    wood: [[1, 0.1, 1], [2.57, 0.055, 0.55], [4.21, 0.035, 0.35], [6.3, 0.022, 0.2], [8.9, 0.014, 0.12]],
    'hollow-wood': [[1, 0.22, 1], [1.58, 0.14, 0.7], [2.31, 0.09, 0.5], [3.62, 0.055, 0.3], [5.1, 0.035, 0.18], [7.3, 0.02, 0.1]],
    metal: [[1, 1.1, 1], [2.76, 0.85, 0.7], [5.4, 0.62, 0.5], [8.93, 0.45, 0.35], [13.34, 0.3, 0.22], [1.51, 0.9, 0.45], [3.93, 0.55, 0.3], [19.6, 0.18, 0.12]],
    stone: [[1, 0.028, 1], [1.87, 0.02, 0.7], [3.07, 0.014, 0.5], [4.7, 0.01, 0.35], [6.9, 0.007, 0.25], [9.6, 0.005, 0.15]],
    glass: [[1, 0.7, 1], [2.32, 0.55, 0.6], [4.25, 0.4, 0.4], [6.63, 0.28, 0.25], [9.38, 0.18, 0.15]],
    plastic: [[1, 0.035, 1], [2.13, 0.022, 0.5], [3.41, 0.014, 0.3], [5.2, 0.008, 0.15]],
    bell: [[0.5, 3.2, 0.6], [1, 2.6, 1], [1.19, 2.2, 0.55], [1.5, 1.8, 0.45], [2, 1.5, 0.5], [2.5, 1.1, 0.3], [3, 0.9, 0.25], [4.24, 0.6, 0.15], [5.4, 0.4, 0.1]],
    earth: [[1, 0.07, 1], [1.48, 0.05, 0.6], [2.21, 0.03, 0.35], [3.4, 0.018, 0.15]],
  }

  /** Two-pole resonator ringing at `freq` with a -60 dB time of `decay` seconds. */
  class Resonator {
    private y1 = 0
    private y2 = 0
    private readonly c1: number
    private readonly c2: number
    readonly gain: number
    constructor(freq: number, decay: number, gain: number, sampleRate: number) {
      const r = Math.exp(-6.9078 / Math.max(1e-4, decay * sampleRate))
      const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.47)) / sampleRate
      this.c1 = 2 * r * Math.cos(w)
      this.c2 = -r * r
      // An impulse of 1 rings with a peak of `gain` (the response is r^n sin((n+1)w) / sin(w)).
      this.gain = gain * Math.sin(w)
    }
    process(x: number): number {
      const y = this.c1 * this.y1 + this.c2 * this.y2 + x
      this.y2 = this.y1
      this.y1 = Math.abs(y) < 1e-20 ? 0 : y
      return y * this.gain
    }
  }

  function noiseInto(buf: Float32Array, color: string, random: () => number): void {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, brown = 0, prev = 0
    for (let i = 0; i < buf.length; i++) {
      const w = random() * 2 - 1
      switch (color) {
        case 'pink': {
          // Paul Kellet's refined pink filter.
          b0 = 0.99886 * b0 + w * 0.0555179
          b1 = 0.99332 * b1 + w * 0.0750759
          b2 = 0.969 * b2 + w * 0.153852
          b3 = 0.8665 * b3 + w * 0.3104856
          b4 = 0.55 * b4 + w * 0.5329522
          b5 = -0.7616 * b5 - w * 0.016898
          buf[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
          b6 = w * 0.115926
          break
        }
        case 'brown':
          brown = (brown + 0.02 * w) / 1.02
          buf[i] = brown * 3.5
          break
        case 'blue':
          buf[i] = (w - prev) * 0.5
          prev = w
          break
        default:
          buf[i] = w
      }
    }
  }

  /** PolyBLEP correction for band-limited square and saw. */
  function blep(t: number, dt: number): number {
    if (t < dt) {
      const x = t / dt
      return x + x - x * x - 1
    }
    if (t > 1 - dt) {
      const x = (t - 1) / dt
      return x * x + x + x + 1
    }
    return 0
  }

  function toneInto(buf: Float32Array, s: Extract<SoundSource, { type: 'tone' }>, random: () => number, sampleRate: number, pitchMul: number): void {
    const f0 = pickLog(s.pitch, random) * pitchMul
    const f1 = s.to !== undefined ? pickLog(s.to, random) * pitchMul : f0
    const glide = Math.max(1, (s.glide !== undefined ? pick(s.glide, random) : buf.length / sampleRate) * sampleRate)
    const fmIndex0 = s.fm ? pick(s.fm.index, random) : 0
    const fmIndex1 = s.fm && s.fm.to !== undefined ? pick(s.fm.to, random) : fmIndex0
    const voices = s.detune > 0 ? [-s.detune, 0, s.detune] : [0]
    const vScale = 1 / Math.sqrt(voices.length)
    const phases = voices.map(() => random())
    let modPhase = 0
    const harmonics = s.harmonics ?? []
    const vib = s.vibrato
    let vibPhase = random()
    for (let i = 0; i < buf.length; i++) {
      const k = Math.min(1, i / glide)
      let f = s.curve === 'linear' ? f0 + (f1 - f0) * k : f0 * Math.pow(f1 / f0, k)
      if (vib) {
        vibPhase += vib.rate / sampleRate
        f *= Math.pow(2, (Math.sin(2 * Math.PI * vibPhase) * vib.depth) / 12)
      }
      let fm = 0
      if (s.fm) {
        modPhase += (f * s.fm.ratio) / sampleRate
        modPhase -= Math.floor(modPhase)
        const index = fmIndex0 + (fmIndex1 - fmIndex0) * Math.min(1, i / buf.length)
        fm = Math.sin(2 * Math.PI * modPhase) * index
      }
      let sum = 0
      for (let v = 0; v < voices.length; v++) {
        const fv = f * Math.pow(2, voices[v]! / 1200)
        const dt = Math.min(0.5, fv / sampleRate)
        let p = phases[v]! + dt
        p -= Math.floor(p)
        phases[v] = p
        // FM moves the phase (phase modulation, as FM synths do).
        let q = p + fm / (2 * Math.PI)
        q -= Math.floor(q)
        let y: number
        switch (s.wave) {
          case 'square':
            y = (q < 0.5 ? 1 : -1) + blep(q, dt) - blep((q + 0.5) % 1, dt)
            break
          case 'saw':
            y = 2 * q - 1 - blep(q, dt)
            break
          case 'triangle':
            y = 1 - 4 * Math.abs(q - 0.5)
            break
          default: {
            y = Math.sin(2 * Math.PI * q)
            for (let h = 0; h < harmonics.length; h++) {
              const fh = fv * (h + 2)
              if (fh < sampleRate * 0.45) y += harmonics[h]! * Math.sin(2 * Math.PI * q * (h + 2))
            }
          }
        }
        sum += y
      }
      buf[i] = sum * vScale
    }
  }

  function modalInto(buf: Float32Array, s: Extract<SoundSource, { type: 'modal' }>, random: () => number, sampleRate: number, pitchMul: number): void {
    const base = pickLog(s.pitch, random) * pitchMul
    const ring = pick(s.ring, random, 1)
    const hardness = Math.min(1, Math.max(0, pick(s.hardness, random, 0.5)))
    const modes = s.modes ?? MATERIAL_MODES[s.material]
    const resonators = modes.map(([ratio, decay, gain]) => {
      const detune = 1 + (random() * 2 - 1) * s.spread
      // A soft strike excites mostly the low resonances.
      const tilt = Math.pow(Math.max(0.02, hardness), Math.log2(Math.max(1, ratio)) * 0.6)
      return new Resonator(base * ratio * detune, decay * ring, gain * tilt, sampleRate)
    })
    const strikeLen = Math.max(1, Math.round(pick(s.strike, random, 0.002) * sampleRate))
    // The strike: a burst of noise, brighter for hard strikes.
    const lp = new Biquad()
    lp.set('lowpass', 400 + hardness * hardness * 14000, 0.7, 0, sampleRate)
    for (let i = 0; i < buf.length; i++) {
      let x = 0
      if (i < strikeLen) x = lp.process((random() * 2 - 1) * Math.exp((-4 * i) / strikeLen))
      else if (i < strikeLen + 64) x = lp.process(0)
      let y = 0
      for (const r of resonators) y += r.process(x)
      buf[i] = y * 6 + x * hardness * 0.35
    }
  }

  /** Places short events (pops, bubbles, calls) over the buffer; ranges are picked per event. */
  function eventsInto(buf: Float32Array, rate: number, cluster: number, random: () => number, sampleRate: number, write: (at: number) => void): void {
    if (!(rate > 0)) return
    let t = (-Math.log(1 - random()) / rate) * 0.5
    const length = buf.length / sampleRate
    while (t < length) {
      write(Math.floor(t * sampleRate))
      const bunched = random() < cluster
      t += bunched ? 0.004 + random() * 0.03 : -Math.log(1 - random()) / rate
    }
  }

  function crackleInto(buf: Float32Array, s: Extract<SoundSource, { type: 'crackle' }>, random: () => number, sampleRate: number, pitchMul: number): void {
    buf.fill(0)
    eventsInto(buf, pick(s.rate, random, 12), s.cluster, random, sampleRate, (at) => {
      const freq = pickLog(s.pitch, random) * pitchMul
      const decay = pickLog(s.decay, random)
      const size = pick(s.size, random, 1)
      const res = new Resonator(freq, decay, 1, sampleRate)
      const n = Math.min(buf.length - at, Math.ceil(decay * sampleRate * 1.2) + 8)
      const burst = Math.max(2, Math.round(sampleRate * 0.0004))
      const sign = random() < 0.5 ? -1 : 1
      for (let i = 0; i < n; i++) {
        const x = i < burst ? (random() * 2 - 1) * 2 + (i === 0 ? sign * 3 : 0) : 0
        buf[at + i]! += res.process(x) * size * 4
      }
    })
  }

  function bubblesInto(buf: Float32Array, s: Extract<SoundSource, { type: 'bubbles' }>, random: () => number, sampleRate: number, pitchMul: number): void {
    buf.fill(0)
    eventsInto(buf, pick(s.rate, random, 40), 0.15, random, sampleRate, (at) => {
      const f0 = pickLog(s.pitch, random) * pitchMul
      const rise = pick(s.rise, random, 1.3)
      const decay = pickLog(s.decay, random)
      const size = pick(s.size, random, 1)
      const n = Math.min(buf.length - at, Math.ceil(decay * sampleRate * 1.3))
      let phase = 0
      const attack = sampleRate * 0.0006
      for (let i = 0; i < n; i++) {
        const t = i / sampleRate
        // Minnaert bubble: the pitch climbs as the bubble shrinks toward the surface.
        const f = f0 * (1 + (rise - 1) * Math.min(1, t / decay))
        phase += f / sampleRate
        const env = Math.min(1, i / attack) * Math.exp((-6.9 * t) / decay)
        buf[at + i]! += Math.sin(2 * Math.PI * phase) * env * size * 0.6
      }
    })
  }

  type ChirpShape = 'down' | 'up' | 'chevron' | 'warble' | 'trill'
  const CHIRPS: ChirpShape[] = ['down', 'up', 'chevron', 'warble', 'trill']

  /**
   * Bird song: calls of short chirps. Each chirp is a nearly pure whistle (a
   * little 2nd and 3rd harmonic) whose pitch follows a shape: a fast sweep
   * down or up, a chevron (up then down, the commonest songbird note), a
   * warble, or a trill (a run of very short repeated notes). A call keeps
   * one shape with small changes from note to note, as real songs do.
   */
  function birdsInto(buf: Float32Array, s: Extract<SoundSource, { type: 'birds' }>, random: () => number, sampleRate: number, pitchMul: number): void {
    buf.fill(0)
    const shapes = (s.shapes ?? CHIRPS) as ChirpShape[]
    const call = (at: number) => {
      const shape = shapes[Math.floor(random() * shapes.length)]!
      const trill = shape === 'trill'
      const notes = Math.max(1, Math.round(pick(s.notes, random, 3))) * (trill ? 4 : 1)
      const base = pickLog(s.pitch, random) * pitchMul
      const bend = 0.25 + random() * 0.5
      let cursor = at
      let level = pick(s.size, random, 1)
      for (let k = 0; k < notes && cursor < buf.length; k++) {
        const dur = pick(s.note, random, 0.08) * (trill ? 0.3 : 1) * (0.85 + random() * 0.3)
        const n = Math.min(buf.length - cursor, Math.round(dur * sampleRate))
        const f0 = base * (0.93 + random() * 0.14) * (trill ? 1 : 1 - k * 0.03)
        let phase = random()
        for (let i = 0; i < n; i++) {
          const x = i / n
          let f: number
          switch (shape) {
            case 'down':
              f = f0 * Math.pow(1 - bend * 0.55, Math.pow(x, 0.7))
              break
            case 'up':
              f = f0 * (1 - bend * 0.45) * Math.pow(1 / (1 - bend * 0.45), Math.pow(x, 1.3))
              break
            case 'chevron':
              f = f0 * (1 - bend * 0.35 + bend * 0.5 * Math.sin(Math.PI * x))
              break
            case 'warble':
              f = f0 * Math.pow(2, Math.sin(2 * Math.PI * x * 2.5) * bend * 0.6)
              break
            default:
              f = f0 * (1 - bend * 0.4 * x)
          }
          phase += f / sampleRate
          // Fast attack, rounded end; quieter at the ends of a sweep, as a syrinx does.
          const env = Math.pow(Math.sin(Math.PI * Math.min(1, x * 1.15)), 1.2) * (x < 0.08 ? x / 0.08 : 1)
          const p = 2 * Math.PI * phase
          const y = Math.sin(p) + 0.14 * Math.sin(2 * p) + 0.05 * Math.sin(3 * p)
          buf[cursor + i]! += y * env * level * 0.5
        }
        const gap = trill ? 0.006 + random() * 0.008 : 0.02 + random() * 0.06
        cursor += n + Math.round(gap * sampleRate)
        level *= trill ? 0.97 + random() * 0.06 : 0.85 + random() * 0.25
      }
    }
    if (s.calls) {
      const length = buf.length / sampleRate
      for (let c = 0; c < s.calls; c++) call(Math.floor(((c + random() * 0.25) / s.calls) * length * sampleRate * 0.9 + 0.01 * sampleRate))
    } else eventsInto(buf, pick(s.rate, random, 0.6), 0, random, sampleRate, call)
  }

  /** Crunch: tiny bursts of noise (Hann-windowed), densely packed; the layer's filters give them their color. */
  function grainsInto(buf: Float32Array, s: Extract<SoundSource, { type: 'grains' }>, random: () => number, sampleRate: number): void {
    buf.fill(0)
    eventsInto(buf, pick(s.rate, random, 800), s.cluster, random, sampleRate, (at) => {
      const n = Math.min(buf.length - at, Math.max(4, Math.round(pickLog(s.length, random) * sampleRate)))
      const size = pick(s.size, random, 1)
      for (let i = 0; i < n; i++) buf[at + i]! += (random() * 2 - 1) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * size
    })
  }

  /**
   * Stick-slip friction: the surface catches and slips again and again (a
   * hinge, a floorboard, a rope); each slip is a little click that rings
   * the material. The slip rate drifts and jitters, which is what makes a
   * creak a creak instead of a buzz.
   */
  function frictionInto(buf: Float32Array, s: Extract<SoundSource, { type: 'friction' }>, random: () => number, sampleRate: number, pitchMul: number): void {
    buf.fill(0)
    const base = pickLog(s.pitch, random) * pitchMul
    const ring = pick(s.ring, random, 0.6)
    const resonators = MATERIAL_MODES[s.material].map(([ratio, decay, gain]) => new Resonator(base * ratio * (1 + (random() * 2 - 1) * 0.02), decay * ring, gain, sampleRate))
    const r0 = pick(s.rate, random, 50)
    const r1 = s.to !== undefined ? pick(s.to, random, r0) : r0
    const drift = new Wander(random, 3, sampleRate)
    const length = buf.length
    const excite = new Float32Array(length)
    let t = 0
    while (t < length) {
      const k = t / length
      const rate = Math.max(2, r0 * Math.pow(r1 / r0, k) * (0.75 + 0.5 * drift.next()))
      const amp = 1 - s.jitter * 0.7 * random()
      const click = Math.max(2, Math.round(sampleRate * 0.0004))
      for (let i = 0; i < click && t + i < length; i++) excite[t + i] = (random() * 2 - 1) * amp * (1 - i / click)
      t += Math.max(1, Math.round((sampleRate / rate) * (1 + s.jitter * 0.8 * (random() * 2 - 1))))
    }
    for (let i = 0; i < length; i++) {
      let y = 0
      for (const r of resonators) y += r.process(excite[i]!)
      buf[i] = y * 6 + excite[i]! * 0.25
    }
  }

  function sourceInto(buf: Float32Array, source: SoundSource, random: () => number, sampleRate: number, pitchMul: number): void {
    switch (source.type) {
      case 'noise':
        return noiseInto(buf, source.color, random)
      case 'tone':
        return toneInto(buf, source, random, sampleRate, pitchMul)
      case 'modal':
        modalInto(buf, source, random, sampleRate, pitchMul)
        break
      case 'crackle':
        crackleInto(buf, source, random, sampleRate, pitchMul)
        break
      case 'bubbles':
        bubblesInto(buf, source, random, sampleRate, pitchMul)
        break
      case 'birds':
        birdsInto(buf, source, random, sampleRate, pitchMul)
        break
      case 'grains':
        grainsInto(buf, source, random, sampleRate)
        break
      case 'friction':
        frictionInto(buf, source, random, sampleRate, pitchMul)
        break
    }
    // Struck and event sources peak at 1 like noise and tones, so a layer's gain means the same for every source.
    let peak = 0
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]!))
    if (peak > 1e-9) for (let i = 0; i < buf.length; i++) buf[i]! /= peak
  }

  // --- envelopes and level shaping ---------------------------------------------------

  function applyEnvelope(buf: Float32Array, envelope: SoundEnvelope | undefined, random: () => number, sampleRate: number): void {
    const n = buf.length
    if (Array.isArray(envelope)) {
      const points = [...envelope].sort((a, b) => a[0] - b[0])
      let j = 0
      for (let i = 0; i < n; i++) {
        const t = i / sampleRate
        while (j < points.length - 2 && t > points[j + 1]![0]) j++
        const [t0, v0] = points[j]!
        const [t1, v1] = points[j + 1] ?? points[j]!
        const k = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 1
        buf[i]! *= t < t0 && j === 0 ? v0 : v0 + (v1 - v0) * k
      }
    } else {
      const attack = Math.max(0.0005, pick(envelope?.attack, random, 0.003)) * sampleRate
      const hold = pick(envelope?.hold, random, 0) * sampleRate
      const decay = envelope?.decay !== undefined ? Math.max(0.001, pick(envelope.decay, random)) * sampleRate : 0
      const sustain = envelope?.sustain ?? 0
      for (let i = 0; i < n; i++) {
        let g: number
        if (i < attack) g = i / attack
        else if (!decay || i < attack + hold) g = 1
        else g = sustain + (1 - sustain) * Math.exp((-6.9078 * (i - attack - hold)) / decay)
        buf[i]! *= g
      }
    }
    // Every layer ends without a click.
    const release = Math.max(0.002, Array.isArray(envelope) ? 0.002 : pick(envelope?.release, random, 0.01)) * sampleRate
    const r = Math.min(n, Math.round(release))
    for (let i = 0; i < r; i++) buf[n - 1 - i]! *= i / r
  }

  function applyModulation(buf: Float32Array, layer: SoundLayer, random: () => number, sampleRate: number): void {
    const trem = layer.tremolo
    const wander = layer.wander && layer.wander.depth > 0 ? new Wander(random, layer.wander.rate, sampleRate) : null
    if (!trem && !wander) return
    const phase = random()
    for (let i = 0; i < buf.length; i++) {
      let g = 1
      if (trem) {
        const p = phase + (i * trem.rate) / sampleRate
        const wave = trem.shape === 'square' ? Math.min(1, Math.max(0, Math.sin(2 * Math.PI * p) * 4 + 0.5)) : 0.5 + 0.5 * Math.sin(2 * Math.PI * p)
        g *= 1 - trem.depth * (1 - wave)
      }
      if (wander) g *= 1 - layer.wander!.depth * wander.next()
      buf[i]! *= g
    }
  }

  function applyDrive(buf: Float32Array, drive: number): void {
    if (!(drive > 0)) return
    const k = 1 + drive * 12
    const norm = 1 / Math.tanh(k)
    for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i]! * k) * norm
  }

  // --- reverb (Freeverb) ---------------------------------------------------------------

  const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
  const ALLPASSES = [556, 441, 341, 225]

  function reverbChannel(input: Float32Array, size: number, damp: number, sampleRate: number, spread: number): Float32Array {
    const scale = sampleRate / 44100
    const feedback = 0.7 + size * 0.28
    const d = damp * 0.4
    const out = new Float32Array(input.length)
    const combs = COMBS.map((len) => ({ buf: new Float32Array(Math.round((len + spread) * scale * (0.6 + size * 0.6))), i: 0, store: 0 }))
    const alls = ALLPASSES.map((len) => ({ buf: new Float32Array(Math.round((len + spread) * scale)), i: 0 }))
    for (let n = 0; n < input.length; n++) {
      const x = input[n]! * 0.015
      let y = 0
      for (const c of combs) {
        const o = c.buf[c.i]!
        c.store = o * (1 - d) + c.store * d
        c.buf[c.i] = x + c.store * feedback
        if (++c.i >= c.buf.length) c.i = 0
        y += o
      }
      for (const a of alls) {
        const o = a.buf[a.i]!
        a.buf[a.i] = y + o * 0.5
        if (++a.i >= a.buf.length) a.i = 0
        y = o - y
      }
      out[n] = y
    }
    return out
  }

  // --- rendering ---------------------------------------------------------------------



  /** Loop recipes render this much longer and fold the extra over the start. */
  function loopTail(doc: SoundDoc): number {
    return Math.min(1.5, doc.length / 3)
  }

  function renderLayer(out: Float32Array, layer: SoundLayer, random: () => number, sampleRate: number, total: number): void {
    const start = pick(layer.start, random, 0)
    const count = layer.repeat?.count ?? 1
    let offset = start
    let gainMul = 1
    let pitchMul = 1
    for (let r = 0; r < count; r++) {
      const length = layer.length !== undefined ? pick(layer.length, random) : total - offset
      const n0 = Math.round(offset * sampleRate)
      const n = Math.min(Math.round(length * sampleRate), out.length - n0)
      if (n > 0 && n0 >= 0) {
        const buf = new Float32Array(n)
        sourceInto(buf, layer.source, random, sampleRate, pitchMul)
        const filters = layer.filter ? (Array.isArray(layer.filter) ? layer.filter : [layer.filter]) : []
        for (const f of filters) applyFilter(buf, f, random, sampleRate)
        applyEnvelope(buf, layer.envelope, random, sampleRate)
        applyModulation(buf, layer, random, sampleRate)
        applyDrive(buf, layer.drive)
        const gain = pick(layer.gain, random, 1) * gainMul
        for (let i = 0; i < n; i++) out[n0 + i]! += buf[i]! * gain
      }
      if (!layer.repeat) break
      offset += pick(layer.repeat.every, random, 0.1)
      gainMul *= layer.repeat.gain
      pitchMul *= layer.repeat.pitch
    }
  }

  /** Dry mix of every layer: mono, or stereo with decorrelated copies and panned layers. */
  function renderDry(doc: SoundDoc, seed: number, sampleRate: number, seconds: number): Float32Array[] {
    const n = Math.max(1, Math.round(seconds * sampleRate))
    const layers = doc.layers ?? []
    if (!doc.stereo) {
      const out = new Float32Array(n)
      layers.forEach((layer, i) => renderLayer(out, layer, rng(seed + i * 977), sampleRate, seconds))
      return [out]
    }
    const left = new Float32Array(n)
    const right = new Float32Array(n)
    const w = doc.width
    layers.forEach((layer, i) => {
      if (layer.pan !== 0) {
        const mono = new Float32Array(n)
        renderLayer(mono, layer, rng(seed + i * 977), sampleRate, seconds)
        const a = ((layer.pan + 1) * Math.PI) / 4
        const gl = Math.cos(a) * Math.SQRT2
        const gr = Math.sin(a) * Math.SQRT2
        for (let k = 0; k < n; k++) {
          left[k]! += mono[k]! * gl
          right[k]! += mono[k]! * gr
        }
        return
      }
      // Two takes of the same layer (other random choices) make the width.
      const a = new Float32Array(n)
      const b = new Float32Array(n)
      renderLayer(a, layer, rng(seed + i * 977), sampleRate, seconds)
      renderLayer(b, layer, rng(seed + i * 977 + 50_021), sampleRate, seconds)
      const same = (1 + w) / 2
      const other = (1 - w) / 2
      for (let k = 0; k < n; k++) {
        left[k]! += a[k]! * same + b[k]! * other
        right[k]! += b[k]! * same + a[k]! * other
      }
    })
    return [left, right]
  }

  /** Folds a rendering of `length + tail` seconds into one seamless cycle of `length`. */
  function foldLoop(channel: Float32Array, cycle: number): Float32Array {
    const tail = channel.length - cycle
    const out = channel.slice(0, cycle)
    for (let i = 0; i < tail && i < cycle; i++) {
      const k = i / tail
      // Equal power: the start fades in while the rendered tail (which continues the end) fades out.
      out[i] = channel[i]! * Math.sin((k * Math.PI) / 2) + channel[cycle + i]! * Math.cos((k * Math.PI) / 2)
    }
    return out
  }

  /** Renders a recipe. A sound without layers renders silence. */
  function renderSound(doc: SoundDoc, options: RenderOptions): RenderedSound {
    const sampleRate = options.sampleRate
    const seed = (options.seed ?? hashText(doc.name)) >>> 0
    const cycle = Math.max(1, Math.round(doc.length * sampleRate))
    let channels: Float32Array[]
    if (doc.loop) {
      const tail = loopTail(doc)
      channels = renderDry(doc, seed, sampleRate, doc.length + tail).map((c) => foldLoop(c, cycle))
    } else {
      channels = renderDry(doc, seed, sampleRate, doc.length).map((c) => (c.length === cycle ? c : c.slice(0, cycle)))
    }

    if (doc.reverb && doc.reverb.mix > 0) {
      const { size, damp, mix } = doc.reverb
      channels = channels.map((dry, ch) => {
        // Loops: the reverb runs over two cycles and the second is kept, so its tail wraps around.
        const input = doc.loop ? concat(dry, dry) : dry
        const wet = reverbChannel(input, size, damp, sampleRate, ch * 23)
        const from = doc.loop ? dry.length : 0
        const out = new Float32Array(dry.length)
        for (let i = 0; i < dry.length; i++) out[i] = dry[i]! * (1 - mix * 0.5) + wet[from + i]! * mix * 3
        return out
      })
    }

    let peak = 0
    for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]!))
    const rawPeak = peak
    if (!doc.loop) {
      // A click-free end.
      const fade = Math.min(cycle, Math.round(sampleRate * 0.012))
      for (const c of channels) for (let i = 0; i < fade; i++) c[cycle - 1 - i]! *= i / fade
    }
    normalize(channels, doc.loop, sampleRate)
    return { channels, sampleRate, loop: doc.loop, rawPeak }
  }

  function concat(a: Float32Array, b: Float32Array): Float32Array {
    const out = new Float32Array(a.length + b.length)
    out.set(a)
    out.set(b, a.length)
    return out
  }

  /** Loudness of one-shots: their loudest 50 ms sits at -12 dBFS RMS. */
  const ONE_SHOT_LEVEL = 0.25
  /** Loudness of loops: -18 dBFS RMS over the cycle. */
  const LOOP_LEVEL = 0.126
  /** Nothing peaks above -1 dBFS. */
  const PEAK_LEVEL = 0.89

  /**
   * Levels every rendering the same way, so a sound's `volume` alone sets how
   * loud it plays: one-shots by their loudest 50 ms, loops by their average,
   * neither peaking above -1 dBFS (sharp clicks end up a little quieter).
   */
  function normalize(channels: Float32Array[], loop: boolean, sampleRate = 48000): void {
    let peak = 0
    let sum = 0
    let count = 0
    for (const c of channels) {
      for (let i = 0; i < c.length; i++) {
        const v = c[i]!
        peak = Math.max(peak, Math.abs(v))
        sum += v * v
      }
      count += c.length
    }
    if (!(peak > 1e-9)) return
    let level = 0
    if (loop) level = Math.sqrt(sum / Math.max(1, count))
    else {
      const win = Math.max(1, Math.round(sampleRate * 0.05))
      for (const c of channels) {
        let acc = 0
        for (let i = 0; i < c.length; i++) {
          acc += c[i]! * c[i]!
          if (i >= win) acc -= c[i - win]! * c[i - win]!
          if (i >= win - 1 || i === c.length - 1) level = Math.max(level, Math.sqrt(Math.max(0, acc) / Math.min(win, i + 1)))
        }
      }
    }
    const gain = Math.min(PEAK_LEVEL / peak, (loop ? LOOP_LEVEL : ONE_SHOT_LEVEL) / Math.max(1e-9, level))
    for (const c of channels) for (let i = 0; i < c.length; i++) c[i]! *= gain
  }

  /** Seeds of a sound's variants: stable for the name, different for each. */
  function variantSeeds(doc: SoundDoc, salt = ''): number[] {
    const base = hashText(doc.name + salt)
    return Array.from({ length: doc.variation.variants }, (_, i) => (base + i * 7919) >>> 0)
  }

  /** Every variant of a recipe. */
  function renderVariants(doc: SoundDoc, sampleRate: number, salt = ''): RenderedSound[] {
    return variantSeeds(doc, salt).map((seed) => renderSound(doc, { sampleRate, seed }))
  }

  return { rng, hashText, pick, pickLog, noiseInto, applyFilter, Biquad, MATERIAL_MODES, renderSound, ONE_SHOT_LEVEL, LOOP_LEVEL, PEAK_LEVEL, normalize, variantSeeds, renderVariants }
}

const core = synthCore()
export const { rng, hashText, pick, pickLog, noiseInto, applyFilter, Biquad, MATERIAL_MODES, renderSound, ONE_SHOT_LEVEL, LOOP_LEVEL, PEAK_LEVEL, normalize, variantSeeds, renderVariants } = core
export type Biquad = InstanceType<typeof core.Biquad>

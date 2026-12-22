/**
 * Things that sound, worked out from what they are: a struck object, a blast, an engine, a throat;
 * and reading a recording at any speed. What a program gets of them is in ./dsp.ts.
 */
import { Biquad, hashText, noiseInto, pick, pickLog, rng } from '../sound/synth'

/** A number, or [lowest, highest] to pick from. */
export type Range = number | [number, number]

export const HIT_MATERIALS = ['steel', 'brass', 'aluminium', 'wood', 'plywood', 'stone', 'concrete', 'glass', 'ceramic', 'plastic', 'bone', 'ice', 'rubber'] as const
export const HIT_SHAPES = ['bar', 'plate', 'tube', 'shell', 'block', 'box', 'membrane'] as const
export const VOWEL_NAMES = ['a', 'e', 'i', 'o', 'u'] as const

export interface HitOptions {
  material?: (typeof HIT_MATERIALS)[number]
  shape?: (typeof HIT_SHAPES)[number]
  /** Longest side and thickness, meters. */
  size?: Range
  thickness?: Range
  /** Tunes the lowest resonance, Hz (left out: what the object would have). */
  pitch?: Range
  /** 0 the resonances of the object as they are, 1 whole multiples of the lowest: it plays a note, like a bar in a vibraphone. */
  tuned?: number
  /** 0 a fist, 0.5 wood, 1 steel on steel. */
  hardness?: Range
  /** 0 a clean tap, 1 gritty. */
  grit?: Range
  /** 1 as the material, 4 held in a hand, 0.5 hanging free. */
  damping?: Range
  bounces?: number
  bounceTime?: Range
}
export interface BlastOptions {
  /** 0.02 a pistol, 1 a grenade, 20 a car, 200 a building. */
  size?: Range
  tail?: Range
  bright?: Range
  roar?: Range
}
export interface EngineOptions {
  rpm?: Range
  cylinders?: number
  uneven?: number
  load?: Range
  /** Exhaust, meters. */
  pipe?: Range
  muffler?: Range
  mechanical?: number
  rough?: number
}
export interface VoiceOptions {
  pitch?: Range
  to?: Range
  /** [0..1 of its length, semitones] points. */
  contour?: [number, number][]
  /** 0.4 a small animal, 1 a person, 2 a bear, 4 a dragon. */
  size?: Range
  vowel?: (typeof VOWEL_NAMES)[number]
  toVowel?: (typeof VOWEL_NAMES)[number]
  rough?: Range
  growl?: Range
  breath?: Range
}

const TAU = Math.PI * 2
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x))

function named<T>(table: Record<string, T>, name: string, what: string): T {
  if (!Object.hasOwn(table, name)) throw new TypeError(`${what} "${name}" does not exist. There are: ${Object.keys(table).join(', ')}.`)
  return table[name]!
}

/** Reads `data` at any (fractional) place and speed without aliasing: a windowed sinc, narrower when sped up. */
export function reader(data: Float32Array, rate: number): (at: number) => number {
  const cutoff = Math.min(1, 0.96 / Math.max(0.96, rate))
  const half = Math.ceil(8 / cutoff)
  const steps = 256
  const table = new Float32Array(half * steps + 2)
  for (let i = 0; i < table.length; i++) {
    const x = i / steps
    const window = x >= half ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * x) / half)
    table[i] = (x === 0 ? cutoff : Math.sin(Math.PI * x * cutoff) / (Math.PI * x)) * window
  }
  return (at) => {
    const from = Math.floor(at) - half + 1
    let y = 0
    for (let k = Math.max(0, from); k < from + half * 2 && k < data.length; k++) {
      const d = Math.abs(at - k) * steps
      const j = d | 0
      if (j < half * steps) y += data[k]! * (table[j]! + (table[j + 1]! - table[j]!) * (d - j))
    }
    return y
  }
}

// --- struck objects ----------------------------------------------------------------

/** [speed of sound along the material m/s, losses per cycle, steady losses 1/s, extra losses high up]. */
const MATERIALS: Record<string, [number, number, number, number]> = {
  steel: [5100, 0.0011, 1.2, 0.25],
  brass: [3500, 0.0016, 1.4, 0.3],
  aluminium: [5000, 0.0018, 2, 0.35],
  wood: [3800, 0.013, 24, 1.2],
  plywood: [2900, 0.02, 42, 1.6],
  stone: [3300, 0.009, 34, 1],
  concrete: [3000, 0.015, 60, 1.6],
  glass: [5300, 0.0022, 4, 0.5],
  ceramic: [4600, 0.003, 7, 0.7],
  plastic: [1700, 0.035, 45, 2],
  bone: [3000, 0.016, 34, 1.2],
  ice: [3200, 0.007, 14, 1],
  rubber: [160, 0.1, 60, 4],
}

interface Mode {
  f: number
  /** How the resonance moves over the object, one way and the other (n below 0: air inside). */
  m: number
  n: number
}

/** The resonances of an object, lowest first. */
function modesOf(shape: string, size: number, thickness: number, c: number, random: () => number, top: number): Mode[] {
  const out: Mode[] = []
  const add = (f: number, m: number, n: number): void => {
    if (f > 18 && f < top) out.push({ f, m, n })
  }
  // Real things are never the ideal shape: every resonance sits a little off.
  const off = (): number => 1 + (random() - 0.5) * 0.05
  if (shape === 'bar' || shape === 'tube') {
    const radius = size * 0.045
    const f1 = (1.028 * (shape === 'bar' ? thickness : radius * 2.45) * c) / (size * size)
    for (let n = 1; n < 40; n++) {
      const f = f1 * (n === 1 ? 1 : ((2 * n + 1) / 3.011) ** 2)
      add(f * off(), n, 0)
      // It also bends the other way and twists.
      add(f * (1.17 + random() * 0.2), n, 1)
    }
    if (shape === 'tube') for (let m = 2; m < 12; m++) add(((c * thickness * 0.0459 * (m * m - 1)) / (radius * radius)) * (m / Math.sqrt(m * m + 1)) * off(), 1 + (m % 3), m)
  } else if (shape === 'membrane') {
    const zeros = [2.405, 3.832, 5.136, 5.52, 6.38, 7.016, 7.588, 8.417, 8.654, 8.771, 9.761, 10.173, 11.065, 11.62, 11.792, 12.339, 13.015, 13.324, 14.373, 14.796]
    zeros.forEach((z, i) => add(((62 / size) * (z / 2.405)) * off(), 1 + (i % 4), i % 3))
  } else if (shape === 'block') {
    const sides = [size, size * 0.72, Math.max(size * 0.3, thickness)]
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) for (let k = 0; k < 6; k++) if (i + j + k > 0) add(0.42 * c * Math.hypot(i / sides[0]!, j / sides[1]!, k / sides[2]!) * off(), i, j)
  } else {
    // Plates; shells are curved ones, stiffer low down; boxes are plates around air.
    const a = size
    const b = size * (shape === 'plate' ? 0.71 : 0.83)
    const stiff = shape === 'shell' ? (0.055 * c) / size : 0
    for (let m = 1; m < 26; m++) {
      for (let n = 1; n < 26; n++) {
        const f = 0.4534 * c * thickness * ((m / a) ** 2 + (n / b) ** 2)
        if (f > top) break
        add(Math.hypot(f, stiff) * off(), m, n)
      }
    }
    if (shape === 'box') for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i + j > 0) add(172 * Math.hypot(i / a, j / b) * off(), i, -1 - j)
  }
  return out.sort((x, y) => x.f - y.f)
}

const USUAL_THICKNESS: Record<string, number> = { bar: 0.03, tube: 0.004, shell: 0.008, box: 0.018, block: 0.4 }

/** An object that is hit: its resonances follow from material, shape and size, and every call hits it in another place. */
export function hitInto(buf: Float32Array, options: HitOptions, random: () => number, sampleRate: number): void {
  const s = { material: 'steel', shape: 'plate', size: 0.4, hardness: 0.6, grit: 0.2, damping: 1, bounces: 0, bounceTime: 0.12, ...options }
  const size = Math.max(0.01, pickLog(s.size, random))
  const [c, loss, steady, high] = named(MATERIALS, s.material, 'material')
  const thickness = s.thickness !== undefined ? pickLog(s.thickness, random) : size * (USUAL_THICKNESS[s.shape] ?? 0.012)
  // One object: its resonances stay the same for every hit; where it is hit does not.
  const object = rng(hashText(s.material + s.shape))
  if (!(HIT_SHAPES as readonly string[]).includes(s.shape)) throw new TypeError(`shape "${s.shape}" does not exist. There are: ${HIT_SHAPES.join(', ')}.`)
  let modes = modesOf(s.shape, size, thickness, c, object, Math.min(19000, sampleRate * 0.45))
  if (!modes.length) modes = [{ f: 200, m: 1, n: 1 }]
  const limit = 72
  if (modes.length > limit) {
    // All the low ones, then thinned out toward the top.
    const keep = modes.slice(0, 36)
    const rest = modes.slice(36)
    for (let i = 0; i < limit - 36; i++) keep.push(rest[Math.floor((i / (limit - 36)) ** 1.6 * rest.length)]!)
    modes = [...new Set(keep)]
  }
  const tune = s.pitch !== undefined ? pickLog(s.pitch, random) / modes[0]!.f : 1
  const tuned = clamp(s.tuned ?? 0, 0, 1)
  const damping = pick(s.damping, random, 1)
  const hardness = clamp(pick(s.hardness, random, 0.6), 0, 1)
  const grit = clamp(pick(s.grit, random, 0.2), 0, 1)
  // The blows: the first, and bounces that get closer and softer.
  const blows = [{ at: 0, force: 1, x: 0.12 + random() * 0.76, y: 0.12 + random() * 0.76 }]
  let gap = pick(s.bounceTime, random, 0.12)
  let t = 0
  let force = 1
  for (let i = 0; i < s.bounces; i++) {
    t += gap * (0.75 + random() * 0.5)
    gap *= 0.62 + random() * 0.26
    force *= 0.5 + random() * 0.35
    blows.push({ at: Math.round(t * sampleRate), force, x: random(), y: random() })
  }
  const pushes = blows.map((blow) => {
    // Contact lasts from 6 ms (soft) to 60 microseconds (steel on steel); lighter blows last a little longer.
    const seconds = 0.006 * Math.pow(0.01, hardness) * Math.pow(blow.force, -0.2)
    const n = Math.max(2, Math.round(seconds * sampleRate))
    const extra = Math.round(n * (1 + grit * 5))
    const shape = new Float32Array(extra)
    for (let i = 0; i < extra; i++) {
      const main = i < n ? Math.pow(Math.sin((Math.PI * (i + 0.5)) / n), 1.5) : 0
      shape[i] = (blow.force * (main + (random() * 2 - 1) * grit * 0.7 * Math.exp((-3 * i) / extra))) / Math.sqrt(n)
    }
    return { ...blow, shape }
  })
  buf.fill(0)
  const n = buf.length
  const last = pushes[pushes.length - 1]!
  const drive = new Float32Array(n)
  for (const mode of modes) {
    // An instrument maker files a bar until its resonances are multiples of the lowest.
    const place = mode.f / modes[0]!.f
    const f = mode.f * tune * (tuned ? (Math.max(1, Math.round(place)) / place) ** tuned : 1)
    const beat = (0.0008 + object() * 0.003) * (object() < 0.5 ? -1 : 1)
    if (f > sampleRate * 0.46) continue
    // Losses: the same share of every cycle, a steady part (what holds it), and more high up.
    const rate = damping * (Math.PI * loss * f + steady + high * (f / 1000) ** 1.5)
    const r = Math.exp(-rate / sampleRate)
    // Low resonances of small things move little air.
    const heard = f / (f + 110 / size)
    const end = Math.min(n, Math.ceil((9 / rate) * sampleRate) + last.at + last.shape.length)
    drive.fill(0, 0, end)
    for (const push of pushes) {
      const over = mode.n < 0 ? 0.6 : Math.abs(Math.cos(mode.m * Math.PI * push.x)) * (mode.n > 0 ? Math.abs(Math.cos(mode.n * Math.PI * push.y)) : 1)
      const w = (over * 0.9 + 0.1) * heard
      for (let i = 0; i < push.shape.length && push.at + i < end; i++) drive[push.at + i]! += push.shape[i]! * w
    }
    // Every resonance is a pair a hair apart, which is why real things shimmer as they ring.
    for (const [ratio, level] of [[1, 0.65], [1 + beat, 0.35]] as [number, number][]) {
      const w = (TAU * f * ratio) / sampleRate
      const c1 = 2 * r * Math.cos(w)
      const c2 = -r * r
      const g = Math.sin(w) * level
      let y1 = 0
      let y2 = 0
      for (let i = 0; i < end; i++) {
        const y = c1 * y1 + c2 * y2 + drive[i]!
        y2 = y1
        y1 = y
        buf[i]! += y * g
      }
    }
  }
  // The blow itself is heard too: two things stopping each other.
  for (const push of pushes) {
    let before = 0
    for (let i = 0; i < push.shape.length && push.at + i < n; i++) {
      buf[push.at + i]! += (push.shape[i]! - before) * 0.8
      before = push.shape[i]!
    }
  }
}

// --- blasts ------------------------------------------------------------------------

/** A pressure wave: the wave itself, then hot gas roaring as it cools. */
export function blastInto(buf: Float32Array, options: BlastOptions, random: () => number, sampleRate: number): void {
  const s = { size: 1, bright: 0.6, roar: 0.6, ...options }
  const scale = Math.cbrt(Math.max(0.001, pickLog(s.size, random)))
  const bright = clamp(pick(s.bright, random, 0.6), 0, 1)
  const roar = clamp(pick(s.roar, random, 0.6), 0, 1)
  const push = 0.0042 * scale
  const tail = s.tail !== undefined ? pickLog(s.tail, random) : 0.16 + 0.42 * scale
  const n = buf.length
  buf.fill(0)
  // The wave (Friedlander: a jump up, a fall through zero, a slow pull back), and the ground's answer.
  const wave = (at: number, level: number, dull: number): void => {
    const lp = new Biquad()
    lp.set('lowpass', dull, 0.6, 0, sampleRate)
    const len = Math.min(n - at, Math.ceil(push * 9 * sampleRate))
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate / push
      buf[at + i]! += lp.process((1 - t) * Math.exp(-1.1 * t)) * level
    }
  }
  wave(0, 1, 2500 + bright * 17000)
  wave(Math.round((0.0025 + 0.004 * scale * (0.7 + random() * 0.6)) * sampleRate), 0.55, 1200 + bright * 5000)
  // Hot gas: a roar that starts bright and sinks as it cools, in uneven surges.
  const gas = new Float32Array(n)
  noiseInto(gas, 'pink', random)
  const low = new Float32Array(n)
  noiseInto(low, 'brown', random)
  const lp1 = new Biquad()
  const lp2 = new Biquad()
  const body = new Biquad()
  let surge = 1
  let surgeTo = 1
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    if (i % 32 === 0) {
      const cool = Math.exp((-3.2 * t) / tail)
      const f = 90 + (1600 + bright * 13000) * cool * cool + 700 * cool
      lp1.set('lowpass', f, 0.6, 0, sampleRate)
      lp2.set('lowpass', f * 1.6, 0.6, 0, sampleRate)
      body.set('lowpass', 70 / Math.pow(scale, 0.35) + 160 * cool, 0.9, 0, sampleRate)
      if (random() < 0.03) surgeTo = 0.45 + random() * 0.9
      surge += (surgeTo - surge) * 0.05
    }
    const env = Math.min(1, t / (0.0012 + 0.003 * scale)) * Math.exp((-6 * t) / tail)
    const g = lp2.process(lp1.process(gas[i]! * 3)) * surge
    const deep = body.process(low[i]!) * 2.2 * Math.min(1, scale + 0.25)
    buf[i]! += Math.tanh((g + deep) * 1.7) * env * roar * 0.95
  }
}

// --- engines -----------------------------------------------------------------------

/** A piston engine, firing stroke by stroke through its exhaust. `cycle`: seconds that hold whole turns, so they can go round. */
export function engineInto(buf: Float32Array, options: EngineOptions, random: () => number, sampleRate: number, cycle: number | null): void {
  const s = { rpm: 1500, cylinders: 4, uneven: 0.2, load: 0.5, pipe: 1.6, muffler: 0.5, mechanical: 0.3, rough: 0.25, ...options }
  const n = buf.length
  let turns = pickLog(s.rpm, random) / 120
  // A loop holds whole cycles, so its end is its start.
  if (cycle) turns = Math.max(1, Math.round(turns * cycle)) / cycle
  const load = clamp(pick(s.load, random, 0.5), 0, 1)
  const muffler = clamp(pick(s.muffler, random, 0.5), 0, 1)
  const pipe = Math.max(0.05, pickLog(s.pipe, random))
  const machine = rng(4421 + s.cylinders)
  const N = s.cylinders
  const cylinders = Array.from({ length: N }, (_, i) => ({ at: (i + (i > 0 ? (machine() - 0.5) * s.uneven * 0.95 : 0)) / N, level: 1 - machine() * (0.1 + s.uneven * 0.3), tone: 0.8 + machine() * 0.4 }))
  if (N === 2) cylinders[1]!.at = 0.5 - 0.125 * s.uneven
  const pulses = new Float32Array(n)
  const gate = new Float32Array(n)
  const cycleSamples = sampleRate / turns
  const width = Math.min(0.0024, 0.32 / N / turns) * (1.25 - 0.5 * load) * sampleRate
  for (let turn = 0; turn * cycleSamples < n; turn++) {
    for (const cylinder of cylinders) {
      const at = Math.round((turn + cylinder.at) * cycleSamples)
      const level = cylinder.level * (1 - s.rough * 0.5 * random()) * (0.4 + 0.6 * load)
      const w = width * cylinder.tone
      const len = Math.ceil(w * 9)
      for (let i = 0; i < len && at + i < n; i++) {
        const t = i / w
        const p = t * Math.exp(1 - t) * level
        pulses[at + i]! += p - 0.32 * (t / 3) * Math.exp(1 - t / 3) * level
        gate[at + i]! += p
      }
    }
  }
  // Exhaust: pressure runs down the pipe, and part comes back upside down.
  const delay = Math.max(2, (2 * pipe * sampleRate) / 480)
  const line = new Float32Array(Math.ceil(delay) + 2)
  let li = 0
  let back = 0
  let flowed = 0
  const hiss = new Float32Array(n)
  noiseInto(hiss, 'white', random)
  const band = (type: 'bandpass' | 'lowpass' | 'peak', f: number, q: number, gain = 0) => {
    const b = new Biquad()
    b.set(type, f, q, gain, sampleRate)
    return b
  }
  const open = 260 + (1 - muffler) * 5200 + load * 900
  const jet = band('bandpass', 1400 + 1800 * load, 0.5)
  const quiet1 = band('lowpass', open, 0.7)
  const quiet2 = band('lowpass', open * 2.2, 0.7)
  const box = band('peak', 120 + 60 / pipe, 0.9, 5)
  const metal = band('bandpass', 2900, 1.2)
  const metal2 = band('bandpass', 5200, 2.5)
  const intake = band('bandpass', 420 + 500 * load, 0.8)
  const drive = 1.2 + load * 2.6
  for (let i = 0; i < n; i++) {
    const x = pulses[i]! + jet.process(hiss[i]!) * gate[i]! * (0.25 + 0.75 * load)
    const j = li - delay + line.length * 2
    const j0 = Math.floor(j)
    const o = line[j0 % line.length]! + (line[(j0 + 1) % line.length]! - line[j0 % line.length]!) * (j - j0)
    back += (o - back) * 0.45
    const y = x - back * 0.62
    line[li] = y
    li = (li + 1) % line.length
    // What leaves the pipe is heard as the change of its flow, so the edge of each stroke counts more than its push.
    const radiated = (y - flowed * 0.96) * 2.2
    flowed = y
    const exhaust = Math.tanh(quiet2.process(quiet1.process(radiated)) * drive) / Math.tanh(drive)
    // Valves and gears tick twice as often as it fires.
    const turn = (i / cycleSamples) * N * 2
    const tick = Math.exp(-9 * (turn - Math.floor(turn))) * (0.7 + 0.3 * Math.sin((Math.floor(turn) % (N * 2)) * 2.4))
    const parts = (metal.process(hiss[i]!) + metal2.process(hiss[(i + 977) % n]!) * 0.7) * tick * s.mechanical * 0.5
    const air = intake.process(hiss[(i + 4001) % n]!) * (0.4 + 0.6 * Math.sin(Math.PI * (turn / 2 - Math.floor(turn / 2)))) * load * 0.35
    buf[i] = box.process(exhaust) + parts + air
  }
}

// --- throats -----------------------------------------------------------------------

/** Vowels of an adult: the first three resonances, Hz. */
const VOWELS: Record<string, [number, number, number]> = { a: [730, 1090, 2440], e: [530, 1840, 2480], i: [270, 2290, 3010], o: [570, 840, 2410], u: [300, 870, 2240] }

/** A throat: pitch from the folds, vowels from the mouth, a growl from both. */
export function voiceInto(buf: Float32Array, options: VoiceOptions, random: () => number, sampleRate: number): void {
  const s = { pitch: 110, size: 1, vowel: 'a', rough: 0.3, growl: 0, breath: 0.15, ...options }
  const n = buf.length
  const f0 = pickLog(s.pitch, random)
  const f1 = s.to !== undefined ? pickLog(s.to, random) : f0
  const size = Math.max(0.1, pickLog(s.size, random))
  const rough = clamp(pick(s.rough, random, 0.3), 0, 1)
  const growl = clamp(pick(s.growl, random, 0), 0, 1)
  const breath = clamp(pick(s.breath, random, 0.15), 0, 1)
  const contour = s.contour ? [...s.contour].sort((a, b) => a[0] - b[0]) : null
  const bend = (k: number): number => {
    if (!contour) return 0
    let i = 0
    while (i < contour.length - 2 && k > contour[i + 1]![0]) i++
    const [a, va] = contour[i]!
    const [b, vb] = contour[i + 1]!
    const x = b > a ? clamp((k - a) / (b - a), 0, 1) : 1
    return va + (vb - va) * (x * x * (3 - 2 * x))
  }
  const from = named(VOWELS, s.vowel, 'vowel')
  const to = named(VOWELS, s.toVowel ?? s.vowel, 'vowel')
  // Longer throats sit lower, but not in step with body size.
  const tract = Math.pow(size, -0.62)
  const bank = Array.from({ length: 5 }, () => new Biquad())
  const gains = [1, 0.62, 0.34, 0.2, 0.12]
  const chest = new Biquad()
  chest.set('peak', 170 * tract, 0.9, 8, sampleRate)
  let phase = random()
  let pulse = 1
  let weak = 1
  let drift = 0
  let flutter = random()
  let flutterRate = 24
  let air = 0
  for (let i = 0; i < n; i++) {
    const k = i / n
    if (i % 32 === 0) {
      for (let j = 0; j < 5; j++) {
        const base = j < 3 ? from[j]! + (to[j]! - from[j]!) * k : j === 3 ? 3350 : 4200
        bank[j]!.set('bandpass', base * tract * (1 + 0.02 * Math.sin(k * 19 + j)), (4.5 + j * 1.6) * (1 - 0.35 * rough), 0, sampleRate)
      }
      drift += (random() - 0.5) * 0.02 - drift * 0.03
      flutterRate += (random() - 0.5) * 3 + (24 / Math.sqrt(size) - flutterRate) * 0.05
    }
    phase += (f0 * Math.pow(f1 / f0, k) * Math.pow(2, bend(k) / 12) * (1 + drift)) / sampleRate
    if (phase >= 1) {
      phase -= 1
      // Rough folds never close the same way twice; every other stroke is weaker, an octave under the voice.
      weak = -weak
      pulse = 1 - rough * (0.75 * random() + (weak > 0 ? 0.35 : 0))
      phase += rough * (random() - 0.5) * 0.22
    }
    const p = Math.max(0, phase)
    // Air through the folds (Rosenberg): opens slowly, shuts fast. Its slope is what the mouth hears.
    const flow = p < 0.42 ? 0.5 - 0.5 * Math.cos((Math.PI * p) / 0.42) : p < 0.58 ? Math.cos((Math.PI * (p - 0.42)) / 0.32) : 0
    const slope = p < 0.42 ? Math.sin((Math.PI * p) / 0.42) * 0.38 : p < 0.58 ? -Math.sin((Math.PI * (p - 0.42)) / 0.32) : 0
    flutter += flutterRate / sampleRate
    const shake = growl > 0 ? 1 - growl * (0.5 + 0.5 * Math.sin(TAU * flutter) * (0.8 + 0.2 * Math.sin(TAU * flutter * 0.37))) : 1
    air += (random() * 2 - 1 - air) * 0.6
    const x = (slope * pulse * (1 - breath * 0.6) + air * (breath * 0.5 + rough * 0.45) * (0.25 + flow)) * shake
    const hot = Math.tanh(x * (1.4 + rough * 5))
    let y = 0
    for (let j = 0; j < 5; j++) y += bank[j]!.process(hot) * gains[j]!
    buf[i] = Math.tanh(chest.process(y) * (1.2 + rough * 3.2))
  }
}

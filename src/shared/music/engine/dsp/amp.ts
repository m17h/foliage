/**
 * A guitar amplifier worked out from the circuits of the well-known ones, sample by sample: tube
 * stages with their own load lines (the published 12AX7 model of N. Koren), the passive tone control
 * network between them (the transfer function of Yeh and Smith), a power amp whose supply gives way
 * under load, and a cabinet. No recording of anyone's amplifier is in it. Measured against captures
 * of real amps while it was made: docs/research/2026-12-21-real-instruments.md.
 */
import { RealFFT } from './fft'
import { Halfband } from './twice'

export type AmpModel = 'clean' | 'crunch' | 'high-gain'
export type CabinetKind = 'closed' | 'open' | 'none'

/** Knobs from 0 to 10, 5 in the middle. */
export interface AmpSettings {
  model: AmpModel
  drive: number
  bass: number
  mid: number
  treble: number
  presence: number
}

export const AMP_MODELS: readonly AmpModel[] = ['clean', 'crunch', 'high-gain']
export const CABINETS: readonly CabinetKind[] = ['closed', 'open', 'none']

/** Four times the samples: what the tubes add above hearing is gone before it can fold back. */
const TIMES = 4
const CHUNK = 128
/** Samples the sound comes out late. */
export const AMP_DELAY = 26

// --- tubes ------------------------------------------------------------------------------------------

/** Current through half a 12AX7 (A) at a plate and a grid voltage against its cathode. */
function current(plate: number, grid: number): number {
  const mu = 100, ex = 1.4, kg = 1060, kp = 600, kvb = 300
  const e = (plate / kp) * Math.log1p(Math.exp(kp * (1 / mu + grid / Math.sqrt(kvb + plate * plate))))
  return e > 0 ? (2 * e ** ex) / kg : 0
}

const TABLE = 4096
/** Grid volts the tables cover: [-RANGE, RANGE). */
const RANGE = 16

/** Plate swing (V, upside down as in a tube) of a stage for every grid voltage, with its resistors. */
function stageTable(supply: number, plateLoad: number, cathode: number, bypassed: boolean): Float64Array {
  const solve = (grid: number, held: number | null): { plate: number; amps: number } => {
    // The current that fits both the tube and its resistors.
    let low = 0
    let high = supply / plateLoad
    for (let k = 0; k < 50; k++) {
      const amps = (low + high) / 2
      const under = held ?? amps * cathode
      if (current(Math.max(0, supply - amps * plateLoad - under), grid - under) > amps) low = amps
      else high = amps
    }
    return { plate: supply - low * plateLoad, amps: low }
  }
  const rest = solve(0, null)
  const held = bypassed ? rest.amps * cathode : null
  const bias = rest.amps * cathode
  const table = new Float64Array(TABLE + 1)
  for (let i = 0; i <= TABLE; i++) {
    const v = (i / TABLE) * 2 * RANGE - RANGE
    // Above its cathode the grid draws current and hardly follows.
    const over = v - bias
    const grid = v - 0.92 * 0.12 * Math.log1p(Math.exp(Math.min(500, over / 0.12)))
    table[i] = solve(grid, held).plate - rest.plate
  }
  // Silence in is silence out.
  const middle = table[TABLE / 2]!
  return table.map((v) => v - middle)
}

const tables = new Map<string, Float64Array>()
function tableOf(cathode: number, bypassed: boolean): Float64Array {
  const key = `${cathode}/${bypassed}`
  let table = tables.get(key)
  if (!table) tables.set(key, (table = stageTable(300, 100_000, cathode, bypassed)))
  return table
}

/** Cathode volts at rest: where the grid starts to draw current. */
const BIAS: Record<number, number> = { 820: 0.95, 1500: 1.3, 2700: 1.75, 10_000: 3, 39_000: 4.1 }

interface StageSpec {
  /** What is left of the stage before, dB. */
  level: number
  /** Hz: the coupling capacitor lets nothing lower through. */
  low: number
  /** Hz: the tube's own capacitance. */
  high: number
  /** Highs that go round the resistor before the grid: from Hz, by dB. */
  bright?: [number, number]
  /** Lows the small cathode capacitor holds back: under Hz, by dB. */
  thin?: [number, number]
  cathode: 820 | 1500 | 2700 | 10_000 | 39_000
  bypassed: boolean
}

/** A first-order filter with room for its state. */
class First {
  private z = 0
  constructor(private readonly b0: number, private readonly b1: number, private readonly a1: number) {}
  run(x: Float64Array, n: number): void {
    const { b0, b1, a1 } = this
    let { z } = this
    for (let i = 0; i < n; i++) {
      const y = b0 * x[i]! + z
      z = b1 * x[i]! - a1 * y + 1e-24
      x[i] = y
    }
    this.z = z
  }
}
/** (b1 s + b0) / (a1 s + a0), s in rad/s, by the bilinear transform. */
function first(b1: number, b0: number, a1: number, a0: number, rate: number): First {
  const k = 2 * rate
  const a = a1 * k + a0
  return new First((b1 * k + b0) / a, (b0 - b1 * k) / a, (a0 - a1 * k) / a)
}
const TAU = 2 * Math.PI
const highpass = (hz: number, rate: number): First => first(1, 0, 1, TAU * hz, rate)
const lowpass = (hz: number, rate: number): First => first(0, TAU * hz, 1, TAU * hz, rate)
/** Under `hz` everything is `db` quieter. */
const lowCut = (hz: number, db: number, rate: number): First => first(1, TAU * hz * 10 ** (-db / 20), 1, TAU * hz, rate)
/** Over `hz` everything is `db` louder. */
const highBoost = (hz: number, db: number, rate: number): First => first(10 ** (db / 20), TAU * hz, 1, TAU * hz, rate)

/** A hump of `db` around `hz`, as wide as `q` says. */
class Hump {
  private z1 = 0
  private z2 = 0
  constructor(private readonly k: readonly [number, number, number, number, number]) {}
  run(x: Float64Array, n: number): void {
    const [b0, b1, b2, a1, a2] = this.k
    let { z1, z2 } = this
    for (let i = 0; i < n; i++) {
      const v = x[i]!
      const y = b0 * v + z1
      z1 = b1 * v - a1 * y + z2
      z2 = b2 * v - a2 * y + 1e-24
      x[i] = y
    }
    this.z1 = z1
    this.z2 = z2
  }
}
function resonance(hz: number, db: number, q: number, rate: number): Hump {
  const w = (TAU * hz) / rate
  const alpha = Math.sin(w) / (2 * q)
  const A = 10 ** (db / 40)
  const a0 = 1 + alpha / A
  return new Hump([(1 + alpha * A) / a0, (-2 * Math.cos(w)) / a0, (1 - alpha * A) / a0, (-2 * Math.cos(w)) / a0, (1 - alpha / A) / a0])
}

class Stage {
  private readonly filters: First[]
  private readonly table: Float64Array
  private readonly gain: number
  private readonly bias: number
  private charge = 0
  private readonly fill: number
  private readonly drain: number

  constructor(spec: StageSpec, extra: number, rate: number) {
    this.gain = 10 ** ((spec.level + extra) / 20)
    this.table = tableOf(spec.cathode, spec.bypassed)
    this.bias = BIAS[spec.cathode]!
    this.filters = [highpass(spec.low, rate), lowpass(spec.high, rate)]
    if (spec.bright) this.filters.push(highBoost(spec.bright[0], spec.bright[1], rate))
    if (spec.thin) this.filters.push(lowCut(spec.thin[0], spec.thin[1], rate))
    this.fill = 1 - Math.exp(-1 / (0.004 * rate))
    this.drain = 1 - Math.exp(-1 / (0.022 * rate))
  }

  run(x: Float64Array, n: number): void {
    const { gain, table, bias, fill, drain } = this
    for (const f of this.filters) f.run(x, n)
    let { charge } = this
    const scale = TABLE / (2 * RANGE)
    for (let i = 0; i < n; i++) {
      let v = x[i]! * gain - charge
      // Loud notes charge the capacitor through the grid: the stage goes colder for a moment.
      const over = v - bias
      if (over > 0) charge += (Math.min(over, 12) * 0.25 - charge * 0.25) * fill
      else charge -= charge * drain
      v = (v + RANGE) * scale
      if (!(v > 0)) x[i] = table[0]!
      else if (v >= TABLE) x[i] = table[TABLE]!
      else {
        const k = v | 0
        x[i] = table[k]! + (table[k + 1]! - table[k]!) * (v - k)
      }
    }
    this.charge = charge
  }
}

// --- tone controls ------------------------------------------------------------------------------------

interface Network { r1: number; r2: number; r3: number; r4: number; c1: number; c2: number; c3: number }

/** The third-order transfer function of the bass, mid and treble network (Yeh and Smith, 2006), `[b, a]` in s. */
export function toneNetwork(n: Network, bass: number, mid: number, treble: number): [number[], number[]] {
  const { r1: R1, r2: R2, r3: R3, r4: R4, c1: C1, c2: C2, c3: C3 } = n
  const l = bass, m = mid, t = treble
  const b1 = t * C1 * R1 + m * C3 * R3 + l * (C1 * R2 + C2 * R2) + (C1 * R3 + C2 * R3)
  const b2 = t * (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4) - m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3)
    + m * (C1 * C3 * R1 * R3 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) + l * (C1 * C2 * R1 * R2 + C1 * C2 * R2 * R4 + C1 * C3 * R2 * R4)
    + l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3) + (C1 * C2 * R1 * R3 + C1 * C2 * R3 * R4 + C1 * C3 * R3 * R4)
  const all = C1 * C2 * C3
  const b3 = l * m * all * (R1 * R2 * R3 + R2 * R3 * R4) - m * m * all * (R1 * R3 * R3 + R3 * R3 * R4)
    + m * all * (R1 * R3 * R3 + R3 * R3 * R4) + t * all * R1 * R3 * R4 - t * m * all * R1 * R3 * R4 + t * l * all * R1 * R2 * R4
  const a1 = (C1 * R1 + C1 * R3 + C2 * R3 + C2 * R4 + C3 * R4) + m * C3 * R3 + l * (C1 * R2 + C2 * R2)
  const a2 = m * (C1 * C3 * R1 * R3 - C2 * C3 * R3 * R4 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) + l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3)
    - m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) + l * (C1 * C2 * R2 * R4 + C1 * C2 * R1 * R2 + C1 * C3 * R2 * R4 + C2 * C3 * R2 * R4)
    + (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4 + C1 * C2 * R3 * R4 + C1 * C2 * R1 * R3 + C1 * C3 * R3 * R4 + C2 * C3 * R3 * R4)
  const a3 = l * m * all * (R1 * R2 * R3 + R2 * R3 * R4) - m * m * all * (R1 * R3 * R3 + R3 * R3 * R4)
    + m * all * (R3 * R3 * R4 + R1 * R3 * R3 - R1 * R3 * R4) + l * all * R1 * R2 * R4 + all * R1 * R3 * R4
  return [[0, b1, b2, b3], [1, a1, a2, a3]]
}

/** Two families of amplifiers: American (a deep dip in the mids) and British (fuller mids). */
export const NETWORKS: Record<'american' | 'british', Network> = {
  american: { r1: 250e3, r2: 250e3, r3: 10e3, r4: 100e3, c1: 120e-12, c2: 100e-9, c3: 47e-9 },
  british: { r1: 220e3, r2: 1e6, r3: 25e3, r4: 33e3, c1: 470e-12, c2: 22e-9, c3: 22e-9 },
}

/** The tone controls as a filter of samples. */
class Tone {
  private readonly b: number[]
  private readonly a: number[]
  private z1 = 0
  private z2 = 0
  private z3 = 0

  constructor(network: Network, bass: number, mid: number, treble: number, rate: number) {
    const knob = (x: number): number => Math.max(0.01, Math.min(0.99, x / 10))
    const [b, a] = toneNetwork(network, knob(bass) ** 2, knob(mid), knob(treble))
    const c = 2 * rate
    const digital = (p: number[]): number[] => {
      const [p0, p1, p2, p3] = [p[0]!, p[1]! * c, p[2]! * c * c, p[3]! * c ** 3]
      return [p0 + p1 + p2 + p3, 3 * p0 + p1 - p2 - 3 * p3, 3 * p0 - p1 - p2 + 3 * p3, p0 - p1 + p2 - p3]
    }
    const [B, A] = [digital(b), digital(a)]
    this.b = B.map((v) => v / A[0]!)
    this.a = A.map((v) => v / A[0]!)
  }

  run(x: Float64Array, n: number): void {
    const [b0, b1, b2, b3] = this.b as [number, number, number, number]
    const [, a1, a2, a3] = this.a as [number, number, number, number]
    let { z1, z2, z3 } = this
    for (let i = 0; i < n; i++) {
      const v = x[i]!
      const y = b0 * v + z1
      z1 = b1 * v - a1 * y + z2
      z2 = b2 * v - a2 * y + z3
      z3 = b3 * v - a3 * y + 1e-24
      x[i] = y
    }
    this.z1 = z1
    this.z2 = z2
    this.z3 = z3
  }
}

// --- the three amplifiers -------------------------------------------------------------------------------

interface AmpSpec {
  /** Volts of a sample at full level. */
  volts: number
  /** What a boost pedal in front does: lows it holds back, and the hump of its mids. */
  boost?: { low: number; db: number; high: number }
  stages: StageSpec[]
  /** The stage the drive knob is in front of, and what it does at 0, 5 and 10 (dB). */
  knob: { stage: number; at: [number, number, number] }
  network: Network
  /** The tone controls sit after this many stages. */
  toneAfter: number
  /** Into the power amp, dB; how hard its edge is; how far its supply gives way. */
  power: { level: number; edge: number; sag: number }
  /** The speaker's own resonance and the highs the presence knob brings back. */
  deep: number
  air: number
}

const SPECS: Record<AmpModel, AmpSpec> = {
  clean: {
    volts: 1,
    stages: [
      { level: 0, low: 10, high: 20_000, cathode: 1500, bypassed: true },
      { level: -8, low: 100, high: 9000, bright: [2200, 1], cathode: 1500, bypassed: true },
    ],
    knob: { stage: 1, at: [-16, 0, 17] },
    network: NETWORKS.american,
    toneAfter: 1,
    power: { level: -31, edge: 2.2, sag: 0.22 },
    deep: 1,
    air: 0,
  },
  crunch: {
    volts: 1,
    stages: [
      { level: 0, low: 20, high: 18_000, thin: [330, 4], cathode: 2700, bypassed: true },
      { level: -14, low: 25, high: 9000, bright: [900, 5], cathode: 10_000, bypassed: false },
      { level: -6, low: 25, high: 9000, bright: [900, 3], cathode: 820, bypassed: false },
    ],
    knob: { stage: 1, at: [-20, 0, 14] },
    network: NETWORKS.british,
    toneAfter: 3,
    power: { level: -26, edge: 2.6, sag: 0.18 },
    deep: 8,
    air: 1,
  },
  'high-gain': {
    volts: 1,
    boost: { low: 720, db: 20, high: 3800 },
    stages: [
      { level: 12, low: 30, high: 14_000, thin: [300, 4], cathode: 1500, bypassed: true },
      { level: -8, low: 40, high: 8000, bright: [900, 2], cathode: 1500, bypassed: true },
      { level: -14, low: 40, high: 8000, cathode: 10_000, bypassed: false },
      { level: -10, low: 30, high: 8000, cathode: 820, bypassed: true },
    ],
    knob: { stage: 1, at: [-26, 0, 14] },
    network: NETWORKS.british,
    toneAfter: 4,
    power: { level: -34, edge: 3, sag: 0.1 },
    deep: 9,
    air: 1,
  },
}

/** Straight between three values at 0, 5 and 10. */
const between = ([low, middle, high]: readonly [number, number, number], knob: number): number => (knob <= 5 ? low + ((middle - low) * knob) / 5 : middle + ((high - middle) * (knob - 5)) / 5)

class PowerAmp {
  private give = 0
  constructor(private readonly gain: number, private readonly edge: number, private readonly sag: number, rate: number) {
    this.quick = 1 - Math.exp(-1 / (0.02 * rate))
    this.slow = 1 - Math.exp(-1 / (0.16 * rate))
  }
  private readonly quick: number
  private readonly slow: number

  run(x: Float64Array, n: number): void {
    const { gain, edge, sag, quick, slow } = this
    let { give } = this
    for (let i = 0; i < n; i++) {
      const head = 1 - sag * give
      const v = (x[i]! * gain) / head
      const y = (v / (1 + Math.abs(v) ** edge) ** (1 / edge)) * head
      const load = Math.abs(y)
      give += (load - give) * (load > give ? quick : slow)
      x[i] = y
    }
    this.give = give
  }
}

/** The amplifier without its cabinet, one channel, in blocks of any length. */
export class GuitarAmp {
  private readonly up = [new Halfband(CHUNK), new Halfband(CHUNK * 2)] as const
  private readonly down = [new Halfband(CHUNK), new Halfband(CHUNK * 2)] as const
  private readonly before: First[]
  private readonly parts: { run(x: Float64Array, n: number): void }[]
  private readonly volts: number
  private readonly a = new Float64Array(CHUNK * 2)
  private readonly b = new Float64Array(CHUNK * TIMES)
  private readonly input = new Float32Array(CHUNK)
  private readonly output = new Float32Array(CHUNK)
  /** Brings every setting to about the same loudness. */
  private readonly makeup: number

  constructor(settings: AmpSettings, rate: number, makeup?: number) {
    this.makeup = makeup ?? makeupOf(settings, rate)
    const spec = SPECS[settings.model]
    const fast = rate * TIMES
    this.volts = spec.volts
    this.before = spec.boost ? [lowCut(spec.boost.low, spec.boost.db, fast), lowpass(spec.boost.high, fast)] : []
    const drive = between(spec.knob.at, settings.drive)
    this.parts = spec.stages.map((s, i) => new Stage(s, i === spec.knob.stage ? drive : 0, fast))
    this.parts.splice(spec.toneAfter, 0, new Tone(spec.network, settings.bass, settings.mid, settings.treble, fast))
    this.parts.push(
      highpass(35, fast),
      new PowerAmp(10 ** (spec.power.level / 20), spec.power.edge, spec.power.sag, fast),
      resonance(105, spec.deep, 0.9, fast),
      highBoost(1800, spec.air * ((settings.presence - 5) / 5 + 1) - spec.air / 2, fast),
      lowpass(14_000, fast),
    )
  }

  private chunk(): void {
    const { a, b, up, down, volts } = this
    up[0].raise(this.input, a)
    up[1].raise(a, b)
    for (let i = 0; i < b.length; i++) b[i] = b[i]! * volts
    for (const f of this.before) f.run(b, b.length)
    for (const part of this.parts) part.run(b, b.length)
    down[1].lower(b, a)
    down[0].lower(a, this.output)
    const { output, makeup } = this
    for (let i = 0; i < CHUNK; i++) output[i] = output[i]! * makeup
  }

  /** 128 samples in, 128 out. */
  block(x: Float32Array, y: Float32Array): void {
    this.input.set(x)
    this.chunk()
    y.set(this.output)
  }

  /** A whole recording. The delay of the filters is taken out. */
  runAll(x: Float32Array): Float32Array {
    const y = new Float32Array(x.length)
    for (let at = 0; at < x.length + AMP_DELAY; at += CHUNK) {
      this.input.fill(0)
      if (at < x.length) this.input.set(x.subarray(at, Math.min(x.length, at + CHUNK)))
      this.chunk()
      for (let i = 0; i < CHUNK; i++) {
        const to = at + i - AMP_DELAY
        if (to >= 0 && to < y.length) y[to] = this.output[i]!
      }
    }
    return y
  }
}

/** The loudness (rms) an amplifier brings a power chord of ordinary strength to. */
const LOUD = 0.12
const makeups = new Map<string, number>()

function makeupOf(settings: AmpSettings, rate: number): number {
  const { model, drive, bass, mid, treble, presence } = settings
  const key = [model, drive, bass, mid, treble, presence, rate].join('/')
  const known = makeups.get(key)
  if (known) return known
  const n = Math.round(rate * 0.4)
  const chord = new Float32Array(n)
  for (const root of [82.4, 123.6, 164.8]) for (let h = 1; h * root < 5000; h++) for (let i = 0; i < n; i++) chord[i] = chord[i]! + (Math.sin((TAU * h * root * i) / rate + h * h) / h ** 1.3) * 0.075
  const heard = new GuitarAmp(settings, rate, 1).runAll(chord)
  // As a cabinet lets it through.
  let low = 0
  let last = 0
  let sum = 0
  const a = 1 - Math.exp((-TAU * 4000) / rate)
  for (let i = 0; i < n; i++) {
    low += (heard[i]! - low) * a
    last += (low - last) * a
    if (i > n / 4) sum += last * last
  }
  const makeup = LOUD / Math.sqrt(sum / (n * 0.75) + 1e-12)
  if (makeups.size > 200) makeups.clear()
  makeups.set(key, makeup)
  return makeup
}

// --- cabinets ----------------------------------------------------------------------------------------------

/**
 * How loud a close microphone hears 12-inch guitar speakers, in dB: what makers' data sheets and
 * measured cabinets agree on (a hump at the box resonance, a peak around 3 kHz, a steep fall after 5).
 */
const CURVES: Record<Exclude<CabinetKind, 'none'>, [number, number][]> = {
  closed: [[20, -45], [40, -24], [60, -10], [75, -2], [95, 3.5], [125, 5.5], [180, 5], [250, 3.5], [350, 1], [450, -1.5], [600, -0.5], [800, -1.5], [1000, -1.5], [1300, -1], [1700, 0], [2200, 0.5], [2800, 1.5], [3400, 2], [4200, 1], [5000, -2], [6000, -9], [7500, -19], [9500, -31], [12_000, -38], [16_000, -46], [24_000, -60]],
  open: [[20, -40], [40, -20], [60, -11], [80, -6], [110, -1], [150, 2], [220, 3], [320, 2.5], [450, 0], [650, -1], [900, -1], [1300, 0], [1800, 1], [2400, 2.5], [3000, 2], [3800, 1.5], [4800, 0], [6000, -5], [7500, -12], [9500, -20], [12_000, -28], [16_000, -40], [24_000, -58]],
}

const responses = new Map<string, Float32Array>()

/** The cabinet as an impulse response. `tone` 5 is the microphone between the middle of the speaker and its edge: more is nearer the middle (brighter). */
export function cabinetResponse(kind: Exclude<CabinetKind, 'none'>, tone: number, rate: number): Float32Array {
  const key = `${kind}/${tone}/${rate}`
  const known = responses.get(key)
  if (known) return known
  const size = 8192
  const fft = new RealFFT(size)
  const curve = CURVES[kind]
  // The cone moves in pieces above 700 Hz: narrow peaks and dips, different in every cabinet and always the same in this one.
  let seed = kind === 'closed' ? 77 : 41
  const chance = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const modes = Array.from({ length: 34 }, () => ({ at: 500 * 2 ** (chance() * 3.7), width: 0.03 + chance() * 0.07, db: (chance() - 0.5) * 6 }))
  const log = new Float64Array(size / 2 + 1)
  for (let k = 0; k <= size / 2; k++) {
    const f = Math.max(10, (k * rate) / size)
    let i = 0
    while (i < curve.length - 2 && f > curve[i + 1]![0]) i++
    const [f0, d0] = curve[i]!
    const [f1, d1] = curve[i + 1]!
    const x = Math.max(0, Math.min(1, Math.log(f / f0) / Math.log(f1 / f0)))
    let db = d0 + (d1 - d0) * x
    for (const m of modes) db += m.db * Math.exp(-((Math.log2(f / m.at) / m.width) ** 2) / 2)
    // Towards the middle of the cone: more of the top, a little less body.
    db += ((tone - 5) / 5) * (7 / (1 + (2600 / f) ** 2.4) - 1.2)
    log[k] = (db / 20) * Math.LN10
  }
  // The shortest response with that loudness (through its cepstrum).
  const cepstrum = fft.inverse({ real: log, imag: new Float64Array(size / 2 + 1) }) as Float64Array
  for (let i = 1; i < size / 2; i++) {
    cepstrum[i] = cepstrum[i]! * 2
    cepstrum[size - i] = 0
  }
  const s = fft.forward(cepstrum)
  for (let k = 0; k <= size / 2; k++) {
    const level = Math.exp(s.real[k]!)
    const angle = s.imag[k]!
    s.real[k] = level * Math.cos(angle)
    s.imag[k] = level * Math.sin(angle)
  }
  const near = fft.inverse(s) as Float64Array
  const n = Math.round(0.045 * rate)
  const out = new Float32Array(n)
  // The other speakers and the floor, later and quieter.
  const paths: [number, number][] = kind === 'closed' ? [[0, 1], [0.0009, 0.13], [0.0014, 0.09], [0.0041, 0.07]] : [[0, 1], [0.0011, 0.12], [0.0052, 0.08]]
  let dull = 0
  for (const [late, level] of paths) {
    const at = Math.round(late * rate)
    dull = 0
    for (let i = 0; at + i < n; i++) {
      const v = near[i]!
      dull += (v - dull) * (at ? 0.35 : 1)
      out[at + i] = out[at + i]! + dull * level
    }
  }
  const fade = Math.round(0.015 * rate)
  for (let i = 0; i < fade; i++) out[n - fade + i] = out[n - fade + i]! * Math.cos(((i + 1) / fade) * (Math.PI / 2)) ** 2
  if (responses.size > 40) responses.clear()
  responses.set(key, out)
  return out
}

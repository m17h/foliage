/**
 * Processing a program can use on samples: saturation (at four times the sample rate, so it adds
 * harmonics and not false tones), transient shaping, compression, bit crushing, echoes, ring
 * modulation, flanging, and places by convolution with responses made here (first echoes, then a
 * tail whose lows, mids and highs die at their own speed). All work in place, on one channel or two,
 * and none changes the loudness by itself beyond what its options say.
 */
import { Biquad, hashText, rng } from '../sound/synth'

const TAU = Math.PI * 2
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x))
const db = (x: number): number => Math.pow(10, x / 20)

export interface SaturateOptions { kind?: 'tape' | 'tube' | 'clip' | 'fold'; amount?: number; mix?: number }
export interface TransientOptions { attack?: number; sustain?: number }
export interface CompressOptions { threshold?: number; ratio?: number; attack?: number; release?: number; makeup?: number; mix?: number }
export interface CrushOptions { bits?: number; rate?: number; mix?: number }
export interface EchoOptions { time?: number; feedback?: number; damp?: number; mix?: number }
export interface RingOptions { pitch?: number; to?: number; mix?: number }
export interface FlangeOptions { rate?: number; depth?: number; delay?: number; feedback?: number; mix?: number }
export interface SpaceOptions { place?: string; size?: number; damp?: number; mix?: number }

const peakOf = (channels: Float32Array[]): number => {
  let peak = 0
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]!))
  return peak
}

/** A steep low-pass for going to four times the samples and back. */
const HALF = 24
const FIR = Array.from({ length: HALF * 2 + 1 }, (_, i) => {
  const x = i - HALF
  const w = 0.42 + 0.5 * Math.cos((Math.PI * x) / HALF) + 0.08 * Math.cos((TAU * x) / HALF)
  return (x === 0 ? 0.23 : Math.sin(Math.PI * x * 0.23) / (Math.PI * x)) * w
})

/** Bends the wave at four times the sample rate, so new harmonics do not fold back as false tones. */
function shape(c: Float32Array, bend: (x: number) => number): void {
  const n = c.length
  const up = new Float32Array(n * 4)
  for (let i = 0; i < n * 4; i++) {
    let y = 0
    for (let k = Math.max(0, Math.ceil((i - HALF) / 4)); k * 4 <= i + HALF && k < n; k++) y += c[k]! * FIR[i - k * 4 + HALF]!
    up[i] = bend(y * 4)
  }
  for (let i = 0; i < n; i++) {
    let y = 0
    for (let k = -HALF; k <= HALF; k++) {
      const j = i * 4 + k
      if (j >= 0 && j < up.length) y += up[j]! * FIR[k + HALF]!
    }
    c[i] = y
  }
}

export function saturate(channels: Float32Array[], options: SaturateOptions): void {
  const e = { kind: 'tape', amount: 0.4, mix: 1, ...options }
  const amount = clamp(e.amount, 0, 1)
  const peak = peakOf(channels)
  if (!(peak > 1e-9) || amount <= 0) return
  const g = 1 + amount * amount * 22 + amount * 2
  const top = Math.tanh(g)
  const bias = 0.25 * amount
  const zero = Math.tanh(bias * g)
  let bend = (x: number): number => Math.tanh(x * g) / top
  if (e.kind === 'tube') bend = (x) => (Math.tanh((x + bias) * g) - zero) / (1 + zero)
  if (e.kind === 'fold') bend = (x) => Math.sin(x * (1 + amount * 7) * Math.PI * 0.5)
  if (e.kind === 'clip') {
    bend = (x) => {
      const y = clamp(x * g, -1.5, 1.5)
      return y - y * y * y * (4 / 27)
    }
  }
  for (const c of channels) {
    const dry = e.mix < 1 ? c.slice() : null
    for (let i = 0; i < c.length; i++) c[i]! /= peak
    if (e.kind === 'tape') {
      // Tape takes less high end the harder it is driven.
      let lp = 0
      for (let i = 0; i < c.length; i++) c[i] = lp += (c[i]! - lp) * (1 - 0.5 * amount)
    }
    shape(c, bend)
    for (let i = 0; i < c.length; i++) c[i]! *= peak
    if (dry) for (let i = 0; i < c.length; i++) c[i] = dry[i]! * (1 - e.mix) + c[i]! * e.mix
  }
}

export function transient(channels: Float32Array[], options: TransientOptions, sampleRate: number): void {
  const e = { attack: 6, sustain: 0, ...options }
  const n = channels[0]!.length
  const coef = (seconds: number): number => 1 - Math.exp(-1 / (seconds * sampleRate))
  const fastUp = coef(0.0004), slowUp = coef(0.018), fall = coef(0.03), slowFall = coef(0.22)
  let fast = 0, slow = 0, hold = 0, body = 0, gain = 1
  for (let i = 0; i < n; i++) {
    let x = 0
    for (const c of channels) x = Math.max(x, Math.abs(c[i]!))
    fast += (x - fast) * (x > fast ? fastUp : fall)
    slow += (x - slow) * (x > slow ? slowUp : fall)
    hold += (x - hold) * (x > hold ? fastUp : slowFall)
    body += (x - body) * (x > body ? slowUp : fall)
    const attack = fast > 1e-7 ? clamp((fast - slow) / fast, 0, 1) : 0
    const sustain = hold > 1e-7 ? clamp((hold - body) / hold, 0, 1) * (1 - attack) : 0
    gain += (db(e.attack * attack + e.sustain * sustain) - gain) * 0.05
    for (const c of channels) c[i]! *= gain
  }
}

/** `threshold` is in dBFS; what is turned down stays down, `makeup` (dB) brings it up again. */
export function compress(channels: Float32Array[], options: CompressOptions, sampleRate: number): void {
  const e = { threshold: -18, ratio: 4, attack: 0.01, release: 0.12, makeup: 0, mix: 1, ...options }
  const n = channels[0]!.length
  const up = 1 - Math.exp(-1 / (e.attack * sampleRate))
  const down = 1 - Math.exp(-1 / (e.release * sampleRate))
  let less = 0
  const dry = e.mix < 1 ? channels.map((c) => c.slice()) : null
  for (let i = 0; i < n; i++) {
    let x = 0
    for (const c of channels) x = Math.max(x, Math.abs(c[i]!))
    const over = 20 * Math.log10(x + 1e-9) - e.threshold
    // A soft knee, 8 dB wide.
    const cut = over <= -4 ? 0 : (over >= 4 ? over : (over + 4) ** 2 / 16) * (1 - 1 / e.ratio)
    less += (cut - less) * (cut > less ? up : down)
    const g = db(-less)
    for (const c of channels) c[i]! *= g
  }
  const g = db(e.makeup)
  channels.forEach((c, j) => {
    for (let i = 0; i < n; i++) c[i] = dry ? dry[j]![i]! * (1 - e.mix) + c[i]! * g * e.mix : c[i]! * g
  })
}

export function crush(channels: Float32Array[], options: CrushOptions, sampleRate: number): void {
  const e = { bits: 8, rate: 11025, mix: 1, ...options }
  const peak = peakOf(channels) || 1
  const levels = Math.pow(2, e.bits - 1)
  const step = Math.min(1, e.rate / sampleRate)
  for (const c of channels) {
    let t = 1
    let held = 0
    for (let i = 0; i < c.length; i++) {
      t += step
      if (t >= 1) {
        t -= 1
        held = (Math.round((c[i]! / peak) * levels) / levels) * peak
      }
      c[i] = c[i]! * (1 - e.mix) + held * e.mix
    }
  }
}

export function echo(channels: Float32Array[], options: EchoOptions, sampleRate: number): void {
  const e = { time: 0.18, feedback: 0.35, damp: 0.4, mix: 0.3, ...options }
  channels.forEach((c, ch) => {
    const n = c.length
    const delay = Math.max(1, Math.round(e.time * (ch ? 1.07 : 1) * sampleRate))
    const wet = new Float32Array(n)
    let lp = 0
    for (let i = 0; i < n; i++) {
      const j = i - delay
      lp += ((j >= 0 ? c[j]! + wet[j]! * e.feedback : 0) - lp) * (1 - e.damp * 0.85)
      wet[i] = lp
    }
    for (let i = 0; i < n; i++) c[i]! += wet[i]! * e.mix
  })
}

export function ring(channels: Float32Array[], options: RingOptions, sampleRate: number): void {
  const e = { pitch: 120, mix: 0.5, ...options }
  const n = channels[0]!.length
  const f0 = e.pitch
  const f1 = e.to ?? f0
  let phase = 0
  for (let i = 0; i < n; i++) {
    phase += (f0 * Math.pow(f1 / f0, i / n)) / sampleRate
    const m = 1 - e.mix + e.mix * Math.sin(TAU * phase)
    for (const c of channels) c[i]! *= m
  }
}

export function flange(channels: Float32Array[], options: FlangeOptions, random: () => number, sampleRate: number): void {
  const e = { rate: 0.4, depth: 0.6, delay: 0.003, feedback: 0.5, mix: 0.5, ...options }
  const start = random()
  channels.forEach((c, ch) => {
    const line = new Float32Array(Math.ceil(e.delay * 2.2 * sampleRate) + 4)
    let at = 0
    for (let i = 0; i < c.length; i++) {
      const d = e.delay * sampleRate * (1 + e.depth * 0.95 * Math.sin(TAU * (start + ch * 0.2 + (i * e.rate) / sampleRate))) + 1
      const j = at - d + line.length * 2
      const j0 = Math.floor(j)
      const o = line[j0 % line.length]! + (line[(j0 + 1) % line.length]! - line[j0 % line.length]!) * (j - j0)
      line[at] = c[i]! + o * e.feedback
      at = (at + 1) % line.length
      c[i] = c[i]! * (1 - e.mix * 0.5) + o * e.mix * 0.9
    }
  })
}

// --- spaces ------------------------------------------------------------------------

/** In-place complex FFT (radix 2). */
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const a = re[i]!
      const b = im[i]!
      re[i] = re[j]!
      im[i] = im[j]!
      re[j] = a
      im[j] = b
    }
  }
  const half = n >> 1
  const cos = new Float64Array(half)
  const sin = new Float64Array(half)
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos((TAU * i) / n)
    sin[i] = (inverse ? 1 : -1) * Math.sin((TAU * i) / n)
  }
  for (let len = 2; len <= n; len <<= 1) {
    const span = len >> 1
    const step = n / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < span; k++) {
        const wr = cos[k * step]!
        const wi = sin[k * step]!
        const p = i + k
        const q = p + span
        const xr = re[q]! * wr - im[q]! * wi
        const xi = re[q]! * wi + im[q]! * wr
        re[q] = re[p]! - xr
        im[q] = im[p]! - xi
        re[p]! += xr
        im[p]! += xi
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i]! /= n
      im[i]! /= n
    }
  }
}

/** `x` heard through two impulse responses at once (one per ear), `n` samples of each. */
function convolve(x: Float32Array, left: Float32Array, right: Float32Array, n: number): [Float32Array, Float32Array] {
  let size = 1
  while (size < x.length + left.length) size <<= 1
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  re.set(x)
  fft(re, im, false)
  // Two real responses ride in one complex one, so one way back gives both ears.
  const hr = new Float64Array(size)
  const hi = new Float64Array(size)
  hr.set(left)
  hi.set(right)
  fft(hr, hi, false)
  for (let i = 0; i < size; i++) {
    const a = re[i]! * hr[i]! - im[i]! * hi[i]!
    im[i] = re[i]! * hi[i]! + im[i]! * hr[i]!
    re[i] = a
  }
  fft(re, im, true)
  const l = new Float32Array(n)
  const r = new Float32Array(n)
  for (let i = 0; i < Math.min(n, size); i++) {
    l[i] = re[i]!
    r[i] = im[i]!
  }
  return [l, r]
}

interface Place {
  /** Seconds lows, mids and highs last. */
  t: [number, number, number]
  /** Milliseconds to the first echo, how many there are, and over how long. */
  pre: number
  early: number
  over: number
  /** How strong the diffuse tail is against the echoes. */
  late: number
  low: number
  high: number
  /** Resonances of the place itself, Hz. */
  ring?: number[]
}

const PLACES: Record<string, Place> = {
  room: { t: [0.42, 0.36, 0.2], pre: 2, early: 14, over: 32, late: 0.75, low: 120, high: 9000 },
  chamber: { t: [0.95, 0.85, 0.5], pre: 6, early: 16, over: 55, late: 0.9, low: 110, high: 10000 },
  hall: { t: [2.3, 1.9, 0.95], pre: 18, early: 18, over: 95, late: 1, low: 80, high: 8500 },
  cave: { t: [3.4, 2.6, 0.8], pre: 24, early: 22, over: 190, late: 1, low: 45, high: 4500 },
  tunnel: { t: [2.2, 1.7, 0.7], pre: 9, early: 26, over: 150, late: 0.9, low: 90, high: 5500, ring: [86, 131, 172, 258] },
  street: { t: [0.95, 0.8, 0.35], pre: 13, early: 12, over: 260, late: 0.5, low: 90, high: 5200 },
  canyon: { t: [2.4, 1.9, 0.55], pre: 140, early: 9, over: 1150, late: 0.32, low: 60, high: 3200 },
  forest: { t: [0.85, 0.75, 0.42], pre: 16, early: 46, over: 420, late: 0.42, low: 160, high: 4200 },
  field: { t: [0.7, 0.45, 0.16], pre: 9, early: 3, over: 330, late: 0.3, low: 50, high: 2600 },
  plate: { t: [1.5, 1.6, 1.15], pre: 0, early: 0, over: 1, late: 1, low: 200, high: 13000 },
  metal: { t: [0.9, 1.05, 0.6], pre: 1, early: 22, over: 26, late: 0.8, low: 200, high: 9500, ring: [312, 471, 688, 1093, 1530] },
}

export const PLACE_NAMES = Object.keys(PLACES)

/** One ear's impulse response of a place, with an energy of 1. */
function response(place: string, size: number, damp: number, sampleRate: number, seed: number): Float32Array {
  if (!Object.hasOwn(PLACES, place)) throw new TypeError(`There is no place "${place}". There are: ${PLACE_NAMES.join(', ')}.`)
  const p = PLACES[place]!
  const random = rng(seed)
  const scale = Math.pow(2.6, (size - 0.5) * 2)
  const time = Math.sqrt(scale)
  const [low, mid, high] = p.t.map((t) => t * scale) as [number, number, number]
  const n = Math.max(64, Math.round(Math.min(7, Math.max(low, mid, (p.pre + p.over) * 0.001 * time + 0.05) * 1.15) * sampleRate))
  const out = new Float32Array(n)
  const top = p.high * Math.pow(2, 0.6 - damp * 1.2)
  // First echoes: later ones are weaker and duller.
  for (let i = 0; i < p.early; i++) {
    const k = Math.pow((i + random()) / p.early, 1.35)
    const at = Math.round((p.pre + p.over * k) * 0.001 * time * sampleRate)
    const g = (random() < 0.5 ? -1 : 1) * (0.35 + 0.65 * random()) * Math.pow(1 - k * 0.82, 1.6) * (p.early < 12 ? 0.75 : 0.42)
    const spread = 1 + Math.round((0.5 + k * 3) * (9000 / top))
    for (let j = 0; j < spread * 3 && at + j < n; j++) out[at + j]! += (g * Math.exp(-j / spread)) / Math.sqrt(spread)
  }
  // The tail: noise in three bands, each dying at its own speed.
  const start = Math.min(n - 1, Math.round(p.pre * 0.001 * time * sampleRate))
  const build = Math.max(1, p.over * 0.0006 * time * sampleRate)
  for (const [seconds, from, to] of [[low, 0, 260], [mid, 260, 2400], [high, 2400, 0]] as [number, number, number][]) {
    const above = new Biquad()
    const below = new Biquad()
    if (from) above.set('highpass', from, 0.6, 0, sampleRate)
    if (to) below.set('lowpass', to, 0.6, 0, sampleRate)
    const level = p.late * 0.05 * (from ? 1 : 1.6)
    for (let i = 0; start + i < n; i++) out[start + i]! += below.process(above.process(random() * 2 - 1)) * Math.exp((-6.9 * i) / (seconds * sampleRate)) * Math.min(1, i / build) * level
  }
  for (const f of p.ring ?? []) {
    const phase = random() * TAU
    for (let i = 0; i < n; i++) out[i]! += Math.sin((TAU * f * i) / sampleRate + phase) * Math.exp((-6.9 * i) / (mid * 0.8 * sampleRate)) * 0.006 * Math.min(1, i / 400)
  }
  const hp = new Biquad()
  const lp = new Biquad()
  hp.set('highpass', p.low, 0.6, 0, sampleRate)
  lp.set('lowpass', top, 0.6, 0, sampleRate)
  let energy = 0
  for (let i = 0; i < n; i++) {
    out[i] = lp.process(hp.process(out[i]!))
    energy += out[i]! * out[i]!
  }
  const g = 1 / Math.sqrt(Math.max(1e-12, energy))
  const fade = Math.min(n, Math.round(sampleRate * 0.03))
  for (let i = 0; i < n; i++) out[i]! *= g * (i > n - fade ? (n - i) / fade : 1)
  return out
}

const responses = new Map<string, [Float32Array, Float32Array]>()

/**
 * The sound in a place, with the place ringing on after it (longer than what came in). At a `mix` of
 * 0.5 the place is as strong as the sound. Always two channels: the place is wide, the sound stays
 * where it was.
 */
export function space(channels: Float32Array[], options: SpaceOptions, sampleRate: number): [Float32Array, Float32Array] {
  const e = { place: 'room', size: 0.5, damp: 0.5, mix: 0.25, ...options }
  const key = [e.place, e.size, e.damp, sampleRate].join()
  let pair = responses.get(key)
  if (!pair) {
    const seed = hashText(e.place)
    pair = [response(e.place, e.size, e.damp, sampleRate, seed), response(e.place, e.size, e.damp, sampleRate, seed + 1)]
    if (responses.size > 6) responses.clear()
    responses.set(key, pair)
  }
  const n = channels[0]!.length
  const mid = new Float32Array(n)
  for (const c of channels) for (let i = 0; i < n; i++) mid[i]! += c[i]! / channels.length
  const wet = convolve(mid, pair[0], pair[1], n + pair[0].length)
  const mix = clamp(e.mix, 0, 1)
  const dry = Math.cos(mix * Math.PI * 0.5)
  const level = Math.sin(mix * Math.PI * 0.5) * 0.9
  wet.forEach((w, ch) => {
    const c = channels[ch % channels.length]!
    for (let i = 0; i < w.length; i++) w[i] = w[i]! * level + (i < n ? c[i]! * dry : 0)
  })
  return wet
}

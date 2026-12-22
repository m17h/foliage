/** The waves an oscillator goes through: tables free of tones above what the sample rate can hold, as browsers make them. */
import { FFT } from '../engine/dsp/fft'

const SIZE = 4096
const MASK = SIZE - 1
/** Tables per octave; every one leaves out the overtones that would fold back. */
const PER_OCTAVE = 3
const RANGES = PER_OCTAVE * 11

type WaveOptions = { real?: ArrayLike<number>; imag?: ArrayLike<number>; disableNormalization?: boolean }

function lists(first: ArrayLike<number> | object, second: ArrayLike<number> | WaveOptions | undefined, normalize: boolean): { real: ArrayLike<number>; imag: ArrayLike<number>; normalize: boolean } {
  if (typeof (first as ArrayLike<number>)?.length === 'number') return { real: first as ArrayLike<number>, imag: (second ?? []) as ArrayLike<number>, normalize }
  const { real, imag, disableNormalization } = (second ?? {}) as WaveOptions
  // One list alone stands beside zeros; none at all is a sine.
  const n = (real ?? imag)?.length ?? 2
  return { real: real ?? new Float64Array(n), imag: imag ?? (real ? new Float64Array(n) : Float64Array.of(0, 1)), normalize: !disableNormalization }
}

export class PeriodicWave {
  private readonly tables: (Float32Array | undefined)[] = []
  private readonly real: Float64Array
  private readonly imag: Float64Array
  private scale = 1

  /** Two lists, or as in a browser: `new PeriodicWave(audio, { real, imag, disableNormalization })`. */
  constructor(first: ArrayLike<number> | object, second?: ArrayLike<number> | WaveOptions, third = true) {
    const { real, imag, normalize } = lists(first, second, third)
    if (real.length !== imag.length || real.length < 2) throw new RangeError('createPeriodicWave(real, imag): two lists of the same length, at least 2.')
    const n = Math.min(SIZE / 2, real.length)
    this.real = Float64Array.from({ length: SIZE / 2 }, (_, i) => (i > 0 && i < n ? real[i]! : 0))
    this.imag = Float64Array.from({ length: SIZE / 2 }, (_, i) => (i > 0 && i < n ? imag[i]! : 0))
    if (normalize) {
      const peak = this.table(0).reduce((a, v) => Math.max(a, Math.abs(v)), 0)
      if (peak > 0) this.scale = 1 / peak
      this.tables.length = 0
    }
  }

  private table(range: number): Float32Array {
    const known = this.tables[range]
    if (known) return known
    const partials = Math.floor((SIZE / 2) * 2 ** (-range / PER_OCTAVE))
    const re = new Float64Array(SIZE)
    const im = new Float64Array(SIZE)
    for (let k = 1; k <= Math.min(partials, SIZE / 2 - 1); k++) {
      // a cos + b sin as one pair of the spectrum.
      re[k] = re[SIZE - k] = (this.real[k]! / 2) * SIZE
      im[k] = (-this.imag[k]! / 2) * SIZE
      im[SIZE - k] = (this.imag[k]! / 2) * SIZE
    }
    new FFT(SIZE).inverse(re, im)
    // One sample more, so reading between the last and the first needs no question.
    const out = new Float32Array(SIZE + 1)
    for (let i = 0; i < SIZE; i++) out[i] = re[i]! * this.scale
    out[SIZE] = out[0]!
    return (this.tables[range] = out)
  }

  private low: Float32Array = NONE
  private high: Float32Array = NONE
  private mix = 0
  private tuned = Number.NaN

  /** Picks the two tables around a pitch. `step`: turns per sample. */
  private tune(step: number): void {
    if (step === this.tuned) return
    this.tuned = step
    const place = Math.min(RANGES - 1, Math.max(0, 1 + PER_OCTAVE * Math.log2(Math.max(1e-9, Math.abs(step) * SIZE))))
    const range = Math.floor(place)
    this.low = this.table(range)
    this.high = this.table(Math.min(RANGES - 1, range + 1))
    this.mix = place - range
  }

  /** The wave at one place (0..1), for a pitch that moves. */
  at(phase: number, step: number): number {
    // A table suits a whole third of an octave: a small bend needs no other one.
    if (!(Math.abs(step - this.tuned) < 0.004 * Math.abs(step))) this.tune(step)
    const x = phase * SIZE
    const i = x & MASK
    const f = x - Math.floor(x)
    const { low, high } = this
    const a = low[i]! + (low[i + 1]! - low[i]!) * f
    const b = high[i]! + (high[i + 1]! - high[i]!) * f
    return a + (b - a) * this.mix
  }

  /** Fills `out` at a steady pitch and returns where the wave is afterwards. */
  read(out: Float32Array, from: number, to: number, phase: number, step: number): number {
    this.tune(step)
    const { low, high, mix } = this
    let x = phase * SIZE
    const move = step * SIZE
    for (let k = from; k < to; k++) {
      const whole = Math.floor(x)
      const i = whole & MASK
      const f = x - whole
      const a = low[i]! + (low[i + 1]! - low[i]!) * f
      const b = high[i]! + (high[i + 1]! - high[i]!) * f
      out[k] = a + (b - a) * mix
      x += move
    }
    x /= SIZE
    return x - Math.floor(x)
  }
}
const NONE = new Float32Array(SIZE + 1)

const standard = new Map<string, PeriodicWave>()
export function standardWave(type: string): PeriodicWave {
  const known = standard.get(type)
  if (known) return known
  const n = SIZE / 2
  const sines = new Float64Array(n)
  for (let k = 1; k < n; k++) {
    const odd = k % 2 === 1
    if (type === 'sine') sines[k] = k === 1 ? 1 : 0
    else if (type === 'square') sines[k] = odd ? 4 / (Math.PI * k) : 0
    else if (type === 'sawtooth') sines[k] = (odd ? 2 : -2) / (Math.PI * k)
    else if (type === 'triangle') sines[k] = odd ? ((k % 4 === 1 ? 1 : -1) * 8) / (Math.PI * k) ** 2 : 0
    else throw new TypeError(`There is no wave "${type}" (sine, square, sawtooth, triangle; createPeriodicWave makes others).`)
  }
  const wave = new PeriodicWave(new Float64Array(n), sines)
  standard.set(type, wave)
  return wave
}

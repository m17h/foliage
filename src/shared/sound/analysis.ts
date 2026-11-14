/**
 * Measuring a sound, for those who cannot hear it: the AI (describe_sound),
 * tests and the renders in `.shots/sound`. Length, peak and loudness, how
 * the loudness moves over time, brightness (spectral centroid), how the
 * energy spreads over low, mid and high bands, the pitch when there is one,
 * how it starts and ends, whether a loop's seam is smooth, and a small
 * spectrogram (time across, pitch up, log scale).
 */

export interface SoundAnalysis {
  seconds: number
  channels: number
  sampleRate: number
  /** dBFS. */
  peakDb: number
  rmsDb: number
  /** Loudness (RMS dBFS) in `segments` equal slices of the sound. */
  loudness: number[]
  /** Spectral centroid, Hz: low (<500) dull or deep, 1500-3000 present, >4000 bright or hissy. */
  brightness: number
  /** Brightness in the same slices (Hz, 0 where silent). */
  brightnessOverTime: number[]
  /** Share of energy (0..1): sub <80, low 80-300, mid 300-2000, high 2000-6000, air >6000 Hz. */
  bands: { sub: number; low: number; mid: number; high: number; air: number }
  /** Pitch of the loudest part, Hz, with how clearly pitched it is (0 noise .. 1 pure tone). */
  pitch: number | null
  pitchClarity: number
  /** Seconds to the peak. */
  attack: number
  /** Seconds from the peak until the level stays 40 dB below it (null: it never falls that far). */
  decay: number | null
  /** Spectral flatness 0..1: near 0 tonal (notes, pings, hums), above 0.3 noisy (hiss, crunch, rain). */
  flatness: number
  /** Sudden rises in loudness per second (pops, steps, crackles, chirps). */
  onsetsPerSecond: number
  /** Pitch in short slices (Hz; 0 where there is no clear pitch): sweeps, chirps, falling calls. */
  pitchOverTime: number[]
  /** Samples at or above full scale. */
  clipped: number
  /** Loops: the jump at the seam compared with the sound's own large steps (99th percentile): up to 1 natural, > 2 a click. */
  seam: number | null
}

const DB_FLOOR = -120

export function toDb(v: number): number {
  return v > 1e-6 ? 20 * Math.log10(v) : DB_FLOOR
}

/** Mono mix of the channels. */
export function mixDown(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]!
  const n = channels[0]!.length
  const out = new Float32Array(n)
  for (const c of channels) for (let i = 0; i < n; i++) out[i]! += c[i]! / channels.length
  return out
}

/** In-place radix-2 FFT (re, im of length 2^k). */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const xr = re[b]! * cr - im[b]! * ci
        const xi = re[b]! * ci + im[b]! * cr
        re[b] = re[a]! - xr
        im[b] = im[a]! - xi
        re[a]! += xr
        im[a]! += xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

const N_FFT = 2048

/** Power spectrum of a frame starting at `at` (Hann window), N_FFT/2 bins. */
function powerAt(x: Float32Array, at: number, size = N_FFT): Float32Array {
  const re = new Float32Array(size)
  const im = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const s = x[at + i] ?? 0
    re[i] = s * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)))
  }
  fft(re, im)
  const out = new Float32Array(size / 2)
  for (let i = 0; i < size / 2; i++) out[i] = re[i]! * re[i]! + im[i]! * im[i]!
  return out
}

function centroid(power: Float32Array, sampleRate: number): number {
  let num = 0
  let den = 0
  const hz = sampleRate / (power.length * 2)
  for (let i = 1; i < power.length; i++) {
    num += power[i]! * i * hz
    den += power[i]!
  }
  return den > 1e-12 ? num / den : 0
}

/** YIN-style pitch estimate of a frame: Hz and clarity 0..1. */
function pitchOf(x: Float32Array, at: number, sampleRate: number, window = 4096, maxHz = 4000): { hz: number | null; clarity: number } {
  const size = Math.min(window, x.length - at)
  if (size < Math.min(512, window)) return { hz: null, clarity: 0 }
  const half = Math.floor(size / 2)
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz))
  const maxLag = Math.min(half - 1, Math.floor(sampleRate / 50))
  const d = new Float32Array(maxLag + 1)
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0
    for (let i = 0; i < half; i++) {
      const diff = x[at + i]! - x[at + i + lag]!
      sum += diff * diff
    }
    d[lag] = sum
  }
  // Cumulative mean normalized difference.
  let running = 0
  let best = -1
  let bestValue = 1
  for (let lag = 1; lag <= maxLag; lag++) {
    running += d[lag]!
    const v = running > 0 ? (d[lag]! * lag) / running : 1
    d[lag] = v
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (d[lag]! < 0.15) {
      while (lag + 1 <= maxLag && d[lag + 1]! < d[lag]!) lag++
      best = lag
      bestValue = d[lag]!
      break
    }
  }
  if (best < 0) {
    for (let lag = minLag; lag <= maxLag; lag++) if (d[lag]! < bestValue) { bestValue = d[lag]!; best = lag }
    if (bestValue > 0.35) return { hz: null, clarity: Math.max(0, 1 - bestValue) }
  }
  // Parabolic refinement.
  const a = d[best - 1] ?? d[best]!
  const b = d[best]!
  const c = d[best + 1] ?? d[best]!
  const shift = a + c - 2 * b !== 0 ? (0.5 * (a - c)) / (a + c - 2 * b) : 0
  return { hz: sampleRate / (best + shift), clarity: Math.max(0, Math.min(1, 1 - bestValue)) }
}

export function analyzeSound(channels: Float32Array[], sampleRate: number, options: { loop?: boolean; segments?: number } = {}): SoundAnalysis {
  const x = mixDown(channels)
  const n = x.length
  const segments = options.segments ?? 12
  let peak = 0
  let peakAt = 0
  let sum = 0
  let clipped = 0
  for (const c of channels) for (let i = 0; i < c.length; i++) if (Math.abs(c[i]!) >= 0.999) clipped++
  for (let i = 0; i < n; i++) {
    const a = Math.abs(x[i]!)
    if (a > peak) {
      peak = a
      peakAt = i
    }
    sum += x[i]! * x[i]!
  }
  const loudness: number[] = []
  const brightnessOverTime: number[] = []
  const seg = Math.max(1, Math.floor(n / segments))
  for (let s = 0; s < segments; s++) {
    let e = 0
    const from = s * seg
    const to = s === segments - 1 ? n : Math.min(n, from + seg)
    for (let i = from; i < to; i++) e += x[i]! * x[i]!
    const db = toDb(Math.sqrt(e / Math.max(1, to - from)))
    loudness.push(Math.round(db))
    brightnessOverTime.push(db > -60 ? Math.round(centroid(powerAt(x, from + Math.max(0, Math.floor((to - from - N_FFT) / 2))), sampleRate)) : 0)
  }
  // Whole-sound spectrum: average of frames across the sound.
  const frames = Math.max(1, Math.min(32, Math.floor(n / N_FFT)))
  const total = new Float32Array(N_FFT / 2)
  for (let f = 0; f < frames; f++) {
    const at = Math.floor((f * Math.max(0, n - N_FFT)) / Math.max(1, frames - 1 || 1))
    const p = powerAt(x, at)
    for (let i = 0; i < p.length; i++) total[i]! += p[i]!
  }
  const hz = sampleRate / N_FFT
  const bands = { sub: 0, low: 0, mid: 0, high: 0, air: 0 }
  let all = 0
  for (let i = 1; i < total.length; i++) {
    const f = i * hz
    const e = total[i]!
    all += e
    if (f < 80) bands.sub += e
    else if (f < 300) bands.low += e
    else if (f < 2000) bands.mid += e
    else if (f < 6000) bands.high += e
    else bands.air += e
  }
  for (const k of Object.keys(bands) as (keyof typeof bands)[]) bands[k] = all > 0 ? Math.round((bands[k] / all) * 100) / 100 : 0
  // Pitch where it is loudest.
  const pitch = pitchOf(x, Math.max(0, Math.min(n - 4096, peakAt - 1024)), sampleRate)
  // Decay: from the peak, when the 10 ms level stays 40 dB down.
  const win = Math.max(1, Math.round(sampleRate * 0.01))
  const floor = peak * 0.01
  let decay: number | null = null
  let lastLoud = peakAt
  for (let i = peakAt; i < n; i += win) {
    let m = 0
    for (let k = i; k < Math.min(n, i + win); k++) m = Math.max(m, Math.abs(x[k]!))
    if (m > floor) lastLoud = i
  }
  if (lastLoud + win < n || !options.loop) decay = Math.round(((lastLoud - peakAt) / sampleRate) * 1000) / 1000
  // Loops: the step across the seam against a typical step.
  let seam: number | null = null
  if (options.loop && n > 16) {
    // Compared with the sound's own large steps, so crackles and pops do not count as clicks.
    const steps = new Float32Array(n - 1)
    for (let i = 1; i < n; i++) steps[i - 1] = Math.abs(x[i]! - x[i - 1]!)
    steps.sort()
    const large = steps[Math.floor((steps.length - 1) * 0.99)]!
    seam = large > 1e-9 ? Math.round((Math.abs(x[0]! - x[n - 1]!) / large) * 10) / 10 : 1
  }
  return {
    seconds: Math.round((n / sampleRate) * 1000) / 1000,
    channels: channels.length,
    sampleRate,
    peakDb: Math.round(toDb(peak) * 10) / 10,
    rmsDb: Math.round(toDb(Math.sqrt(sum / Math.max(1, n))) * 10) / 10,
    loudness,
    brightness: Math.round(centroid(total, sampleRate)),
    brightnessOverTime,
    bands,
    pitch: pitch.hz && pitch.clarity > 0.6 ? Math.round(pitch.hz) : null,
    pitchClarity: Math.round(pitch.clarity * 100) / 100,
    attack: Math.round((peakAt / sampleRate) * 1000) / 1000,
    decay: options.loop ? null : decay,
    flatness: Math.round(flatnessOf(total, sampleRate) * 100) / 100,
    onsetsPerSecond: onsetRate(x, sampleRate),
    pitchOverTime: pitchTrack(x, sampleRate, segments),
    clipped,
    seam,
  }
}

/** Geometric over arithmetic mean of the power spectrum, 50 Hz to 16 kHz. */
function flatnessOf(power: Float32Array, sampleRate: number): number {
  const hz = sampleRate / (power.length * 2)
  let logSum = 0
  let sum = 0
  let count = 0
  for (let i = 1; i < power.length; i++) {
    const f = i * hz
    if (f < 50 || f > 16000) continue
    const p = power[i]! + 1e-20
    logSum += Math.log(p)
    sum += p
    count++
  }
  if (!count || !(sum > 1e-18)) return 0
  return Math.exp(logSum / count) / (sum / count)
}

/** Rises of at least 6 dB from one 5 ms frame to the next, above -50 dB of the peak, per second. */
function onsetRate(x: Float32Array, sampleRate: number): number {
  const win = Math.max(1, Math.round(sampleRate * 0.005))
  let peak = 0
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!))
  const floor = peak * 0.003
  let prev = 0
  let count = 0
  let armed = true
  for (let i = 0; i + win <= x.length; i += win) {
    let e = 0
    for (let k = i; k < i + win; k++) e += x[k]! * x[k]!
    const rms = Math.sqrt(e / win)
    if (armed && rms > floor && rms > prev * 2) {
      count++
      armed = false
    } else if (rms < prev * 0.9) armed = true
    prev = rms
  }
  return Math.round((count / Math.max(1e-6, x.length / sampleRate)) * 10) / 10
}

/** Pitch in `segments` slices (short windows, up to 10 kHz), 0 where unclear. */
function pitchTrack(x: Float32Array, sampleRate: number, segments: number): number[] {
  const out: number[] = []
  const seg = Math.floor(x.length / segments)
  for (let s = 0; s < segments; s++) {
    // The loudest 1024 samples of the slice.
    let best = s * seg
    let bestE = -1
    for (let at = s * seg; at + 1024 <= Math.min(x.length, (s + 1) * seg + 512); at += 256) {
      let e = 0
      for (let k = at; k < at + 1024; k += 4) e += x[k]! * x[k]!
      if (e > bestE) {
        bestE = e
        best = at
      }
    }
    const p = pitchOf(x, best, sampleRate, 1024, 10000)
    out.push(p.hz && p.clarity > 0.7 && bestE > 1e-7 ? Math.round(p.hz) : 0)
  }
  return out
}

/** Note name of a pitch ("A4"). */
export function noteName(hz: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const midi = Math.round(69 + 12 * Math.log2(hz / 440))
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

/** Plain-language facts, for the AI. */
export function describeAnalysis(a: SoundAnalysis, loop: boolean): string[] {
  const lines: string[] = []
  lines.push(`${a.seconds} s, ${a.channels === 2 ? 'stereo' : 'mono'}${loop ? ', loops' : ''}; peak ${a.peakDb} dBFS, average ${a.rmsDb} dBFS${a.clipped ? `, ${a.clipped} clipped samples (too loud)` : ''}.`)
  lines.push(`Loudness over time (dBFS, ${a.loudness.length} slices of ${Math.round((a.seconds / a.loudness.length) * 1000)} ms): ${a.loudness.join(' ')}.`)
  const tone = a.brightness < 500 ? 'deep or dull' : a.brightness < 1500 ? 'warm' : a.brightness < 3500 ? 'present' : a.brightness < 6000 ? 'bright' : 'very bright, hissy'
  lines.push(`Brightness ${a.brightness} Hz (${tone}); over time: ${a.brightnessOverTime.join(' ')} Hz.`)
  const b = a.bands
  lines.push(`Energy: sub ${pct(b.sub)}, low ${pct(b.low)}, mid ${pct(b.mid)}, high ${pct(b.high)}, air ${pct(b.air)}.`)
  lines.push(a.pitch ? `Pitch about ${a.pitch} Hz (${noteName(a.pitch)}), clarity ${a.pitchClarity}.` : `No clear pitch (clarity ${a.pitchClarity}: noise-like).`)
  lines.push(`Flatness ${a.flatness} (${a.flatness < 0.1 ? 'tonal' : a.flatness < 0.3 ? 'mixed' : 'noisy'}); ${a.onsetsPerSecond} onsets per second; pitch over time: ${a.pitchOverTime.join(' ')} Hz.`)
  if (!loop) lines.push(`Peaks at ${a.attack} s${a.decay !== null ? `, falls 40 dB below the peak ${a.decay} s later` : ''}.`)
  if (loop && a.seam !== null) lines.push(`Loop seam: ${a.seam <= 2 ? 'smooth' : 'may click'} (${a.seam}× its large steps).`)
  return lines
}

function pct(v: number): string {
  return `${Math.round(v * 100)}%`
}

/** Spectrogram as dB values: `width` columns across time, `height` rows on a log frequency scale (row 0 the top, 16 kHz). */
export function spectrogram(channels: Float32Array[], sampleRate: number, width = 160, height = 64): { width: number; height: number; db: Float32Array; minHz: number; maxHz: number } {
  const x = mixDown(channels)
  const size = 1024
  const db = new Float32Array(width * height)
  const minHz = 40
  const maxHz = Math.min(16000, sampleRate / 2)
  const hz = sampleRate / size
  for (let col = 0; col < width; col++) {
    const at = Math.floor((col / Math.max(1, width - 1)) * Math.max(0, x.length - size))
    const p = powerAt(x, at, size)
    for (let row = 0; row < height; row++) {
      const lo = minHz * Math.pow(maxHz / minHz, (height - 1 - row) / height)
      const hi = minHz * Math.pow(maxHz / minHz, (height - row) / height)
      let e = 0
      let count = 0
      for (let i = Math.max(1, Math.floor(lo / hz)); i <= Math.min(p.length - 1, Math.ceil(hi / hz)); i++) {
        e += p[i]!
        count++
      }
      db[row * width + col] = 10 * Math.log10(Math.max(1e-12, e / Math.max(1, count)))
    }
  }
  return { width, height, db, minHz, maxHz }
}

/** Waveform envelope: `width` columns of [min, max]. */
export function waveform(channels: Float32Array[], width: number): Float32Array {
  const x = mixDown(channels)
  const out = new Float32Array(width * 2)
  const per = x.length / width
  for (let col = 0; col < width; col++) {
    let lo = 0
    let hi = 0
    const from = Math.floor(col * per)
    const to = Math.min(x.length, Math.max(from + 1, Math.floor((col + 1) * per)))
    for (let i = from; i < to; i++) {
      const v = x[i]!
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    out[col * 2] = lo
    out[col * 2 + 1] = hi
  }
  return out
}

/** Spectrogram colors (dark blue -> violet -> orange -> pale yellow) as RGBA bytes, dB mapped from `floor` to the loudest cell. */
export function spectrogramRgba(spec: { width: number; height: number; db: Float32Array }, floor = 70): Uint8ClampedArray {
  let max = -Infinity
  for (let i = 0; i < spec.db.length; i++) max = Math.max(max, spec.db[i]!)
  const out = new Uint8ClampedArray(spec.width * spec.height * 4)
  const stops: [number, number, number][] = [[12, 14, 28], [58, 24, 110], [168, 48, 110], [240, 120, 50], [252, 236, 170]]
  for (let i = 0; i < spec.db.length; i++) {
    const t = Math.max(0, Math.min(1, (spec.db[i]! - (max - floor)) / floor))
    const f = t * (stops.length - 1)
    const k = Math.min(stops.length - 2, Math.floor(f))
    const u = f - k
    const a = stops[k]!
    const b = stops[k + 1]!
    out[i * 4] = a[0] + (b[0] - a[0]) * u
    out[i * 4 + 1] = a[1] + (b[1] - a[1]) * u
    out[i * 4 + 2] = a[2] + (b[2] - a[2]) * u
    out[i * 4 + 3] = 255
  }
  return out
}

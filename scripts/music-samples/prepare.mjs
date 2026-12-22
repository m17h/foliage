/**
 * Turns the recordings of one instrument into one strip of audio with a list of zones: every note
 * trimmed to its start, tuned, levelled, held notes looped, long ones faded.
 */
import fs from 'node:fs'
import path from 'node:path'
import { readFlac } from './flac.mjs'

export const RATE = 48000
/** Silence between zones, so the codec never smears one into the next. */
const GAP = Math.round(0.06 * RATE)
/** All zones are played back at this loudness (LUFS-like, of the loudest 0.4 s); velocity does the rest. */
const TARGET = -20

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
export const midiOf = (name) => {
  const [, letter, sharp, octave] = /^([A-G])(#?)(-?\d)$/.exec(name)
  return STEPS[letter] + (sharp ? 1 : 0) + (Number(octave) + 1) * 12
}
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12)
const db = (x) => 20 * Math.log10(Math.max(1e-9, x))

function readWav(file) {
  const b = fs.readFileSync(file)
  let fmt = null
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString('latin1', at, at + 4)
    const size = b.readUInt32LE(at + 4)
    const body = at + 8
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(body), channels: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) }
    if (id === 'data') {
      const bytes = fmt.bits / 8
      const frame = bytes * fmt.channels
      const n = Math.floor(Math.min(size, b.length - body) / frame)
      const float = fmt.bits === 32 && (fmt.tag === 3 || fmt.tag === 0xfffe)
      const read = (p) => (float ? b.readFloatLE(p) : fmt.bits === 32 ? b.readInt32LE(p) / 2 ** 31 : fmt.bits === 24 ? b.readIntLE(p, 3) / 2 ** 23 : b.readInt16LE(p) / 32768)
      const L = new Float32Array(n)
      const R = fmt.channels > 1 ? new Float32Array(n) : L
      for (let i = 0; i < n; i++) {
        L[i] = read(body + i * frame)
        if (R !== L) R[i] = read(body + i * frame + bytes)
      }
      return { L, R: R === L ? L.slice() : R, rate: fmt.rate, mono: fmt.channels === 1 }
    }
    at = body + size + (size & 1)
  }
  throw new Error(`${file} has no audio`)
}

function readAudio(file) {
  if (!file.endsWith('.flac')) return readWav(file)
  const { channels, rate, bits } = readFlac(fs.readFileSync(file))
  const [L, R] = channels.map((c) => Float32Array.from(c, (v) => v / 2 ** (bits - 1)))
  return { L, R: R ?? L.slice(), rate, mono: !R }
}

/** Windowed-sinc resampling by `ratio` input samples per output sample. */
export function resample(x, ratio) {
  if (Math.abs(ratio - 1) < 1e-9) return x.slice()
  const half = 24
  const cut = Math.min(1, 1 / ratio) * 0.97
  const out = new Float32Array(Math.floor(x.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const c = i * ratio
    const from = Math.max(0, Math.ceil(c - half))
    const to = Math.min(x.length - 1, Math.floor(c + half))
    let sum = 0
    for (let k = from; k <= to; k++) {
      const d = c - k
      const s = d === 0 ? 1 : Math.sin(Math.PI * d * cut) / (Math.PI * d * cut)
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / half)
      sum += x[k] * s * w * cut
    }
    out[i] = sum
  }
  return out
}

function biquad(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v
    y[i] = v
  }
  return y
}
function highpass(x, freq) {
  const w = (2 * Math.PI * freq) / RATE
  const alpha = Math.sin(w) / Math.SQRT2
  const c = Math.cos(w)
  const a0 = 1 + alpha
  const k = [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - alpha) / a0]
  return biquad(x, k)
}
/** An equaliser band: ['peak' | 'low' | 'high', Hz, dB, Q]. */
function band(x, [type, freq, gain, q = 0.8]) {
  const w = (2 * Math.PI * freq) / RATE
  const c = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  const A = 10 ** (gain / 40)
  let k
  if (type === 'peak') k = [1 + alpha * A, -2 * c, 1 - alpha * A, 1 + alpha / A, -2 * c, 1 - alpha / A]
  else {
    const root = 2 * Math.sqrt(A) * alpha
    const s = type === 'low' ? 1 : -1
    k = [A * (A + 1 - s * (A - 1) * c + root), s * 2 * A * (A - 1 - s * (A + 1) * c), A * (A + 1 - s * (A - 1) * c - root), A + 1 + s * (A - 1) * c + root, s * -2 * (A - 1 + s * (A + 1) * c), A + 1 + s * (A - 1) * c - root]
  }
  return biquad(x, [k[0] / k[3], k[1] / k[3], k[2] / k[3], k[4] / k[3], k[5] / k[3]])
}

/**
 * What a mixing engineer does to a drum before anyone hears it: `eq` bands, a harder first moment
 * (`attack`: [dB, seconds]) and the same hit squashed and mixed in under it (`body`, 0..1), so it is
 * long and loud without losing its edge.
 */
function shapeHit(L, R, { eq = [], attack, body }) {
  for (const b of eq) [L, R] = [band(L, b), band(R, b)]
  if (body) {
    const loud = envelope(L, R, 0.012)
    const top = Math.max(...loud)
    let gain = 1
    const a = L.slice()
    const b = R.slice()
    for (let i = 0; i < L.length; i++) {
      const here = loud[Math.min(loud.length - 1, Math.floor((i * 1000) / RATE))]
      const want = Math.min(8, (top / Math.max(top * 0.003, here)) ** 0.7)
      gain += (want - gain) * (want < gain ? 0.02 : 0.0006)
      a[i] = L[i] + L[i] * gain * body
      b[i] = R[i] + R[i] * gain * body
    }
    L = a
    R = b
  }
  if (attack) {
    const [amount, seconds] = attack
    const more = 10 ** (amount / 20) - 1
    for (let i = 0; i < L.length; i++) {
      const g = 1 + more * Math.exp(-i / RATE / seconds)
      L[i] *= g
      R[i] *= g
    }
  }
  return [L, R]
}

// ITU-R BS.1770 K-weighting at 48 kHz.
const weigh = (x) => biquad(biquad(x, [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]), [1, -2, 1, -1.99004745483398, 0.99007225036621])

/** Loudest 0.4 s, in dB. */
function loudness(L, R) {
  const l = weigh(L)
  const r = weigh(R)
  const size = Math.min(l.length, Math.round(0.4 * RATE))
  let sum = 0
  let most = 0
  for (let i = 0; i < l.length; i++) {
    sum += l[i] ** 2 + r[i] ** 2
    if (i >= size) sum -= l[i - size] ** 2 + r[i - size] ** 2
    if (sum > most) most = sum
  }
  return -0.691 + 10 * Math.log10(Math.max(1e-12, most / Math.round(0.4 * RATE)))
}

/** RMS over `seconds`, one value per millisecond (centred). */
function envelope(L, R, seconds) {
  const hop = RATE / 1000
  const n = Math.floor(L.length / hop)
  const power = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = i * hop; k < (i + 1) * hop; k++) s += (L[k] ** 2 + R[k] ** 2) / 2
    power[i] = s / hop
  }
  const half = Math.max(0, Math.round((seconds * 1000) / 2))
  const sums = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + power[i]
  return Float32Array.from({ length: n }, (_, i) => {
    const a = Math.max(0, i - half)
    const b = Math.min(n, i + half + 1)
    return Math.sqrt((sums[b] - sums[a]) / (b - a))
  })
}

/** The pitch near `guess` (Hz) from the autocorrelation at several places, and how sure it is (0..1). */
function pitchNear(x, guess, from, to) {
  const found = []
  const size = Math.max(4096, Math.round((RATE / guess) * 8))
  for (let part = 0; part < 7; part++) {
    const at = Math.round(from + ((to - from - size * 2) * part) / 6)
    if (at < 0 || at + size * 2 > x.length) continue
    const lagOf = (f) => RATE / f
    const low = Math.floor(lagOf(guess * 2 ** (1.2 / 12)))
    const high = Math.ceil(lagOf(guess * 2 ** (-1.2 / 12)))
    const score = (lag) => {
      let ab = 0, aa = 0, bb = 0
      for (let i = 0; i < size; i++) {
        const a = x[at + i]
        const b = x[at + i + lag]
        ab += a * b; aa += a * a; bb += b * b
      }
      return ab / Math.sqrt(aa * bb + 1e-12)
    }
    let best = low
    let top = -1
    const scores = new Map()
    for (let lag = low - 1; lag <= high + 1; lag++) {
      const s = score(lag)
      scores.set(lag, s)
      if (s > top && lag >= low && lag <= high) { top = s; best = lag }
    }
    const a = scores.get(best - 1), b = scores.get(best), c = scores.get(best + 1)
    const shift = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c)
    found.push({ f: RATE / (best + Math.max(-0.5, Math.min(0.5, shift))), sure: top })
  }
  found.sort((p, q) => q.sure - p.sure)
  const good = found.slice(0, 4).map((p) => p.f).sort((p, q) => p - q)
  return { f: good[Math.floor(good.length / 2)] ?? guess, sure: found[1]?.sure ?? 0 }
}

/** Where a held note can go round: the two places that are most alike. Positions in samples. */
function findLoop(L, R, from, to, fade) {
  const step = 4
  const n = Math.floor(L.length / step)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) for (let k = 0; k < step; k++) x[i] += L[i * step + k] + R[i * step + k]
  const size = Math.floor(fade / step)
  const like = (a, b, y, len, stride) => {
    let ab = 0, aa = 0, bb = 0
    for (let i = 0; i < len; i += stride) { ab += y[a + i] * y[b + i]; aa += y[a + i] ** 2; bb += y[b + i] ** 2 }
    return ab / Math.sqrt(aa * bb + 1e-12)
  }
  let best = { like: -1, start: from, end: to }
  const shortest = Math.floor((Math.min(1.4 * RATE, (to - from) * 0.55)) / step)
  for (let e = 0; e < 10; e++) {
    const end = Math.floor((to - (e * Math.min(RATE * 0.8, (to - from) * 0.25)) / 9) / step)
    for (let start = Math.floor(from / step) + size; start < end - shortest; start++) {
      const s = like(start - size, end - size, x, size, 3)
      if (s > best.like) best = { like: s, start: start * step, end: end * step }
    }
  }
  // To the sample.
  const y = Float32Array.from(L, (v, i) => v + R[i])
  let fine = { like: -1, start: best.start }
  for (let d = -6; d <= 6; d++) {
    const s = like(best.start + d - fade, best.end - fade, y, fade, 1)
    if (s > fine.like) fine = { like: s, start: best.start + d }
  }
  return { ...fine, end: best.end }
}

function prepareZone(zone, set, folder) {
  const wav = readAudio(path.join(folder, zone.repo, zone.path))
  // The other microphones of the same hit, `db` and from `high` Hz up.
  for (const mic of zone.mics ?? []) {
    let { L, R } = readAudio(path.join(folder, zone.repo, mic.path))
    if (mic.high) [L, R] = [highpass(L, mic.high), highpass(R, mic.high)]
    const g = 10 ** (mic.db / 20)
    for (let i = 0; i < Math.min(L.length, wav.L.length); i++) {
      wav.L[i] += L[i] * g
      wav.R[i] += R[i] * g
    }
  }
  const nominal = zone.note ? (typeof zone.note === 'number' ? zone.note : midiOf(zone.note)) + 12 * (zone.octave ?? 0) : null
  let { L, R } = wav
  if (wav.rate !== RATE) [L, R] = [resample(L, wav.rate / RATE), resample(R, wav.rate / RATE)]
  const floor = nominal === null ? zone.floor : Math.max(22, Math.min(180, hz(nominal) * 0.55))
  L = highpass(L, floor)
  R = highpass(R, floor)

  // Start: the last moment before the sound that is 38 dB under its peak.
  const fast = envelope(L, R, 0.004)
  const near = fast.subarray(0, Math.min(fast.length, 4000))
  const peakAt = near.indexOf(Math.max(...near))
  const quiet = near[peakAt] * 10 ** (-38 / 20)
  let onset = peakAt
  while (onset > 0 && fast[onset] > quiet) onset--
  const start = Math.max(0, (onset - 2) * (RATE / 1000))
  L = L.slice(start)
  R = R.slice(start)
  const notes = { zone }
  if (zone.shape) [L, R] = shapeHit(L, R, zone.shape)

  // A very slow swell cannot be played in time: start further in, and let it in softly.
  let into = set.kind === 'held' ? 0.004 : 0.0015
  if (set.kind === 'held') {
    const slow = envelope(L, R, 0.12)
    const middle = [...slow.subarray(400, Math.min(slow.length, 3500))].sort((a, b) => a - b)
    const reach = slow.findIndex((v) => v > middle[Math.floor(middle.length * 0.6)] * 0.7)
    if (reach > 260) {
      into = 0.12
      L = L.slice((reach - 200) * (RATE / 1000))
      R = R.slice((reach - 200) * (RATE / 1000))
    }
  }

  // Tuning.
  let midi = nominal
  if (nominal !== null && !zone.tuned) {
    const held = set.kind === 'held'
    const p = pitchNear(L.map((v, i) => v + R[i]), hz(nominal), Math.round((held ? 0.4 : 0.05) * RATE), Math.min(L.length, Math.round((held ? 3 : 1.4) * RATE)))
    notes.cents = Math.round(1200 * Math.log2(p.f / hz(nominal)))
    notes.sure = p.sure
    if (p.sure > 0.8 && Math.abs(notes.cents) < 70) midi = nominal + notes.cents / 100
  }

  let loop = null
  let attack = 0
  if (set.kind === 'held') {
    const slow = envelope(L, R, 0.12)
    const middle = [...slow.subarray(400, Math.min(slow.length, 3500))].sort((a, b) => a - b)
    const level = middle[Math.floor(middle.length * 0.6)]
    attack = slow.findIndex((v) => v > level * 0.7) / 1000
    let last = Math.min(slow.length - 1, 5200)
    while (last > 1200 && slow[last] < level * 0.55) last--
    const steadyFrom = Math.round(Math.min(0.9, attack + 0.35) * RATE)
    const steadyTo = Math.round(Math.max(1.3, Math.min(last / 1000 - 0.15, set.loopTo ?? (set.solo === false ? 3.7 : 3.2))) * RATE)
    // Even out slow swells, so going round is not heard as breathing.
    const smooth = envelope(L, R, set.even ?? 0.9)
    const reference = level
    for (let i = 0; i < L.length; i++) {
      const at = Math.min(smooth.length - 1, i / (RATE / 1000))
      const a = Math.floor(at)
      const here = smooth[a] + ((smooth[Math.min(smooth.length - 1, a + 1)] ?? 0) - smooth[a]) * (at - a)
      const g = Math.max(0.5, Math.min(2, reference / Math.max(1e-6, here)))
      const amount = Math.max(0, Math.min(1, (i - steadyFrom * 0.6) / (steadyFrom * 0.4)))
      const k = 1 + (g - 1) * amount
      L[i] *= k
      R[i] *= k
    }
    const fade = Math.round((set.solo === false ? 0.35 : 0.16) * RATE)
    const found = findLoop(L, R, steadyFrom, Math.min(steadyTo, L.length - 1), fade)
    notes.like = found.like
    for (let i = 0; i < fade; i++) {
      const t = ((i + 1) / fade) * (Math.PI / 2)
      const a = Math.cos(t)
      const b = Math.sin(t)
      const k = 1 / Math.sqrt(1 + Math.max(0, found.like) * 2 * a * b)
      const out = found.end - fade + i
      const into = found.start - fade + i
      L[out] = (L[out] * a + L[into] * b) * k
      R[out] = (R[out] * a + R[into] * b) * k
    }
    loop = [found.start, found.end]
    const more = Math.round(0.05 * RATE)
    const l = new Float32Array(found.end + more)
    const r = new Float32Array(found.end + more)
    l.set(L.subarray(0, found.end))
    r.set(R.subarray(0, found.end))
    for (let i = 0; i < more; i++) {
      l[found.end + i] = L[found.start + i]
      r[found.end + i] = R[found.start + i]
    }
    L = l
    R = r
  } else {
    // High notes ring shorter.
    const seconds = zone.seconds ?? set.seconds * (set.high ? 1 + (set.high / set.seconds - 1) * Math.max(0, Math.min(1, (nominal - 36) / 52)) : 1)
    const slow = envelope(L, R, 0.05)
    const top = Math.max(...slow)
    let end = slow.length - 1
    while (end > 50 && slow[end] < top * 10 ** (-58 / 20)) end--
    const n = Math.min(L.length, Math.round(seconds * RATE), (end + 30) * (RATE / 1000))
    L = L.slice(0, n)
    R = R.slice(0, n)
    const cut = end * (RATE / 1000) > n
    const fade = Math.min(n, Math.round((cut ? 0.35 * (n / RATE) : 0.04) * RATE))
    for (let i = 0; i < fade; i++) {
      const g = Math.cos(((i + 1) / fade) * (Math.PI / 2)) ** 2
      L[n - fade + i] *= g
      R[n - fade + i] *= g
    }
  }
  const soft = Math.round(into * RATE)
  for (let i = 0; i < soft; i++) {
    L[i] *= Math.sin(((i / soft) * Math.PI) / 2) ** 2
    R[i] *= Math.sin(((i / soft) * Math.PI) / 2) ** 2
  }

  if (set.mono) {
    // One player: one channel, both microphones where they agree.
    let lr = 0, l = 0, r = 0
    for (let i = 0; i < L.length; i++) { lr += L[i] * R[i]; l += L[i] ** 2; r += R[i] ** 2 }
    if (lr / Math.sqrt(l * r + 1e-12) > 0.6) for (let i = 0; i < L.length; i++) L[i] = (L[i] + R[i]) / 2
    else if (r > l) L = R.slice()
    R = L.slice()
  } else if (nominal !== null) {
    // Centre it, keep the recorded width.
    let l = 0, r = 0
    for (let i = 0; i < L.length; i++) { l += L[i] ** 2; r += R[i] ** 2 }
    const g = Math.max(0.6, Math.min(1.7, Math.sqrt(Math.sqrt(l / Math.max(1e-12, r)))))
    for (let i = 0; i < L.length; i++) { L[i] /= g; R[i] *= g }
  }
  let top = 0
  for (let i = 0; i < L.length; i++) top = Math.max(top, Math.abs(L[i]), Math.abs(R[i]))
  const store = 0.7 / top
  const loud = loudness(L, R) + db(store)
  for (let i = 0; i < L.length; i++) { L[i] *= store; R[i] *= store }
  return { L, R, midi, attack, loop, gain: 10 ** ((TARGET - loud) / 20), notes }
}

/** `{ L, R, zones, report }` of a set of sources.mjs. */
export function prepareSet(set, folder) {
  const done = set.zones.map((zone) => prepareZone(zone, set, folder))
  const total = done.reduce((sum, z) => sum + z.L.length + GAP, GAP)
  const L = new Float32Array(total)
  const R = new Float32Array(total)
  let at = GAP
  const round = (x, digits) => Math.round(x * 10 ** digits) / 10 ** digits
  const zones = done.map((z) => {
    L.set(z.L, at)
    R.set(z.R, at)
    const { zone } = z.notes
    const entry = {
      ...(zone.piece ? { piece: zone.piece } : { note: round(z.midi, 2) }),
      level: zone.level, at, length: z.L.length, gain: round(z.gain, 3),
      ...(z.loop ? { loop: z.loop, attack: round(Math.min(0.25, z.attack), 3) } : {}),
    }
    at += z.L.length + GAP
    return entry
  })
  const report = done.map((z) => ({ file: z.notes.zone.path.split('/').pop(), cents: z.notes.cents, sure: z.notes.sure, like: z.notes.like, attack: z.attack, seconds: z.L.length / RATE, gain: db(z.gain), midi: z.midi }))
  return { L, R, zones, report }
}

/**
 * What someone who cannot hear needs to know about a song or sound made by a program: whether its
 * loop is clean and where it goes round (settled here, so nobody has to check it again), how loud
 * every part is where, how different the takes are. What is wrong whatever was meant stands apart
 * from what is only noticed.
 */
import { checkNotes, isFault, planSong } from '../music/check'
import { critique, type Analysis, type Finding } from '../music/engine/analysis/index'
import { loudnessAt } from '../music/engine/analysis/loudness'
import type { Stereo } from '../music/engine/types'
import type { TrackMeasure } from '../music/measure'
import { mixFindings, mixTable, mixText, type MixSection } from '../music/mix'
import { ask, type Steps } from '../music/work'
import { analyzeSound, describeAnalysis, spectrogram, type SoundAnalysis } from '../sound/analysis'
import type { SoundDoc } from '../sound/format'
import { applyFilter } from '../sound/synth'
import { liveValues } from './format'
import { loudest } from './loudness'
import type { Made, MadeRun } from './make'
import { isMono } from './mix'
import { printedLines } from './printed'
import { driftRemarks, returnRemarks, type HeardIn, type ListenWork } from './listen'
import { asTracks, songForProgram, songTimes, type ProgramSong } from './song'

/** A part as it was mixed: measured once, whatever its level. */
export interface PartMeasure {
  name: string
  gain: number
  measure: TrackMeasure
}

/** Everything the picture shows (src/renderer/src/music/picture.ts). */
export interface ProgramDrawing {
  seconds: number
  /** Seconds at which the loop starts, when something plays before it. */
  intro: number
  /** Seconds of a bar, 0 without a tempo. */
  bar: number
  sections: { name: string; start: number; end: number }[]
  /** Loudness ten times a second, LUFS. */
  curve: number[]
  /** Per part: its level in equal slices of the whole, dB. */
  parts: { name: string; levels: number[] }[]
  /** Notes of the score: seconds, pitch (-1: a drum). */
  score: { name: string; notes: { time: number; seconds: number; midi: number; velocity: number }[] }[]
  /** One picture of the sound per take or step (a song has one). */
  sounds: { label: string; seconds: number; width: number; height: number; db: Float32Array; minHz: number; maxHz: number; levels: number[] }[]
}

export interface ProgramReport {
  /** The lines for the agent. */
  lines: string[]
  faults: string[]
  noticed: string[]
  drawing: ProgramDrawing
  loudness: number
}

const db = (x: number): number => (x > 1e-6 ? 20 * Math.log10(x) : -120)
const tenth = (x: number): number => Math.round(x * 10) / 10
const signed = (x: number): string => `${x > 0 ? '+' : ''}${tenth(x)}`
const time = (s: number): string => `${s.toFixed(s < 10 ? 2 : 1)} s`
const quoted = (names: readonly string[]): string => names.map((n) => `"${n}"`).join(', ')
const span = (values: readonly number[], text: (v: number) => string): string => {
  const [low, high] = [text(Math.min(...values)), text(Math.max(...values))]
  return low === high ? low : `${low} to ${high}`
}

const level = (x: Float32Array, from: number, to: number): number => {
  let sum = 0
  const [a, b] = [Math.max(0, from), Math.min(x.length, to)]
  for (let i = a; i < b; i++) sum += x[i]! * x[i]!
  return Math.sqrt(sum / Math.max(1, b - a))
}
const both = (audio: Stereo, from: number, to: number): number => Math.hypot(level(audio.L, from, to), level(audio.R, from, to)) / Math.SQRT2

export interface LoopCheck {
  clean: boolean
  line: string
}

/** Where a loop goes round, and whether anyone hears it. */
export function checkLoop({ mixed, samples, again, tail }: Pick<MadeRun, 'mixed' | 'samples' | 'again' | 'tail'>, intro: number, rate: number, bar = 0): LoopCheck {
  const { mix } = mixed
  const from = intro + again
  const n = mix.L.length
  // The step across the seam against the steps right around it: a quiet passage does not hide a click.
  const near = Math.min(Math.round(rate * 0.05), n >> 1)
  let step = 0
  let usual = 0
  for (const x of new Set([mix.L, mix.R])) {
    step = Math.max(step, Math.abs(x[from]! - x[n - 1]!))
    for (let i = 1; i < near; i++) usual = Math.max(usual, Math.abs(x[n - i]! - x[n - i - 1]!), Math.abs(x[from + i]! - x[from + i - 1]!))
  }
  const click = step > 0.002 && step > usual * 2
  const second = Math.min(rate, (n - from) >> 2)
  const before = tenth(db(both(mix, n - second, n)))
  const after = tenth(db(both(mix, from, from + second)))
  let quiet = 0
  const floor = Math.max(...[mix.L, mix.R].map((x) => level(x, 0, n))) * 0.01
  while (quiet < n - from && Math.abs(mix.L[n - 1 - quiet]!) < floor && Math.abs(mix.R[n - 1 - quiet]!) < floor) quiet++
  const at = (s: number): string => `${(s / rate).toFixed(3)} s${bar ? ` (bar ${Math.round(s / rate / bar) + 1})` : ''}`
  const gap = quiet > rate * 0.3
  const parts = [
    `goes round at ${(samples / rate).toFixed(3)} s and back to ${at(intro)}`,
    `the step there is ${step.toFixed(4)}, ${click ? `larger than any near it (up to ${usual.toFixed(4)})` : `no larger than those around it (up to ${usual.toFixed(4)})`}`,
    `the second before it is ${before} dB, the second after ${after} dB`,
    ...(gap ? [`the last ${(quiet / rate).toFixed(1)} s are silent`] : []),
    tail > rate * 0.01 ? `${(tail / rate).toFixed(1)} s that ring on after the end are laid over the ${intro ? 'loop\'s start' : 'start'}` : 'nothing rings on after the end',
    'every round is the same to the sample',
  ]
  return {
    clean: !click,
    line: `Loop: ${click ? 'IT CLICKS' : gap ? 'no click, but a pause' : 'clean'}. It ${parts.join('; ')}.${click ? '' : ' This is measured on the finished audio, so the seam needs no other check.'}`,
  }
}

const EDGES = [120, 500, 2000, 6000]
const BAND_NAMES = ['low', 'body', 'mid', 'bright', 'air']

/** The shape of a sound: how loud each range is when. A hit is looked at in steps that double, anything else in equal ones. */
export function shape(audio: Stereo): string[] {
  const { sampleRate: rate, L } = audio
  const seconds = L.length / rate
  let at = 0
  for (const x of [audio.L, audio.R]) for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) > Math.max(Math.abs(audio.L[at]!), Math.abs(audio.R[at]!))) at = i
  const hit = at / L.length < 0.15 && at / rate < 0.15
  const times = [0]
  if (hit) for (let t = 0.01; t < seconds * 0.95; t *= 2) times.push(t)
  else for (let i = 1; i < 14; i++) times.push((i * seconds) / 14)
  times.push(seconds)
  const channels = audio.L === audio.R ? [L] : [audio.L, audio.R]
  const cut = (x: Float32Array, band: number): Float32Array => {
    const out = x.slice()
    for (let twice = 0; twice < 2; twice++) {
      if (band > 0) applyFilter(out, { type: 'highpass', cutoff: EDGES[band - 1]!, q: 0.7, gain: 0, glide: 0 }, () => 0.5, rate)
      if (band < EDGES.length) applyFilter(out, { type: 'lowpass', cutoff: EDGES[band]!, q: 0.7, gain: 0, glide: 0 }, () => 0.5, rate)
    }
    return out
  }
  const row = (name: string, xs: readonly Float32Array[]): string => `${name.padEnd(7)}${times.slice(1).map((to, i) => {
    const power = xs.reduce((sum, x) => sum + level(x, Math.round(times[i]! * rate), Math.round(to * rate)) ** 2, 0) / xs.length
    return (power > 1e-9 ? String(Math.round(10 * Math.log10(power))) : '.').padStart(6)
  }).join('')}`
  const clock = (t: number): string => (hit && t < 0.995 ? `${Math.round(t * 1000)}ms` : `${t.toFixed(1)}s`)
  return [
    'Its shape, dB by time and pitch (low under 120 Hz, body to 500, mid to 2000, bright to 6000, air):',
    `${'from'.padEnd(7)}${times.slice(0, -1).map((t) => clock(t).padStart(6)).join('')}`,
    row('all', channels),
    ...BAND_NAMES.map((name, band) => row(name, channels.map((x) => cut(x, band)))),
  ]
}

const SLICES = 8
const BANDS = 10

/** Loudness by time and pitch, coarse enough that another roll of the same noise looks the same. */
function profile(audio: Stereo): Float64Array {
  const { db: cells } = spectrogram([audio.L, audio.R], audio.sampleRate, SLICES * 6, BANDS * 2)
  const out = new Float64Array(SLICES * BANDS)
  for (let b = 0; b < BANDS; b++) {
    for (let s = 0; s < SLICES; s++) {
      let sum = 0
      for (let k = 0; k < 2; k++) for (let c = 0; c < 6; c++) sum += 10 ** (cells[(b * 2 + k) * SLICES * 6 + s * 6 + c]! / 10)
      out[b * SLICES + s] = 10 * Math.log10(sum / 12)
    }
  }
  return out
}

/** How different two sounds are in what is heard of them: dB on average, by time and pitch. */
function apart(a: Float64Array, b: Float64Array): number {
  const floor = Math.max(...a, ...b) - 45
  let sum = 0
  let count = 0
  for (let i = 0; i < a.length; i++) {
    if (a[i]! < floor && b[i]! < floor) continue
    sum += Math.abs(Math.max(a[i]!, floor) - Math.max(b[i]!, floor))
    count++
  }
  return count ? sum / count : 0
}

/** Whether one is a copy of the other, louder or not. */
function copies(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false
  let [aa, ab, bb] = [0, 0, 0]
  for (let i = 0; i < a.length; i++) {
    aa += a[i]! * a[i]!
    ab += a[i]! * b[i]!
    bb += b[i]! * b[i]!
  }
  return aa > 0 && bb > 0 && ab / Math.sqrt(aa * bb) > 0.9995
}

const LIKE = 1.5

function compareTakes(takes: readonly Stereo[]): { line: string; fault?: string; noticed?: string } | null {
  if (takes.length < 2) return null
  const profiles = takes.map(profile)
  const same: string[] = []
  const pairs: { a: number; b: number; d: number }[] = []
  for (let a = 0; a < takes.length; a++) {
    for (let b = a + 1; b < takes.length; b++) {
      if (copies(takes[a]!.L, takes[b]!.L)) same.push(`${a + 1} and ${b + 1}`)
      pairs.push({ a: a + 1, b: b + 1, d: apart(profiles[a]!, profiles[b]!) })
    }
  }
  const mean = pairs.reduce((sum, p) => sum + p.d, 0) / pairs.length
  const closest = pairs.reduce((x, y) => (y.d < x.d ? y : x))
  const line = `How different the takes are: ${mean.toFixed(1)} dB on average over time and pitch (under about ${LIKE} they sound like one sound played again, over 10 like different things). Most alike: ${closest.a} and ${closest.b} (${closest.d.toFixed(1)} dB).`
  if (same.length) return { line, fault: `Takes ${same.slice(0, 6).join('; ')} are the same sound${same.length > 1 ? 's' : ''}. Let something depend on chance (Math.random, audio.random) or on audio.take.` }
  if (mean < LIKE) return { line, noticed: 'The takes sound nearly the same. Played often, that is heard as one sound: let pitch, timing, strength and the balance of its pieces differ too, not only the noise.' }
  return { line }
}

/** Bars that are copies of earlier ones, to the sample. */
function copiedBars(mix: Stereo, bar: number, bars: number): string | null {
  const size = Math.round(bar * mix.sampleRate)
  if (bars < 4 || bars > 200 || size < 100) return null
  const STEP = 37
  const count = Math.floor(size / STEP)
  const heads = Array.from({ length: bars }, (_, b) => Float32Array.from({ length: count }, (__, i) => mix.L[Math.round(b * bar * mix.sampleRate) + i * STEP] ?? 0))
  const power = heads.map((h) => h.reduce((s, v) => s + v * v, 0))
  let copied = 0
  for (let b = 1; b < bars; b++) {
    for (let a = 0; a < b; a++) {
      if (!(power[b]! > 1e-9)) continue
      let off = 0
      for (let i = 0; i < count; i++) off += (heads[a]![i]! - heads[b]![i]!) ** 2
      if (off < power[b]! * 1e-3) {
        copied++
        break
      }
    }
  }
  return copied >= bars / 3 ? `${copied} of ${bars} bars are exact copies of an earlier bar. A groove that should hypnotize, or enough to make a long loop tiring?` : null
}

/** What to look at when nobody cut it into sections: a few equal stretches. */
function stretches(seconds: number): MixSection[] {
  const count = seconds < 12 ? 1 : seconds < 40 ? 4 : 6
  if (count === 1) return [{ name: '', start: 0, end: seconds }]
  return Array.from({ length: count }, (_, i) => ({ name: `${Math.round((i * seconds) / count)}-${Math.round(((i + 1) * seconds) / count)} s`, start: (i * seconds) / count, end: ((i + 1) * seconds) / count }))
}

/** The parts of the time that are measured one by one. A section that comes back is measured where it plays first. */
export function sectionsOf(made: Pick<Made, 'frame'>, seconds: number): MixSection[] {
  if (made.frame.kind === 'sound') return stretches(seconds)
  const { sections } = songTimes(made.frame.doc as ProgramSong)
  const first = sections.filter((s, i) => sections.findIndex((o) => o.name === s.name) === i && s.start < seconds)
  return first.length ? first.map(({ name, start, end }) => ({ name, start, end: Math.min(end, seconds) })) : stretches(seconds)
}

/** Layers that are off when the song starts, unless that leaves silence. */
export function waitingLayers({ frame, runs }: Pick<Made, 'frame' | 'runs'>): Set<string> {
  const off = new Set(frame.layers.filter((l) => l.on === false).map((l) => l.name))
  return runs[0]!.mixed.stems.some((s) => !off.has(s.layer)) ? off : new Set()
}

const SLICE_COUNT = 360
function slices(audio: { L: { [i: number]: number; length: number }; R: { [i: number]: number }; scale?: number }, length: number, gain = 1): number[] {
  const size = length / SLICE_COUNT
  const step = Math.max(1, Math.floor(size / 200))
  const g = gain * (audio.scale ?? 1)
  return Array.from({ length: SLICE_COUNT }, (_, s) => {
    let sum = 0
    let count = 0
    for (let i = Math.floor(s * size); i < (s + 1) * size; i += step) {
      sum += ((audio.L[i] ?? 0) * g) ** 2 + ((audio.R[i] ?? 0) * g) ** 2
      count++
    }
    return Math.round(10 * Math.log10(sum / Math.max(1, count * 2) + 1e-12))
  })
}
/** Level of a part over time, for the picture. */
export const partLevels = slices

/** A sound for the picture. */
export function pictured(label: string, audio: Stereo, width: number, height: number): ProgramDrawing['sounds'][number] {
  return { label, seconds: audio.L.length / audio.sampleRate, ...spectrogram(audio.L === audio.R ? [audio.L] : [audio.L, audio.R], audio.sampleRate, width, height), levels: slices(audio, audio.L.length) }
}

const say = (f: Finding): string => `${f.message}${f.fix ? ` ${f.fix}` : ''}`

/** Advice of the general checks that names fields only songs with tracks have. */
const ADVICE: Record<string, string> = {
  silent: 'Look at the gains and at when sources start and stop.',
  clipping: 'Leave some room: turn the whole down in the program.',
  'true-peak': 'It may distort once encoded: leave about 1 dB of room at the top.',
  'dc-offset': 'A highpass at 20 Hz takes it away.',
  phase: 'One side is turned against the other (a delay or an inverted copy); it vanishes on one speaker.',
  covered: 'A shadow behind another part, or lost? Raise it there, thin out what covers it, or move it an octave.',
}

function common(made: Made): { faults: string[]; noticed: string[] } {
  const faults = [...made.faults]
  const noticed = [...made.frame.warnings, ...made.notes]
  if (made.unknown.length) faults.push(`The file sets ${quoted(made.unknown)}, and there is no such part. The parts are: ${quoted(made.parts.filter(Boolean)) || 'none with a name (return an object by part name to have some)'}.`)
  if (made.down > 0.05) noticed.push(`The whole was ${tenth(made.down)} dB turned down, because it went over full scale. Nothing else was changed in level.`)
  return { faults, noticed }
}

function ending(lines: string[], faults: string[], noticed: string[], made: Made): string[] {
  const seen = [...new Set(noticed)]
  return [
    ...lines,
    ...(faults.length ? ['Faults to fix:', ...faults.map((f) => `- ${f}`)] : ['No faults found (clicks, clipping, silence, parts nobody can hear). That says nothing about whether it is good.']),
    ...(seen.length ? ['Noticed; each can be right, so keep what you meant:', ...seen.map((n) => `- ${n}`)] : []),
    ...(made.logs.length ? ['The program printed:', ...printedLines(made.logs)] : []),
  ]
}

/** What the file says and the program made: the first line. */
function head(made: Made, path: string, facts: string[]): string {
  const { frame } = made
  const by = frame.code ? `made by ${frame.code}` : 'put together from audio files'
  return `${frame.kind === 'song' ? 'Song' : 'Sound'} "${frame.name}" (${path}), ${by}: ${facts.filter(Boolean).join(', ')}.`
}

/** The score as the program plays it, to listen for in the parts. */
export function linesOf(doc: ProgramSong): ListenWork {
  const { score, song } = songForProgram(doc, 48000)
  return { lines: Object.entries(score).map(([name, notes]) => ({ name, notes })), beat: song.beat }
}

export function* songReport(made: Made, measures: readonly PartMeasure[], levels: ProgramDrawing['parts']): Steps<ProgramReport> {
  const { frame } = made
  const run = made.runs[0]!
  const doc = frame.doc as ProgramSong
  const { sampleRate: rate } = made
  const { mix } = run.mixed
  const seconds = run.samples / rate
  const times = songTimes(doc)
  const { faults, noticed } = common(made)
  const waiting = waitingLayers(made)
  const sections = sectionsOf(made, seconds)
  const [studied, spectrum] = yield* ask([
    { kind: 'study', want: 'analysis', audio: mix },
    { kind: 'study', want: 'spectrum', audio: mix },
  ])
  const analysis: Analysis = { ...studied.analysis, spectrum }
  const { curve } = studied
  const between = (from: number, to: number): number => {
    const part = curve.slice(Math.max(0, Math.round(from * 10 - 1)), Math.max(1, Math.round(to * 10 - 2)))
    const power = part.reduce((sum, l) => sum + (Number.isFinite(l) ? 10 ** (l / 10) : 0), 0) / Math.max(1, part.length)
    return power > 1e-7 ? tenth(10 * Math.log10(power)) : -70
  }
  const energy = sections.map((s) => between(s.start, s.end))
  const loop = frame.loop ? checkLoop(run, made.intro, rate, times.bar) : null
  if (loop && !loop.clean) faults.push('The loop clicks where it goes round. Let sources ring on past the end (it is laid over the start for you) instead of cutting them there, and make a steady sound come back to where it began.')
  for (const f of critique(analysis, { loop: frame.loop })) {
    if (f.code === 'not-loop') continue
    const text = say(ADVICE[f.code] ? { ...f, fix: ADVICE[f.code]! } : f)
    ;(isFault(f) ? faults : noticed).push(text)
  }
  const whole = analysis.loudness.integrated
  const down = 10 ** (-made.down / 20)
  for (const { name, gain, measure } of measures) {
    const under = whole - loudnessAt(measure.blocks, gain * down)
    if (name && measures.length > 1 && under > 30 && !waiting.has(partLayer(made, name))) faults.push(`"${name}" is ${Math.round(Math.min(90, under))} LU under the mix: nobody will hear it. Raise it, or leave it out.`)
  }
  const named = measures.filter((m) => m.name || measures.length > 1).map((m) => ({ ...m, name: m.name || 'Whole', gain: m.gain * down }))
  const off = new Set(named.filter((m) => waiting.has(partLayer(made, m.name))).map((m) => m.name))
  const table = mixTable(named, sections, off)
  if (named.length > 1) for (const f of mixFindings(table)) noticed.push(say(ADVICE[f.code] ? { ...f, fix: ADVICE[f.code]! } : f))
  if (sections.length > 1 && Math.max(...energy) - Math.min(...energy) < 1) noticed.push('It is equally loud all the way. Steady on purpose, or does it need somewhere to go?')
  if (times.bar) {
    const copied = copiedBars(mix, times.bar, Math.round(seconds / times.bar))
    if (copied) noticed.push(copied)
  }
  const heard = named.flatMap(({ name, gain, measure }): HeardIn[] => measure.heard ? [{
    name,
    listened: measure.heard,
    under: (at) => {
      const i = Math.round(at * 10)
      return Math.max(0, (curve[Math.min(curve.length - 1, i)] ?? -90) - 10 * Math.log10((measure.blocks[Math.min(measure.blocks.length - 1, i)] ?? 0) * gain * gain + 1e-12) + 0.691)
    },
  }] : [])
  const place = { bar: times.bar, seconds }
  noticed.push(...driftRemarks(heard, place), ...returnRemarks(heard, place))
  let score: ProgramDrawing['score'] = []
  if (doc.score?.length && doc.tempo) {
    const tracks = asTracks(doc)
    const plan = planSong(tracks)
    // A line sounds in the part that plays it; where that is a shadow in the mix, nothing clashes.
    const player = new Map(heard.flatMap((h) => (h.listened.line ? [[h.listened.line, h] as const] : [])))
    noticed.push(...checkNotes(tracks, plan, new Set(), (line, at) => (player.get(line)?.under(at) ?? 0) < 20).map(say))
    score = linesOf(doc).lines.filter((l) => l.notes.length).map(({ name, notes }) => ({ name, notes: notes.map((n) => ({ time: n.time, seconds: n.duration, midi: n.midi ?? -1, velocity: n.velocity })) }))
  }
  const bands = analysis.spectrum.bands.filter((b) => b.percent >= 0.5).map((b) => `${b.band} ${Math.round(b.percent)}%`).join(', ')
  const muted = frame.parts.filter((p) => p.mute && !made.unknown.includes(p.name)).map((p) => p.name)
  const lines = [
    head(made, frame.path, [`${seconds.toFixed(2)} s`, doc.tempo ? `${doc.tempo} BPM` : '', times.bar ? `${tenth(seconds / times.bar)} bars` : '', frame.loop ? (made.intro ? `${(made.intro / rate).toFixed(2)} s once, then loops` : 'loops') : 'plays once', `volume ${doc.volume}`]),
    ...(loop ? [loop.line] : []),
    `Loudness ${whole} LUFS, true peak ${analysis.peak.true} dB, crest ${analysis.crestDb} dB, loudness range ${analysis.loudness.range} LU, stereo width ${analysis.stereo.width}. Energy: ${bands}.`,
    ...(sections.length > 1 ? [`Loudness by ${times.sections.length ? 'section' : 'time'} (LUFS): ${sections.map((s, i) => `${s.name}${times.sections.length ? ` (${time(s.start)} to ${time(s.end)})` : ''} ${energy[i]}`).join(', ')}.`] : []),
    ...(made.runs[0]!.mixed.stems.length > 1 ? [`Layers the game can raise and lower: ${frame.layers.map((l) => `${l.name} (${l.on === false ? 'off' : 'on'} at the start)`).join(', ')}.${waiting.size ? ' What stands here was measured with every layer on.' : ''}`] : []),
    ...(named.length ? [`Parts${made.master ? ', before the master step' : ''}:`, ...mixText(table)] : ['It is one signal. Return an object by part name ({ drums, bass }) and the person can set the level of each.']),
    ...(muted.length ? [`Muted in the file: ${quoted(muted)}.`] : []),
  ]
  return {
    lines: ending(lines, faults, noticed, made),
    faults,
    noticed,
    loudness: whole,
    drawing: { seconds, intro: made.intro / rate, bar: times.bar, sections: (times.sections.length ? times.sections : sections).map(({ name, start, end }) => ({ name, start, end })), curve, parts: levels, score, sounds: [pictured('', mix, 740, 90)] },
  }
}

const partLayer = (made: Made, name: string): string => made.frame.parts.find((p) => p.name.toLowerCase() === name.toLowerCase())?.layer ?? ''

export interface TakeFacts {
  seconds: number
  /** Loudest 100 ms (a loop: its loudness), LUFS scale. */
  loud: number
  analysis: SoundAnalysis
}

export function soundReport(made: Made, measures: readonly PartMeasure[], levels: ProgramDrawing['parts']): ProgramReport {
  const { frame, sampleRate: rate } = made
  const doc = frame.doc as SoundDoc
  const { faults, noticed } = common(made)
  const mixes = made.runs.map((r) => r.mixed.mix)
  const live = frame.live
  const steps = live ? live.steps : 1
  const values = live ? liveValues(frame.sliders[live.slider]!, live.steps) : []
  const facts = mixes.map((mix): TakeFacts => {
    const analysis = analyzeSound(mix.L === mix.R ? [mix.L] : [mix.L, mix.R], rate, { loop: frame.loop })
    return { seconds: mix.L.length / rate, loud: loudest(mix, frame.loop ? Math.min(3, mix.L.length / rate) : 0.1), analysis }
  })
  const takes = Array.from({ length: frame.takes }, (_, t) => t * steps)
  const first = facts[0]!
  const place = (i: number): string => (live ? `at ${live.slider} ${tenth(values[i % steps]!)}` : frame.takes > 1 ? `take ${i + 1}` : '')
  facts.forEach(({ analysis: a }, i) => {
    const mix = mixes[i]!
    const n = mix.L.length
    const where = place(i) ? `${place(i)[0]!.toUpperCase()}${place(i).slice(1)}: ` : ''
    if (a.peakDb < -60) return void faults.push(`${where}it is silent.`)
    const loop = frame.loop ? checkLoop(made.runs[i]!, made.intro, rate) : null
    if (loop && !loop.clean) faults.push(`${where}the loop clicks where it goes round. Let sources ring on past the end instead of cutting them there, and make a steady sound come back to where it began.`)
    if (!frame.loop) {
      const end = db(both(mix, n - Math.round(rate * 0.003), n)) - a.peakDb
      if (end > -34) faults.push(`${where}it is cut off at the end (${Math.round(end)} dB against its peak), which clicks. Let it die away or fade the last milliseconds.`)
      let start = 0
      const heard = 10 ** ((a.peakDb - 30) / 20)
      while (start < n && Math.abs(mix.L[start]!) < heard && Math.abs(mix.R[start]!) < heard) start++
      if (start > rate * 0.03) noticed.push(`${where}nothing is heard for the first ${Math.round((start / rate) * 1000)} ms, so it comes late when the game plays it. Meant?`)
    }
    let sum = 0
    for (const v of mix.L) sum += v
    if (Math.abs(sum / n) > 0.01) faults.push(`${where}it is off centre by ${(sum / n).toFixed(3)}, which costs room and clicks at start and end. A highpass at 20 Hz takes it away.`)
  })
  const facts0 = [first.seconds < 1 ? `${Math.round(first.seconds * 1000)} ms` : `${first.seconds.toFixed(2)} s`, isMono(mixes[0]!) ? 'mono' : 'stereo', frame.loop ? 'loops' : 'plays once', frame.takes > 1 ? `${frame.takes} takes` : '', `group ${doc.group}`, `volume ${doc.volume}`, `heard within ${doc.radius} m${doc.near !== undefined ? `, at full volume within ${doc.near} m` : ''}`]
  const lines = [head(made, frame.path, facts0)]
  if (frame.loop) lines.push(checkLoop(made.runs[0]!, made.intro, rate).line)
  const played = 20 * Math.log10(Math.max(1e-3, doc.volume))
  const louds = facts.map((f) => f.loud)
  lines.push(`Loudness: ${span(louds, (v) => String(v))} ${frame.loop ? 'LUFS in its loudest 3 s' : 'LUFS in its loudest 0.1 s'}, peak ${span(facts.map((f) => f.analysis.peakDb), (v) => String(v))} dB; the game plays it ${signed(played)} dB from that ("volume" ${doc.volume}). Nothing levels sounds against each other by itself: compare this number between the sounds of the game.`)
  if (live) {
    lines.push(`Live slider "${live.slider}", as the game moves it:`)
    values.forEach((v, i) => lines.push(`- ${tenth(v)}: ${facts[i]!.loud} LUFS, brightness ${facts[i]!.analysis.brightness} Hz${facts[i]!.analysis.pitch ? `, pitch ${facts[i]!.analysis.pitch} Hz` : ''}`))
    for (let i = 1; i < steps; i++) if (copies(mixes[i - 1]!.L, mixes[i]!.L)) faults.push(`"${live.slider}" changes nothing between ${tenth(values[i - 1]!)} and ${tenth(values[i]!)}: does the program read audio.sliders.${live.slider}?`)
  }
  if (frame.takes > 1) {
    const shown = takes.map((i) => facts[i]!)
    lines.push('Takes:', ...shown.map((f, i) => `- ${i + 1}: ${f.seconds < 1 ? `${Math.round(f.seconds * 1000)} ms` : time(f.seconds)}, ${f.loud} LUFS, brightness ${f.analysis.brightness} Hz${f.analysis.pitch ? `, pitch ${f.analysis.pitch} Hz` : ''}, peak at ${Math.round(f.analysis.attack * 1000)} ms`))
    const compared = compareTakes(takes.map((i) => mixes[i]!))
    if (compared) {
      lines.push(compared.line)
      if (compared.fault) faults.push(compared.fault)
      if (compared.noticed) noticed.push(compared.noticed)
    }
  }
  // A pitch over time only where there is one.
  const told = describeAnalysis(first.analysis, false).slice(1).map((l) => (first.analysis.pitch ? l : l.replace(/; pitch over time: [^.]*Hz\./, '.')))
  const seen = frame.loop ? told : told.filter((l) => !l.startsWith('Loudness over time')).map((l) => l.replace(/; over time: [\d ]*Hz\./, '.'))
  lines.push(...seen.map((l) => (made.runs.length > 1 ? `First: ${l}` : l)))
  if (!frame.loop) lines.push(...shape(mixes[0]!).map((l, i) => (i === 0 && made.runs.length > 1 ? `First: ${l[0]!.toLowerCase()}${l.slice(1)}` : l)))
  if (measures.length > 1) {
    const down = 10 ** (-made.down / 20)
    lines.push(`Parts${frame.takes > 1 ? ' (first take)' : ''}:`, ...mixText(mixTable(measures.map((m) => ({ ...m, name: m.name || 'Whole', gain: m.gain * down })), sectionsOf(made, first.seconds))))
  }
  return {
    lines: ending(lines, [...new Set(faults)], noticed, made),
    faults,
    noticed,
    loudness: Math.max(...louds),
    drawing: {
      seconds: Math.max(...facts.map((f) => f.seconds)), intro: 0, bar: 0, sections: [], curve: [], parts: levels, score: [],
      sounds: mixes.slice(0, 8).map((mix, i) => pictured(place(i) || '', mix, 360, 72)),
    },
  }
}

export const NOT_HEARD = 'Nobody has listened to it yet: when you are done, say so, and what to listen for.'

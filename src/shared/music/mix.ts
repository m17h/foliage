/**
 * A mix as an engineer looks at it: how loud every instrument is in every section, where in the
 * spectrum it lives, how wide it is, and which instruments cover each other. The numbers stand in
 * for listening, so they are per instrument and per section, not one for the whole song.
 */
import { framePower } from './engine/analysis/fft'
import { kPower } from './engine/analysis/loudness'
import type { Finding } from './engine/analysis/index'
import type { Stereo } from './engine/types'

/** Parts of the spectrum instruments share or fight over, in Hz. */
export const MIX_BANDS = [
  { name: 'low', from: 25, to: 150 },
  { name: 'body', from: 150, to: 500 },
  { name: 'mid', from: 500, to: 2000 },
  { name: 'bright', from: 2000, to: 6000 },
  { name: 'air', from: 6000, to: 18000 },
] as const

export interface MixSection {
  name: string
  /** Seconds. */
  start: number
  end: number
}

export interface MixRow {
  name: string
  /** Loudness in every section in LUFS (-70: not heard). */
  sections: number[]
  /** Share of its energy per band of MIX_BANDS, 0..1, weighted as ears do. */
  bands: number[]
  /** Energy of the sides against the middle, dB: under -20 is mono, over -3 very wide. */
  width: number
  /** Highest moments above the average, dB. */
  crest: number
  /** Per section: how far it stands out of everything else in the band where it does so most, dB. */
  clear: (number | null)[]
}

export interface MixTable {
  sections: string[]
  rows: MixRow[]
  /** Tracks of layers that are off when the song starts. */
  waiting: string[]
}

const SIZE = 4096
const FRAMES = 64
const SILENT = -70
const db = (power: number): number => (power > 1e-9 ? 10 * Math.log10(power) : -90)
const tenth = (x: number): number => Math.round(x * 10) / 10

/** About how much more ears weigh a frequency than its power says. */
function weight(hz: number): number {
  const f = hz * hz
  const a = (12194 ** 2 * f * f) / ((f + 20.6 ** 2) * Math.sqrt((f + 107.7 ** 2) * (f + 737.9 ** 2)) * (f + 12194 ** 2))
  // Halfway between flat and the A curve: music is louder than what that curve was made for.
  return a * 1.26
}

/** `waiting`: tracks not heard when the song starts. They are held against everything, and nothing is held against them. */
export function mixTable(tracks: readonly { name: string; audio: Stereo }[], sections: readonly MixSection[], waiting: ReadonlySet<string> = new Set()): MixTable {
  const rate = tracks[0]?.audio.sampleRate ?? 48000
  const binHz = rate / SIZE
  const weights = Float64Array.from({ length: SIZE / 2 + 1 }, (_, k) => weight(k * binHz))
  const power = new Float64Array(SIZE / 2 + 1)
  const re = new Float64Array(SIZE)
  const im = new Float64Array(SIZE)
  /** [track][section][moment][band] */
  const energy: number[][][][] = []
  const rows = tracks.map(({ name, audio }): MixRow => {
    const k = kPower(audio)
    const n = audio.L.length
    const middle = new Float32Array(n)
    let mid = 0
    let side = 0
    let peak = 0
    let sum = 0
    for (let i = 0; i < n; i++) {
      const l = audio.L[i]!
      const r = audio.R[i]!
      middle[i] = (l + r) / 2
      mid += ((l + r) / 2) ** 2
      side += ((l - r) / 2) ** 2
      peak = Math.max(peak, Math.abs(l), Math.abs(r))
      sum += (l * l + r * r) / 2
    }
    const own = sections.map((s) => {
      const from = Math.max(0, Math.round(s.start * rate))
      const to = Math.min(n, Math.round(s.end * rate))
      let total = 0
      for (let i = from; i < to; i++) total += k[i]!
      const loud = to > from ? -0.691 + db(total / (to - from)) : SILENT
      const bands = MIX_BANDS.map(() => 0)
      const moments: number[][] = []
      const frames = Math.min(FRAMES, Math.max(1, Math.floor((to - from) / SIZE)))
      if (loud > SILENT) {
        for (let f = 0; f < frames; f++) {
          const moment = MIX_BANDS.map(() => 0)
          moments.push(moment)
          // Never at even distances: a steady beat would be caught always or never.
          const at = Math.round(from + ((to - from - SIZE) * (f + ((f * 0.618) % 1))) / frames)
          // The sides count too: a hard-panned instrument is not half as loud.
          for (const x of side > mid * 0.02 ? [audio.L, audio.R] : [middle]) {
            framePower(x, at, SIZE, power, re, im)
            MIX_BANDS.forEach((band, b) => {
              for (let i = Math.ceil(band.from / binHz); i < band.to / binHz && i < power.length; i++) moment[b]! += (power[i]! * weights[i]!) / (x === middle ? 1 : 2)
            })
          }
          moment.forEach((v, b) => (bands[b]! += v / frames))
        }
      }
      return { loud: Math.max(SILENT, tenth(loud)), bands, moments }
    })
    energy.push(own.map((o) => o.moments))
    const bands = MIX_BANDS.map((_, b) => own.reduce((s, o, i) => s + o.bands[b]! * (sections[i]!.end - sections[i]!.start), 0))
    const all = bands.reduce((a, b) => a + b, 0) || 1
    return {
      name,
      sections: own.map((o) => o.loud),
      bands: bands.map((b) => Math.round((b / all) * 100) / 100),
      width: tenth(Math.max(-60, db(side + 1e-9) - db(mid + 1e-9))),
      crest: sum > 0 ? tenth(20 * Math.log10(peak + 1e-9) - 10 * Math.log10(sum / n + 1e-12)) : 0,
      clear: [],
    }
  })
  rows.forEach((row, t) => {
    const most = Math.max(...row.sections)
    row.clear = sections.map((_, s) => {
      // What only rings over from the section before does not play here.
      if (row.sections[s]! <= -60 || row.sections[s]! < most - 14) return null
      const all = energy[t]![s]!.map((bands, f) => ({ bands, f, total: bands.reduce((x, y) => x + y, 0) }))
      // A drum counts while it is struck, not in the silence between.
      const heard = all.sort((x, y) => y.total - x.total).slice(0, Math.max(1, Math.ceil(all.length / 4)))
      const total = heard.reduce((sum, m) => sum + m.total, 0)
      let best = -60
      MIX_BANDS.forEach((_, b) => {
        const mine = heard.reduce((sum, m) => sum + m.bands[b]!, 0)
        // Only where it really lives: a trace of hiss up high does not make a bass clear.
        if (mine < total * 0.08) return
        const others = heard.reduce((sum, m) => sum + energy.reduce((more, e, i) => (i === t || (waiting.has(tracks[i]!.name) && !waiting.has(row.name)) ? more : more + (e[s]![m.f]?.[b] ?? 0)), 0), 0)
        best = Math.max(best, db(mine + 1e-12) - db(others + 1e-12))
      })
      return tenth(Math.min(40, best))
    })
  })
  return { sections: sections.map((s) => s.name), rows, waiting: rows.filter((r) => waiting.has(r.name)).map((r) => r.name) }
}

/** What stands out in the table: observations, not verdicts. */
export function mixFindings(table: MixTable): Finding[] {
  const out: Finding[] = []
  const covered = table.rows.flatMap((row) => {
    const where = table.sections.filter((_, s) => row.clear[s] !== null && row.clear[s]! < -14)
    return where.length ? [`"${row.name}"${where.length < table.sections.length ? ` in ${where.join(', ')}` : ''}`] : []
  })
  if (covered.length) out.push({ level: 'info', code: 'covered', message: `Hardly heard, because others are more than 14 dB louder everywhere they play: ${covered.join('; ')}.`, fix: 'A shadow behind another part, or lost? ("levels" raises it there; or thin out what covers it, move it an octave, leave it out.)' })
  const crowds = new Map<string, string[]>()
  table.sections.forEach((name, s) => {
    const low = table.rows.filter((r) => !table.waiting.includes(r.name) && r.sections[s]! > -60 && r.bands[0]! > 0.5).map((r) => ({ r, l: r.sections[s]! })).sort((a, b) => b.l - a.l)
    if (low.length < 3 || low[2]!.l <= low[0]!.l - 6) return
    const who = low.slice(0, 3).map((x) => `"${x.r.name}"`).sort().join(', ')
    crowds.set(who, [...(crowds.get(who) ?? []), name])
  })
  for (const [who, where] of crowds) out.push({ level: 'info', code: 'crowded-lows', message: `${who} all fill the lows${where.length < table.sections.length ? ` in ${where.join(', ')}` : ''}.`, fix: 'Weight, or mud? One or two usually own what is under 150 Hz.' })
  return out
}

/** The table as text: a line per instrument. */
export function mixText(table: MixTable): string[] {
  const widest = Math.max(10, ...table.rows.map((r) => r.name.length))
  const cell = (x: string, n = 7): string => x.padStart(n)
  const names = table.sections.map((s) => (s || 'song').slice(0, 9))
  return [
    `${'LUFS per section'.padEnd(widest)} ${names.map((n) => cell(n, 10)).join('')}   ${MIX_BANDS.map((b) => cell(b.name)).join('')}${cell('sides')}${cell('crest')}`,
    ...table.rows.map((r) => `${r.name.padEnd(widest)} ${r.sections.map((v, s) => cell(v <= -60 ? '.' : `${v.toFixed(0)}${r.clear[s] === null || r.clear[s] === undefined ? '' : `(${r.clear[s]! > 0 ? '+' : ''}${r.clear[s]!.toFixed(0)})`}`, 10)).join('')}   ${r.bands.map((b) => cell(`${Math.round(b * 100)}%`)).join('')}${cell(`${r.width.toFixed(0)}`)}${cell(r.crest.toFixed(0))}`),
    'In brackets: dB it stands out of everything else in its clearest band (under about -10 it is hard to hear). Sides: dB against the middle (-20 mono, -3 very wide).',
  ]
}

/**
 * A song file as the music engine's own spec: sections laid out in order, parts placed and cut at
 * the end of their section, transposition applied, the stock buses filled in.
 */
import type { MusicSpec, Part } from './engine/spec/schema'
import { turnKnobs } from './engine/presets/index'
import { fitKit } from './kits'
import { kitPieces, MAX_SONG_SECONDS, partSections, type SongDoc, type SongPart } from './format'

export interface SectionSpan {
  name: string
  /** First bar, from 0. */
  startBar: number
  bars: number
}

export interface CompiledSong {
  spec: MusicSpec
  /** The sections in playing order (a song without sections has one, unnamed). */
  sections: SectionSpan[]
  bars: number
  beatsPerBar: number
  seconds: number
  /** With `loopFrom`: seconds the intro takes, and how long the loop's start is rendered again after the end. */
  intro: { seconds: number; again: number } | null
}

const STOCK: NonNullable<MusicSpec['buses']> = {
  room: { effects: [{ type: 'reverb', preset: 'room', decay: 0.9, preDelay: 0.008, damping: 0.5, lowCut: 250, highCut: 7500, mix: 1 }], gain: -3 },
  hall: { effects: [{ type: 'reverb', preset: 'hall', decay: 2.2, preDelay: 0.022, damping: 0.6, lowCut: 280, highCut: 6500, mix: 1 }], gain: -3 },
  echo: { effects: [{ type: 'delay', time: '1/8d', feedback: 0.3, lowCut: 350, highCut: 4200, pingpong: true, mix: 1 }], gain: -5 },
}
const STOCK_MASTER: NonNullable<MusicSpec['master']> = {
  normalize: 'loudness',
  loudness: -16,
  peak: -1,
  effects: [{ type: 'compressor', threshold: -16, ratio: 1.5, attack: 0.035, release: 0.2, makeup: 0 }],
}

export function beatsPerBar(doc: Pick<SongDoc, 'timeSignature'>): number {
  const [count, unit] = doc.timeSignature ?? [4, 4]
  return (count * 4) / unit
}

/** The sections that are on, in playing order. */
export function songSections(doc: SongDoc): SectionSpan[] {
  if (!doc.sections) return []
  const byName = new Map(doc.sections.map((s) => [s.name, s]))
  const out: SectionSpan[] = []
  let bar = 0
  for (const name of doc.order ?? doc.sections.map((s) => s.name)) {
    const section = byName.get(name)
    if (!section || section.on === false) continue
    out.push({ name, startBar: bar, bars: section.bars })
    bar += section.bars
  }
  return out
}

/** Bars one round of a part takes, when it can be told without playing it. */
function partBars(part: SongPart, perBar: number): number {
  if (part.bars) return part.bars
  let beats = perBar
  if (part.kind === 'steps') beats = Math.max(0, ...Object.values(part.rows).map((r) => r.replace(/[|\s]/g, '').length)) / (part.stepsPerBeat ?? 4)
  else if (part.kind === 'notes') beats = Math.max(0, ...part.notes.map((n) => n.t + (n.d ?? 1)))
  else {
    const tokens = (part.kind === 'melody' ? part.notes : part.progression).split(/\s+/).filter((t) => t && t !== '|')
    beats = tokens.reduce((sum, token) => {
      const written = part.kind === 'melody' ? (token.split(':')[1] ?? '1') : token.includes(':') ? token.slice(token.lastIndexOf(':') + 1) : String(perBar)
      const [a, b] = written.split('/').map(Number)
      const value = b ? (a ?? 0) / b : (a ?? 0)
      return sum + (Number.isFinite(value) ? value : 0)
    }, 0)
  }
  return Math.max(1, Math.ceil(beats / perBar - 1e-9))
}

function placed(part: SongPart, start: number, bars: number, perBar: number, transpose: number): Part | null {
  const offset = (part.bar ?? 1) - 1
  if (offset >= bars) return null
  const { in: _in, mute: _mute, repeat, ...rest } = part
  const times = repeat === 'fill' ? Math.max(1, Math.ceil((bars - offset) / partBars(part, perBar) - 1e-9)) : (repeat ?? 1)
  return { ...rest, bar: start + offset + 1, repeat: times, until: start + bars + 1, transpose: (part.transpose ?? 0) + transpose } as Part
}

/** Length in bars of a song without sections: `bars`, or the end of its last part. */
function freeBars(doc: SongDoc, perBar: number): number {
  if (doc.bars) return doc.bars
  let end = 1
  for (const track of doc.tracks) {
    for (const part of track.parts) {
      const times = part.repeat === 'fill' ? 1 : (part.repeat ?? 1)
      end = Math.max(end, (part.bar ?? 1) - 1 + partBars(part, perBar) * times)
    }
  }
  return Math.min(256, Math.ceil(end))
}

export function songLength(doc: SongDoc): { bars: number; seconds: number; beatsPerBar: number } {
  const perBar = beatsPerBar(doc)
  const bars = doc.sections ? songSections(doc).reduce((sum, s) => sum + s.bars, 0) : freeBars(doc, perBar)
  return { bars, seconds: (bars * perBar * 60) / doc.tempo, beatsPerBar: perBar }
}

/** Seconds of the loop's start rendered again after its end, for what rings over from there. */
const AGAIN = 6

/** What `loopFrom` means in bars: null when the whole song loops. */
function loopIntro(doc: SongDoc, sections: readonly SectionSpan[], bars: number, barSeconds: number): { bars: number; again: number } | null {
  const from = doc.loop && doc.loopFrom !== undefined ? (sections.find((s) => s.name === doc.loopFrom)?.startBar ?? 0) : 0
  return from > 0 ? { bars: from, again: Math.min(AGAIN, (bars - from) * barSeconds) } : null
}

/** A track's level in every section as it plays, for the engine. */
function levelSteps(levels: Record<string, number>, sections: readonly SectionSpan[], barSeconds: number): { time: number; db: number }[] {
  return sections.map((s) => ({ time: s.startBar * barSeconds, db: levels[s.name] ?? 0 })).filter((s, i, all) => i === 0 || s.db !== all[i - 1]!.db)
}

/** Throws with a plain message when the song cannot be rendered (too long). */
export function compileSong(doc: SongDoc): CompiledSong {
  const { bars, seconds, beatsPerBar: perBar } = songLength(doc)
  if (seconds > MAX_SONG_SECONDS) throw new Error(`The song is ${Math.round(seconds)} s long; ${MAX_SONG_SECONDS} s is the most that is rendered. Use fewer bars and let it loop.`)
  const sections = doc.sections ? songSections(doc) : [{ name: '', startBar: 0, bars }]
  const barSeconds = seconds / bars
  const intro = loopIntro(doc, sections, bars, barSeconds)
  // The loop's first sections once more after the end, as far as they are heard there.
  const heard = intro ? [...sections, ...sections.filter((s) => s.startBar >= intro.bars).map((s) => ({ ...s, startBar: s.startBar + bars - intro.bars }))] : sections
  const instruments: MusicSpec['instruments'] = { ...doc.instruments }
  for (const track of doc.tracks) instruments[track.instrument] ??= { type: 'preset', name: track.instrument }
  // Sliders set on a track make an instrument of its own.
  const turned = new Map<string, string>()
  for (const track of doc.tracks) {
    const own = track.knobs && !doc.instruments?.[track.instrument] ? turnKnobs(track.instrument, track.knobs) : null
    if (!own) continue
    const name = `${track.instrument} (${track.name})`
    instruments[name] = own
    turned.set(track.name, name)
  }
  const used = new Set(doc.tracks.flatMap((t) => Object.keys(t.sends ?? {})))
  for (const bus of Object.values(doc.buses ?? {})) for (const name of Object.keys(bus.sends ?? {})) used.add(name)
  for (const track of doc.tracks) if (track.out) used.add(track.out)
  const buses = { ...Object.fromEntries(Object.entries(STOCK).filter(([name]) => used.has(name))), ...doc.buses }
  const spec: MusicSpec = {
    type: 'music',
    name: doc.name,
    seed: doc.seed ?? 1,
    tempo: doc.tempo,
    timeSignature: doc.timeSignature,
    key: transposeKey(doc.key, doc.transpose ?? 0),
    swing: doc.swing,
    bars,
    loop: doc.loop,
    humanize: doc.humanize,
    instruments,
    ...(intro ? { intro: { bars: intro.bars, again: intro.again } } : {}),
    tracks: doc.tracks.map(({ layer: _layer, transpose, parts, levels, knobs: _knobs, ...track }) => {
      const kit = kitPieces(doc, track.instrument)
      const pieces = kit && new Set(kit)
      const semitones = pieces ? 0 : (doc.transpose ?? 0) + (transpose ?? 0)
      return {
        ...track,
        ...(turned.has(track.name) ? { instrument: turned.get(track.name)! } : {}),
        ...(levels && Object.keys(levels).length ? { steps: levelSteps(levels, heard, barSeconds) } : {}),
        parts: sections.flatMap((section) =>
          (pieces ? parts.flatMap((part) => fitKit(part, pieces, partBars(part, perBar))) : parts).flatMap((part) => {
            const where = partSections(part)
            if (part.mute || (where && !where.includes(section.name))) return []
            const at = placed(part, section.startBar, section.bars, perBar, semitones)
            return at ? [at] : []
          }),
        ),
      }
    }),
    buses,
    master: { ...STOCK_MASTER, ...doc.master },
  }
  return { spec, sections: doc.sections ? sections : [], bars, beatsPerBar: perBar, seconds, intro: intro && { seconds: intro.bars * barSeconds, again: intro.again } }
}

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** "D minor" up 3 semitones is "F minor". */
export function transposeKey(key: string | undefined, semitones: number): string | undefined {
  const match = key && /^\s*([A-Ga-g])([#b♯♭]*)(.*)$/.exec(key)
  if (!match || !semitones) return key
  let step = STEPS[(match[1] ?? 'C').toUpperCase()] ?? 0
  for (const sign of match[2] ?? '') step += sign === '#' || sign === '♯' ? 1 : -1
  return `${NAMES[(((step + semitones) % 12) + 12) % 12]}${match[3] ?? ''}`
}

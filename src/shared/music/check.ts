/**
 * What a composer who cannot hear needs to know about a song: how loud and balanced it is, what is
 * heard in each section (./heard.ts) and what the notes do (clashes, repetition, a melody that
 * breathes). Faults and observations are kept apart: clipping, a click or a part nobody can hear is
 * to be fixed; a clash, a leap or a repeat may be the best thing in the song, so it is only named.
 */
import { critique, type Analysis, type Finding } from './engine/analysis/index'
import { loudnessAt } from './engine/analysis/loudness'
import { createRng } from './engine/rng'
import { inKey } from './engine/music/theory'
import { planMusic, type MusicPlan } from './engine/music/index'
import { midiToName } from './engine/spec/notes'
import type { Stereo } from './engine/types'
import { compileSong } from './compile'
import { readBack } from './heard'
import { kitPieces, type SongDoc } from './format'
import type { MeasureWork } from './measure'
import { mixFindings, mixTable, mixText, type MixSection, type MixTable } from './mix'
import { renderSteps, SONG_SAMPLE_RATE, type PlayedTracks, type RenderedSong } from './render'
import { longHash } from './rendered'
import { ask, doHere, type Steps, type TrackCache } from './work'

export interface TrackReport {
  name: string
  instrument: string
  layer: string
  muted: boolean
  notes: number
  /** "C3 to G5", or the drum pieces used. */
  range: string
  /** Loudness against the full mix, in LU (0: as loud as everything together). */
  level: number
}

export interface SongReport {
  analysis: Analysis
  findings: Finding[]
  tracks: TrackReport[]
  /** Loudness of every section as it plays, in LUFS. */
  sections: { name: string; startBar: number; bars: number; loudness: number }[]
  /** Loudness of every bar in LUFS (-70: silent). */
  barLoudness: number[]
  seconds: number
  bars: number
  /** Every instrument in every section. */
  table: MixTable
  /** Layers that are off when the song starts: measured, but not part of the levels above. */
  waiting: string[]
  /** How much louder it is with every layer on, in LU. */
  allOn: number
  /** What the notes do, section by section, as text. */
  heard: string[]
}

/** What is wrong whatever the music wants. Everything else the checks say is an observation. */
const FAULTS = new Set(['silent', 'clipping', 'true-peak', 'dc-offset', 'phase', 'loop-seam', 'buried'])
export const isFault = (finding: Finding): boolean => FAULTS.has(finding.code)

/** The notes of a song in seconds, per track, without rendering any audio. */
export function planSong(doc: SongDoc): MusicPlan {
  const { spec } = compileSong(doc)
  return planMusic(spec, { sampleRate: SONG_SAMPLE_RATE, tempo: spec.tempo, rng: createRng(spec.seed ?? 1), warn: () => {} })
}

const inTenths = (loudness: number): number => (Number.isFinite(loudness) ? Math.round(loudness * 10) / 10 : -70)

const barList = (bars: Iterable<number>): string => {
  const sorted = [...new Set(bars)].sort((a, b) => a - b)
  return `bar${sorted.length > 1 ? 's' : ''} ${sorted.slice(0, 8).join(', ')}${sorted.length > 8 ? ' and more' : ''}`
}

interface Voice {
  name: string
  notes: { start: number; end: number; midi: number; velocity: number }[]
  /** Average number of notes sounding together while anything sounds. */
  thickness: number
}

function pitchedVoices(doc: SongDoc, plan: MusicPlan, unpitched: ReadonlySet<string>): Voice[] {
  const beat = 60 / plan.tempo
  return plan.tracks.flatMap(({ name, track, notes }) => {
    if (track.mute || kitPieces(doc, track.instrument) || unpitched.has(name)) return []
    const list = notes.filter((n) => Number.isFinite(n.midi)).map((n) => ({ start: n.time / beat, end: (n.time + n.dur) / beat, midi: Math.round(n.midi), velocity: n.velocity }))
    if (!list.length) return []
    const starts = new Set(list.map((n) => Math.round(n.start * 8))).size
    return [{ name, notes: list, thickness: list.length / Math.max(1, starts) }]
  })
}

/** What stands out in the written notes, found without audio: observations, not verdicts. `heard`: whether a voice is loud enough at a time (seconds) to clash with anything. */
export function checkNotes(doc: SongDoc, plan = planSong(doc), unpitched: ReadonlySet<string> = new Set(), heard: (voice: string, time: number) => boolean = () => true): Finding[] {
  const out: Finding[] = []
  const perBar = plan.beatsPerBar
  const bars = Math.round(plan.songBeats / perBar)
  const voices = pitchedVoices(doc, plan, unpitched)
  const waiting = waitingTracks(doc)
  // A note played a touch early still belongs to its bar.
  const barOf = (beat: number) => Math.floor((beat + 0.06) / perBar) + 1

  // Notes a semitone apart (or a minor ninth) held together by different instruments, unless both
  // belong to the harmony (the E and F of an F major 7): then another part holds them too.
  const all = voices.flatMap((voice) => voice.notes.map((note) => ({ voice, note })))
  const inHarmony = (note: Voice['notes'][number], own: Voice, other: Voice, from: number, to: number): boolean =>
    own.thickness >= 1.8 || all.some(({ voice, note: n }) => voice !== own && n !== note && (n.midi - note.midi) % 12 === 0 && (voice === other || voice.thickness >= 1.4) && Math.min(n.end, to) - Math.max(n.start, from) > 0.4)
  const clashes: { text: string; beats: number }[] = []
  for (let i = 0; i < voices.length; i++) {
    for (let j = i + 1; j < voices.length; j++) {
      const a = voices[i]!
      const b = voices[j]!
      const where = new Set<number>()
      let example = ''
      let beats = 0
      let longest = 0
      for (const x of a.notes) {
        for (const y of b.notes) {
          const gap = Math.abs(x.midi - y.midi)
          if (gap !== 1 && gap !== 13) continue
          const [from, to] = [Math.max(x.start, y.start), Math.min(x.end, y.end)]
          if (to - from < 0.75 || (inHarmony(x, a, b, from, to) && inHarmony(y, b, a, from, to))) continue
          const middle = ((from + Math.min(to, from + 1)) / 2) * (60 / plan.tempo)
          if (!heard(a.name, middle) || !heard(b.name, middle)) continue
          where.add(barOf(from))
          beats += to - from
          // The one held longest says most.
          if (to - from > longest) [example, longest] = [`${midiToName(x.midi)} against ${midiToName(y.midi)}`, to - from]
        }
      }
      if (where.size) clashes.push({ text: `"${a.name}" and "${b.name}" (${example}, ${barList(where)})`, beats })
    }
  }

  if (clashes.length) {
    clashes.sort((a, b) => b.beats - a.beats)
    out.push({ level: 'info', code: 'clash', message: `Notes a semitone apart are held together: ${clashes.slice(0, 5).map((c) => c.text).join('; ')}${clashes.length > 5 ? ` and ${clashes.length - 5} more pairs` : ''}.`, fix: 'Tension you meant, or a slip?' })
  }

  if (plan.key) {
    const strange: string[] = []
    for (const voice of voices) {
      const outside = voice.notes.filter((n) => !inKey(n.midi, plan.key!) && n.end - n.start >= 0.4)
      if (outside.length / voice.notes.length > 0.15) strange.push(`"${voice.name}" ${Math.round((outside.length / voice.notes.length) * 100)}% (${barList(outside.map((n) => barOf(n.start)))})`)
    }
    if (strange.length) out.push({ level: 'info', code: 'out-of-key', message: `Long notes outside ${doc.key ?? 'the key'}: ${strange.slice(0, 6).join('; ')}.`, fix: 'Borrowed on purpose, or is "key" not the real one?' })
  }

  // A row is repeated until its bar is full, so a single "X" is not one hit.
  const everywhere = doc.tracks.flatMap((track) => track.mute ? [] : track.parts.flatMap((part, i) => part.kind !== 'steps' || part.mute ? [] : Object.entries(part.rows).flatMap(([row, steps]) => {
    const one = steps.replace(/[|\s]/g, '')
    return one.length === 1 && /[xXoO1-9]/.test(one) ? [`"${track.name}" part ${i + 1} ${row} "${one}"`] : []
  })))
  if (everywhere.length) out.push({ level: 'info', code: 'every-step', message: `Rows of one step hit on every step, 16 times in a bar of 4/4: ${everywhere.slice(0, 6).join(', ')}${everywhere.length > 6 ? ` and ${everywhere.length - 6} more` : ''}.`, fix: 'Meant as one hit? Write the rests: "X...............".' })

  // Repetition: bars whose notes are all the same as an earlier bar's.
  if (bars >= 4) {
    const prints: string[] = Array.from({ length: bars }, () => '')
    for (const { name, track, notes } of plan.tracks) {
      if (track.mute || waiting.has(name)) continue
      for (const n of notes) {
        const beat = (n.time * plan.tempo) / 60
        const bar = Math.min(bars - 1, Math.floor(beat / perBar + 0.02))
        prints[bar] += `${name}${Math.round((beat - bar * perBar) * 8)}:${n.piece ?? Math.round(n.midi)};`
      }
    }
    const distinct = new Set(prints).size
    let run = 1
    let longest = 1
    let at = 1
    for (let i = 1; i < bars; i++) {
      run = prints[i] === prints[i - 1] ? run + 1 : 1
      if (run > longest) [longest, at] = [run, i - run + 2]
    }
    if (longest >= 4) out.push({ level: 'info', code: 'monotony', message: `Bars ${at} to ${at + longest - 1} are exactly the same.`, fix: 'A groove that should hypnotize, or did the idea stop?' })
    else if (doc.loop && bars >= 8 && distinct < bars / 2) out.push({ level: 'info', code: 'repetitive', message: `Only ${distinct} of ${bars} bars are different, and it loops for as long as the player stays.`, fix: 'Enough for that long?' })
  }

  // The highest thin voice; one that repeats a single pitch (a beep, a drum) is no line.
  const lead = [...voices].filter((v) => v.thickness < 1.4 && v.notes.length >= 6 && new Set(v.notes.map((n) => n.midi)).size > 1).sort((a, b) => mean(b.notes.map((n) => n.midi)) - mean(a.notes.map((n) => n.midi)))[0]
  if (lead) {
    const notes = [...lead.notes].sort((a, b) => a.start - b.start)
    const pitches = notes.map((n) => n.midi)
    const range = Math.max(...pitches) - Math.min(...pitches)
    const leaps = pitches.slice(1).filter((p, i) => Math.abs(p - pitches[i]!) > 12).length
    let gapless = 0
    let longest = 0
    for (let i = 1; i < notes.length; i++) {
      gapless = notes[i]!.start - notes[i - 1]!.end < 0.3 ? gapless + (notes[i]!.start - notes[i - 1]!.start) : 0
      longest = Math.max(longest, gapless)
    }
    const spread = Math.max(...notes.map((n) => n.velocity)) - Math.min(...notes.map((n) => n.velocity))
    if (range < 5) out.push({ level: 'info', code: 'flat-melody', message: `The highest line ("${lead.name}") stays within ${range} semitones.`, fix: 'A chant or a riff, or a tune without a shape?' })
    if (leaps > notes.length / 10) out.push({ level: 'info', code: 'jumpy-melody', message: `The highest line ("${lead.name}") jumps more than an octave ${leaps} times.`, fix: 'Its character, or hard to follow?' })
    if (longest > perBar * 6) out.push({ level: 'info', code: 'no-breath', message: `The highest line ("${lead.name}") goes on for ${Math.round(longest / perBar)} bars without a rest.`, fix: 'A pattern that never stops, or a tune that needs to breathe?' })
    if (spread < 0.15) out.push({ level: 'info', code: 'flat-dynamics', message: `Every note of "${lead.name}" is written about as loud as the next.`, fix: 'A machine or an organ, or a player without accents?' })
  }
  return out
}

/** The tracks of layers that are off when the song starts; none when that would leave silence. */
function waitingTracks(doc: SongDoc): Set<string> {
  const off = new Set((doc.layers ?? []).filter((l) => l.on === false).map((l) => l.name))
  const tracks = doc.tracks.filter((t) => t.layer && off.has(t.layer)).map((t) => t.name)
  return new Set(tracks.length < doc.tracks.length ? tracks : [])
}

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)

function together(audio: readonly Stereo[], like: Stereo): Stereo {
  const out: Stereo = { sampleRate: like.sampleRate, L: new Float32Array(like.L.length), R: new Float32Array(like.L.length) }
  for (const { L, R } of audio) {
    for (let i = 0; i < Math.min(L.length, out.L.length); i++) {
      out.L[i]! += L[i]!
      out.R[i]! += R[i]!
    }
  }
  return out
}

/** Below this share at its written notes, a track sounds no note, whatever is written for it: breath, rain, a riser, a hum tuned by its own code. */
const PITCHED = 0.3

/** Renders and measures a song; whoever runs it does the work it asks for (./work.ts). */
export function* checkSteps(doc: SongDoc, options: { played?: PlayedTracks } = {}): Steps<{ report: SongReport; rendered: RenderedSong }> {
  // Measured as the player first hears it: a combat layer that waits must not hide the calm mix.
  const waiting = waitingTracks(doc)
  const { rendered, tracks: heard, sum } = yield* renderSteps(doc, { ...options, sum: (name) => !waiting.has(name) })
  const plan = planSong(doc)
  const { compiled } = rendered
  const off = new Set([...waiting].map((name) => doc.tracks.find((t) => t.name === name)!.layer!))
  const mix = waiting.size ? together(rendered.stems.filter((s) => !off.has(s.layer)).map((s) => s.audio), rendered.mix) : rendered.mix
  const barSeconds = compiled.seconds / compiled.bars
  // A section that comes back is measured where it plays first.
  const spans = (compiled.sections.length ? compiled.sections : [{ name: '', startBar: 0, bars: compiled.bars }]).filter((s, i, all) => all.findIndex((o) => o.name === s.name) === i).map((s): MixSection => ({ name: s.name, start: s.startBar * barSeconds, end: (s.startBar + s.bars) * barSeconds }))
  const loop = !!compiled.spec.loop && !compiled.intro
  const { intro } = compiled
  const measuring = heard.map(({ name, key, audio, steps }): MeasureWork => {
    const { track, notes } = plan.tracks.find((t) => t.name === name)!
    const own = kitPieces(doc, track.instrument) || !doc.instruments?.[track.instrument] ? undefined : notes.map(({ time, dur, midi }) => ({ time, dur, midi }))
    return { kind: 'measure', key: longHash(JSON.stringify([key, steps, loop, spans, !!own])), audio, steps, loop, sections: spans, notes: own }
  })
  const from = intro ? Math.round((intro.seconds + intro.again) * mix.sampleRate) : 0
  const round: Stereo = from ? { sampleRate: mix.sampleRate, L: mix.L.slice(from), R: mix.R.slice(from) } : mix
  const [studied, spectrum, wholeLoudness, seam, ...measures] = yield* ask([
    { kind: 'study', want: 'analysis', audio: mix },
    { kind: 'study', want: 'spectrum', audio: mix },
    { kind: 'study', want: 'loudness', audio: together(sum ? [sum] : [], mix) },
    { kind: 'study', want: 'seam', audio: round },
    ...measuring,
  ])
  const [allOn] = waiting.size ? yield* ask([{ kind: 'study', want: 'loudness', audio: rendered.mix }]) : [wholeLoudness]
  const analysis: Analysis = { ...studied.analysis, spectrum }
  const { curve } = studied
  const whole = inTenths(wholeLoudness)
  const levels = new Map(heard.map(({ name, gain }, i) => [name, { gain, measure: measures[i]! }]))
  const tracks: TrackReport[] = plan.tracks.map(({ name, track, notes }, i) => {
    const known = levels.get(name)
    const pitches = notes.map((n) => n.midi).filter(Number.isFinite)
    const pieces = kitPieces(doc, track.instrument)
    return {
      name,
      instrument: track.instrument,
      layer: doc.tracks[i]?.layer ?? '',
      muted: !!track.mute,
      notes: notes.length,
      range: pieces ? [...new Set(notes.map((n) => n.piece).filter(Boolean))].join(', ') : pitches.length ? `${midiToName(Math.min(...pitches))} to ${midiToName(Math.max(...pitches))}` : '',
      level: known ? Math.round((inTenths(loudnessAt(known.measure.blocks, known.gain)) - whole) * 10) / 10 : -70,
    }
  })
  // How loud each bar is, from one pass over the mix.
  const between = (from: number, to: number): number => {
    const part = curve.slice(Math.max(0, Math.round(from * 10 - 1)), Math.max(1, Math.round(to * 10 - 2)))
    const power = mean(part.map((l) => (Number.isFinite(l) ? 10 ** (l / 10) : 0)))
    return power > 1e-7 ? Math.round(100 * Math.log10(power)) / 10 : -70
  }
  const barLoudness = Array.from({ length: compiled.bars }, (_, i) => between(i * barSeconds, (i + 1) * barSeconds))
  const sections = compiled.sections.map((s) => ({ ...s, loudness: between(s.startBar * barSeconds, (s.startBar + s.bars) * barSeconds) }))
  const scale = 10 ** ((analysis.loudness.integrated - whole) / 20)
  // As loud as in the finished song.
  const table = mixTable(heard.map(({ name, gain }) => ({ name, measure: levels.get(name)!.measure, gain: gain * scale })), spans, waiting)
  const unpitched = new Set([...levels].flatMap(([name, { measure }]) => (measure.atNotes !== null && measure.atNotes < PITCHED ? [name] : [])))
  const findings: Finding[] = [
    ...critique(analysis, { spec: compiled.spec, loop: doc.loop, loopSeamJump: doc.loop ? seam : undefined }).filter((f) => f.code !== 'not-loop' && (doc.loop || !['flat-arrangement', 'no-low-end'].includes(f.code))),
    ...checkNotes(doc, plan, unpitched),
    ...balance(tracks.filter((t) => !waiting.has(t.name))),
    ...mixFindings(table),
  ]
  const silent = barLoudness.flatMap((l, i) => (l < -45 ? [i + 1] : []))
  if (silent.length && doc.loop) findings.push({ level: 'info', code: 'silent-bars', message: `Nothing is heard in ${barList(silent)}.`, fix: 'A pause you meant?' })
  const energy = sections.map((s) => s.loudness)
  if (sections.length > 1 && Math.max(...energy) - Math.min(...energy) < 1) findings.push({ level: 'info', code: 'same-energy', message: 'All sections are equally loud.', fix: 'Steady on purpose, or does it need somewhere to go?' })
  const story = readBack(plan, sections.length ? sections : [{ name: '', startBar: 0, bars: compiled.bars, loudness: analysis.loudness.integrated }], table, {
    kits: new Set(plan.tracks.filter((t) => kitPieces(doc, t.track.instrument)).map((t) => t.name)),
    skip: waiting,
    unpitched,
    loopTo: doc.loop ? Math.max(0, compiled.sections.findIndex((s) => intro && s.startBar * barSeconds >= intro.seconds - 1e-6)) : null,
  })
  findings.sort((a, b) => Number(isFault(b)) - Number(isFault(a)))
  return { report: { analysis, findings, tracks, sections, barLoudness, seconds: compiled.seconds, bars: compiled.bars, table, waiting: [...off], allOn: waiting.size ? Math.round((inTenths(allOn) - analysis.loudness.integrated) * 10) / 10 : 0, heard: story }, rendered }
}

/** Renders and measures a song right here. */
export const checkSong = (doc: SongDoc, options: { tracks?: TrackCache; played?: PlayedTracks } = {}): { report: SongReport; rendered: RenderedSong } => doHere(checkSteps(doc, options), options.tracks)

function balance(tracks: readonly TrackReport[]): Finding[] {
  const out: Finding[] = []
  const heard = tracks.filter((t) => !t.muted && t.notes > 0)
  for (const t of heard) {
    if (t.level < -30) out.push({ level: 'warn', code: 'buried', message: `"${t.name}" is ${Math.round(-t.level)} LU under the mix: nobody will hear it.`, fix: 'Raise its gain, give it a place of its own, or remove it.' })
  }
  if (heard.length >= 4) {
    const loudest = [...heard].sort((a, b) => b.level - a.level)
    if (loudest[0]!.level - loudest[1]!.level > 7) out.push({ level: 'info', code: 'dominant', message: `"${loudest[0]!.name}" is ${Math.round(loudest[0]!.level - loudest[1]!.level)} LU louder than anything else.`, fix: 'The star, or in the way?' })
  }
  return out
}

/** Which sounds were made for this song and which come from the list. */
function soundsOf(doc: SongDoc): string {
  const used = [...new Set(doc.tracks.filter((t) => !t.mute).map((t) => t.instrument))]
  const made = used.filter((name) => ['code', 'synth', 'kit'].includes(doc.instruments?.[name]?.type ?? ''))
  return `Sounds made for this song: ${made.join(', ') || 'none'}. From the list: ${used.filter((name) => !made.includes(name)).join(', ') || 'none'}.`
}

/** The report as text for an agent. */
export function describeSong(doc: SongDoc, rendered: RenderedSong, report: SongReport, path: string): string {
  const { analysis: a } = report
  const bands = a.spectrum.bands.filter((b) => b.percent >= 0.5).map((b) => `${b.band} ${Math.round(b.percent)}%`).join(', ')
  const lines = [
    `Song "${doc.name}" (${path}): ${doc.tempo} BPM${rendered.compiled.spec.key ? `, ${rendered.compiled.spec.key}` : ''}, ${(doc.timeSignature ?? [4, 4]).join('/')}, ${report.bars} bars, ${report.seconds.toFixed(1)} s, ${doc.loop ? (rendered.compiled.intro ? `loops from "${doc.loopFrom}"` : 'loops') : 'plays once'}, volume ${doc.volume}.`,
    `Loudness ${a.loudness.integrated} LUFS, true peak ${a.peak.true} dB, crest ${a.crestDb} dB, loudness range ${a.loudness.range} LU, stereo width ${a.stereo.width}. Energy: ${bands}.`,
  ]
  if (!report.heard.length && report.sections.length) lines.push(`Sections: ${report.sections.map((s) => `${s.name} (bars ${s.startBar + 1} to ${s.startBar + s.bars}, ${s.loudness} LUFS)`).join(', ')}.`)
  if (rendered.stems.length > 1) lines.push(`Layers the game can raise and lower: ${rendered.stems.filter((s) => s.layer).map((s) => `${s.layer} (${doc.layers?.find((l) => l.name === s.layer)?.on === false ? 'off' : 'on'} at the start)`).join(', ')}.`)
  if (report.waiting.length) lines.push(`Measured as it starts, without ${report.waiting.map((l) => `"${l}"`).join(', ')}; with every layer on it is ${report.allOn} LU louder. The table shows those tracks against the whole mix.`)
  lines.push('Tracks (level against the whole mix):')
  for (const t of report.tracks) lines.push(`- ${t.name}: ${t.instrument}, ${t.muted ? 'muted' : `${t.level} LU`}, ${t.notes} notes${t.range ? `, ${t.range}` : ''}${t.layer ? `, layer ${t.layer}` : ''}`)
  lines.push(...mixText(report.table))
  lines.push(...report.heard, soundsOf(doc))
  const say = (f: Finding): string => `- ${f.message}${f.fix ? ` ${f.fix}` : ''}`
  const faults = report.findings.filter(isFault)
  const seen = report.findings.filter((f) => !isFault(f))
  lines.push(...(faults.length ? ['Faults to fix:', ...faults.map(say)] : ['No faults found (clipping, silence, clicks, parts nobody can hear). That says nothing about whether it is good.']))
  if (seen.length) lines.push('Noticed; each can be right, so keep what you meant:', ...seen.map(say))
  for (const w of rendered.warnings) lines.push(`- Note: ${w}`)
  return lines.join('\n')
}

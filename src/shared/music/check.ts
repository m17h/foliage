/**
 * What a composer who cannot hear needs to know about a song: how loud and balanced it is, what the
 * notes do (clashes, wrong notes, repetition, a melody that breathes), and what to change. Every
 * finding names the audible problem, where it is and what to write instead.
 */
import { analyzeAudio, critique, measureLoopSeam, type Analysis, type Finding } from './engine/analysis/index'
import { measureLoudness, momentaryCurve } from './engine/analysis/loudness'
import { createRng } from './engine/rng'
import { inKey } from './engine/music/theory'
import { planMusic, type MusicPlan } from './engine/music/index'
import { midiToName } from './engine/spec/notes'
import type { Stereo } from './engine/types'
import { compileSong } from './compile'
import { kitPieces, type SongDoc } from './format'
import { mixFindings, mixTable, mixText, type MixTable } from './mix'
import { renderSong, SONG_SAMPLE_RATE, type PlayedTracks, type RenderedSong } from './render'
import type { TrackCache } from './engine/types'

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
}

/** The notes of a song in seconds, per track, without rendering any audio. */
export function planSong(doc: SongDoc): MusicPlan {
  const { spec } = compileSong(doc)
  return planMusic(spec, { sampleRate: SONG_SAMPLE_RATE, tempo: spec.tempo, rng: createRng(spec.seed ?? 1), warn: () => {} })
}

function loudnessOf(audio: Stereo): number {
  const value = measureLoudness(audio).integrated
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : -70
}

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

function pitchedVoices(doc: SongDoc, plan: MusicPlan): Voice[] {
  const beat = 60 / plan.tempo
  return plan.tracks.flatMap(({ name, track, notes }) => {
    if (track.mute || kitPieces(doc, track.instrument)) return []
    const list = notes.filter((n) => Number.isFinite(n.midi)).map((n) => ({ start: n.time / beat, end: (n.time + n.dur) / beat, midi: Math.round(n.midi), velocity: n.velocity }))
    if (!list.length) return []
    const starts = new Set(list.map((n) => Math.round(n.start * 8))).size
    return [{ name, notes: list, thickness: list.length / Math.max(1, starts) }]
  })
}

/** What the written notes do wrong, found without audio. */
export function checkNotes(doc: SongDoc, plan = planSong(doc)): Finding[] {
  const out: Finding[] = []
  const perBar = plan.beatsPerBar
  const bars = Math.round(plan.songBeats / perBar)
  const voices = pitchedVoices(doc, plan)
  // A note played a touch early still belongs to its bar.
  const barOf = (beat: number) => Math.floor((beat + 0.06) / perBar) + 1

  // Notes a semitone apart (or a minor ninth) held together by different instruments, unless both
  // belong to the harmony (the E and F of an F major 7): then another part holds them too.
  const all = voices.flatMap((voice) => voice.notes.map((note) => ({ voice, note })))
  const inHarmony = (note: Voice['notes'][number], own: Voice, other: Voice, from: number, to: number): boolean =>
    own.thickness >= 1.8 || all.some(({ voice, note: n }) => voice !== own && n !== note && (n.midi - note.midi) % 12 === 0 && (voice === other || voice.thickness >= 1.4) && Math.min(n.end, to) - Math.max(n.start, from) > 0.4)
  for (let i = 0; i < voices.length; i++) {
    for (let j = i + 1; j < voices.length; j++) {
      const a = voices[i]!
      const b = voices[j]!
      const where = new Set<number>()
      let example = ''
      for (const x of a.notes) {
        for (const y of b.notes) {
          const gap = Math.abs(x.midi - y.midi)
          if (gap !== 1 && gap !== 13) continue
          const [from, to] = [Math.max(x.start, y.start), Math.min(x.end, y.end)]
          if (to - from < 0.75 || (inHarmony(x, a, b, from, to) && inHarmony(y, b, a, from, to))) continue
          where.add(barOf(Math.max(x.start, y.start)))
          example ||= `${midiToName(x.midi)} against ${midiToName(y.midi)}`
        }
      }
      if (where.size) out.push({ level: 'warn', code: 'clash', message: `"${a.name}" and "${b.name}" hold notes a semitone apart (${example}) in ${barList(where)}: it sounds like a mistake.`, fix: 'Move the melody note to a chord tone, shorten it to a passing note, or leave that note out of the chord. Keep it only if the tension is meant.' })
    }
  }

  if (plan.key) {
    for (const voice of voices) {
      const outside = voice.notes.filter((n) => !inKey(n.midi, plan.key!) && n.end - n.start >= 0.4)
      if (outside.length / voice.notes.length > 0.15) out.push({ level: 'info', code: 'out-of-key', message: `${Math.round((outside.length / voice.notes.length) * 100)}% of "${voice.name}" is outside the key (${barList(outside.map((n) => barOf(n.start)))}).`, fix: 'Fine for borrowed chords; otherwise check the notes or the "key".' })
    }
  }

  // Repetition: bars whose notes are all the same as an earlier bar's.
  if (bars >= 4) {
    const prints: string[] = Array.from({ length: bars }, () => '')
    for (const { name, track, notes } of plan.tracks) {
      if (track.mute) continue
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
    if (longest >= 4) out.push({ level: 'warn', code: 'monotony', message: `Bars ${at} to ${at + longest - 1} are exactly the same.`, fix: 'Change something every 2 to 4 bars: a chord, a drum fill, a new instrument, an answer in the melody.' })
    else if (doc.loop && bars >= 8 && distinct < bars / 2) out.push({ level: 'info', code: 'repetitive', message: `Only ${distinct} of ${bars} bars are different, and it loops for as long as the player stays.`, fix: 'Vary the second time through: other notes at the phrase end, a fill, or a section with another chord progression.' })
  }

  // The melody: the highest thin voice.
  const lead = [...voices].filter((v) => v.thickness < 1.4 && v.notes.length >= 6).sort((a, b) => mean(b.notes.map((n) => n.midi)) - mean(a.notes.map((n) => n.midi)))[0]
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
    if (range < 5) out.push({ level: 'warn', code: 'flat-melody', message: `The melody ("${lead.name}") stays within ${range} semitones, so it has no shape.`, fix: 'Let each phrase climb to one high point and come back; an octave or a bit more is a good range.' })
    if (leaps > notes.length / 10) out.push({ level: 'info', code: 'jumpy-melody', message: `The melody ("${lead.name}") jumps more than an octave ${leaps} times.`, fix: 'Move mostly by step, with one leap per phrase that the next notes fill in.' })
    if (longest > perBar * 6) out.push({ level: 'info', code: 'no-breath', message: `The melody ("${lead.name}") goes on for ${Math.round(longest / perBar)} bars without a rest.`, fix: 'End phrases with a rest ("r:1"): silence is what makes a tune easy to remember.' })
    if (spread < 0.15) out.push({ level: 'warn', code: 'flat-dynamics', message: `Every note of "${lead.name}" is about as loud as the next.`, fix: 'Write velocities that follow the phrase: 0.6 going in, 0.9 at its peak, 0.55 at the end.' })
  }
  return out
}

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)

export function checkSong(doc: SongDoc, options: { tracks?: TrackCache; played?: PlayedTracks } = {}): { report: SongReport; rendered: RenderedSong } {
  const heard = new Map<string, Stereo>()
  const rendered = renderSong(doc, {
    ...options,
    onTrack: (name, audio) => heard.set(name, { sampleRate: audio.sampleRate, L: audio.L.slice(), R: audio.R.slice() }),
  })
  const plan = planSong(doc)
  const { mix, compiled } = rendered
  const analysis = analyzeAudio(mix)
  const raw = [...heard.values()]
  const together: Stereo = { sampleRate: mix.sampleRate, L: new Float32Array(mix.L.length), R: new Float32Array(mix.L.length) }
  for (const audio of raw) {
    for (let i = 0; i < Math.min(audio.L.length, mix.L.length); i++) {
      together.L[i]! += audio.L[i]!
      together.R[i]! += audio.R[i]!
    }
  }
  const whole = loudnessOf(together)
  const tracks: TrackReport[] = plan.tracks.map(({ name, track, notes }, i) => {
    const audio = heard.get(name)
    const pitches = notes.map((n) => n.midi).filter(Number.isFinite)
    const pieces = kitPieces(doc, track.instrument)
    return {
      name,
      instrument: track.instrument,
      layer: doc.tracks[i]?.layer ?? '',
      muted: !!track.mute,
      notes: notes.length,
      range: pieces ? [...new Set(notes.map((n) => n.piece).filter(Boolean))].join(', ') : pitches.length ? `${midiToName(Math.min(...pitches))} to ${midiToName(Math.max(...pitches))}` : '',
      level: audio ? Math.round((loudnessOf(audio) - whole) * 10) / 10 : -70,
    }
  })
  // How loud each bar is, from one pass over the mix (400 ms windows, ten a second).
  const curve = momentaryCurve(mix, 0.1)
  const barSeconds = compiled.seconds / compiled.bars
  const between = (from: number, to: number): number => {
    const part = curve.slice(Math.max(0, Math.round(from * 10 - 1)), Math.max(1, Math.round(to * 10 - 2)))
    const power = mean(part.map((l) => (Number.isFinite(l) ? 10 ** (l / 10) : 0)))
    return power > 1e-7 ? Math.round(100 * Math.log10(power)) / 10 : -70
  }
  const barLoudness = Array.from({ length: compiled.bars }, (_, i) => between(i * barSeconds, (i + 1) * barSeconds))
  const sections = compiled.sections.map((s) => ({ ...s, loudness: between(s.startBar * barSeconds, (s.startBar + s.bars) * barSeconds) }))
  const scale = 10 ** ((analysis.loudness.integrated - whole) / 20)
  for (const audio of raw) {
    for (const x of [audio.L, audio.R]) for (let i = 0; i < x.length; i++) x[i]! *= scale
  }
  // As loud as in the finished song. A section that comes back is measured where it plays first.
  const spans = (compiled.sections.length ? compiled.sections : [{ name: '', startBar: 0, bars: compiled.bars }]).filter((s, i, all) => all.findIndex((o) => o.name === s.name) === i)
  const table = mixTable([...heard].map(([name, audio]) => ({ name, audio })), spans.map((s) => ({ name: s.name, start: s.startBar * barSeconds, end: (s.startBar + s.bars) * barSeconds })))
  const { intro } = compiled
  const round: Stereo = intro ? { sampleRate: mix.sampleRate, L: mix.L.subarray(Math.round((intro.seconds + intro.again) * mix.sampleRate)), R: mix.R.subarray(Math.round((intro.seconds + intro.again) * mix.sampleRate)) } : mix
  const findings: Finding[] = [
    ...critique(analysis, { spec: compiled.spec, loop: doc.loop, loopSeamJump: doc.loop ? measureLoopSeam(round) : undefined }).filter((f) => f.code !== 'not-loop' && (doc.loop || !['flat-arrangement', 'no-low-end'].includes(f.code))),
    ...checkNotes(doc, plan),
    ...balance(tracks),
    ...mixFindings(table),
  ]
  const silent = barLoudness.flatMap((l, i) => (l < -45 ? [i + 1] : []))
  if (silent.length && doc.loop) findings.push({ level: 'warn', code: 'silent-bars', message: `Nothing is heard in ${barList(silent)}.`, fix: 'Shorten the section or give something to play there.' })
  if (sections.length > 1) {
    const levels = sections.map((s) => s.loudness)
    if (Math.max(...levels) - Math.min(...levels) < 1) findings.push({ level: 'info', code: 'same-energy', message: 'All sections are equally loud, so the song has no journey.', fix: 'Let one section breathe: drop the drums or bass, thin the chords, then bring everything back.' })
  }
  const order = { error: 0, warn: 1, info: 2 }
  findings.sort((a, b) => order[a.level] - order[b.level])
  return { report: { analysis, findings, tracks, sections, barLoudness, seconds: compiled.seconds, bars: compiled.bars, table }, rendered }
}

function balance(tracks: readonly TrackReport[]): Finding[] {
  const out: Finding[] = []
  const heard = tracks.filter((t) => !t.muted && t.notes > 0)
  for (const t of heard) {
    if (t.level < -30) out.push({ level: 'warn', code: 'buried', message: `"${t.name}" is ${Math.round(-t.level)} LU under the mix: nobody will hear it.`, fix: 'Raise its gain, or remove it.' })
  }
  if (heard.length >= 4) {
    const loudest = [...heard].sort((a, b) => b.level - a.level)
    if (loudest[0]!.level - loudest[1]!.level > 7) out.push({ level: 'warn', code: 'dominant', message: `"${loudest[0]!.name}" is ${Math.round(loudest[0]!.level - loudest[1]!.level)} LU louder than anything else.`, fix: 'Lower its gain so the other parts are heard.' })
  }
  return out
}

/** The report as text for an agent. */
export function describeSong(doc: SongDoc, rendered: RenderedSong, report: SongReport, path: string): string {
  const { analysis: a } = report
  const bands = a.spectrum.bands.filter((b) => b.percent >= 0.5).map((b) => `${b.band} ${Math.round(b.percent)}%`).join(', ')
  const lines = [
    `Song "${doc.name}" (${path}): ${doc.tempo} BPM${rendered.compiled.spec.key ? `, ${rendered.compiled.spec.key}` : ''}, ${(doc.timeSignature ?? [4, 4]).join('/')}, ${report.bars} bars, ${report.seconds.toFixed(1)} s, ${doc.loop ? (rendered.compiled.intro ? `loops from "${doc.loopFrom}"` : 'loops') : 'plays once'}, volume ${doc.volume}.`,
    `Loudness ${a.loudness.integrated} LUFS, true peak ${a.peak.true} dB, crest ${a.crestDb} dB, loudness range ${a.loudness.range} LU, stereo width ${a.stereo.width}. Energy: ${bands}.`,
  ]
  if (report.sections.length) lines.push(`Sections: ${report.sections.map((s) => `${s.name} (bars ${s.startBar + 1} to ${s.startBar + s.bars}, ${s.loudness} LUFS)`).join(', ')}.`)
  if (rendered.stems.length > 1) lines.push(`Layers the game can raise and lower: ${rendered.stems.filter((s) => s.layer).map((s) => `${s.layer} (${doc.layers?.find((l) => l.name === s.layer)?.on === false ? 'off' : 'on'} at the start)`).join(', ')}.`)
  lines.push('Tracks (level against the whole mix):')
  for (const t of report.tracks) lines.push(`- ${t.name}: ${t.instrument}, ${t.muted ? 'muted' : `${t.level} LU`}, ${t.notes} notes${t.range ? `, ${t.range}` : ''}${t.layer ? `, layer ${t.layer}` : ''}`)
  lines.push(...mixText(report.table))
  const real = report.findings
  lines.push(real.length ? 'To improve:' : 'Nothing measurable to fix.')
  for (const f of real) lines.push(`- ${f.level === 'info' ? '(idea) ' : ''}${f.message}${f.fix ? ` ${f.fix}` : ''}`)
  for (const w of rendered.warnings) lines.push(`- Note: ${w}`)
  return lines.join('\n')
}

/**
 * A song read back from its notes: what is heard in each section, what happens where one hands over
 * to the next, and where the tune comes back. Facts for a composer who cannot hear and who planned
 * more than was written: a plan is easy to believe in, the notes are not. It judges nothing.
 */
import type { MusicPlan } from './engine/music/index'
import { midiToName } from './engine/spec/notes'
import type { MixTable } from './mix'

export interface HeardSection {
  name: string
  startBar: number
  bars: number
  /** LUFS. */
  loudness: number
}

interface Line {
  name: string
  kit: boolean
  pitched: boolean
  /** Average number of notes that start together. */
  thickness: number
  notes: { beat: number; end: number; midi: number; piece?: string }[]
}

const EPS = 0.06
const list = (names: readonly string[], most = 5): string => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '))

/** `skip`: tracks that are not heard as the song starts (layers that are off). `unpitched`: noise, whatever notes it is given. */
export function readBack(plan: MusicPlan, sections: readonly HeardSection[], table: MixTable, options: { kits: ReadonlySet<string>; skip: ReadonlySet<string>; unpitched: ReadonlySet<string>; loopTo: number | null }): string[] {
  if (!sections.length) return []
  const perBar = plan.beatsPerBar
  const lines: Line[] = plan.tracks.flatMap(({ name, track, notes }) => {
    if (track.mute || options.skip.has(name)) return []
    const played = notes.map((n) => ({ beat: (n.time * plan.tempo) / 60, end: ((n.time + n.dur) * plan.tempo) / 60, midi: Math.round(n.midi), piece: n.piece })).sort((a, b) => a.beat - b.beat)
    const starts = new Set(played.map((n) => Math.round(n.beat * 8))).size
    const kit = options.kits.has(name)
    return [{ name, kit, pitched: !kit && !options.unpitched.has(name), thickness: played.length / Math.max(1, starts), notes: played }]
  })
  const row = new Map(table.rows.map((r) => [r.name, r]))
  const barOf = (beat: number): number => Math.floor((beat + EPS) / perBar)
  /** What a line does in a bar, without the pitches of tunes and chords: its rhythm, or its drum pattern. */
  const pattern = (line: Line, bar: number): string => line.notes.filter((n) => barOf(n.beat) === bar).map((n) => `${Math.round((n.beat - bar * perBar) * 8)}${line.kit ? n.piece : ''}`).sort().join()
  const exact = (bar: number): string => lines.map((l) => l.notes.filter((n) => barOf(n.beat) === bar).map((n) => `${Math.round((n.beat - bar * perBar) * 8)}:${n.piece ?? n.midi}`).sort().join()).join('|')

  const column = (section: HeardSection): number => table.sections.indexOf(section.name)
  const plays = (line: Line, s: HeardSection): boolean => {
    if (line.notes.length) return line.notes.some((n) => barOf(n.beat) >= s.startBar && barOf(n.beat) < s.startBar + s.bars)
    // Code that plays by itself has no notes: its sound says where it is.
    return (row.get(line.name)?.clear[column(s)] ?? null) !== null
  }
  // A drum always stands out where it is struck, so only the rest is worth naming.
  const front = (s: HeardSection): string[] => lines.filter((l) => !l.kit && plays(l, s)).map((l) => ({ name: l.name, clear: row.get(l.name)?.clear[column(s)] ?? -99 })).filter((l) => l.clear >= 0).sort((a, b) => b.clear - a.clear).map((l) => l.name)
  const tuneOf = (s: HeardSection): Line | undefined => {
    const thin = lines.filter((l) => l.pitched && l.thickness < 1.4).map((line) => ({ line, own: line.notes.filter((n) => barOf(n.beat) >= s.startBar && barOf(n.beat) < s.startBar + s.bars) }))
    // A tune has a shape and is not a bass line or a fast pattern.
    return thin
      .filter(({ own }) => own.length >= 4 && new Set(own.map((n) => n.midi)).size >= 3 && mean(own.map((n) => n.midi)) >= 52 && own.length / s.bars <= perBar * 2.5)
      .sort((a, b) => (row.get(b.line.name)?.clear[column(s)] ?? -99) - (row.get(a.line.name)?.clear[column(s)] ?? -99))[0]?.line
  }

  const out = ['Read back from the notes (bars count from 1):']
  for (const s of sections) {
    const bars = Array.from({ length: s.bars }, (_, i) => s.startBar + i)
    const different = new Set(bars.map(exact)).size
    const tune = tuneOf(s)
    const own = tune?.notes.filter((n) => barOf(n.beat) >= s.startBar && barOf(n.beat) < s.startBar + s.bars) ?? []
    const top = own.reduce((a, b) => (b.midi > a.midi ? b : a), own[0]!)
    const behind = row.get(tune?.name ?? '')?.clear[column(s)] ?? 0
    const parts = [
      `in front ${list(front(s), 3) || 'no one but drums'}`,
      tune ? `tune ${tune.name} (${own.length} notes, highest ${midiToName(top.midi)} in bar ${barOf(top.beat) + 1}${behind < -2 ? `; ${Math.round(-behind)} dB behind what covers it` : ''})` : 'no tune found',
      ...(different < s.bars ? [different === 1 ? `all ${s.bars} bars the same` : `${different} different bars in ${s.bars}`] : []),
    ]
    out.push(`- ${s.name || 'song'}, bars ${s.startBar + 1} to ${s.startBar + s.bars}, ${s.loudness} LUFS: ${parts.join('; ')}.`)
  }

  const handover = (from: HeardSection, to: HeardSection, back: boolean): string => {
    const last = from.startBar + from.bars - 1
    const before = last - 1
    // A fill: something that kept its pattern until then and leaves it in the last bar.
    const fills = from.bars < 2 ? [] : lines.filter((l) => {
      const now = pattern(l, last)
      const was = pattern(l, before)
      if (now === was || (!now && !was)) return false
      return l.kit || from.bars < 3 || was === pattern(l, before - 1)
    }).map((l) => l.name)
    const end = (last + 1) * perBar
    const sounding = Math.max(0, ...lines.flatMap((l) => l.notes.filter((n) => n.beat < end - EPS && barOf(n.beat) >= from.startBar).map((n) => (l.kit ? n.beat + 0.25 : Math.min(end, n.end)))))
    const gap = end - sounding
    // Marks the one: a hit there that does not come back on the next bar's one.
    const first = to.startBar * perBar
    const hits = [...new Set(lines.filter((l) => l.kit).flatMap((l) => {
      const on = (beat: number): string[] => l.notes.filter((n) => Math.abs(n.beat - beat) < EPS * 2).map((n) => n.piece ?? '')
      const next = new Set(on(first + perBar))
      return on(first).filter((p) => p && !next.has(p))
    }))]
    const enter = lines.filter((l) => !plays(l, from) && plays(l, to)).map((l) => l.name)
    const leave = lines.filter((l) => plays(l, from) && !plays(l, to)).map((l) => l.name)
    const step = Math.round((to.loudness - from.loudness) * 10) / 10
    const facts = [
      fills.length ? `last bar: ${list(fills)} ${fills.length > 1 ? 'break' : 'breaks'} the pattern` : 'last bar goes on like the one before',
      ...(gap >= 0.45 ? [`silence at the end: ${Math.round(gap * 4) / 4} ${gap < 1.13 ? 'beat' : 'beats'}`] : []),
      hits.length ? `on the one ${list(hits)}` : 'nothing special on the one',
      ...(enter.length ? [`in: ${list(enter)}`] : []),
      ...(leave.length ? [`out: ${list(leave)}`] : []),
      `${step > 0 ? '+' : ''}${step} LU`,
    ]
    return `- ${from.name} to ${to.name}${back ? ' (going round)' : ''}: ${facts.join('; ')}.`
  }
  for (let i = 1; i < sections.length; i++) out.push(handover(sections[i - 1]!, sections[i]!, false))
  if (sections.length > 1 && options.loopTo !== null) out.push(handover(sections.at(-1)!, sections[options.loopTo] ?? sections[0]!, true))
  out.push(...returns(sections, tuneOf, lines, barOf))
  return out
}

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)

/** Where the first notes of the loudest section's tune are heard again, in any part. */
function returns(sections: readonly HeardSection[], tuneOf: (s: HeardSection) => Line | undefined, lines: readonly Line[], barOf: (beat: number) => number): string[] {
  const main = [...sections].sort((a, b) => b.loudness - a.loudness).find((s) => tuneOf(s))
  if (!main) return []
  const line = tuneOf(main)!
  const own = line.notes.filter((n) => barOf(n.beat) >= main.startBar)
  const SIZE = 5
  const figure = own.slice(0, SIZE)
  // A few held notes are a colour, not a tune to bring back.
  if (own.filter((n) => barOf(n.beat) < main.startBar + main.bars).length < 8) return []
  const rhythm = (notes: Line['notes']): string => notes.slice(1).map((n, i) => Math.round((n.beat - notes[i]!.beat) * 4)).join()
  const [time, shape] = [rhythm(figure), figure.map((n) => n.midi - figure[0]!.midi)]
  const same: string[] = []
  const like: string[] = []
  for (const l of lines) {
    if (!l.pitched || l.thickness >= 1.8) continue
    // Chords and octaves count by their highest note.
    const top = l.notes.filter((n) => !l.notes.some((o) => o !== n && Math.abs(o.beat - n.beat) < EPS && o.midi > n.midi))
    for (let i = 0; i + SIZE <= top.length; i++) {
      const at = top.slice(i, i + SIZE)
      if (l === line && at[0] === figure[0]) continue
      const where = `bar ${barOf(at[0]!.beat) + 1}${l === line ? '' : ` (${l.name})`}`
      const steps = at.map((n) => n.midi - at[0]!.midi)
      // A step of the scale up or down keeps the shape within a semitone.
      if (steps.every((s, k) => Math.abs(s - shape[k]!) <= 1)) (rhythm(at) === time ? same : like).push(where)
    }
  }
  const words = figure.map((n) => midiToName(n.midi)).join(' ')
  return [`- The tune of ${main.name || 'the song'} (${line.name}) opens ${words}. Heard again: ${same.length ? list([...new Set(same)], 8) : 'nowhere'}${like.length ? `; in another rhythm: ${list([...new Set(like)], 4)}` : ''}.`]
}

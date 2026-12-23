/** A line that comes less often, single notes changed at one moment, and a moment someone points at. */
import { expect, it } from 'vitest'
import { beatsIn, gainThere, justHeard, momentName, partsAt, snapped, soundsIn, withFix, withGain } from './moment'
import { comings, kept, type HeardNote, type NoteFix } from './score'
import { songForProgram, tracedScore, validateProgramSong, type ProgramSong } from './song'

const note = (time: number, midi: number | null = 60, velocity = 0.8, duration = 0.2, piece = ''): HeardNote => ({ time, duration, midi, velocity, how: '', piece })
const read = (more: object): ProgramSong => {
  const r = validateProgramSong({ format: 'foliage.song', version: 1, name: 'Tune', code: 'music/x.js', tempo: 120, sections: [{ name: 'a', bars: 2 }, { name: 'b', bars: 2 }], ...more })
  if (!r.ok) throw new Error(r.error)
  return r.doc
}
const played = (doc: ProgramSong, line = 'Lead') => songForProgram(doc, 48000).score[line]!.map((n) => [n.time, n.midi ?? n.piece])

it('counts a phrase as one time and a pulse hit by hit', () => {
  const laugh = [0, 4, 8, 12, 16].flatMap((t) => [note(t), note(t + 0.25), note(t + 0.5)])
  expect(comings(laugh, 0.5).map((c) => [c.from, c.notes.length])).toEqual([[0, 3], [4, 3], [8, 3], [12, 3], [16, 3]])
  expect(comings(Array.from({ length: 12 }, (_, i) => note(i * 0.5, 60, 0.8, 0.5)), 0.5)).toHaveLength(12)
})

it('keeps the first, the start of a section and the strong ones, spread out, and never brings one back when turned further down', () => {
  const times = comings(Array.from({ length: 12 }, (_, i) => note(i * 4, 60, i === 5 ? 1 : 0.4)), 0.5)
  const half = kept(times, 0.5, [0, 32])
  expect(half.size).toBe(6)
  expect([half.has(0), half.has(8), half.has(5)]).toEqual([true, true, true])
  for (const often of [0.4, 0.25, 0.1]) for (const i of kept(times, often, [0, 32])) expect(half.has(i)).toBe(true)
  expect([...kept(times, 0)]).toEqual([0])
  expect(kept(times, 1).size).toBe(12)
})

it('gives the program fewer notes, another note at one place, and leaves the rest alone', () => {
  const line = { name: 'Lead', parts: [{ kind: 'melody', notes: 'A4:4 C5:4' }] }
  const doc = read({ score: [{ ...line, parts: [{ ...line.parts[0], in: 'a' }, { ...line.parts[0], in: 'b' }] }] })
  expect(played(doc)).toEqual([[0, 69], [2, 72], [4, 69], [6, 72]])
  const [traced] = tracedScore(doc)
  const song = { beat: 0.5, beatsPerBar: 4, transpose: 0 }
  // Only the A of the second section, though both are written once.
  const fixes = withFix(undefined, traced!.notes[2]!, 71, song)!
  expect(fixes).toEqual([{ bar: 3, beat: 1, n: 69, to: 71 }])
  const change = (more: object): ProgramSong => ({ ...doc, ...more, score: [{ ...doc.score![0]!, ...('fixes' in more || 'often' in more ? more : { fixes }) }] }) as ProgramSong
  expect(played(change({ fixes }))).toEqual([[0, 69], [2, 72], [4, 71], [6, 72]])
  expect(played(change({ fixes: [{ ...fixes[0]!, to: null }] }))).toEqual([[0, 69], [2, 72], [6, 72]])
  expect(played(change({ often: 0.5 }))).toHaveLength(2)
  // In another key it is still the same note, and a note the AI has taken away needs no fix.
  expect(played(change({ transpose: 2 }))[2]).toEqual([4, 73])
  expect(played(change({ fixes: [{ bar: 3, beat: 1, n: 50, to: 71 }] }))).toEqual(played(doc))
  const out = tracedScore(change({ fixes: [{ ...fixes[0]!, to: null }] }))[0]!.notes[2]!
  expect([out.state, out.fix]).toEqual(['out', 0])
  expect(withFix([{ ...fixes[0]!, to: null }] as NoteFix[], out, undefined, song)).toBeNull()
})

it('names a moment as a person would and puts it on the beat', () => {
  const times = { bar: 2, beatsPerBar: 4, sections: [] }
  const name = (from: number, to: number): string => momentName({ from, to }, times)
  expect([name(22, 24), name(22, 28), name(23, 23.5), name(23, 24), name(22.5, 23.5), name(23, 25)]).toEqual(['Bar 12', 'Bars 12 to 14', 'Bar 12, beat 3', 'Bar 12, beats 3 to 5', 'Bar 12, beats 2 to 4', 'Bar 12, beat 3 to bar 13, beat 3'])
  // At 168 a minute a bar is no round number.
  expect(momentName({ from: 27.143, to: 28.571 }, { ...times, bar: 240 / 168 })).toBe('Bar 20')
  expect(snapped(20.4, 39.2, times, 60)).toEqual({ from: 20, to: 40 })
  expect(momentName({ from: 1, to: 2.5 }, { ...times, bar: 0 })).toBe('1.0 to 2.5 s')
  expect(snapped(3.1, 2.2, times, 60)).toEqual({ from: 2.25, to: 3 })
  expect(snapped(59.99, 60, times, 60)).toEqual({ from: 59.75, to: 60 })
  expect(snapped(3.1, 2.2, times, 60, true)).toEqual({ from: 2.2, to: 3.1 })
  expect([justHeard(23, times, 60), justHeard(22.3, times, 60)]).toEqual([{ from: 22, to: 24 }, { from: 20, to: 22 }])
})

it('finds a moment in a part that comes round in several sections', () => {
  const times = { bar: 2, beatsPerBar: 4, sections: [{ name: 'a', start: 0, end: 8 }, { name: 'b', start: 8, end: 12 }, { name: 'a', start: 12, end: 20 }] }
  // Two bars long, so bar 9 is its first bar, played for the second time in the second "a".
  expect(beatsIn({ from: 16, to: 18 }, times, ['a'], 8)).toEqual([{ from: 0, to: 4 }])
  expect(beatsIn({ from: 9, to: 10 }, times, ['a'], 8)).toEqual([])
  expect(beatsIn({ from: 7, to: 9 }, times, null, 8)).toEqual([{ from: 6, to: 8 }, { from: 0, to: 2 }])
})

it('says which parts and notes sound there, and turns one down just there', () => {
  const levels = { seconds: 4, step: 1, parts: [{ name: 'quiet', db: [-20, -60, -20, -20] }, { name: 'loud', db: [-20, -10, -10, -20] }, { name: 'middle', db: [-20, -16, -90, -20] }] }
  expect(partsAt(levels, { from: 1, to: 2 }).map((p) => [p.name, p.under])).toEqual([['loud', 0], ['middle', 6]])
  expect(soundsIn({ note: note(1), written: note(1), state: 'plays', fix: -1 }, { from: 1.1, to: 2 })).toBe(true)
  expect(soundsIn({ note: note(2), written: note(2), state: 'plays', fix: -1 }, { from: 1.1, to: 2 })).toBe(false)
  const once = withGain(undefined, { from: 22, to: 23 }, -8, 2)!
  expect(once).toEqual([{ from: 12, to: 12.5, gain: -8 }])
  expect(gainThere(once, { from: 22, to: 23 }, 2)).toBe(-8)
  expect(withGain(once, { from: 22, to: 23 }, -4, 2)).toEqual([{ from: 12, to: 12.5, gain: -4 }])
  expect(withGain(once, { from: 22, to: 23 }, 0, 2)).toBeNull()
})

it('reads a time signature the way people write it', () => {
  expect(read({ timeSignature: '3/4' }).timeSignature).toEqual([3, 4])
  expect(read({ timeSignature: [6, 8] }).timeSignature).toEqual([6, 8])
  expect(() => read({ timeSignature: '3/99' })).toThrow()
})

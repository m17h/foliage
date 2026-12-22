import { expect, it } from 'vitest'
import { parseKey } from '../music/engine/music/theory'
import type { SongPart } from '../music/format'
import { followedBy, nextPitch, rollOf, stepsOf, withNote, withStep } from './notes'

const melody = { kind: 'melody', notes: 'D5:1 r:1/2 | Bb4+F5:0.5:0.6:mute  60' } as SongPart

it('reads a melody, moves a note, takes one out and puts one into a pause, and leaves the rest as written', () => {
  expect(rollOf(melody)).toEqual({ beats: 3, rests: [{ id: '1', at: 1, beats: 0.5 }], notes: [{ id: '0.0', at: 0, beats: 1, midi: 74, velocity: 0.8 }, { id: '3.0', at: 1.5, beats: 0.5, midi: 70, velocity: 0.6 }, { id: '3.1', at: 1.5, beats: 0.5, midi: 77, velocity: 0.6 }, { id: '4.0', at: 2, beats: 1, midi: 60, velocity: 0.8 }] })
  expect(withNote(melody, '3.0', 68)).toBe('D5:1 r:1/2 | Ab4+F5:0.5:0.6:mute  60')
  expect(withNote(melody, '3.0', null)).toBe('D5:1 r:1/2 | F5:0.5:0.6:mute  60')
  expect(withNote(melody, '0.0', null)).toBe('r:1 r:1/2 | Bb4+F5:0.5:0.6:mute  60')
  expect(withNote(melody, '1', 75)).toBe('D5:1 Eb5:1/2 | Bb4+F5:0.5:0.6:mute  60')
})

it('does the same for notes with places of their own', () => {
  const part = { kind: 'notes', notes: [{ t: 0, n: 'C4', d: 2 }, { t: 2, n: 64 }, { t: 3, n: 'kick' }] } as SongPart
  expect(rollOf(part)!.notes.map((n) => n.midi)).toEqual([60, 64])
  expect(withNote(part, '0', 61)).toEqual([{ t: 0, n: 'C#4', d: 2 }, { t: 2, n: 64 }, { t: 3, n: 'kick' }])
  expect(withNote(part, '1', null)).toEqual([{ t: 0, n: 'C4', d: 2 }, { t: 3, n: 'kick' }])
})

it('stays in the key', () => {
  expect([nextPitch(62, 1, parseKey('D minor')), nextPitch(62, 2, parseKey('D minor')), nextPitch(62, -1, parseKey('D minor')), nextPitch(62, 1, undefined)]).toEqual([64, 65, 60, 63])
})

it('switches steps of a drum pattern', () => {
  expect(stepsOf('x..o|..X.')).toEqual([true, false, false, true, false, false, true, false])
  expect(withStep('x..o|..X.', 4, true)).toBe('x..o|x.X.')
  expect(withStep('x..o|..X.', 6, false)).toBe('x..o|....')
})

it('knows what the code goes by', () => {
  expect(followedBy(['const x = audio.noise()'], false)).toEqual({ tempo: false, sections: false, key: false })
  expect(followedBy(['for (const s of audio.song.sections) {}'], false)).toEqual({ tempo: true, sections: true, key: false })
  expect(followedBy([''], true)).toEqual({ tempo: true, sections: true, key: true })
})

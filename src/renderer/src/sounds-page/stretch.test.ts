import { expect, it } from 'vitest'
import { validateProgramSong } from '@shared/program/song'
import { validateSong } from '@shared/music/format'
import { SOLO_LAYER, soloed } from '@shared/program/solo'
import { goingRound } from './stretch'

it('goes round without a jump, and leaves all but its last moment as it is', () => {
  const x = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 7.3))
  const out = goingRound(x, 1000, 3000, 200)
  expect(out.slice(0, 1800)).toEqual(x.slice(1000, 2800))
  // From its last sample to its first is no bigger a step than any other.
  expect(Math.abs(out.at(-1)! - out[0]!)).toBeLessThan(1 / 7.3 + 0.02)
  // From the very start of a loop: what comes before is its end.
  expect(goingRound(x, 0, 2000, 200, true).at(-1)).toBeCloseTo(x[1999]! * (1 / 201) + x[4799]! * (200 / 201), 5)
})

it('hears some parts alone in a song that can still be read', () => {
  const song = { format: 'foliage.song', version: 1, name: 'A', code: 'music/a.js', tempo: 100, bars: 4, layers: [{ name: 'high', on: false }], parts: [{ name: 'Bells', layer: 'high', mute: true, gain: -4 }, { name: 'Rain' }] }
  const { doc, layer } = soloed(song, ['Bells'], ['Bells', 'Rain', 'Bass'])
  expect([layer, doc.layers, doc.parts]).toEqual([null, undefined, [{ name: 'Bells', gain: -4, mute: false }, { name: 'Rain', mute: true }, { name: 'Bass', mute: true }]])
  expect(validateProgramSong(doc)).toMatchObject({ ok: true })
  const track = (name: string) => ({ name, instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'A4:4' }] })
  const tracks = soloed({ format: 'foliage.song', version: 1, name: 'B', tempo: 100, bars: 1, layers: [{ name: 'x' }], tracks: [{ ...track('One'), layer: 'x' }, { ...track('Two'), mute: true }] }, ['Two'], [])
  expect(tracks.layer).toBe(SOLO_LAYER)
  expect(tracks.doc.tracks).toMatchObject([{ name: 'One' }, { name: 'Two', layer: SOLO_LAYER, mute: false }])
  expect((tracks.doc.tracks as { layer?: string }[])[0]!.layer).toBeUndefined()
  expect(validateSong(tracks.doc)).toMatchObject({ ok: true })
})

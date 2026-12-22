import { describe, expect, it } from 'vitest'
import { beforeAfterChange, choiceSong, handLost, parseVersions, placeWords, versionsText, type SongVersion, type Versions } from './versions'

const version = (tempo: number): SongVersion => ({ song: { name: 'Song', tempo }, code: {} })
const minutes = (n: number): number => n * 60_000

describe('the version to compare with', () => {
  it('is the song before the AI’s reply, however many changes the reply made and the person added', () => {
    const first = beforeAfterChange(undefined, version(90), { by: 'ai', turn: 'a', at: 0 })
    const second = beforeAfterChange(first, version(100), { by: 'ai', turn: 'a', at: minutes(4) })
    const byHand = beforeAfterChange(second, version(110), { by: 'you', turn: null, at: minutes(90) })
    expect(byHand.song.tempo).toBe(90)
    expect(byHand.by).toBe('ai')
  })

  it('moves on with the AI’s next reply, hand edits included', () => {
    const first = beforeAfterChange(undefined, version(90), { by: 'ai', turn: 'a', at: 0 })
    expect(beforeAfterChange(first, version(110), { by: 'ai', turn: 'b', at: minutes(5) }).song.tempo).toBe(110)
  })

  it('keeps the start of the person’s own round, and starts a new one after a pause', () => {
    const first = beforeAfterChange(undefined, version(90), { by: 'you', turn: null, at: 0 })
    expect(beforeAfterChange(first, version(95), { by: 'you', turn: null, at: minutes(10) }).song.tempo).toBe(90)
    expect(beforeAfterChange(first, version(95), { by: 'you', turn: null, at: minutes(31) }).song.tempo).toBe(95)
    expect(beforeAfterChange(first, version(95), { by: 'ai', turn: 'a', at: minutes(1) }).song.tempo).toBe(95)
  })
})

describe('the versions file', () => {
  const entry = (at: number, size = 10): Versions[string] => ({ before: { song: { notes: 'x'.repeat(size) }, code: {}, at, by: 'ai', turn: null } })

  it('reads back what it wrote, and leaves out what it cannot read', () => {
    const versions: Versions = { 'music/a.song.json': { ...entry(1), offer: { at: 2, ask: 'Which one?', choices: [{ name: 'A', ...version(90) }] } }, 'music/b.song.json': { answer: { at: 3, text: 'kept', told: false } } }
    expect(parseVersions(versionsText(versions))).toEqual(versions)
    expect(parseVersions('{')).toEqual({})
    expect(parseVersions(JSON.stringify({ format: 'foliage.versions', version: 1, sounds: { a: { before: 3 }, b: { answer: { at: 1, text: 'x' } } } }))).toEqual({ b: { answer: { at: 1, text: 'x', told: false } } })
  })

  it('stays small: the oldest earlier versions go first', () => {
    const versions: Versions = { old: entry(1, 5000), new: entry(9, 5000), chosen: { ...entry(2, 5000), answer: { at: 2, text: 'kept', told: false } } }
    const text = versionsText(versions, 6500)
    expect(text.length).toBeLessThan(6500)
    expect(Object.keys(parseVersions(text))).toEqual(['new', 'chosen'])
    expect(parseVersions(text).chosen).toEqual({ answer: { at: 2, text: 'kept', told: false } })
  })
})

it('says in plain words what the person had set', () => {
  expect(placeWords('tracks/Harp/gain')).toBe('Harp volume')
  expect(placeWords('tracks/Harp/levels/bridge')).toBe('Harp volume in bridge')
  expect(placeWords('sections/view/on')).toBe('view on or off')
  expect(['sliders/shimmer/value', 'parts/rain/gain', 'score/bells/parts/0/notes'].map(placeWords)).toEqual(['shimmer', 'rain volume', 'notes of bells'])
  const now = { tempo: 100, hand: ['tempo', 'tracks/Harp/gain'], tracks: [{ name: 'Harp', gain: -3 }] }
  expect(handLost(now, { tempo: 90, tracks: [{ name: 'Harp', gain: -3 }] })).toEqual(['tempo'])
})

it('makes a choice from a whole song or from changes', () => {
  expect(choiceSong(null, { name: 'A', song: { tempo: 80 } })).toEqual({ tempo: 80 })
  expect(choiceSong({ tempo: 80, key: 'C' }, { name: 'B', changes: [{ at: 'tempo', to: 90 }] })).toEqual({ tempo: 90, key: 'C' })
  expect(() => choiceSong(null, { name: 'B', changes: [{ at: 'tempo', to: 90 }] })).toThrow('no song to change yet')
  expect(() => choiceSong({ tempo: 80 }, { name: 'C' })).toThrow('needs song')
})

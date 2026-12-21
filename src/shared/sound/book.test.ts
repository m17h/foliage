import { describe, expect, it } from 'vitest'
import { EMPTY_SOUND_BOOK, parseSoundBook, soundBookText, swapFor } from './book'
import { soundNameProblem, soundSlug } from './names'

describe('the sound book', () => {
  it('reads what it writes, in a steady order', () => {
    const book = { ...EMPTY_SOUND_BOOK, names: { 'b.wav': 'Bell', 'a.wav': 'Axe' }, swaps: { 'builtin:coin': { to: 'a.wav', gain: -3, volume: 1 } } }
    const text = soundBookText(book)
    expect(text.indexOf('a.wav')).toBeLessThan(text.indexOf('b.wav'))
    const parsed = parseSoundBook(text)
    expect(parsed.ok && parsed.book).toEqual(book)
  })

  it('swaps one step only, so two sounds can trade places', () => {
    const book = { ...EMPTY_SOUND_BOOK, swaps: { a: { to: 'b', gain: 0, volume: 1 }, b: { to: 'a', gain: 0, volume: 1 }, c: { to: 'c', gain: 0, volume: 1 } } }
    expect(swapFor(book, 'a')?.to).toBe('b')
    expect(swapFor(book, 'c')).toBeNull()
    expect(swapFor(null, 'a')).toBeNull()
  })

  it('says what is wrong with a broken one', () => {
    expect(parseSoundBook('{')).toMatchObject({ ok: false })
    expect(parseSoundBook('{"format":"foliage.sounds","swaps":{"a":{}}}')).toMatchObject({ ok: false, error: expect.stringContaining('swaps.a.to') })
  })
})

describe('names of songs and sounds', () => {
  it.each(['', '  ', 'Song', 'Theme 1', 'music_loop_02', 'untitled', 'Final version', 'BGM', 'sfx-3', '12', undefined])('refuses %j', (name) => {
    expect(soundNameProblem(name)).toMatch(/real name/)
  })
  it.each(['Lantern Street at dusk', 'Boss: the iron stag', 'Rusty gate creak', 'Coin', 'Regen im Wald', '夜の街'])('takes %j', (name) => {
    expect(soundNameProblem(name, 'sound')).toBeNull()
  })
  it('makes a file name from one', () => {
    expect(soundSlug("Miller's Road: Évening!")).toBe('millers-road-evening')
    expect(soundSlug('夜')).toBe('untitled')
  })
})

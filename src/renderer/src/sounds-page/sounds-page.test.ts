/** The Sounds page without the editor around it: its list, its undo, and what the AI is told. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changeSongByHand } from '@shared/music/edit'
import { EMPTY_SOUND_BOOK, SOUND_BOOK_FILE, type SoundBook } from '@shared/sound/book'
import type { SoundUse } from '@shared/sound/usage'
import { soundLines } from './hand-lines'
import { filterSounds, soundItems, usesLine } from './list'
import * as store from './store'

vi.hoisted(() => void ((globalThis as { window?: unknown }).window ??= {}))

const use = (ref: string, where = 'Coin in Village', more: Partial<SoundUse> = {}): SoundUse => ({ ref, kind: 'object', where, file: 'scenes/village.scene.json', ...more })
const usesOf = (...list: SoundUse[]): Record<string, SoundUse[]> => Object.fromEntries([...new Set(list.map((u) => u.ref))].map((ref) => [ref, list.filter((u) => u.ref === ref)]))
const swap = (to: string) => ({ to, gain: 0, volume: 1 })
const book = (change: Partial<SoundBook>): SoundBook => ({ ...EMPTY_SOUND_BOOK, ...change })

describe('the list', () => {
  it('holds what the project owns and the built-in sounds it uses, with honest names and kinds', () => {
    const items = soundItems({
      paths: ['assets/sfx/door.wav', 'assets/town.mp3', 'music/road.song.json', 'code/main.ts'],
      files: { 'music/road.song.json': { path: 'music/road.song.json', doc: { name: 'Mill road' }, error: null } },
      book: book({ names: { 'assets/sfx/door.wav': 'Cellar door' } }),
      uses: usesOf(use('builtin:coin'), use('assets/town.mp3', 'Music of Village', { kind: 'music' }), use('assets/gone.wav')),
    })
    expect(items.map((i) => [i.name, i.kind, i.unused])).toEqual([
      ['town', 'music', false],
      ['Mill road', 'music', true],
      ['Coin', 'effect', false],
      ['gone', 'effect', false],
      ['Cellar door', 'effect', true],
    ])
    expect(items.find((i) => i.name === 'gone')?.error).toMatch(/not in the project/)
    expect(filterSounds(items, 'unused', '').map((i) => i.name)).toEqual(['Mill road', 'Cellar door'])
    expect(filterSounds(items, 'all', 'village music').map((i) => i.name)).toEqual(['town'])
  })

  it('shows a file that only stands in for a sound with that sound', () => {
    const input = { paths: ['assets/sounds/mine.wav'], files: {}, book: book({ swaps: { 'builtin:coin': swap('assets/sounds/mine.wav') } }) }
    const [coin, ...rest] = soundItems({ ...input, uses: usesOf(use('builtin:coin')) })
    expect([coin?.name, coin?.swapName, rest.length]).toEqual(['Coin', 'mine', 0])
    const both = soundItems({ ...input, uses: usesOf(use('builtin:coin'), use('assets/sounds/mine.wav')) })
    expect(both.find((i) => i.name === 'mine')?.standsInFor).toEqual(['Coin'])
  })

  it('says where in a few words', () => {
    const items = soundItems({ paths: [], files: {}, book: EMPTY_SOUND_BOOK, uses: usesOf(use('builtin:coin'), use('builtin:coin', 'x', { kind: 'code', file: 'code/main.ts', line: 4 })) })
    expect(usesLine(items[0]!)).toBe('Coin in Village and 1 more place')
  })
})

const SONG = 'music/road.song.json'
const song = { format: 'foliage.song', version: 1, name: 'Mill road', tempo: 100, tracks: [{ name: 'Harp', instrument: 'silken-harp', parts: [] }, { name: 'Bass', instrument: 'upright-plucked-bass', parts: [] }] }

describe('changing sounds by hand', () => {
  let disk: Record<string, string>
  beforeEach(async () => {
    disk = { [SONG]: JSON.stringify(song) }
    await store.connectSoundFiles({
      list: async () => Object.keys(disk),
      read: async (path) => disk[path] ?? null,
      write: async (path, text) => ((disk[path] = text), { ok: true }),
      remove: async (path) => (delete disk[path], { ok: true }),
    })
  })
  const byHand = (at: string, to: unknown): void => void store.commitSoundFiles(at, [{ path: SONG, doc: changeSongByHand(store.soundDocument(SONG)!, [{ at, to }]) }])

  it('saves a replacement as one step that can be undone', async () => {
    store.changeSoundBook('Replace Coin', (b) => ({ ...b, swaps: { 'builtin:coin': swap('a.wav') } }))
    await store.flushSoundFiles()
    expect(JSON.parse(disk[SOUND_BOOK_FILE]!).swaps['builtin:coin'].to).toBe('a.wav')
    store.undoSounds()
    await store.flushSoundFiles()
    expect(store.soundBook().swaps).toEqual({})
    store.redoSounds()
    expect(Object.keys(store.soundBook().swaps)).toEqual(['builtin:coin'])
  })

  it('makes a drag one step, and undo keeps what the AI changed since', async () => {
    store.beginSoundGesture(SONG, 'Harp: volume')
    for (const to of [-1, -4, -9]) store.updateSoundGesture((base) => changeSongByHand(base, [{ at: 'tracks/Harp/gain', to }]))
    store.endSoundGesture()
    expect(store.soundFilesStore.getState().past).toHaveLength(1)
    await store.flushSoundFiles()
    // The AI adds a track in front and changes the tempo.
    const theirs = JSON.parse(disk[SONG]!)
    theirs.tempo = 120
    theirs.tracks.unshift({ name: 'Flute', instrument: 'breathy-pan-flute', parts: [] })
    disk[SONG] = JSON.stringify(theirs)
    await store.soundFileChanged(SONG)
    store.undoSounds()
    const now = store.soundDocument(SONG) as unknown as { tempo: number; tracks: { name: string; gain?: number }[] }
    expect([now.tempo, now.tracks.map((t) => [t.name, t.gain])]).toEqual([120, [['Flute', undefined], ['Harp', undefined], ['Bass', undefined]]])
  })

  it('tells the AI what was set, from the first value to the last', () => {
    byHand('tempo', 90)
    byHand('tempo', 84)
    byHand('tracks/Harp/mute', true)
    store.changeSoundBook('Replace Coin', (b) => ({ ...b, swaps: { 'builtin:coin': swap('a.wav') } }))
    const lines = soundLines(store.soundFilesStore.getState().past)
    expect(lines[0]).toBe('music/road.song.json ("Mill road", set by hand; keep it): tempo 100 → 84; tracks/Harp/mute nothing → true')
    expect(lines[1]).toContain('builtin:coin now plays a.wav everywhere')
  })
})

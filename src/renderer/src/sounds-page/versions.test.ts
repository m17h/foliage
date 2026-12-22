/** Versions to compare: what is noted before a change, choosing one, undoing that, and what the AI is told. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changeSongByHand } from '@shared/music/edit'

const data = vi.hoisted(() => ({ files: new Map<string, string>(), code: new Map<string, string>() }))
vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: async (channel: string, path: string, text: string) => (channel === 'project:readDataFile' ? (data.files.get(`.foliage/${path}`) ?? null) : (data.files.set(path, text), { ok: true })),
    on: () => () => undefined,
  },
}))
vi.mock('@/music/song-code', async () => {
  const { withSongCode } = await import('@shared/music/rendered')
  const songVersion = (song: unknown, code: Record<string, string>) => withSongCode(song, (file) => code[file] ?? data.code.get(file) ?? null)
  const { songCodeFiles } = await import('@shared/music/rendered')
  return { codeFilesOf: songCodeFiles, codeIsRead: () => true, knownCode: (file: string) => data.code.get(file), songVersion, songWithCode: (song: unknown) => songVersion(song, {}) }
})

const store = await import('./store')
const v = await import('./versions')

const SONG = 'music/road.song.json'
const CODE = 'music/reed.js'
const song = { format: 'foliage.song', version: 1, name: 'Mill road', tempo: 100, instruments: { reed: { type: 'code', file: CODE } }, tracks: [{ name: 'Harp', instrument: 'reed', gain: -3, parts: [] }] }
let disk: Record<string, string>
let changer: { by: 'ai' | 'file'; turn: string | null }
const now = () => store.soundDocument(SONG)!
const sides = () => v.sidesOf(SONG, v.useVersions.getState().entries[SONG], now())
/** The AI writes the song file. */
const aiWrites = async (doc: object, turn = 'one') => {
  await store.flushSoundFiles()
  changer = { by: 'ai', turn }
  disk[SONG] = JSON.stringify(doc)
  await store.soundFileChanged(SONG)
}
const byHand = (at: string, to: unknown) => store.commitSoundFiles(at, [{ path: SONG, doc: changeSongByHand(now(), [{ at, to }]) }])
const keep = (id: string, note?: string) => {
  const all = sides()
  return v.keepVersion(SONG, all.find((s) => s.id === id)!, all, note ? { note } : {})
}

let stop = () => {}
beforeEach(async () => {
  stop()
  data.files.clear()
  data.code.clear()
  data.code.set(CODE, 'old reed')
  disk = { [SONG]: JSON.stringify(song), [CODE]: 'old reed' }
  await v.openVersions('a project')
  await store.connectSoundFiles({
    list: async () => [SONG],
    read: async (path) => disk[path] ?? null,
    write: async (path, text) => ((disk[path] = text), { ok: true }),
    remove: async (path) => (delete disk[path], { ok: true }),
  })
  stop = v.followVersions(() => changer)
})

describe('before and now', () => {
  it('has nothing to compare until the song sounds different', async () => {
    expect(sides()).toEqual([])
    byHand('name', 'Mill lane')
    byHand('volume', 0.4)
    expect(sides()).toEqual([])
    await aiWrites({ ...now(), tempo: 120 })
    expect(sides().map((s) => [s.id, s.version?.song.tempo])).toEqual([['before', 100], ['now', undefined]])
  })

  it('puts the earlier version back as one step, says what goes with it, and undo brings the comparison back', async () => {
    await aiWrites({ ...now(), tempo: 120 })
    byHand('tracks/Harp/gain', -9)
    byHand('name', 'Mill lane')
    expect(keep('before', 'The slow one breathes')).toMatchObject({ lost: ['Harp volume'] })
    expect(now()).toMatchObject({ tempo: 100, name: 'Mill lane', tracks: [{ gain: -3 }] })
    expect(sides()).toEqual([])
    store.undoSounds()
    expect(now()).toMatchObject({ tempo: 120, tracks: [{ gain: -9 }] })
    expect(sides()).toHaveLength(2)
    expect(v.takeAnswers(null).lines).toEqual([])
    store.redoSounds()
    expect(now().tempo).toBe(100)
    const { lines } = v.takeAnswers(null)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/kept the one from BEFORE.*gone with it: Harp volume.*"The slow one breathes"/)
  })

  it('brings back the code an instrument had, and undo covers it', async () => {
    v.noteCodeChange([SONG], CODE, 'old reed', 'ai', 'one')
    data.code.set(CODE, 'new reed')
    disk[CODE] = 'new reed'
    expect(sides()).toHaveLength(2)
    keep('before')
    await store.flushSoundFiles()
    expect(disk[CODE]).toBe('old reed')
    store.undoSounds()
    await store.flushSoundFiles()
    expect(disk[CODE]).toBe('new reed')
    expect(sides()).toHaveLength(2)
  })

  it('keeps the song as it is without a step, and can take that back', async () => {
    await aiWrites({ ...now(), tempo: 120 })
    const steps = store.soundFilesStore.getState().past.length
    const { undo } = keep('now')
    expect([sides().length, store.soundFilesStore.getState().past.length]).toEqual([0, steps])
    expect(undo()).toBe(true)
    expect(sides()).toHaveLength(2)
  })
})

describe('versions the AI offers', () => {
  const offer = () => v.offerVersions(SONG, 'Which tempo?', [{ name: 'Slow', song: { ...song, tempo: 70 } }, { name: 'Fast', about: 'in a hurry', song: { ...song, tempo: 140 } }])

  it('are heard beside the song as it is, and one becomes it', () => {
    offer()
    expect(sides().map((s) => s.name)).toEqual(['As it is now', 'Slow', 'Fast'])
    keep('2')
    expect([now().tempo, sides()]).toEqual([140, []])
    expect(v.takeAnswers(null).lines[0]).toContain('chose "Fast" from the versions you offered (as it was, "Slow", "Fast")')
    expect(v.useVersions.getState().entries[SONG]!.offer).toBeUndefined()
  })

  it('can be settled by the AI in the user’s name', () => {
    offer()
    const { side, sides: all } = v.sideNamed(SONG, 'slow')
    v.keepVersion(SONG, side, all, { by: 'ai' })
    expect(now().tempo).toBe(70)
    expect(v.takeAnswers(null).lines).toEqual([])
    expect(() => v.sideNamed(SONG, 'Fast')).toThrow('only the file as it is')
  })

  it('are there after a restart, kept out of git; an answer is told once', async () => {
    offer()
    await v.versionsSaved()
    expect(data.files.get('.foliage/earlier/.gitignore')).toBe('*\n')
    await v.openVersions('a project')
    expect(sides()).toHaveLength(3)
    keep('1')
    const sent = v.takeAnswers(null)
    expect(sent.lines).toHaveLength(1)
    expect(v.takeAnswers(null).lines).toEqual([])
    sent.giveBack()
    expect(v.takeAnswers(null).lines).toHaveLength(1)
  })
})

/** A long song with one slip is not written twice: it is kept as a draft that `changes` corrects. */
import { beforeEach, expect, it, vi } from 'vitest'

const files = new Map<string, string>()
vi.mock('@/lib/bridge', () => ({ bridge: { invoke: async (_: string, path: string, text: string) => (files.set(path, text), { ok: true }) } }))
vi.mock('@/lib/project-files', () => ({ readProjectText: async (path: string) => files.get(path) ?? null }))
vi.mock('@/store/scene', () => ({ sceneStore: { getState: () => ({ doc: null }) } }))
vi.mock('./picture', () => ({ drawSong: () => ({ base64: '', mimeType: 'image/png' }) }))
vi.mock('./song-code', () => ({ loadSongCode: async (song: unknown) => song, songWithCode: (song: unknown) => song, songVersion: (song: unknown) => song, knownCode: () => null, codeFilesOf: () => [], codeIsRead: () => true, songNeeds: () => [] }))
vi.mock('./worker-client', () => ({ songWorker: { run: async () => ({ summary: 'measured', report: { analysis: { loudness: { integrated: -16 } }, seconds: 3, findings: [] }, lanes: [] }) } }))

const { composeSong } = await import('./compose')
const { useVersions } = await import('@/sounds-page/versions')
const slip = { name: 'Copper kettle', tempo: 90, bars: 1, tracks: [{ name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'A4:4' }] }], master: [] }
const PATH = 'music/copper-kettle.song.json'

beforeEach(() => files.clear())

it('keeps a refused song, so only the slip is sent again', async () => {
  await expect(composeSong({ song: slip } as never)).rejects.toThrow(/Nothing was saved.*master.*kept as a draft/s)
  expect(files.size).toBe(0)
  const { summary } = await composeSong({ path: PATH, changes: [{ at: 'master', to: null }] })
  expect(summary).toContain('measured')
  expect(JSON.parse(files.get(PATH)!)).toMatchObject({ name: 'Copper kettle', tempo: 90 })
})

it('changes the saved song again once the draft is used or replaced', async () => {
  await expect(composeSong({ song: slip } as never)).rejects.toThrow()
  await composeSong({ path: PATH, song: { ...slip, tempo: 100, master: {} } } as never)
  const quieter = await composeSong({ path: PATH, changes: [{ at: 'volume', to: 0.5 }] })
  expect(quieter.summary).toContain('changed only the mix')
  const faster = await composeSong({ path: PATH, changes: [{ at: 'volume', to: 0.5 }, { at: 'tempo', to: 100 }] })
  expect(faster.summary).not.toContain('changed only the mix')
  expect(JSON.parse(files.get(PATH)!)).toMatchObject({ tempo: 100, volume: 0.5 })
})

const tune = (notes: string, tempo = 90) => ({ ...slip, tempo, master: {}, tracks: [{ name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes }] }] })

it('offers versions of a new song: the first is the file, the user chooses', async () => {
  const { summary, more } = await composeSong({ ask: 'Which tune?', versions: [{ name: 'Rising', song: tune('A4:4') }, { name: 'Falling', about: 'comes down', song: tune('E4:4') }] } as never)
  expect(summary).toContain('holds "Rising" until the user picks one')
  expect(more).toHaveLength(1)
  expect(JSON.parse(files.get(PATH)!).tracks[0].parts[0].notes).toBe('A4:4')
  const { offer } = useVersions.getState().entries[PATH]!
  expect([offer?.ask, offer?.choices.map((c) => [c.name, c.about])]).toEqual(['Which tune?', [['Rising', undefined], ['Falling', 'comes down']]])
  expect((await composeSong({ path: PATH })).summary).toContain('Offered to the user and not chosen yet: "Rising", "Falling"')
})

it('offers versions of a song there is without touching it, and keeps what was set by hand in each', async () => {
  const text = JSON.stringify({ format: 'foliage.song', version: 1, ...tune('A4:4', 77), hand: ['tempo'] })
  files.set(PATH, text)
  await composeSong({ path: PATH, versions: [{ name: 'Fast', song: tune('A4:4', 140) }, { name: 'Loud', changes: [{ at: 'tracks/Tune/gain', to: 3 }] }] } as never)
  expect(files.get(PATH)).toBe(text)
  expect(useVersions.getState().entries[PATH]!.offer!.choices.map((c) => c.song.tempo)).toEqual([77, 77])
})

it('offers nothing when one version has a mistake, and says which', async () => {
  await expect(composeSong({ versions: [{ name: 'Good', song: tune('A4:4') }, { name: 'Bad', song: slip }, { name: 'Empty' }] } as never)).rejects.toThrow(/Nothing was offered.*Version "Bad".*master.*Version "Empty" needs song/s)
  await expect(composeSong({ versions: [{ name: 'Now', song: tune('A4:4') }, { name: 'B', song: tune('A4:4') }] } as never)).rejects.toThrow('name of its own')
  expect(files.size).toBe(0)
})

it('tunes the recordings of a new song made by a program by ear, and leaves one from before as it sounds', async () => {
  const program = { name: 'Copper kettle', code: 'music/kettle.js', tempo: 90, sections: [{ name: 'a', bars: 1 }] }
  // What it sounds like is measured after the file is written, and not here.
  const write = (song: object) => composeSong({ path: PATH, song } as never).catch(() => null)
  const written = () => JSON.parse(files.get(PATH)!)
  await write(program)
  expect(written().tuning).toBe(2)
  await write({ ...program, tempo: 100 })
  expect(written()).toMatchObject({ tempo: 100, tuning: 2 })
  files.set(PATH, JSON.stringify({ format: 'foliage.song', version: 1, ...program }))
  await write({ ...program, tempo: 110 })
  expect(written().tempo).toBe(110)
  expect(written().tuning).toBeUndefined()
})

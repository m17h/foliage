/** A long song with one slip is not written twice: it is kept as a draft that `changes` corrects. */
import { beforeEach, expect, it, vi } from 'vitest'

const files = new Map<string, string>()
vi.mock('@/lib/bridge', () => ({ bridge: { invoke: async (_: string, path: string, text: string) => (files.set(path, text), { ok: true }) } }))
vi.mock('@/lib/project-files', () => ({ readProjectText: async (path: string) => files.get(path) ?? null }))
vi.mock('@/store/scene', () => ({ sceneStore: { getState: () => ({ doc: null }) } }))
vi.mock('./picture', () => ({ drawSong: () => ({ base64: '', mimeType: 'image/png' }) }))
vi.mock('./song-code', () => ({ loadSongCode: async (song: unknown) => song }))
vi.mock('./worker-client', () => ({ songWorker: { run: async () => ({ summary: 'measured', report: {}, lanes: [] }) } }))

const { composeSong } = await import('./compose')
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

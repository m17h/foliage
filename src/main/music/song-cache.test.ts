import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { pruneSongRenders, readSongRender, saveSongRender, songCachePath } from './song-cache'

const PATH = 'music/a.song.json'
let root: string
const files = () => readdir(join(root, '.foliage/music'))
const render = (song: unknown): SongRender => {
  const key = songAudioKey(song)
  return { version: 1, song: PATH, key, seconds: 4, lead: 0.25, loop: true, barSeconds: 2, sections: [], peaks: [], loudness: -16, stems: [{ layer: '', file: `${songRenderId(PATH)}.${key}-0.ogg` }] }
}
const save = (r: SongRender) => saveSongRender(root, r, r.stems.map((s) => ({ name: s.file, data: new Uint8Array([1]) })))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-songs-'))
  await mkdir(join(root, 'music'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('the song cache', () => {
  it('keeps the newest render of a song and knows when it is out of date', async () => {
    await writeFile(join(root, PATH), JSON.stringify({ tempo: 90 }))
    await save(render({ tempo: 80 }))
    expect(await readSongRender(root, PATH)).toMatchObject({ fresh: false })
    await save(render({ tempo: 90 }))
    const ready = await readSongRender(root, PATH)
    expect(ready).toMatchObject({ fresh: true })
    expect(ready!.files).toHaveLength(2)
    expect((await files()).filter((f) => f.endsWith('.ogg'))).toHaveLength(1)
  })

  it('writes nothing outside its folder and nothing incomplete', async () => {
    const r = render({ tempo: 90 })
    await expect(saveSongRender(root, { ...r, stems: [{ layer: '', file: '../x.ogg' }] }, [{ name: '../x.ogg', data: new Uint8Array() }])).rejects.toThrow()
    await expect(saveSongRender(root, r, [])).rejects.toThrow()
    expect(songCachePath(root, '..\\x.json')).toBeNull()
  })

  it('forgets songs that are gone', async () => {
    await save(render({}))
    await pruneSongRenders(root, ['music/other.song.json'])
    expect((await files()).filter((f) => f !== '.gitignore')).toEqual([])
    expect(await readSongRender(root, PATH)).toBeNull()
  })
})

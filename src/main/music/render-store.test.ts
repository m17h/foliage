import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { openRenderStore } from './render-store'
import { isCurrentRender, readSongRender, saveSongRender } from './song-cache'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'foliage-renders-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const song = { tempo: 90 }
function rendered(path: string, from: unknown = song): { render: SongRender; files: { name: string; data: Uint8Array }[] } {
  const key = songAudioKey(from)
  const file = `${songRenderId(path)}.${key}-0.ogg`
  return { render: { version: 1, song: path, key, seconds: 4, lead: 0.25, loop: true, barSeconds: 2, sections: [], peaks: [], loudness: -16, stems: [{ layer: '', file }] }, files: [{ name: file, data: new Uint8Array([1, 2, 3]) }] }
}

describe('music that was rendered before', () => {
  it('is there at once for the same song in another project, wherever it lies there', async () => {
    const store = openRenderStore(join(dir, 'kept'))
    const { render, files } = rendered('music/a.song.json')
    await store.keep(render, files)
    const copy = join(dir, 'copy')
    await mkdir(join(copy, 'tunes'), { recursive: true })
    await writeFile(join(copy, 'tunes/b.song.json'), JSON.stringify(song))
    const kept = await store.recall('tunes/b.song.json', songAudioKey(song))
    await saveSongRender(copy, kept!.render, kept!.files)
    const ready = await readSongRender(copy, 'tunes/b.song.json')
    expect(ready?.fresh).toBe(true)
    expect([...await readFile(ready!.files.find((f) => f.name.endsWith('.ogg'))!.absolute)]).toEqual([1, 2, 3])
  })

  it('is never taken for a song that sounds different, or a sound', async () => {
    const store = openRenderStore(join(dir, 'kept'))
    const { render, files } = rendered('music/a.song.json')
    await store.keep(render, files)
    expect(await store.recall('music/a.song.json', songAudioKey({ tempo: 91 }))).toBeNull()
    expect(await store.recall('music/a.sound.json', render.key)).toBeNull()
    expect(await store.recall('music/a.song.json', '../../x')).toBeNull()
  })

  it('goes when it was not used for long or takes too much space, the oldest first', async () => {
    const place = join(dir, 'kept')
    const store = openRenderStore(place, { bytes: 1500, days: 30 })
    const old = rendered('a.song.json', { tempo: 1 })
    await store.keep(old.render, old.files)
    await utimes(join(place, old.render.key), new Date(Date.now() - 40 * 86_400_000), new Date(Date.now() - 40 * 86_400_000))
    for (const tempo of [2, 3, 4, 5, 6, 7, 8]) {
      const next = rendered('a.song.json', { tempo })
      await store.keep(next.render, next.files)
    }
    const left = await readdir(place)
    expect(left).not.toContain(old.render.key)
    expect(left.length).toBeGreaterThan(0)
    expect(left.length).toBeLessThan(7)
  })
})

it('gives the game only music of the song as it is written now', async () => {
  await mkdir(join(dir, 'music'))
  await writeFile(join(dir, 'music/a.song.json'), JSON.stringify(song))
  const { render, files } = rendered('music/a.song.json')
  await saveSongRender(dir, render, files)
  const name = `${songRenderId('music/a.song.json')}.json`
  expect(await isCurrentRender(dir, name)).toBe(true)
  await writeFile(join(dir, 'music/a.song.json'), JSON.stringify({ tempo: 120 }))
  expect(await isCurrentRender(dir, name)).toBe(false)
  expect(await isCurrentRender(dir, 'nothing-12345678.json')).toBe(false)
})

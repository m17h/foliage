import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Made } from '@shared/music/engine/music/index'
import { fromKept, toKeep } from '@shared/music/kept'
import { openTrackStore, TRACK_LIMITS } from './track-store'

const key = (n: number): string => n.toString(16).padStart(32, '0')
let folder: string
const files = async (): Promise<string[]> => (await readdir(join(folder, 'v1')).catch(() => [])).sort()

/** With the values that are easily lost. */
const track = (n: number, seed = 1): Made => {
  const side = (s: number): Float32Array => Float32Array.from({ length: n }, (_, i) => Math.sin((i + 1) * 12.9898 * s) * 0.7)
  const L = side(seed)
  L.set([-0, 1e-42, 3.5, -Math.fround(0.1)])
  return { audio: { sampleRate: 48000, L, R: side(seed + 0.5) }, warnings: ['quiet'] }
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'foliage-tracks-'))
})
afterEach(() => rm(folder, { recursive: true, force: true }))

describe('tracks kept on disk', () => {
  it('come back to the last bit after the app was closed', async () => {
    const made = track(5000)
    const code: Made = { audio: { sampleRate: 48000, scale: 0.7 / 32767, L: Int16Array.from({ length: 999 }, (_, i) => i * 31), R: new Int16Array(999) }, warnings: [] }
    const store = openTrackStore(folder, 'v1')
    await store.keep(key(1), toKeep(made))
    await store.keep(key(2), toKeep(code))
    const again = openTrackStore(folder, 'v1')
    const one = fromKept(key(1), (await again.read(key(1)))!)!
    const bits = (x: ArrayBufferView): Buffer => Buffer.from(x.buffer, x.byteOffset, x.byteLength)
    expect(bits(one.audio.L).equals(bits(made.audio.L))).toBe(true)
    expect(bits(one.audio.R).equals(bits(made.audio.R))).toBe(true)
    expect(one.warnings).toEqual(['quiet'])
    expect(fromKept(key(2), (await again.read(key(2)))!)).toEqual({ ...code, audio: { ...code.audio, key: key(2) } })
    expect(await again.read(key(3))).toBeNull()
  })

  it('are made again when a file is damaged, and names that are no key reach no file', async () => {
    const store = openTrackStore(folder, 'v1')
    await store.keep(key(1), toKeep(track(5000)))
    const path = join(folder, 'v1', `${key(1)}.track`)
    const bytes = await readFile(path)
    bytes[bytes.length - 200]! ^= 1
    await writeFile(path, bytes)
    expect(await store.read(key(1))).toBeNull()
    expect(await files()).toEqual([])
    await store.keep('../out', toKeep(track(10)))
    expect(await store.read('../out')).toBeNull()
    expect(await readdir(folder)).toEqual(['v1'])
  })

  it('stay within their size and a month, and other versions leave nothing', async () => {
    await mkdir(join(folder, 'v0'))
    await writeFile(join(folder, 'v0', 'old'), 'x')
    const roomy = openTrackStore(folder, 'v1')
    for (const n of [1, 2, 3, 4]) {
      await roomy.keep(key(n), toKeep(track(5000, n)))
      const at = new Date(Date.now() - (10 - n) * 60_000)
      await utimes(join(folder, 'v1', `${key(n)}.track`), at, at)
    }
    const { size } = await stat(join(folder, 'v1', `${key(1)}.track`))
    const store = openTrackStore(folder, 'v1', { ...TRACK_LIMITS, bytes: size * 2.5 })
    // Heard just now, so it is not the oldest any more.
    await store.read(key(2))
    await store.tidy()
    expect(await files()).toEqual([`${key(2)}.track`, `${key(4)}.track`])
    expect(await readdir(folder)).toEqual(['v1'])
    const long = new Date(Date.now() - 31 * 86_400_000)
    await utimes(join(folder, 'v1', `${key(4)}.track`), long, long)
    await store.tidy()
    expect(await files()).toEqual([`${key(2)}.track`])
  })
})

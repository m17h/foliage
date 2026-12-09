import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ThumbCache } from './thumbs'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-thumbs-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const png = Buffer.from('fake png bytes').toString('base64')

describe('thumbnail cache', () => {
  it('keeps and reads back a thumbnail by its key', async () => {
    const cache = new ThumbCache(root)
    expect(await cache.read('effects', 'abcdef0123456789')).toBeNull()
    await cache.write('effects', 'abcdef0123456789', png)
    expect(await cache.read('effects', 'abcdef0123456789')).toBe(png)
  })

  it('refuses keys that could reach outside its folder', async () => {
    const cache = new ThumbCache(root)
    for (const key of ['../escape-12345678', 'a/b/c/d/e/f/g/h', 'UPPER-CASE-KEY', 'short', 'C:\\x\\yyyyyyyy']) {
      await cache.write('effects', key, png)
      expect(await cache.read('effects', key)).toBeNull()
    }
    expect(await readdir(root)).toEqual([])
    await cache.write('other' as 'effects', 'abcdef0123456789', png)
    expect(await readdir(root)).toEqual([])
  })

  it('prunes the least recently used above its limit', async () => {
    const cache = new ThumbCache(root, 10)
    for (let i = 0; i < 14; i++) await cache.write('effects', `key-${String(i).padStart(8, '0')}`, png)
    // Oldest first by time; the first one was read lately, so it stays.
    const dir = join(root, 'effects')
    for (let i = 0; i < 14; i++) await utimes(join(dir, `key-${String(i).padStart(8, '0')}.png`), 1000 + i, 1000 + i)
    await utimes(join(dir, 'key-00000000.png'), 5000, 5000)
    const gone = await cache.prune('effects')
    expect(gone).toBe(6)
    const left = await readdir(dir)
    expect(left).toHaveLength(8)
    expect(left).toContain('key-00000000.png')
    expect(left).not.toContain('key-00000001.png')
    expect(left).toContain('key-00000013.png')
  })
})

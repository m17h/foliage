import { afterEach, expect, it, vi } from 'vitest'
import { composeForEditor, projectRigIO, rigThumbnail } from '@/lib/rig-source'
import { cachedThumbnail, fileVersion, loadThumbnail } from './sprite-assets'

const subscribe = vi.hoisted(() => vi.fn())
vi.mock('@/lib/bridge', () => ({ bridge: { on: vi.fn() } }))
vi.mock('@/store/project', () => ({ projectStore: { subscribe } }))

afterEach(() => { vi.unstubAllGlobals() })

it('keeps only current character previews and prevents late decodes from refilling a closed project', async () => {
  vi.stubGlobal('window', { bridge: {} })
  vi.stubGlobal('ImageData', class {})
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1 }))
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ size: [8, 8], parts: [{ name: 'head' }] })))
  const path = 'art/hero.rig.json'
  const version = fileVersion(path)
  const sheet = await composeForEditor(path, version)
  const thumb = await rigThumbnail(path, version)
  expect(await composeForEditor(path, version)).toBe(sheet)
  expect(await rigThumbnail(path, version)).toBe(thumb)
  await composeForEditor(path, 'edited')
  expect(await composeForEditor(path, version)).not.toBe(sheet)
  const last = await composeForEditor(path, version)
  const pending = loadThumbnail('picture.png', version, 32)
  // Switch while the old image is still decoding.
  subscribe.mock.calls[0]![0]({ project: { path: 'second' } }, { project: { path: 'first' } })
  await pending
  expect(cachedThumbnail('picture.png', version, 32)).toBeNull()
  expect(await composeForEditor(path, version)).not.toBe(last)
  expect(await rigThumbnail(path, version)).not.toBe(thumb)
})

it('releases temporary part bitmaps after copying their pixels, including on failure', async () => {
  const close = vi.fn()
  const image = { width: 1, height: 1, close }
  const pixels = new Uint8ClampedArray([0, 0, 0, 255])
  const read = vi.fn().mockReturnValueOnce({ data: pixels }).mockImplementationOnce(() => { throw new Error('bad pixels') })
  vi.stubGlobal('fetch', async () => new Response('image'))
  vi.stubGlobal('createImageBitmap', async () => image)
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {}, getImageData: read } }
  })
  const io = projectRigIO()
  expect((await io.readImage('part.png')).data).toBe(pixels)
  expect(close).toHaveBeenCalledTimes(1)
  await expect(io.readImage('part.png')).rejects.toThrow('bad pixels')
  expect(close).toHaveBeenCalledTimes(2)
})

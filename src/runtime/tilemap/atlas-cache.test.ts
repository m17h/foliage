import { afterEach, describe, expect, it, vi } from 'vitest'
import { paletteKey, presetDoc, setActivePalette } from '@shared/kit2d/palette'
import type { HostMessage } from '@shared/play'
import { ATLAS_VERSION, atlasPreviewKey, builtinAtlasKey, builtinAtlasReady } from '@shared/tilemap/art/atlas'
import { atlasToData } from '@shared/tilemap/art/atlas-data'
import { defaultLayers, serializeTilemapDoc, TilemapDocSchema } from '@shared/tilemap/format'
import { atlasOrigin, playAtlasPreview, requestBuiltinAtlas } from './atlas-cache'
import { TilemapAssets } from './runtime'

function tinyAtlas(palette: string) {
  return atlasToData({
    look: 'classic', view: 'top', palette, tile: 1, width: 1, height: 1,
    pixels: new Uint8ClampedArray([1, 2, 3, 4]), normals: new Uint8ClampedArray(4),
    slots: [], pics: [], terrains: new Map(), buildMs: 0,
  }, ATLAS_VERSION)
}

function previewHost() {
  let receive: ((message: HostMessage) => void) | undefined
  const stop = vi.fn(() => { receive = undefined })
  const post = vi.fn()
  const preview = playAtlasPreview({
    listen(handler) { receive = handler; return stop },
    post,
  })
  return { preview, post, stop, respond: (message: HostMessage) => receive?.(message) }
}

afterEach(() => {
  vi.useRealTimers()
  setActivePalette(null)
  atlasOrigin.clear()
})

describe('Play opening tiles', () => {
  it('preloads matching tiles before the scene draws and shares one request across maps', async () => {
    setActivePalette(presetDoc())
    const doc = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [32, 32], layers: defaultLayers('top') })
    const assets = new TilemapAssets({ url: p => p, read: async p => p.endsWith('.tilemap.json') ? serializeTilemapDoc(doc) : null })
    const { preview, post, stop, respond } = previewHost()
    const data = tinyAtlas(paletteKey())
    post.mockImplementation(() => respond({ type: 'atlas-preview', data }))
    await assets.whenSettled(['a.tilemap.json', 'b.tilemap.json'], preview)
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: 'need-atlas', key: atlasPreviewKey(doc.look, doc.view) })
    expect(stop).toHaveBeenCalledOnce()
    expect(builtinAtlasReady(doc.look, doc.view)).toBe(true)
    expect(atlasOrigin.get(builtinAtlasKey(doc.look, doc.view))).toBe('editor')
    const warm = previewHost()
    const atlas = await requestBuiltinAtlas(doc.look, doc.view, warm.preview)
    expect(warm.post).not.toHaveBeenCalled()
    expect(atlas.pixels.buffer).toBe(data.pixels)
  })

  it('stops listening on timeout and makes no second request', async () => {
    vi.useFakeTimers()
    const { preview, post, stop, respond } = previewHost()
    const first = preview('classic', 'top', null)
    respond({ type: 'pause' })
    expect(stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toBeNull()
    expect(stop).toHaveBeenCalledOnce()
    expect(await preview('rich', 'side', null)).toBeNull()
    expect(post).toHaveBeenCalledOnce()
  })

  it('builds locally instead of drawing an atlas from a different palette', async () => {
    setActivePalette(presetDoc())
    const data = tinyAtlas('')
    const atlas = await requestBuiltinAtlas('classic', 'top', async () => data)
    expect(atlas.palette).toBe(paletteKey())
    expect(atlasOrigin.get(builtinAtlasKey('classic', 'top'))).toBe('here')
  })
})

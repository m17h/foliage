import { afterEach, describe, expect, it, vi } from 'vitest'
import { paletteKey, presetDoc, setActivePalette } from '@shared/kit2d/palette'
import type { HostMessage } from '@shared/play'
import { ATLAS_VERSION, atlasPreviewKey, builtinAtlasKey, builtinAtlasReady } from '@shared/tilemap/art/atlas'
import { atlasToBlobs, atlasToData, readAtlasData } from '@shared/tilemap/art/atlas-data'
import { defaultLayers, serializeTilemapDoc, TilemapDocSchema } from '@shared/tilemap/format'
import { atlasOrigin, forgetPlayAtlasHint, hintPlayAtlas, playAtlasPreview, requestBuiltinAtlas } from './atlas-cache'
import { TilemapAssets } from './runtime'

function tinyAtlas(palette: string) {
  return {
    look: 'classic' as const, view: 'top' as const, palette, tile: 1, width: 1, height: 1,
    pixels: new Uint8ClampedArray([1, 2, 3, 4]), normals: new Uint8ClampedArray(4),
    slots: [], pics: [], terrains: new Map(), buildMs: 0,
  }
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
  it('overlaps one matching lookup with startup but only installs pixels when the game loads that map', async () => {
    setActivePalette(presetDoc())
    const { preview, post, respond } = previewHost()
    const hint = { look: 'classic', view: 'top', key: atlasPreviewKey('classic', 'top') } as const
    hintPlayAtlas(preview, { ...hint, key: 'stale-palette' })
    hintPlayAtlas(preview, hint)
    hintPlayAtlas(preview, hint)
    await vi.waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith({ type: 'need-atlas', key: hint.key }))
    const data = atlasToBlobs(tinyAtlas(paletteKey()), ATLAS_VERSION)
    const read = vi.spyOn(data.pixels, 'arrayBuffer')
    respond({ type: 'atlas-preview', data })
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(builtinAtlasReady('classic', 'top')).toBe(false)
    const loaded = await requestBuiltinAtlas('classic', 'top', preview)
    forgetPlayAtlasHint(preview)
    expect(loaded).toEqual(tinyAtlas(paletteKey()))
    expect(read).toHaveBeenCalledOnce()
    expect(atlasOrigin.get(builtinAtlasKey('classic', 'top'))).toBe('editor')
  })

  it('preloads matching tiles before the scene draws and shares one request across maps', async () => {
    setActivePalette(presetDoc())
    const doc = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [32, 32], layers: defaultLayers('top') })
    const assets = new TilemapAssets({ url: p => p, read: async p => p.endsWith('.tilemap.json') ? serializeTilemapDoc(doc) : null })
    const { preview, post, stop, respond } = previewHost()
    const data = atlasToBlobs(tinyAtlas(paletteKey()), ATLAS_VERSION)
    post.mockImplementation(() => respond({ type: 'atlas-preview', data }))
    await assets.whenSettled(['a.tilemap.json', 'b.tilemap.json'], preview)
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: 'need-atlas', key: atlasPreviewKey(doc.look, doc.view) })
    expect(stop).toHaveBeenCalledOnce()
    expect(builtinAtlasReady(doc.look, doc.view)).toBe(true)
    expect(atlasOrigin.get(builtinAtlasKey(doc.look, doc.view))).toBe('editor')
    const warm = previewHost()
    const atlas = await requestBuiltinAtlas(doc.look, doc.view, warm.preview)
    expect(warm.post).not.toHaveBeenCalled()
    expect(atlas.pixels).toEqual(tinyAtlas(paletteKey()).pixels)
  })

  it('retains immutable pixel snapshots across frame and storage clones and reads old cache entries', async () => {
    const atlas = tinyAtlas('')
    const oldData = atlasToData(atlas, ATLAS_VERSION)
    const snapshot = atlasToBlobs(atlas, ATLAS_VERSION)
    atlas.pixels.fill(0)
    atlas.normals.fill(255)
    const restored = await readAtlasData(structuredClone(snapshot), ATLAS_VERSION)
    expect(restored).toEqual(tinyAtlas(''))
    expect(await readAtlasData(oldData, ATLAS_VERSION)).toEqual(restored)
    const read = vi.spyOn(snapshot.pixels, 'arrayBuffer').mockRejectedValue(new Error('cache evicted'))
    expect(await readAtlasData(snapshot, ATLAS_VERSION + 1)).toBeNull()
    expect(await readAtlasData({ ...snapshot, normals: new Blob([]) }, ATLAS_VERSION)).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(await readAtlasData(snapshot, ATLAS_VERSION)).toBeNull()
    expect(read).toHaveBeenCalledOnce()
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
    const data = atlasToBlobs(tinyAtlas(''), ATLAS_VERSION)
    const atlas = await requestBuiltinAtlas('classic', 'top', async () => data)
    expect(atlas.palette).toBe(paletteKey())
    expect(atlasOrigin.get(builtinAtlasKey('classic', 'top'))).toBe('here')
  })
})

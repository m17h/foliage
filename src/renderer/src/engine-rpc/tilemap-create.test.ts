/** What the AI's tilemap_create leaves in the scene: an undressed map unless it asks for the ready-made things. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createTilemap = vi.hoisted(() => vi.fn())
vi.mock('@/tilemap/actions', () => ({ createTilemap, dressPlaces: vi.fn(), resizeTilemapEdges: vi.fn(), runTilemapOps: vi.fn(), sceneTilemaps: () => [], tilemapOfEntity: () => null }))

let tilemapHandlers: typeof import('./tilemap-handlers').tilemapHandlers
beforeEach(async () => {
  vi.stubGlobal('window', { bridge: { on: () => () => undefined, send: vi.fn(), invoke: vi.fn() } })
  tilemapHandlers = (await import('./tilemap-handlers')).tilemapHandlers
  createTilemap.mockRejectedValue(new Error('far enough'))
})
afterEach(() => {
  createTilemap.mockReset()
  vi.unstubAllGlobals()
})

describe('tilemap.create for the AI', () => {
  it('leaves the marked places empty unless dress is asked for', async () => {
    await expect(tilemapHandlers['tilemap.create']({ start: 'village' })).rejects.toThrow('far enough')
    expect(createTilemap.mock.calls[0]![0]).toMatchObject({ start: 'village', dress: false })
    await expect(tilemapHandlers['tilemap.create']({ start: 'village', dress: true })).rejects.toThrow('far enough')
    expect(createTilemap.mock.calls[1]![0]).toMatchObject({ dress: true })
  })
  it('makes a blank map seen from the side', async () => {
    await expect(tilemapHandlers['tilemap.create']({ start: 'blank', view: 'side' })).rejects.toThrow('far enough')
    expect(createTilemap.mock.calls[0]![0]).toMatchObject({ start: 'blank', view: 'side' })
  })
})

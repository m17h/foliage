import { afterEach, expect, it, vi } from 'vitest'
import { projectFileExists, readProjectText } from './project-files'

afterEach(() => { vi.unstubAllGlobals() })

it('checks for collisions without requesting the bytes of existing assets', async () => {
  const get = vi.fn().mockResolvedValueOnce(new Response(null)).mockResolvedValueOnce(new Response(null, { status: 404 })).mockRejectedValueOnce(new TypeError())
  vi.stubGlobal('fetch', get)
  expect(await projectFileExists('maps/Big farm.tilemap.json')).toBe(true)
  expect(get).toHaveBeenCalledWith('age-game://game/project/maps/Big%20farm.tilemap.json', { method: 'HEAD', cache: 'no-store' })
  expect(await projectFileExists('sounds/hop.sound.json')).toBe(false)
  expect(await projectFileExists('terrains/island.terrain.json')).toBe(false)
})

it('reads the latest successful body and releases unread errors across project switches', async () => {
  const missing = new Response('Not found', { status: 404 })
  const failed = new Response('Server error', { status: 500 })
  const ok = new Response('new palette')
  const get = vi.fn().mockResolvedValueOnce(missing).mockResolvedValueOnce(failed).mockResolvedValueOnce(ok)
  vi.stubGlobal('fetch', get)
  expect(await readProjectText('art/palette.json')).toBeNull()
  expect(missing.bodyUsed).toBe(true)
  expect(await readProjectText('art/palette.json')).toBeNull()
  expect(failed.bodyUsed).toBe(true)
  expect(await readProjectText('art/palette.json')).toBe('new palette')
  expect(get).toHaveBeenLastCalledWith('age-game://game/project/art/palette.json', { cache: 'no-store' })
})

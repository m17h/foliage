import { afterEach, expect, it, vi } from 'vitest'
import { readProjectText } from './project-files'

afterEach(() => { vi.unstubAllGlobals() })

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

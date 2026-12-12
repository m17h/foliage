import { beforeEach, describe, expect, it, vi } from 'vitest'
import { particleAtlas } from './shapes'

// A fresh game has its own module state. Use the ordinary painter as the
// reference for exactly what the editor emits at build time.
const pixels = particleAtlas()

describe('the prebuilt Play particle atlas', () => {
  beforeEach(() => { vi.resetModules() })

  it('uses the prebuilt pixels on first request and never replaces a live texture', async () => {
    const { particleAtlas, prepareParticleAtlas } = await import('./shapes')
    const load = vi.fn(async () => pixels.slice())
    expect(await prepareParticleAtlas(load)).toBe(true)
    expect(particleAtlas()).toBe(await load.mock.results[0]!.value)
    expect(await prepareParticleAtlas(load)).toBe(false)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('paints normally on a failed or truncated read', async () => {
    const { particleAtlas, prepareParticleAtlas } = await import('./shapes')
    expect(await prepareParticleAtlas(async () => { throw new Error('unavailable') })).toBe(false)
    expect(await prepareParticleAtlas(async () => pixels.subarray(1))).toBe(false)
    const painted = particleAtlas()
    expect(painted.length).toBe(pixels.length)
    expect(painted.every((byte, i) => byte === pixels[i])).toBe(true)
  })

  it('keeps the local painter when a material starts using it during the read', async () => {
    const { particleAtlas, prepareParticleAtlas } = await import('./shapes')
    const loading = prepareParticleAtlas(async () => pixels.slice())
    const existing = particleAtlas()
    expect(await loading).toBe(false)
    expect(particleAtlas()).toBe(existing)
  })
})

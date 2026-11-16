import { describe, expect, it } from 'vitest'
import { createTestGame } from '../../testing'
import { writeSplat } from '@shared/splat/io'
import { splatStatue } from '@shared/splat/synthetic'
import type { EntityImpl } from '../../world'
import { Group, PerspectiveCamera } from 'three'
import { normalizeSplat } from '@shared/splat/component'
import { SplatSystem } from './system'

const statue = writeSplat(splatStatue({ spacing: 0.1 }), 'spz')

function scene(extra: object = {}) {
  return {
    format: 'foliage.scene',
    version: 1,
    name: 'Splats',
    entities: [
      { id: 'cam', name: 'Camera', components: { camera: {} }, transform: { position: [0, 2, 6] } },
      { id: 's', name: 'Statue', components: { splat: { file: 'assets/splats/statue.spz', ...extra } } },
    ],
  }
}

describe('entity.splat in the game', () => {
  it('loads, reports its size and takes look changes', async () => {
    const t = await createTestGame(scene(), [], { files: new Map([['assets/splats/statue.spz', statue]]) })
    const e = t.world.getEntity('s') as unknown as EntityImpl
    expect(e.splat).not.toBeNull()
    await e.splat!.ready
    expect(e.splat!.loaded).toBe(true)
    expect(e.splat!.count).toBeGreaterThan(500)
    const b = e.splat!.bounds()!
    // The statue stands on the ground, about 2.2 m tall, base centre at the origin (the scene's fix is default).
    expect(b.max[1] - b.min[1]).toBeGreaterThan(1.8)
    e.splat!.opacity = 0.4
    e.splat!.tint = '#ff8800'
    e.splat!.dissolve(0.5)
    expect(e.splat!.opacity).toBeCloseTo(0.4)
    expect(e.splat!.tint).toBe('#ff8800')
    e.splat!.clearEffect()
    t.dispose()
  })

  it('reports a missing file clearly and spawns copies that share the file', async () => {
    const t = await createTestGame(scene(), [], { files: new Map() })
    const e = t.world.getEntity('s') as unknown as EntityImpl
    await expect(e.splat!.ready).rejects.toThrow(/missing/)
    t.dispose()

    const g = await createTestGame(scene(), [], { files: new Map([['assets/splats/statue.spz', statue]]) })
    const copy = g.world.spawn({ name: 'Copy', components: { splat: { file: 'assets/splats/statue.spz', fix: { up: 'y', turn: 90, mirror: false, scale: 2, offset: [0, 0, 0] } } } } as never) as unknown as EntityImpl
    await copy.splat!.ready
    const b = copy.splat!.bounds()!
    expect(b.max[1] - b.min[1]).toBeGreaterThan(3.6)
    g.dispose()
  })

  it('shows everything at once in a one-off picture, also when the clock starts at 0', async () => {
    const system = new SplatSystem({ read: async () => statue })
    const owner = new Group()
    const inst = system.add(owner, normalizeSplat({ file: 'assets/splats/statue.spz' })!, 's')
    for (let i = 0; i < 200 && inst.cloud?.state !== 'ready'; i++) await new Promise((r) => setTimeout(r, 10))
    expect(inst.cloud?.state).toBe('ready')
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.set(0, 1.5, 6)
    camera.lookAt(0, 1, 0)
    system.prepare(camera, { quality: 'medium', toneRow: -1, exposure: 1, mood: [1, 1, 1], time: 0, viewportHeight: 600 }, { sync: true })
    const opacity = (system as unknown as { objectData: Float32Array }).objectData[inst.slot * 32 + 15]!
    expect(opacity).toBeCloseTo(1)
    expect(system.stats().drawn).toBeGreaterThan(500)
    system.dispose()
  })
})

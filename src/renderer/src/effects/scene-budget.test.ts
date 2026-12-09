/**
 * A scene's particle budget (scene-budget.ts): which placed effects count
 * (enabled, playing something), each effect's peak measured once until its
 * file changes, and the scene's total times each object's amount.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const disk = new Map<string, string>()
let reads = 0
vi.mock('@/lib/project-files', () => ({
  readProjectText: vi.fn(async (path: string) => {
    reads++
    return disk.get(path) ?? null
  }),
  projectFileUrl: (p: string) => p,
}))
vi.mock('@/store/scene', () => ({ useSceneStore: () => null }))
vi.mock('./effect-files', () => ({ useEffectFiles: () => ({}) }))
vi.mock('./effect-style', () => ({ useProjectEffectStyle: () => ({ style: { budget: 2000 } }) }))

const { effectPeak, placedEffects, sceneParticles } = await import('./scene-budget')
const { measureEffect } = await import('./effect-check')
const { builtinEffect } = await import('@shared/effects/library')

const burst = (count: number) => JSON.stringify({ format: 'foliage.effect', version: 1, name: 'Pop', loop: false, duration: 0.5, emitters: [{ name: 'p', rate: 0, lifetime: 0.3, bursts: [{ time: 0, count }] }] })
const entity = (id: string, effect: Record<string, unknown> | null, enabled = true) => ({ id, name: id, enabled, transform: {}, components: effect ? { effect } : {} })

beforeEach(() => {
  disk.clear()
  reads = 0
})

describe('scene particle budget', () => {
  it('counts enabled objects that play an effect, with their amount', () => {
    const doc = { entities: [entity('a', { effect: 'builtin:campfire' }), entity('b', { effect: 'builtin:torch', amount: 2 }), entity('c', { effect: 'builtin:torch' }, false), entity('d', { effect: 'builtin:torch', amount: 0 }), entity('e', null)] }
    expect(placedEffects(doc as never)).toEqual([
      { id: 'a', ref: 'builtin:campfire', amount: 1 },
      { id: 'b', ref: 'builtin:torch', amount: 2 },
    ])
  })

  it('adds the peaks up (built-ins and project files), measuring a file again only when it changes', async () => {
    disk.set('effects/pop.effect.json', burst(30))
    const doc = { entities: [entity('a', { effect: 'effects/pop.effect.json' }), entity('b', { effect: 'effects/pop.effect.json', amount: 2 }), entity('c', { effect: 'builtin:campfire' })] }
    const campfire = measureEffect(builtinEffect('campfire')!).peak
    expect(await sceneParticles(doc as never)).toBe(30 + 60 + campfire)
    disk.set('effects/pop.effect.json', burst(10))
    expect(await sceneParticles(doc as never)).toBe(10 + 20 + campfire)
    expect(reads).toBe(4)
    expect(await effectPeak('effects/missing.effect.json')).toBeNull()
    expect(await effectPeak('builtin:nope')).toBeNull()
  })
})

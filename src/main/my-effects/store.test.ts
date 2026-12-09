import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { packEffect, useEffectPackage, type EffectPackage } from '../../shared/effects/package'
import { MyEffectsStore } from './store'

const root = mkdtempSync(join(tmpdir(), 'foliage-my-effects-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let n = 0
const fresh = () => new MyEffectsStore(join(root, `store-${n++}`))

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const enc = new TextEncoder()

async function coin(name = 'Coin burst'): Promise<EffectPackage> {
  const files: Record<string, Uint8Array> = { 'art/coin.png': PNG }
  const raw = { format: 'foliage.effect', name, loop: false, emitters: [{ name: 'coins', rate: 0, bursts: [{ time: 0, count: 6 }], render: { picture: { file: 'art/coin.png' } } }] }
  return (await packEffect(raw, async (p) => files[p] ?? null, { thumbnail: PNG })).pkg
}

describe('My effects store', () => {
  it('saves a folder with a manifest, the effect, its pictures and a thumbnail, and lists it', async () => {
    const store = fresh()
    const outcome = await store.save(await coin(), { source: { project: 'Platformer', path: 'effects/coin-burst.effect.json' } })
    expect('saved' in outcome && outcome.saved).toMatchObject({ id: 'coin-burst', name: 'Coin burst', once: true, files: 1, thumbnail: true, source: { project: 'Platformer', path: 'effects/coin-burst.effect.json' } })
    const folder = store.folder('coin-burst')
    expect(readdirSync(folder).sort()).toEqual(['effect.json', 'files', 'manifest.json', 'thumbnail.png'])
    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
    expect(manifest).toMatchObject({ format: 'foliage.my-effect', version: 1, id: 'coin-burst', name: 'Coin burst', files: ['files/coin.png'] })
    expect(Date.parse(manifest.savedAt)).toBeGreaterThan(0)
    expect((await store.list()).map((e) => e.name)).toEqual(['Coin burst'])
    // Reading it back gives the same package.
    const back = await store.read('coin-burst')
    expect(back.files.map((f) => [f.path, [...f.bytes]])).toEqual([['files/coin.png', [...PNG]]])
  })

  it('asks before saving over the same name, then replaces or keeps both', async () => {
    const store = fresh()
    await store.save(await coin())
    const asked = await store.save(await coin('coin BURST'))
    expect('clash' in asked && asked.clash.id).toBe('coin-burst')
    expect((await store.list()).length).toBe(1)
    const both = await store.save(await coin(), { onClash: 'keep-both' })
    expect('saved' in both && both.saved).toMatchObject({ id: 'coin-burst-2', name: 'Coin burst 2' })
    const changed = await coin()
    changed.effect = { ...changed.effect, duration: 3 }
    const replaced = await store.save(changed, { onClash: 'replace' })
    expect('saved' in replaced && replaced.replaced).toBe(true)
    expect((await store.read('coin-burst')).effect.duration).toBe(3)
    expect((await store.list()).length).toBe(2)
    // Nothing half-written is left beside them.
    expect(readdirSync(store.dir).filter((n) => n.startsWith('.saving'))).toEqual([])
  })

  it('renames (the effect too), refuses a name in use', async () => {
    const store = fresh()
    await store.save(await coin())
    await store.save(await coin('Spark'))
    const renamed = await store.rename('coin-burst', 'Gold burst')
    expect(renamed.name).toBe('Gold burst')
    expect((await store.read('coin-burst')).effect.name).toBe('Gold burst')
    await expect(store.rename('coin-burst', 'spark')).rejects.toThrow(/already/)
  })

  it('removes with a way back', async () => {
    const store = fresh()
    await store.save(await coin())
    const token = await store.remove('coin-burst')
    expect(await store.list()).toEqual([])
    const back = await store.restore(token)
    expect(back.id).toBe('coin-burst')
    expect((await store.list()).map((e) => e.name)).toEqual(['Coin burst'])
  })

  it('does not trust its own folder: a hand-edited manifest naming a file outside is refused', async () => {
    const store = fresh()
    await store.save(await coin())
    const manifestPath = join(store.folder('coin-burst'), 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, files: ['../../../secret.png'] }))
    await expect(store.read('coin-burst')).rejects.toThrow(/not allowed/)
    expect(() => store.folder('../escape')).toThrow()
  })

  it('a saved effect used in a project brings its picture along', async () => {
    const store = fresh()
    await store.save(await coin())
    const files = new Map<string, Uint8Array>()
    const used = await useEffectPackage(await store.read('coin-burst'), { read: async (p) => files.get(p) ?? null, write: async (p, d) => void files.set(p, typeof d === 'string' ? enc.encode(d) : d) })
    expect(used.path).toBe('effects/coin-burst.effect.json')
    expect([...files.keys()].sort()).toEqual(['effects/coin-burst.effect.json', 'effects/coin-burst/coin.png'])
  })

  it('lists nothing (and does not fail) before anything is saved', async () => {
    const store = fresh()
    expect(await store.list()).toEqual([])
    expect(existsSync(store.dir)).toBe(false)
  })
})

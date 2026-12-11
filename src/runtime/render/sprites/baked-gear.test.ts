/** Gear on baked characters in the game: the worn layers composed over the sheet, recolored, problems in words. */
import { describe, expect, it } from 'vitest'
import { encodeDepth, serializeBakedGearIndex } from '@shared/bake/gear'
import { bakedGearKey, composeBakedGear, parseBakedGearKey } from './baked-gear'

const img = (px: number[][]) => ({ width: px.length, height: 1, data: new Uint8ClampedArray(px.flat()) })

describe('baked gear in the game', () => {
  it('keys a sheet by what it wears, in a stable order', () => {
    const a = bakedGearKey('s/hero.sprite.json', { head: { item: 'armor/h' }, back: { item: 'armor/c', colors: [['#000000', '#ffffff']] } })
    const b = bakedGearKey('s/hero.sprite.json', { back: { item: 'armor/c', colors: [['#000000', '#ffffff']] }, head: { item: 'armor/h' } })
    expect(a).toBe(b)
    expect(bakedGearKey('s/hero.sprite.json', {})).toBe('s/hero.sprite.json')
    expect(parseBakedGearKey(a)).toEqual({ path: 's/hero.sprite.json', worn: { back: { item: 'armor/c', colors: [['#000000', '#ffffff']] }, head: { item: 'armor/h' } } })
  })

  it('composes the worn layers over the sheet and says what is not baked', async () => {
    const files: Record<string, unknown> = {
      's/hero.gear.json': serializeBakedGearIndex({ format: 'foliage.bakedGear', version: 1, sheet: 'hero.sprite.json', frameWidth: 2, frameHeight: 1, layers: [{ slot: 'head', item: 'armor/h', model: 'm.glb', image: 'hero.gear/h.png', normalMap: 'hero.gear/h.normal.png', depth: 'hero.gear/h.depth.png', baked: 'x' }] }),
      's/hero.gear/h.png': img([[0, 0, 0, 0], [200, 200, 200, 255]]),
      's/hero.gear/h.normal.png': img([[0, 0, 0, 0], [1, 2, 3, 255]]),
      's/hero.gear/h.depth.png': { width: 2, height: 1, data: new Uint8ClampedArray(encodeDepth(Float32Array.from([0, 4]), 4)) },
    }
    const io = {
      readText: async (p: string) => {
        if (typeof files[p] !== 'string') throw new Error('file not found')
        return files[p] as string
      },
      readPixels: async (p: string) => files[p] as { width: number; height: number; data: Uint8ClampedArray },
      resolve: (from: string, rel: string) => `${from.slice(0, from.lastIndexOf('/') + 1)}${rel}`,
    }
    const sheet = img([[10, 10, 10, 255], [10, 10, 10, 255]])
    const normal = img([[9, 9, 9, 255], [9, 9, 9, 255]])
    const out = await composeBakedGear('s/hero.sprite.json', sheet, normal, { head: { item: 'armor/h' }, feet: { item: 'armor/boots' } }, io)
    expect([...out.image.data]).toEqual([10, 10, 10, 255, 200, 200, 200, 255])
    expect([...out.normal!.data.slice(4)]).toEqual([1, 2, 3, 255])
    expect(out.shown).toEqual(['head'])
    expect(out.problems.join(' ')).toContain('armor/boots (feet) is not baked')
    expect(out.files).toContain('s/hero.gear/h.depth.png')
    expect([...sheet.data]).toEqual([10, 10, 10, 255, 10, 10, 10, 255])
    const none = await composeBakedGear('t/other.sprite.json', sheet, null, { head: { item: 'armor/h' } }, io)
    expect(none.problems[0]).toContain('no gear is baked for it yet')
  })
})

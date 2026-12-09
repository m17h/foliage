import { Group, type BufferAttribute } from 'three'
import { describe, expect, it } from 'vitest'
import { SpriteComponentSchema, type SpriteComponent } from '@shared/scene'
import { CALM_WIND, type SwayWind } from '@shared/sway'
import { SpriteAssets, SpriteView, type SpriteAssetIO } from './render/sprites'
import { SwaySystem } from './sway'

const sheet = JSON.stringify({ format: 'foliage.sprite', version: 1, image: 'bush.png', pixelsPerUnit: 16, filter: 'pixel', pivot: [0.5, 0], frames: { type: 'grid', frameWidth: 16, frameHeight: 16 } })

const io: SpriteAssetIO = {
  async fetchText(url) {
    if (url.split('?')[0] === 'bush.sprite.json') return sheet
    throw new Error('file not found')
  },
  async loadImage() {
    return { width: 16, height: 16 } as never
  },
}

const component = (values: Record<string, unknown>): SpriteComponent => SpriteComponentSchema.parse({ image: 'bush.sprite.json', ...values })

async function scene(count: number, sway: boolean) {
  const assets = new SpriteAssets({ url: (p) => p, io })
  const root = new Group()
  const views: SpriteView[] = []
  for (let i = 0; i < count; i++) {
    const view = new SpriteView(assets)
    const holder = new Group()
    holder.position.set(i * 1.5, 0, 0)
    holder.add(view.object)
    root.add(holder)
    view.apply(component(sway ? { sway: {} } : {}))
    views.push(view)
  }
  await assets.whenSettled(['bush.sprite.json'])
  for (const v of views) v.refresh()
  root.updateMatrixWorld(true)
  return { root, views, assets }
}

const swayOf = (view: SpriteView) => [...((view.object.geometry.getAttribute('sway') as BufferAttribute).array as Float32Array).slice(0, 4)]

describe('sway system', () => {
  it('leaves sprites without sway exactly as drawn', async () => {
    const { views } = await scene(2, false)
    const system = new SwaySystem()
    system.advance(0.1)
    expect(system.update(views, { strength: 1, dirX: 1, dirY: 0 }, false)).toBe(0)
    for (const v of views) expect(swayOf(v)).toEqual([0, 0, 0, 0])
  })

  it('leans swaying sprites downwind, each at its own moment, in whole art pixels per row in the shader', async () => {
    const { views } = await scene(6, true)
    const system = new SwaySystem()
    const storm: SwayWind = { strength: 1, dirX: 1, dirY: 0 }
    const seen: number[][] = views.map(() => [])
    for (let f = 0; f < 240; f++) {
      system.advance(1 / 60)
      system.update(views, storm, false)
      views.forEach((v, i) => seen[i]!.push(v.swayShift.x))
    }
    for (const s of seen) {
      const mean = s.reduce((a, b) => a + b, 0) / s.length
      expect(mean).toBeGreaterThan(0.5)
      // Pixel art: mode 1 (bottom anchor), packed 16 x 16.
    }
    const [mode, packed] = swayOf(views[0]!).slice(2)
    expect(mode).toBe(1)
    expect(packed).toBe(16 * 4096 + 16)
    // Neighbours do not move in lockstep.
    expect(seen[0]!.some((x, i) => Math.abs(x - seen[3]![i]!) > 0.05)).toBe(true)
  })

  it('is pushed by a sprite moving through it and springs back past upright', async () => {
    // Two bushes at the same place (same breeze): one with a walker going through it, one alone.
    const { root, views } = await scene(1, true)
    const twin = await scene(1, true)
    const assets = views[0]!.assets
    const walker = new SpriteView(assets)
    const body = new Group()
    body.add(walker.object)
    root.add(body)
    walker.apply(component({}))
    await assets.whenSettled(['bush.sprite.json'])
    walker.refresh()
    const touched = new SwaySystem()
    const alone = new SwaySystem()
    const plant = views[0]!
    const other = twin.views[0]!
    const run = (x: number) => {
      body.position.x = x
      root.updateMatrixWorld(true)
      touched.advance(1 / 60)
      touched.update([plant, walker], CALM_WIND, false)
      alone.advance(1 / 60)
      alone.update([other], CALM_WIND, false)
      return plant.swayShift.x - other.swayShift.x
    }
    for (let i = 0; i < 30; i++) expect(run(-3)).toBe(0)
    // Walk in from the left at 3 m/s: pushed right at once.
    let most = 0
    for (let x = -2; x <= -0.3; x += 0.05) most = Math.max(most, run(x))
    expect(most).toBeGreaterThan(1)
    expect(touched.field.movers.length).toBe(1)
    // The movers list and its entries are kept from frame to frame (nothing made per frame).
    const list = touched.field.movers
    const mover = list[0]
    run(-0.25)
    expect(touched.field.movers).toBe(list)
    expect(touched.field.movers[0]).toBe(mover)
    // Step away: it swings back past where the breeze has it, then settles.
    let low = Infinity
    for (let i = 0; i < 90; i++) low = Math.min(low, run(-3))
    expect(low).toBeLessThan(-0.3)
    for (let i = 0; i < 400; i++) run(-3)
    expect(Math.abs(run(-3))).toBeLessThan(0.05)
  })

  it('draws everything as made while not active (an idle editor)', async () => {
    const { views } = await scene(2, true)
    const system = new SwaySystem()
    system.advance(0.5)
    system.update(views, { strength: 1, dirX: 1, dirY: 0 }, false, true)
    expect(views.some((v) => v.swayShift.x !== 0)).toBe(true)
    system.update(views, { strength: 1, dirX: 1, dirY: 0 }, false, false)
    for (const v of views) {
      expect(v.swayShift).toEqual({ x: 0, y: 0 })
      expect(swayOf(v)[2]).toBe(0)
    }
  })

  it('hanging things swing from the top, bobbing things move up and down', async () => {
    const { views } = await scene(2, true)
    views[0]!.apply(component({ sway: { anchor: 'top' } }))
    views[1]!.apply(component({ sway: { anchor: 'whole' } }))
    views.forEach((v) => v.refresh())
    const system = new SwaySystem()
    let bob = 0
    for (let f = 0; f < 120; f++) {
      system.advance(1 / 60)
      system.update(views, { strength: 0.5, dirX: 1, dirY: 0 }, false)
      bob = Math.max(bob, Math.abs(views[1]!.swayShift.y))
    }
    expect(swayOf(views[0]!)[2]).toBe(2)
    expect(bob).toBeGreaterThan(0.3)
    expect(views[0]!.swayShift.y).toBe(0)
  })
})

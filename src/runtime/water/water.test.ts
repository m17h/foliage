import { describe, expect, it } from 'vitest'
import { FramebufferTexture, Group, Mesh, OrthographicCamera, PlaneGeometry, Scene, type WebGLRenderer } from 'three'
import { copyPictureTo } from '../render/copy-picture'
import { MaskMaterials } from '../render/layers2d/sprite-fx'
import { unreflected, WaterPass } from './pass'
import { planLayers, type LayerFacts } from '../render/layers2d/plan'
import { Layer2DSchema } from '@shared/layers2d/format'
import { WATER_LAYER, waterBodies } from './body'
import { areaShape, syncWaterArea } from './area'
import { shapeInput } from './tile-water'
import { WaterSystem, type WaterMover } from './system'

const layer = (id: string) => Layer2DSchema.parse({ id, name: id })
const plain: LayerFacts = { drawn: true, seeThrough: true, tintable: true, tiled: false }

describe('2D water in the layer plan', () => {
  it('ends a shared render after a layer with water, so water draws before the layers in front', () => {
    const layers = ['back', 'world', 'front'].map(layer)
    expect(planLayers(layers, [plain, plain, plain])).toEqual([{ kind: 'direct', layers: [0, 1, 2], tint: null }])
    expect(planLayers(layers, [plain, { ...plain, water: true }, plain])).toEqual([
      { kind: 'direct', layers: [0, 1], tint: null },
      { kind: 'direct', layers: [2], tint: null },
    ])
    expect(planLayers(layers, [{ ...plain, water: true }, plain, plain])).toEqual([
      { kind: 'direct', layers: [0], tint: null },
      { kind: 'direct', layers: [1, 2], tint: null },
    ])
  })
})

describe('sprites that do not reflect in side-view water', () => {
  const setup = (view: 'side' | 'top' = 'side') => {
    const root = new Scene()
    const pond = new Group()
    pond.position.set(0, -2, 0)
    root.add(pond)
    const area = syncWaterArea(pond, { size: [6, 2], view }, 'pond')!
    const sprite = (x: number, reflect?: boolean) => {
      const mesh = new Mesh(new PlaneGeometry(1, 2))
      mesh.position.set(x, 0, 0)
      mesh.userData.spriteView = { component: { reflect } }
      root.add(mesh)
      return mesh
    }
    const camera = new OrthographicCamera(-10, 10, 6, -6, 0.1, 100)
    camera.position.z = 10
    const ask = (...objects: Mesh[]) => {
      root.updateMatrixWorld(true)
      camera.updateMatrixWorld()
      return new WaterPass().mirrorWithout([area.body], camera, objects)
    }
    return { area, sprite, ask }
  }

  it('asks for a second picture only when such a sprite is in view over the water', () => {
    const { area, sprite, ask } = setup()
    expect(ask(sprite(0), sprite(1, true))).toBe(false)
    expect(ask(sprite(0, false))).toBe(true)
    // Beside the water, or out of view.
    expect(ask(sprite(8, false))).toBe(false)
    expect(ask(sprite(40, false))).toBe(false)
    // Water that mirrors nothing.
    area.body.settings.reflect = false
    expect(ask(sprite(0, false))).toBe(false)
    expect(setup('top').ask(setup('top').sprite(0, false))).toBe(false)
  })

  it('counts its shadow, outline and stacked images with it', () => {
    const extra = new Mesh()
    extra.userData.fxOwner = { component: { reflect: false } }
    extra.userData.spriteView = { component: {} }
    expect(unreflected(extra)).toBe(true)
    extra.userData.fxOwner = { component: {} }
    expect(unreflected(extra)).toBe(false)
    expect(unreflected(new Group())).toBe(false)
  })
})

describe('drawing 2D light and copies of the picture', () => {
  it('light masks sort with the sprites, so what is in front of a glowing sprite is lit as itself', () => {
    const masks = new MaskMaterials()
    const texture = new FramebufferTexture(4, 4)
    for (const emissive of [true, false]) expect(masks.get(texture, null, emissive, true).transparent).toBe(true)
    masks.dispose()
  })

  it('makes unit 0 active before copying (three copies into whatever the active unit holds)', () => {
    const calls: string[] = []
    const renderer = { state: { activeTexture: (slot: number) => calls.push(`unit ${slot}`) }, getContext: () => ({ TEXTURE0: 33984 }), copyFramebufferToTexture: () => calls.push('copy') }
    copyPictureTo(renderer as unknown as WebGLRenderer, new FramebufferTexture(4, 4))
    expect(calls).toEqual(['unit 33984', 'copy'])
  })
})

describe('Water area', () => {
  const scene = () => {
    const root = new Scene()
    const group = new Group()
    root.add(group)
    return { root, group }
  }

  it('is a rectangle centered on its object, its top edge the surface', () => {
    const shape = areaShape({ size: [4, 2], view: 'side' })
    expect(shape.stretches).toEqual([{ x0: -2, x1: 2, y: 1 }])
    expect(shape.columns).toEqual([{ x0: -2, x1: 2, top: 1, bottom: -1, stretch: 0 }])
    expect(areaShape({ size: [4, 2], view: 'top' }).rects).toEqual([{ x: -2, y: -1, w: 4, h: 2 }])
  })

  it('follows its component: added, changed, removed', () => {
    const { group } = scene()
    const view = syncWaterArea(group, { size: [6, 2] }, 'pond')!
    expect(view.body.mesh.layers.mask).toBe(1 << WATER_LAYER)
    expect(waterBodies().has(view.body)).toBe(true)
    expect(syncWaterArea(group, { size: [6, 2], strength: 0.9 }, 'pond')).toBe(view)
    expect(view.body.settings.strength).toBe(0.9)
    syncWaterArea(group, undefined)
    expect(waterBodies().has(view.body)).toBe(false)
    expect(group.userData.waterArea).toBeUndefined()
  })

  it('reads the surface and depth in world meters, waves included', () => {
    const { root, group } = scene()
    group.position.set(10, 5, 0)
    root.updateMatrixWorld(true)
    const body = syncWaterArea(group, { size: [6, 2] }, 'pond')!.body
    expect(body.surfaceAt(10, undefined, 0)).toBeCloseTo(6)
    expect(body.surfaceAt(20, undefined, 0)).toBeNull()
    expect(body.depthAt(10, 5, 0)).toBeCloseTo(1)
    expect(body.depthAt(10, 7, 0)).toBe(-1)
    body.makeWaves()
    expect(body.push(10, 6, -3, 0.5)).toBe(true)
    for (let i = 0; i < 10; i++) body.step(1 / 60)
    expect(body.surfaceAt(10, undefined, 0)!).toBeLessThan(6)
    syncWaterArea(group, undefined)
  })
})

describe('tile map water shapes in map coordinates', () => {
  it('turns cells (y down) into map-local meters (y up)', () => {
    const input = shapeInput({ view: 'side', runs: [{ x: 3, top: 2, bottom: 5, segment: 0 }], segments: [{ x0: 3, x1: 4, y: 2 }], rects: [], cells: 3 })
    expect(input.columns).toEqual([{ x0: 3, x1: 4, top: -2, bottom: -5, stretch: 0 }])
    expect(input.stretches).toEqual([{ x0: 3, x1: 4, y: -2 }])
    expect(shapeInput({ view: 'top', runs: [], segments: [], rects: [{ x: 1, y: 2, w: 3, h: 4 }], cells: 12 }).rects).toEqual([{ x: 1, y: -6, w: 3, h: 4 }])
  })
})

describe('the water system', () => {
  it('makes waves and a splash when something falls in fast, and none for a slow wade', () => {
    const root = new Scene()
    const group = new Group()
    root.add(group)
    root.updateMatrixWorld(true)
    const body = syncWaterArea(group, { size: [10, 3] }, 'pond')!.body
    const spawned: string[] = []
    const mover: WaterMover = { id: 'hero', x: 0, y: 4, z: 0, halfWidth: 0.4, halfHeight: 0.5 }
    const system = new WaterSystem({ root: () => root, movers: () => [mover], spawnEffect: (ref) => void spawned.push(ref) })
    system.update(1 / 60)
    expect(body.waves).not.toBeNull()
    // Falls through the surface (y 1.5) at 6 m/s.
    for (let i = 0; i < 40; i++) {
      mover.y -= 6 / 60
      system.update(1 / 60)
    }
    expect(spawned).toEqual(['builtin:water-splash'])
    expect(body.waves!.some((w) => !w.settled)).toBe(true)
    expect(system.contains(0, 0)).toBe(true)
    expect(system.surfaceAt(3)).not.toBeNull()
    // Game code makes its own splash; no effect when asked not to.
    expect(system.splash(2, 1, 1, { effect: false })).toBe(true)
    expect(spawned).toHaveLength(1)
    expect(system.splash(50, 1)).toBe(false)
    // The object's own handle changes settings while playing.
    const handle = system.of(body)!
    handle.set({ strength: 0.2 })
    expect(handle.settings.strength).toBe(0.2)
    handle.calm()
    expect(body.waves!.every((w) => w.settled)).toBe(true)
    syncWaterArea(group, undefined)
  })

  it('a teleport into water is not a fall', () => {
    const root = new Scene()
    const group = new Group()
    root.add(group)
    root.updateMatrixWorld(true)
    syncWaterArea(group, { size: [10, 3] }, 'pond')
    const spawned: string[] = []
    const mover: WaterMover = { id: 'hero', x: 0, y: 30, z: 0, halfWidth: 0.4, halfHeight: 0.5 }
    const system = new WaterSystem({ root: () => root, movers: () => [mover], spawnEffect: (ref) => void spawned.push(ref) })
    system.update(1 / 60)
    mover.y = 0
    system.update(1 / 60)
    expect(spawned).toHaveLength(0)
    syncWaterArea(group, undefined)
  })
})

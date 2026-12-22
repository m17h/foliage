import { describe, expect, it } from 'vitest'
import type { Entity, SceneDoc } from '@shared/scene'
import {
  artReasonText,
  fitsPixelScale,
  guessModelSolid,
  guessSpriteSolid,
  hasPhysicsCharacter,
  keepsPixelScale,
  keptSpriteScale,
  pixelArtScaleStep,
  pixelSheetFor,
  placedModelCollider,
  placedSpriteCollider,
  scenePixelsPerUnit,
  walkThroughName,
  withPlacedColliders,
  type SpriteMeasure,
} from './placed-art'

const entity = (id: string, components: Record<string, unknown>, extra: Partial<Entity> = {}): Entity => ({
  id,
  name: id,
  parent: null,
  enabled: true,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  components: components as never,
  ...extra,
})

const pixelCamera = entity('cam', { camera: { projection: 'orthographic', orthoSize: 5.625, pixelPerfect: true, pixelsPerUnit: 16 } })
const doc = (patch: Partial<SceneDoc> & { entities: Entity[] }): SceneDoc =>
  ({ format: 'foliage.scene', version: 1, name: 'Main', mode: '2d', gravity: [0, -9.81, 0], ...patch }) as unknown as SceneDoc

/** A fresh 2D project: a pixel-perfect camera at 16 px per unit, layers, gravity (platformer), no character yet. */
const fresh2d = doc({
  entities: [pixelCamera],
  layers: [
    { id: 'background', name: 'Background', parallax: [0.5, 0.5] },
    { id: 'world', name: 'World', parallax: [1, 1] },
  ] as never,
})
const scene3d = doc({ mode: '3d', entities: [entity('cam', { camera: { projection: 'perspective' } })] })

describe("the scene's pixel scale", () => {
  it('comes from a pixel-perfect camera; scenes without one have none', () => {
    expect(scenePixelsPerUnit(fresh2d)).toBe(16)
    expect(scenePixelsPerUnit(doc({ entities: [entity('c', { camera: { projection: 'orthographic', pixelPerfect: true, pixelsPerUnit: 32 } })] }))).toBe(32)
    expect(scenePixelsPerUnit(doc({ entities: [entity('c', { camera: { projection: 'orthographic', pixelsPerUnit: 16 } })] }))).toBeNull()
    expect(scenePixelsPerUnit(scene3d)).toBeNull()
    expect(scenePixelsPerUnit(null)).toBeNull()
  })

  it('an 80 x 16 image placed at 16 px per unit is 5 x 1 m with hard pixel edges', () => {
    const sheet = pixelSheetFor('grass.png', 16)
    expect(sheet).toMatchObject({ image: 'grass.png', pixelsPerUnit: 16, filter: 'pixel', pivot: [0.5, 0.5] })
    expect(80 / sheet.pixelsPerUnit).toBe(5)
    expect(16 / sheet.pixelsPerUnit).toBe(1)
  })

  it('pixel-art backdrops fit; a photo many views tall keeps the plain placement', () => {
    // The view is 11.25 m = 180 art pixels tall.
    expect(fitsPixelScale(16, fresh2d, 16)).toBe(true)
    expect(fitsPixelScale(360, fresh2d, 16)).toBe(true)
    expect(fitsPixelScale(2160, fresh2d, 16)).toBe(false)
  })
})

describe('replacing an image keeps the object as big as it was', () => {
  const pixel = (w: number, h: number, ppu = 16): SpriteMeasure => ({ width: w / ppu, height: h / ppu, pixelsPerUnit: ppu, filter: 'pixel', animated: false })
  const smooth = (w: number, h: number): SpriteMeasure => ({ width: w / 100, height: h / 100, pixelsPerUnit: 100, filter: 'smooth', animated: false })

  it('pixel art at the scene scale keeps the pixel scale (the new art shows at its own size, crisp)', () => {
    // Lantern platformer's Platform (48 x 16 px at 16) gets an 80 x 16 image: 5 m wide, never squeezed to 3 m.
    expect(keepsPixelScale(pixel(48, 16), pixel(80, 16), 16)).toBe(true)
    expect(keptSpriteScale(pixel(48, 16), pixel(80, 16), [1, 1, 1], 16)).toBeNull()
  })

  it('otherwise it keeps its size along its longer side, never stretching the image', () => {
    // A 3 m wide platform shown by a plain 80 x 16 image (0.8 m at 100 px per unit) stays 3 m wide.
    expect(keptSpriteScale(pixel(48, 16), smooth(80, 16), [1, 1, 1], 16)).toEqual([3.75, 3.75, 1])
    // A tall character keeps its height.
    expect(keptSpriteScale(smooth(100, 200), smooth(50, 400), [2, 2, 1], null)).toEqual([1, 1, 1])
    // Flipped stays flipped; z is untouched.
    expect(keptSpriteScale(smooth(200, 100), smooth(100, 100), [-1, 1, 3], null)).toEqual([-2, 2, 3])
  })

  it('unknown sizes or the same size change nothing', () => {
    expect(keptSpriteScale(null, smooth(1, 1), [1, 1, 1], null)).toBeNull()
    expect(keptSpriteScale(smooth(64, 32), smooth(64, 32), [1, 1, 1], null)).toBeNull()
  })
})

describe('collision for placed art', () => {
  const platform = { name: 'stone_platform', width: 5, height: 1, animated: false, coverage: 0.95 }

  it('a solid-looking image in a 2D platformer scene gets a solid collider matching the image (no body: it stays put)', () => {
    expect(placedSpriteCollider(fresh2d, platform)).toMatchObject({ shape: 'auto', trigger: false })
    expect(placedSpriteCollider(fresh2d, { ...platform, layer: 'world' })).not.toBeNull()
  })

  it('stays walk-through: backdrops, parallax layers, animated sheets, sparse art, pickup and scenery names', () => {
    expect(placedSpriteCollider(fresh2d, { ...platform, height: 10 })).toBeNull()
    expect(placedSpriteCollider(fresh2d, { ...platform, layer: 'background' })).toBeNull()
    expect(placedSpriteCollider(fresh2d, { ...platform, animated: true })).toBeNull()
    expect(placedSpriteCollider(fresh2d, { ...platform, coverage: 0.3 })).toBeNull()
    for (const name of ['gem', 'Gold Coin 2', 'bigTree', 'grass_01', 'hero', 'sky']) expect(placedSpriteCollider(fresh2d, { ...platform, name })).toBeNull()
  })

  it('none in top-down scenes (floor tiles would be walls), in 3D (sprites are scenery) or when switched off', () => {
    expect(placedSpriteCollider({ ...fresh2d, gravity: [0, 0, 0] }, platform)).toBeNull()
    expect(placedSpriteCollider(scene3d, platform)).toBeNull()
    expect(placedSpriteCollider(fresh2d, platform, { enabled: false })).toBeNull()
  })

  it('models are solid like Shapes: the exact visible shape, a capsule for ones with a skeleton', () => {
    expect(placedModelCollider(scene3d, { name: 'House', size: [6, 5, 8], skinned: false })).toMatchObject({ shape: 'mesh' })
    expect(placedModelCollider(scene3d, { name: 'Knight', size: [0.8, 1.8, 0.6], skinned: true })).toMatchObject({ shape: 'auto' })
    expect(placedModelCollider(scene3d, { name: 'Cup', size: [0.1, 0.12, 0.1], skinned: false })).toBeNull()
    expect(placedModelCollider(scene3d, { name: 'Gold coin', size: [0.5, 0.5, 0.1], skinned: false })).toBeNull()
    expect(placedModelCollider(scene3d, { name: 'House', size: [6, 5, 8], skinned: false }, { enabled: false })).toBeNull()
    // A big tree is solid in 3D (its trunk), but scenery in 2D.
    expect(walkThroughName('Oak tree', false)).toBe(false)
    expect(walkThroughName('Oak tree')).toBe(true)
  })

  it('knows a scene with a physics character', () => {
    expect(hasPhysicsCharacter(fresh2d)).toBe(false)
    expect(hasPhysicsCharacter(doc({ entities: [entity('p', { behaviors: { PlatformerCharacter: {} } })] }))).toBe(true)
    // Capsule rings's own PlayerController: a kinematic body with a solid collider moved by a behavior.
    expect(hasPhysicsCharacter(doc({ entities: [entity('p', { body: { kind: 'kinematic' }, collider: { shape: 'capsule' }, behaviors: { PlayerController: {} } })] }))).toBe(true)
  })

  it('adds the collision in the same step, leaving objects that have one alone', () => {
    const d = doc({ entities: [pixelCamera, entity('a', { sprite: { image: 'a.png' } }), entity('b', { sprite: { image: 'b.png' }, collider: { shape: 'box' } })] })
    const next = withPlacedColliders(d, () => ({ shape: 'auto' }) as never)
    expect(next.entities.find((e) => e.id === 'a')?.components.collider).toEqual({ shape: 'auto' })
    expect(next.entities.find((e) => e.id === 'b')?.components.collider).toEqual({ shape: 'box' })
    expect(withPlacedColliders(d, () => null)).toBe(d)
  })
})

describe('the guess for dropped art, strongest signal first (shown with one click to change it)', () => {
  const ledge = { name: 'ledge', width: 3, height: 1, animated: false, coverage: 0.9 }
  /** Layers with the player on "world", trees drawn behind it on a layer that moves with the world. */
  const withPlayer = doc({
    entities: [pixelCamera, entity('hero', { behaviors: { PlatformerCharacter: {} } }, { layer: 'world' })],
    layers: [
      { id: 'sky', name: 'Sky', parallax: [0, 0] },
      { id: 'trees', name: 'Trees', parallax: [1, 1] },
      { id: 'world', name: 'World', parallax: [1, 1] },
      { id: 'leaves', name: 'Leaves', parallax: [1, 1] },
    ] as never,
  })

  it('the person\u2019s remembered choice for the file wins over everything, both ways', () => {
    expect(guessSpriteSolid(scene3d, { ...ledge, remembered: true })).toEqual({ solid: true, reason: 'remembered' })
    expect(guessSpriteSolid(fresh2d, { ...ledge, remembered: false })).toEqual({ solid: false, reason: 'remembered' })
    expect(guessSpriteSolid(fresh2d, { ...ledge, remembered: true }, { enabled: false })).toEqual({ solid: true, reason: 'remembered' })
    expect(guessModelSolid(scene3d, { name: 'Cup', size: [0.1, 0.1, 0.1], skinned: false, remembered: true })).toEqual({ solid: true, reason: 'remembered' })
  })

  it('then the scene, the layer it is drawn on and the player\u2019s layer, before the art itself', () => {
    expect(guessSpriteSolid(scene3d, ledge).reason).toBe('not-platformer')
    expect(guessSpriteSolid({ ...fresh2d, gravity: [0, 0, 0] }, ledge).reason).toBe('not-platformer')
    expect(guessSpriteSolid(withPlayer, { ...ledge, layer: 'sky' })).toEqual({ solid: false, reason: 'scenery-layer' })
    expect(guessSpriteSolid(withPlayer, { ...ledge, layer: 'trees' })).toEqual({ solid: false, reason: 'behind-player' })
    expect(guessSpriteSolid(withPlayer, { ...ledge, layer: 'leaves' })).toEqual({ solid: false, reason: 'behind-player' })
    expect(guessSpriteSolid(withPlayer, { ...ledge, layer: 'world' })).toEqual({ solid: true, reason: 'solid-looking' })
    // Without a player yet, a layer that moves with the world is judged by the art.
    expect(guessSpriteSolid(fresh2d, { ...ledge, layer: 'world' }).solid).toBe(true)
    expect(guessSpriteSolid(fresh2d, { ...ledge, height: 10 }).reason).toBe('backdrop')
    expect(guessSpriteSolid(fresh2d, { ...ledge, animated: true }).reason).toBe('animated')
    expect(guessSpriteSolid(fresh2d, { ...ledge, name: 'Cloud' }).reason).toBe('name')
    expect(guessSpriteSolid(fresh2d, { ...ledge, coverage: 0.2 }).reason).toBe('sparse')
    expect(guessSpriteSolid(fresh2d, ledge, { enabled: false }).reason).toBe('off')
  })

  it('models: tiny, pickup or soft names are scenery; the rest solid like shapes', () => {
    expect(guessModelSolid(scene3d, { name: 'House', size: [6, 5, 8], skinned: false })).toEqual({ solid: true, reason: 'model' })
    expect(guessModelSolid(scene3d, { name: 'Pebble', size: [0.1, 0.1, 0.1], skinned: false }).reason).toBe('tiny')
    expect(guessModelSolid(scene3d, { name: 'Grass tuft', size: [1, 1, 1], skinned: false }).reason).toBe('name')
    expect(guessModelSolid({ ...fresh2d, gravity: [0, 0, 0] }, { name: 'Crate', size: [1, 1, 1], skinned: false }).reason).toBe('not-platformer')
  })

  it('every reason has plain words', () => {
    for (const reason of ['remembered', 'off', 'not-platformer', 'scenery-layer', 'behind-player', 'backdrop', 'animated', 'name', 'sparse', 'tiny', 'solid-looking', 'model'] as const) {
      expect(artReasonText(reason)).toMatch(/^[A-Z][^.]*$/)
    }
  })
})

describe('sizing pixel art', () => {
  it('in a scene with a pixel scale, sprites size in whole steps; anything else freely', () => {
    const scene = doc({ entities: [pixelCamera, entity('ledge', { sprite: { image: 'a.png' } }), entity('crate', { mesh: { shape: 'box' } })] })
    expect(pixelArtScaleStep(scene, ['ledge'])).toBe(1)
    expect(pixelArtScaleStep(scene, ['ledge', 'crate'])).toBeNull()
    expect(pixelArtScaleStep(doc({ entities: [entity('ledge', { sprite: { image: 'a.png' } })] }), ['ledge'])).toBeNull()
    expect(pixelArtScaleStep(scene, [])).toBeNull()
  })
})

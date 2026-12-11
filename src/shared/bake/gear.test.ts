import { describe, expect, it } from 'vitest'
import {
  composeGear,
  depthValue,
  encodeDepth,
  fileSafe,
  frameDepth,
  gearIndexForSheet,
  gearLayerFiles,
  LINE_PUSH,
  mirrorDepth,
  occludeByBody,
  parseBakedGearIndex,
  recipeGearEntries,
  recipeWantsGear,
  recolorBaked,
  serializeBakedGearIndex,
} from './gear'
import { emptyCells } from './resolve'
import { KIND_FILL, KIND_OUTLINE, type ShadedFrame } from './shade'
import { KIND_SMEAR, KIND_STROKE } from './marks'
import { parseBakeRecipe, serializeBakeRecipe } from './recipe'

function frame(w: number, h: number, kinds: number[]): ShadedFrame {
  const n = w * h
  const f: ShadedFrame = { width: w, height: h, pixels: new Uint8Array(n), kind: new Uint8Array(n), band: new Int8Array(n).fill(-1), cls: new Uint8Array(n), part: new Uint8Array(n), normal: new Uint8Array(n * 4) }
  kinds.forEach((k, i) => {
    f.kind[i] = k
    if (k) {
      f.pixels[i] = 1
      f.normal.set([128, 128, 255, 255], i * 4)
    }
  })
  return f
}

describe('baked gear files', () => {
  it('puts the index and the layers beside the sheet', () => {
    expect(gearIndexForSheet('assets/sprites/hero.sprite.json')).toBe('assets/sprites/hero.gear.json')
    expect(gearIndexForSheet('hero.sprite.json')).toBe('hero.gear.json')
    expect(gearLayerFiles('assets/sprites/hero.gear.json', 'main-hand', 'weapons/iron-sword')).toEqual({
      image: 'hero.gear/main-hand--weapons--iron-sword.png',
      normalMap: 'hero.gear/main-hand--weapons--iron-sword.normal.png',
      depth: 'hero.gear/main-hand--weapons--iron-sword.depth.png',
    })
    expect(fileSafe('../x y/z')).toBe('x-y--z')
  })

  it('reads and writes the index; recipes keep gear and room', () => {
    const index = { format: 'foliage.bakedGear' as const, version: 1 as const, sheet: 'hero.sprite.json', frameWidth: 40, frameHeight: 48, layers: [{ slot: 'head', item: 'armor/helmet', model: 'assets/gear/helmet.glb', image: 'a.png', normalMap: 'a.normal.png', depth: 'a.depth.png', baked: 'abc', shown: 12 }] }
    const text = serializeBakedGearIndex(index)
    const back = parseBakedGearIndex(text)
    expect(back.ok && back.index).toEqual(index)
    expect(parseBakedGearIndex('{"format":"foliage.bakedGear","sheet":1}').ok).toBe(false)
    const recipe = parseBakeRecipe(JSON.stringify({ model: 'm.glb', gear: ['head=armor/helmet', 'bad'], room: { side: 3, top: 2, bottom: 0 } }))
    expect(recipe.ok).toBe(true)
    if (!recipe.ok) return
    expect(recipeGearEntries(recipe.recipe.gear as string[])).toEqual([{ slot: 'head', item: 'armor/helmet' }])
    expect(serializeBakeRecipe(recipe.recipe)).toContain('"room"')
    expect(recipeWantsGear({}, true)).toBe(true)
    expect(recipeWantsGear({}, false)).toBe(false)
    expect(recipeWantsGear({ gear: false }, true)).toBe(false)
    expect(recipeWantsGear({ gear: ['head=armor/x'] }, false)).toBe(true)
  })
})

describe('depth of finished pixels', () => {
  it('fill pixels keep the surface depth, outlines their nearest neighbour pushed back, strokes follow their line, smears go far', () => {
    // 4 x 1: outline, fill (2 m), fill (3 m), stroke
    const cells = emptyCells(4, 1)
    cells.cls.set([0, 1, 1, 0])
    cells.depth.set([0, 2, 3, 0])
    const f = frame(4, 1, [KIND_OUTLINE, KIND_FILL, KIND_FILL, KIND_STROKE])
    const d = frameDepth(f, cells, { strokes: [{ x0: 3, y0: 0.5, x1: 4, y1: 0.5, d0: 5, d1: 7, cls: 1, part: 1 }] })
    expect(d[0]).toBeCloseTo(2 + LINE_PUSH)
    expect(d[1]).toBe(2)
    expect(d[2]).toBe(3)
    expect(d[3]).toBeCloseTo(6)
    const smear = frame(1, 1, [KIND_SMEAR])
    const c1 = emptyCells(1, 1)
    expect(frameDepth(smear, c1)[0]).toBeGreaterThan(5)
  })

  it('round-trips through the 16-bit image and mirrors', () => {
    const d = Float32Array.from([0, 4.25, 4.5, 3.9])
    const img = encodeDepth(d, 4)
    expect(depthValue(img, 0)).toBe(0)
    expect(depthValue(img, 1)).toBeLessThan(depthValue(img, 2))
    expect(depthValue(img, 3)).toBeLessThan(depthValue(img, 1))
    expect([...mirrorDepth(Float32Array.from([1, 2, 3, 4, 5, 6]), 3)]).toEqual([3, 2, 1, 6, 5, 4])
  })
})

describe('an item hidden where the body is in front', () => {
  it('keeps the item where it is nearer or the body is empty, and hides it behind the body (a shield on the far arm)', () => {
    const item = frame(3, 1, [KIND_FILL, KIND_FILL, KIND_FILL])
    const body = frame(3, 1, [0, KIND_FILL, KIND_OUTLINE])
    const kept = occludeByBody(item, Float32Array.from([5, 4, 6]), body, Float32Array.from([0, 5, 5 + LINE_PUSH]))
    expect(kept).toBe(2)
    expect([...item.kind]).toEqual([KIND_FILL, KIND_FILL, 0])
    expect([...item.normal.slice(8, 12)]).toEqual([0, 0, 0, 0])
  })
})

describe('composing worn layers over the sheet', () => {
  const px = (r: number, a = 255) => [r, r, r, a]
  it('the nearest item wins, the body stays where nothing is worn, normals follow', () => {
    const image = Uint8Array.from([...px(10), ...px(10), ...px(10)])
    const normal = Uint8Array.from([...px(1), ...px(1), ...px(1)])
    const depth = (values: number[]) => encodeDepth(Float32Array.from(values), 4)
    const helmet = { rgba: Uint8Array.from([...px(200), ...px(200), ...px(0, 0)]), normal: Uint8Array.from([...px(7), ...px(7), ...px(0, 0)]), depth: depth([4.5, 3.5, 0]) }
    const sword = { rgba: Uint8Array.from([...px(0, 0), ...px(100), ...px(0, 0)]), normal: null, depth: depth([0, 3.8, 0]) }
    const changed = composeGear(image, normal, [helmet, sword])
    expect(changed).toBe(2)
    expect(image[0]).toBe(200) // only the helmet
    expect(image[4]).toBe(200) // helmet nearer than the sword
    expect(image[8]).toBe(10) // body
    expect(normal[0]).toBe(7)
    expect(normal[8]).toBe(1)
    // The sword nearer: it wins, with a flat normal (it brought none).
    const image2 = Uint8Array.from([...px(10), ...px(10), ...px(10)])
    const normal2 = Uint8Array.from([...px(1), ...px(1), ...px(1)])
    composeGear(image2, normal2, [helmet, { ...sword, depth: depth([0, 3.2, 0]) }])
    expect(image2[4]).toBe(100)
    expect([...normal2.slice(4, 8)]).toEqual([128, 128, 255, 255])
  })
})

describe('recolors of baked items', () => {
  it('maps exact colors exactly and moves the rest of a ramp with them, leaving other colors alone', () => {
    // A steel ramp (grays) and a brown grip.
    const rgba = Uint8Array.from([200, 205, 215, 255, 130, 135, 150, 255, 70, 72, 85, 255, 120, 70, 30, 255, 0, 0, 0, 0])
    recolorBaked(rgba, [['#c8cdd7', '#f0c040']])
    expect([...rgba.slice(0, 3)]).toEqual([0xf0, 0xc0, 0x40])
    // The shadow tone became a darker gold (warm: red above blue), still darker than the base.
    expect(rgba[4]!).toBeGreaterThan(rgba[6]!)
    expect(rgba[4]! + rgba[5]!).toBeLessThan(0xf0 + 0xc0)
    // The brown grip stays.
    expect([...rgba.slice(12, 15)]).toEqual([120, 70, 30])
    expect(rgba[19]).toBe(0)
  })
})

describe('where gear sits, and what changes the character', () => {
  it('a sidecar counts toward the character without its gear', async () => {
    const { sidecarHashText } = await import('./gear')
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))
    expect(sidecarHashText('a/hero.glb', enc({}))).toBeNull()
    expect(sidecarHashText('a/hero.motion.json', enc({ libraries: ['x.glb'] }))).toBeNull()
    const a = sidecarHashText('a/hero.motion.json', enc({ libraries: ['x.glb'], gear: { head: { bone: 'Head' } } }))
    const b = sidecarHashText('a/hero.motion.json', enc({ libraries: ['x.glb'], gear: { head: { bone: 'Head', fits: { 'armor/h': { scale: 1.2 } } } } }))
    expect(a).toBe(b)
    expect(sidecarHashText('a/hero.motion.json', enc({ libraries: ['y.glb'], gear: {} }))).not.toBe(a)
  })

  it('a slot\'s mount keeps only the item\'s own fit, guesses from shows, and a fit is written with its place', async () => {
    const { gearWithFit, mountForItem } = await import('../gear/model')
    const gear = { head: { bone: 'Head', at: [0, 0.2, 0], fits: { 'armor/a': { scale: 1.3 }, 'armor/b': { rot: [0, 10, 0] } } }, ring: { bone: 'hand_l', show: false } }
    expect(mountForItem(gear, 'head', 'head', 'armor/a')).toEqual({ mount: { bone: ['Head'], at: [0, 0.2, 0], fits: { 'armor/a': { scale: 1.3 } } }, guessed: false })
    expect(mountForItem(gear, 'head', 'head', 'armor/c')?.mount.fits).toBeUndefined()
    expect(mountForItem(gear, 'ring', 'hand', 'x/y')).toBeNull()
    const guessed = mountForItem(gear, 'main-hand', 'main-hand', 'weapons/sword')!
    expect(guessed.guessed).toBe(true)
    expect(guessed.mount.bone).toEqual(['hand_r'])
    const written = gearWithFit(gear, 'main-hand', 'weapons/sword', guessed.mount, { at: [0, 0.01, 0] }) as Record<string, Record<string, unknown>>
    expect(written['main-hand']).toEqual({ bone: 'hand_r', rot: [90, 0, 0], fits: { 'weapons/sword': { at: [0, 0.01, 0] } } })
    expect(written.head).toEqual(gear.head)
    const reset = gearWithFit(written, 'main-hand', 'weapons/sword', guessed.mount, {}) as Record<string, Record<string, unknown>>
    expect(reset['main-hand']!.fits).toBeUndefined()
  })
})

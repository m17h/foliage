import { describe, expect, it } from 'vitest'
import { RigComposer } from '../rig/compose'
import { evaluate, restPose } from '../rig/evaluate'
import { parseRig, readRig, serializeRig, type RigDoc, type RigSource } from '../rig/format'
import { art, opaqueCount, rows } from '../rig/testing'
import { readGear, writeGear } from './format'
import { colorSwaps, loadLook, lookFrame, recolorImage, type GearLook } from './look'
import { gearSlotOf, guessMount, hideImages, mountFor, wearGear } from './wear'
import type { PixelImage } from '../rig/image'

const PAL = { b: '#3b8f86', s: '#f4c9a0', h: '#7a4a2a', i: '#c8d0e0', g: '#e0c040', k: '#202020' }

// A tiny side-view character: torso, head with hair, a front arm that swings.
const IMAGES: Record<string, PixelImage> = {
  torso: art(['bbbb', 'bbbb', 'bbbb', 'bbbb'], PAL),
  head: art(['ssss', 'ssss', 'ssss'], PAL),
  hair: art(['hhhh'], PAL),
  arm: art(['s', 's', 's', 's'], PAL),
  leg: art(['b', 'b', 'b'], PAL),
}

function rig(raw: Record<string, unknown>): RigDoc {
  const parsed = readRig(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

const HERO = rig({
  size: [16, 16],
  origin: [8, 16],
  parts: [
    { name: 'torso', image: 'torso', pivot: [2, 4], at: [0, -3], order: 1 },
    { name: 'head', parent: 'torso', image: 'head', pivot: [2, 3], at: [0, -4], order: 2 },
    { name: 'hair', parent: 'head', image: 'hair', pivot: [2, 1], at: [0, -2], order: 3 },
    { name: 'armFront', parent: 'torso', image: 'arm', pivot: [0.5, 0], at: [1, -4], order: 4 },
    { name: 'legFront', parent: 'torso', image: 'leg', pivot: [0.5, 0], at: [1, 0], order: 0 },
    { name: 'legBack', parent: 'torso', image: 'leg', pivot: [0.5, 0], at: [-1, 0], order: 0 },
  ],
  animations: {
    swing: { fps: 4, frames: 3, ease: 'linear', tracks: { armFront: { rot: [[0, 0], [2, -90]], order: [[0, 4], [1, 0, 'step']] } } },
  },
  gear: {
    head: { on: 'head', hides: ['hair'] },
    hand: { on: 'armFront', at: [0.5, 4], fits: { 'weapons/gold-sword': { y: -1 } } },
    feet: { on: ['legFront', 'legBack'] },
    ring: { show: false },
  },
})

const lookup = (source: RigSource) => IMAGES[typeof source === 'string' ? source : 'image' in source ? source.image : ''] ?? null

function look(key: string, image: PixelImage, pivot: [number, number] = [image.width / 2, image.height / 2], names: Record<string, number> = {}): GearLook {
  return { key, path: key, frames: [{ image, pivot }], names: new Map(Object.entries(names)) }
}

const HELMET = look('helmet', art(['iiii', 'i..i', 'i..i'], PAL)) // same size as the head: lies over it
const SWORD = look('sword', art(['i', 'i', 'i', 'k'], PAL), [0.5, 3.5]) // grip at the bottom
const BOOT = look('boot', art(['.', '.', 'k'], PAL))

function composeWith(dressedRig: RigDoc, images: Map<string, PixelImage>, hidden: string[], animation?: string, frame = 0) {
  const all = (source: RigSource) => images.get(typeof source === 'string' ? source : '') ?? lookup(source)
  const composer = new RigComposer(all)
  const pose = animation ? evaluate(dressedRig, dressedRig.animations[animation]!, frame) : restPose(dressedRig)
  return composer.compose(dressedRig, pose, { normals: false, overrides: { images: hideImages(dressedRig, hidden, lookup) } })
}

describe('gear format', () => {
  it('reads and writes a character\'s slots, dropping what is wrong', () => {
    const warnings: string[] = []
    const gear = readGear({ head: { on: 'head', hides: 'hair', views: { up: { behind: true }, sideways: {} } }, 'bad slot!': {}, hand: { on: ['armFront'], at: [1, 'x'], fits: { 'a/b': { x: 2, views: { down: { y: -1 } } } } } }, (w) => warnings.push(w))!
    expect(gear.head).toEqual({ on: ['head'], hides: ['hair'], views: { up: { behind: true } } })
    expect(gear.hand!.at).toBeUndefined()
    expect(gear.hand!.fits).toEqual({ 'a/b': { x: 2, views: { down: { y: -1 } } } })
    expect(gear['bad slot!']).toBeUndefined()
    expect(warnings.join('\n')).toMatch(/sideways.*not a facing/)
    expect(warnings.join('\n')).toMatch(/hand\.at/)
    expect(writeGear(gear)).toEqual({ head: { on: 'head', hides: ['hair'], views: { up: { behind: true } } }, hand: { on: 'armFront', fits: { 'a/b': { x: 2, views: { down: { y: -1 } } } } } })
  })

  it('survives a rig file round trip', () => {
    const text = serializeRig(HERO)
    const back = parseRig(text)
    expect(back.ok).toBe(true)
    if (back.ok) expect(back.rig.gear).toEqual(HERO.gear)
    expect(text).toContain('"gear"')
  })
})

describe('where a slot goes', () => {
  it('uses the character\'s own place, else guesses from the hint', () => {
    expect(mountFor(HERO, 'head')?.guessed).toBe(false)
    expect(mountFor(HERO, 'ring', 'ring')).toBeNull() // shown nowhere on this character
    const bare = { ...HERO, gear: undefined }
    expect(mountFor(bare, 'helmet', 'head')).toEqual({ mount: { on: ['head'] }, guessed: true })
    expect(mountFor(bare, 'weapon', 'hand')?.mount.on).toEqual(['armFront'])
    expect(mountFor(bare, 'boots', 'feet')?.mount.on).toEqual(['legFront', 'legBack'])
    expect(mountFor(bare, 'cape', 'back')?.mount).toEqual({ on: ['torso'], behind: true })
    expect(mountFor(bare, 'ring', '')).toBeNull()
    expect(guessMount(bare, 'x', 'hair')).toEqual({ on: ['hair'] })
  })
})

describe('wearing gear', () => {
  it('draws a helmet over the head and hides the hair under it', () => {
    const plain = composeWith(HERO, new Map(), [])
    const dressed = wearGear(HERO, [{ slot: 'head', item: 'armor/helmet', look: HELMET }], lookup)
    expect(dressed.rig.parts.map((p) => p.name)).toContain('gear:head')
    expect(dressed.hidden).toEqual(['hair'])
    expect(HERO.parts).toHaveLength(6) // the character itself is untouched
    const frame = composeWith(dressed.rig, dressed.images, dressed.hidden)
    const before = rows(plain.color, PAL).join('\n')
    const after = rows(frame.color, PAL).join('\n')
    expect(before).toContain('hhhh')
    expect(after).not.toContain('hhhh')
    expect(after).toContain('iiii')
    expect(gearSlotOf('gear:head')).toBe('head')
  })

  it('keeps a sword in the hand through a swing, in front of the arm even when the arm goes behind the body', () => {
    const dressed = wearGear(HERO, [{ slot: 'hand', item: 'weapons/sword', look: SWORD }], lookup)
    const sword = dressed.rig.parts.find((p) => p.name === 'gear:hand')!
    expect(sword.parent).toBe('armFront')
    expect(sword.drawWith).toEqual({ part: 'armFront', behind: false })
    const start = composeWith(dressed.rig, dressed.images, [], 'swing', 0)
    const end = composeWith(dressed.rig, dressed.images, [], 'swing', 2)
    const hand0 = start.parts['armFront']!
    const sword0 = start.parts['gear:hand']!
    const sword2 = end.parts['gear:hand']!
    // The grip sits at the hand (the arm's end) and turns with the arm.
    expect(Math.hypot(sword0.pivot[0] - hand0.pivot[0], sword0.pivot[1] - (hand0.pivot[1] + 4))).toBeLessThan(1)
    expect(Math.round(sword2.angle)).toBe(Math.round(end.parts['armFront']!.angle))
    expect(Math.round(sword2.angle)).not.toBe(Math.round(sword0.angle))
    // Frame 1 onward the arm is drawn behind the torso: the sword goes with it, not on top of the body.
    const owner = end.owner
    const idx = dressed.rig.parts.findIndex((p) => p.name === 'gear:hand') + 1
    expect([...owner].filter((o) => o === idx).length).toBeGreaterThan(0)
  })

  it('moves an item by its fit on this character', () => {
    const plain = wearGear(HERO, [{ slot: 'hand', item: 'weapons/sword', look: SWORD }], lookup)
    const nudged = wearGear(HERO, [{ slot: 'hand', item: 'weapons/gold-sword', look: SWORD }], lookup)
    const a = plain.rig.parts.find((p) => p.name === 'gear:hand')!
    const b = nudged.rig.parts.find((p) => p.name === 'gear:hand')!
    expect(b.at[1]).toBe(a.at[1] - 1)
  })

  it('puts paired gear on every part it rides on', () => {
    const dressed = wearGear(HERO, [{ slot: 'feet', item: 'armor/boots', look: BOOT }], lookup)
    expect(dressed.rig.parts.filter((p) => p.parent === 'legFront' || p.parent === 'legBack').map((p) => p.name)).toEqual(['gear:feet:legFront', 'gear:feet:legBack'])
    const frame = composeWith(dressed.rig, dressed.images, [])
    expect(rows(frame.color, PAL).join('').split('k').length - 1).toBe(2)
  })

  it('says why something does not show', () => {
    const dressed = wearGear(HERO, [{ slot: 'ring', item: 'items/ring', look: SWORD }, { slot: 'tail', item: 'x/y', look: SWORD, hint: 'tail' }, { slot: 'head', item: 'a/b', look: null }], lookup)
    expect(dressed.report.ring!.problem).toMatch(/not shown/)
    expect(dressed.report.tail!.problem).toMatch(/no place/)
    expect(dressed.report.head!.problem).toMatch(/no look/)
    expect(dressed.hidden).toEqual(['hair']) // a helmet with no picture still hides the hair
  })

  it('uses a drawing per facing and mirrors with the character', () => {
    const topDown = rig({
      size: [16, 16], origin: [8, 16],
      views: { down: {}, up: {}, right: {}, left: { mirror: 'right' } },
      parts: [{ name: 'torso', image: 'torso', pivot: [2, 4], at: [0, -3] }, { name: 'head', parent: 'torso', image: 'head', pivot: [2, 3], at: [0, -4], order: 2 }],
    })
    const helmet: GearLook = { key: 'h', path: 'h', frames: [{ image: IMAGES.head!, pivot: [2, 3] }, { image: IMAGES.hair!, pivot: [2, 1] }], names: new Map([['down', 0], ['up', 1]]) }
    const dressed = wearGear(topDown, [{ slot: 'head', item: 'a/h', look: helmet, hint: 'head' }], lookup)
    const part = dressed.rig.parts.find((p) => p.name === 'gear:head')!
    expect(Object.keys(part.views ?? {}).sort()).toEqual(['down', 'right', 'up']) // left is mirrored from right
    expect(part.views!.down!.image).not.toEqual(part.views!.up!.image)
    expect(dressed.report.head!.missing).toEqual(['right']) // no drawing for the side: said, the first one used
    expect(lookFrame(helmet, 'head', 'up')).toEqual({ index: 1, exact: true })
  })
})

describe('looks', () => {
  it('recolors exact colors and reads wornColors leniently', () => {
    const swaps = colorSwaps([{ from: '#C8D0E0', to: '#e0c040' }, { from: 'red', to: '#000000' }, ['#202020', '#fff']])
    expect(swaps).toEqual([['#c8d0e0', '#e0c040'], ['#202020', '#ffffff']])
    const gold = recolorImage(SWORD.frames[0]!.image, swaps)
    expect(rows(gold, { ...PAL, w: '#ffffff' })).toEqual(['g', 'g', 'g', 'w'])
    expect(opaqueCount(gold)).toBe(4)
  })

  it('loads a picture or a sheet with drawings named by facing', async () => {
    const sheet = { format: 'foliage.sprite', version: 1, image: 'boot.png', pivot: [0.5, 0], frames: { type: 'grid', frameWidth: 1, frameHeight: 3 }, animations: { down: { frames: [0] }, up: { frames: [1] } } }
    const io = {
      readText: async (p: string) => (p === 'art/boot.sprite.json' ? JSON.stringify(sheet) : Promise.reject(new Error('no'))),
      readImage: async (p: string) => (p === 'art/boot.png' ? art(['ik', 'ik', 'kk'], PAL) : Promise.reject(new Error('no'))),
    }
    const l = await loadLook('art/boot.sprite.json', io, [['#c8d0e0', '#e0c040']])
    expect(l.frames).toHaveLength(2)
    expect(l.frames[0]!.pivot).toEqual([0.5, 3])
    expect(rows(l.frames[0]!.image, PAL)).toEqual(['g', 'g', 'k'])
    expect(lookFrame(l, 'legFront', 'up').index).toBe(1)
    const png = await loadLook('art/boot.png', io)
    expect(png.frames[0]!.pivot).toEqual([1, 1.5])
  })
})

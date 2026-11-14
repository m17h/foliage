/** Facing directions at the sprite level: plain directional sheets and layered characters behave the same. */
import { afterEach, describe, expect, it } from 'vitest'
import { art } from '@shared/rig/testing'
import type { PixelImage } from '@shared/rig/image'
import { directionFromVector } from './render/sprites'
import type { SpriteAssetIO } from './render/sprites'
import { createTestGame, type TestGame } from './testing'

const PAL = { c: '#3e7a3a', s: '#f4c9a0', h: '#7a4a32', p: '#3d3756' }

// A plain sheet: 8 frames of 4 x 4, walk drawn for down, up and right; left mirrors right.
const sheet = JSON.stringify({
  image: 'walker.png',
  pixelsPerUnit: 16,
  filter: 'pixel',
  frames: { type: 'grid', frameWidth: 4, frameHeight: 4 },
  directions: ['down', 'up', 'right'],
  mirror: { left: 'right' },
  animations: {
    'walk@down': { frames: [0, 1], fps: 4 },
    'walk@up': { frames: [2, 3], fps: 4 },
    'walk@right': { frames: [4, 5], fps: 4, speed: 32 },
    idle: { frames: [6], fps: 1 },
  },
})

// A layered character with 4 directions: head and body change per direction, left is mirrored.
const rig = JSON.stringify({
  size: [12, 12],
  views: { down: {}, up: {}, right: {}, left: { mirror: 'right' } },
  parts: [
    { name: 'body', image: 'body.png', pivot: [2, 4], at: [0, -2], views: { right: { image: 'body-side.png', pivot: [1, 4] } } },
    { name: 'head', parent: 'body', image: 'face.png', pivot: [2, 3], at: [0, -4], views: { up: { image: 'hair.png' }, right: { image: 'face-side.png', pivot: [1.5, 3] } } },
    { name: 'legFront', image: 'leg.png', pivot: [0.5, 0], at: [-1, -2] },
    { name: 'legBack', image: 'leg.png', pivot: [0.5, 0], at: [1, -2] },
  ],
  animations: {
    walk: { fps: 4, frames: 2, ease: 'step', speed: 8, poses: [{ f: 0, parts: { legFront: { y: 0 } } }, { f: 1, parts: { legFront: { y: -1 } } }] },
    'walk@up': { fps: 4, frames: 2, ease: 'step', poses: [{ f: 0, parts: { legBack: { y: 0 } } }, { f: 1, parts: { legBack: { y: -1 } } }] },
  },
})

const pixels: Record<string, PixelImage> = {
  'assets/body.png': art(['cccc', 'cccc', 'cccc', 'cccc'], PAL),
  'assets/body-side.png': art(['cc', 'cc', 'cc', 'cc'], PAL),
  'assets/face.png': art(['hhhh', 'shhs', 'ssss'], PAL),
  'assets/face-side.png': art(['hhh', 'hss', 'hss'], PAL),
  'assets/hair.png': art(['hhhh', 'hhhh', 'hhhh'], PAL),
  'assets/leg.png': art(['p', 'p'], PAL),
}

const io: SpriteAssetIO = {
  async fetchText(url) {
    const path = url.replace(/\?reload=\d+$/, '')
    if (path === 'assets/walker.sprite.json') return sheet
    if (path === 'assets/hero.rig.json') return rig
    throw new Error('file not found')
  },
  async loadImage(url) {
    if (url.startsWith('assets/walker.png')) return { width: 32, height: 4 }
    throw new Error('file not found')
  },
  async loadPixels(url) {
    const image = pixels[url.replace(/\?reload=\d+$/, '')]
    if (!image) throw new Error('file not found')
    return image
  },
}

const entity = (id: string, sprite: Record<string, unknown>) => ({
  id, name: id, parent: null, enabled: true,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  components: { sprite },
})
const scene = {
  format: 'agentic.scene', version: 1, name: 'Directions', mode: '2d',
  entities: [
    entity('walker', { image: 'assets/walker.sprite.json', animation: 'walk', direction: 'up' }),
    entity('hero', { image: 'assets/hero.rig.json', animation: 'walk', direction: 'down' }),
  ],
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})
const settle = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
}
type Inner = { view: { animator: { clip: { name: string } | null; time: number }; frameIndex: number } }
const inner = (sprite: unknown) => (sprite as Inner).view

describe('facing directions', () => {
  it('picks the clip of the facing direction, mirrors, keeps time, and turns from movement vectors', async () => {
    t = await createTestGame(scene, [], { spriteIO: io })
    const walker = t.world.getEntity('walker')!.sprite!
    await settle(() => walker.ready)
    expect(walker.directions).toEqual(['down', 'up', 'right', 'left'])
    expect(walker.direction).toBe('up')
    expect(walker.animation).toBe('walk')
    expect(walker.animations).toEqual(['walk', 'idle'])
    expect(inner(walker).animator.clip!.name).toBe('walk@up')
    t.step(20) // a third of a second into the cycle
    const time = walker.time
    walker.direction = 'right'
    expect(inner(walker).animator.clip!.name).toBe('walk@right')
    expect(walker.time).toBe(time)
    // Left is right drawn flipped; flipX composes with it.
    walker.direction = 'left'
    expect(inner(walker).animator.clip!.name).toBe('walk@right')
    expect(walker.flipX).toBe(false)
    expect(() => (walker.direction = 'north')).toThrow(/no direction "north"/)
    // An animation with no direction clips plays as is.
    walker.play('idle')
    expect(inner(walker).animator.clip!.name).toBe('idle')

    // Movement vectors: x right, y up.
    expect(walker.face(0, -1)).toBe('down')
    expect(walker.face(1, 0)).toBe('right')
    expect(walker.face(1, 0.9)).toBe('right') // just past the 45 degree boundary: hysteresis keeps it
    expect(walker.face(1, 2)).toBe('up')
    expect(walker.face(0, 0)).toBe('up')
    expect(directionFromVector(1, 1, ['down-left', 'up-left', 'up-right', 'down-right'], null)).toBe('up-right')
    expect(directionFromVector(-1, -0.2, ['down', 'down-left', 'left', 'up-left', 'up', 'up-right', 'right', 'down-right'], null)).toBe('left')

    // The layered character produces the same kind of clips.
    const hero = t.world.getEntity('hero')!.sprite!
    await settle(() => hero.ready)
    expect(hero.directions).toEqual(expect.arrayContaining(['down', 'up', 'right', 'left']))
    expect(inner(hero).animator.clip!.name).toBe('walk@down')
    hero.direction = 'up'
    expect(inner(hero).animator.clip!.name).toBe('walk@up')
    hero.face(-1, 0)
    expect(hero.direction).toBe('left')
    expect(['walk@left', 'walk@right']).toContain(inner(hero).animator.clip!.name)
    // A clone keeps the facing.
    expect(t.world.getEntity('hero')!.clone().sprite!.direction).toBe('left')
    expect(t.errors).toEqual([])
    expect(t.warnings).toEqual([])
  })

  it('speedOf: the stride of the facing (or its mirror source) in units per second, for sheets and layered characters', async () => {
    t = await createTestGame(scene, [], { spriteIO: io })
    const entity = t.world.getEntity('walker')!
    const walker = entity.sprite!
    await settle(() => walker.ready)
    walker.direction = 'right'
    expect(walker.speedOf('walk')).toBe(2) // 32 art px/s at 16 px per unit
    walker.direction = 'left' // mirrors right
    expect(walker.speedOf()).toBe(2) // the animation playing
    walker.direction = 'up'
    expect(walker.speedOf('walk')).toBe(0) // no stride for this facing
    walker.direction = 'right'
    walker.speed = 1.5
    entity.scale.set(2, 2, 1)
    expect(walker.speedOf('walk')).toBe(6)
    expect(walker.speedOf('idle')).toBe(0)
    const hero = t.world.getEntity('hero')!.sprite!
    await settle(() => hero.ready)
    expect(hero.speedOf('walk')).toBeGreaterThan(0)
    expect(hero.rig!.speed('walk')).toBe(hero.speedOf('walk'))
    expect(t.errors).toEqual([])
  })
})

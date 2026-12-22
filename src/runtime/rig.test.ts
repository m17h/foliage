/** Layered characters in the game runtime: composed sheets, events, part swaps and attachment points. */
import { afterEach, describe, expect, it } from 'vitest'
import { decodePng } from '@shared/pixel/png'
import type { SpriteAssetIO } from './render/sprites'
import { createTestGame, type TestGame } from './testing'

const texts = import.meta.glob('../test-projects/lantern-platformer/assets/characters/*.rig.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const images = import.meta.glob('../test-projects/lantern-platformer/assets/characters/**/*.png', { query: '?inline', import: 'default', eager: true }) as Record<string, string>
const local = (key: string) => key.replace('../test-projects/lantern-platformer/', '')
const strip = (url: string) => url.replace(/\?reload=\d+$/, '')

const bytes = (dataUrl: string) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0))

const io: SpriteAssetIO = {
  async fetchText(url) {
    const text = Object.entries(texts).find(([key]) => local(key) === strip(url))?.[1]
    if (text === undefined) throw new Error('file not found')
    return text
  },
  async loadImage() {
    throw new Error('not used')
  },
  async loadPixels(url) {
    const data = Object.entries(images).find(([key]) => local(key) === strip(url))?.[1]
    if (data === undefined) throw new Error('file not found')
    return decodePng(bytes(data))
  },
}

const scene = {
  format: 'foliage.scene',
  version: 1,
  name: 'Rig test',
  mode: '2d',
  entities: [
    {
      id: 'hero',
      name: 'Hero',
      parent: null,
      enabled: true,
      transform: { position: [2, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      components: { sprite: { image: 'assets/characters/hero.rig.json', animation: 'run', equip: { item: 'lantern' } } },
    },
    {
      id: 'warden',
      name: 'Warden',
      parent: null,
      enabled: true,
      transform: { position: [-2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      components: { sprite: { image: 'assets/characters/warden.rig.json', animation: 'idle' } },
    },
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

describe('layered characters at runtime', () => {
  it('compose into a sheet the sprite API plays, with events, swaps and attachment points', async () => {
    t = await createTestGame(scene, [], { spriteIO: io })
    const hero = t.world.getEntity('hero')!
    const sprite = hero.sprite!
    await settle(() => sprite.ready)
    expect(sprite.ready).toBe(true)
    expect(t.warnings).toEqual([])
    expect(sprite.animations).toEqual(expect.arrayContaining(['idle', 'run', 'jump', 'fall', 'attack', 'hurt']))
    expect(sprite.animation).toBe('run')
    // 24 x 24 frames at 16 px per unit, feet on the entity's position.
    expect(sprite.width).toBe(1.5)
    expect(sprite.height).toBe(1.5)

    const rig = sprite.rig!
    expect(rig.parts).toContain('armFront')
    expect(rig.variants('item')).toEqual(['lantern', 'sword'])
    expect(rig.equipped('item')).toBe('lantern')

    // Footsteps at frames 2 and 6 of the 8-frame run (14 fps).
    const heard: string[] = []
    const stop = rig.on('footstep', (event, animation) => heard.push(`${event}@${animation}`))
    t.step(60) // one second: about 14 frames
    expect(heard.length).toBeGreaterThanOrEqual(3)
    expect(heard[0]).toBe('footstep@run')
    stop()
    const before = heard.length
    t.step(30)
    expect(heard.length).toBe(before)

    // The hand is in front of and below the shoulder, inside the sprite, in world space.
    const hand = rig.point('armFront.hand')!
    expect(hand.x).toBeGreaterThan(1.8)
    expect(hand.x).toBeLessThan(2.6)
    expect(hand.y).toBeGreaterThan(1.2)
    expect(hand.y).toBeLessThan(1.9)
    // Mirrored with flipX.
    sprite.flipX = true
    expect(rig.point('armFront.hand')!.x).toBeLessThan(2.2)
    expect(rig.point('nope')).toBeNull()
    expect(rig.point('armFront.nope')).toBeNull()
    expect(typeof rig.angle('armFront')).toBe('number')

    // Swapping the held item recomposes in the background; the character stays visible meanwhile.
    rig.equip('item', 'sword')
    expect(sprite.ready).toBe(true)
    expect(hero.sprite!.object.visible).toBe(true)
    await settle(() => (hero.sprite as unknown as { view: { sheet: { rig?: { spec: { variants?: Record<string, string> } } } | null } }).view.sheet?.rig?.spec.variants?.item === 'sword')
    expect(rig.equipped('item')).toBe('sword')
    expect(() => rig.equip('item', 'axe')).toThrow(/no variant "axe"/)
    expect(() => rig.equip('tail', 'x')).toThrow(/no part "tail"/)
    // A clone keeps the equipment.
    const copy = hero.clone()
    expect(copy.sprite!.rig!.equipped('item')).toBe('sword')

    // The second character uses the hero's animations with its own proportions.
    const warden = t.world.getEntity('warden')!.sprite!
    await settle(() => warden.ready)
    expect(warden.animations).toEqual(expect.arrayContaining(['idle', 'run', 'attack']))
    expect(warden.width).toBe(2)
    expect(t.errors).toEqual([])
  })
})

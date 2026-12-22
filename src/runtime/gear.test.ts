/**
 * Gear on characters in the game (docs/design/2026-12-10-gear.md): what the player equips through
 * game data's inventories shows on their layered character at once, comes off when taken off, follows
 * a row's look and colors, the character's own slots, saves, and game code's `rig.wear` for anyone else.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { decodePng } from '@shared/pixel/png'
import { TABLE_PRESETS, INVENTORY_PRESETS } from '@shared/game-data/presets'
import { serializeDataTable, serializeInventory, type DataTable } from '@shared/game-data/format'
import { art } from '@shared/rig/testing'
import type { PixelImage } from '@shared/rig/image'
import type { SpriteAssetIO } from './render/sprites'
import { createTestGame, type TestGame } from './testing'

const texts = import.meta.glob('../test-projects/lantern-platformer/assets/characters/*.rig.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const images = import.meta.glob('../test-projects/lantern-platformer/assets/characters/**/*.png', { query: '?inline', import: 'default', eager: true }) as Record<string, string>
const local = (key: string) => key.replace('../test-projects/lantern-platformer/', '')
const strip = (url: string) => url.replace(/\?reload=\d+$/, '')
const bytes = (dataUrl: string) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0))

const PAL = { i: '#c8d0e0', k: '#202020' }
const LOOKS: Record<string, PixelImage> = {
  'art/gear/helmet.png': art(['.iiiii.', 'iiiiiii', 'ik...ki'], PAL),
  'art/gear/sword.png': art(['i', 'i', 'i', 'i', 'k'], PAL),
}

function io(extra: Record<string, string> = {}): SpriteAssetIO {
  return {
    async fetchText(url) {
      const p = strip(url)
      if (extra[p] !== undefined) return extra[p]!
      const text = Object.entries(texts).find(([key]) => local(key) === p)?.[1]
      if (text === undefined) throw new Error('file not found')
      return text
    },
    async loadImage() {
      throw new Error('not used')
    },
    async loadPixels(url) {
      const p = strip(url)
      if (LOOKS[p]) return LOOKS[p]!
      const data = Object.entries(images).find(([key]) => local(key) === p)?.[1]
      if (data === undefined) throw new Error('file not found')
      return decodePng(bytes(data))
    },
  }
}

const scene = {
  format: 'foliage.scene',
  name: 'Gear test',
  mode: '2d',
  gravity: [0, 0, 0],
  entities: [
    { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625 } } },
    { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { sprite: { image: 'assets/characters/hero.rig.json', animation: 'idle' }, behaviors: { TopDownCharacter: {} } } },
    { id: 'guard', name: 'Guard', transform: { position: [3, 0, 0] }, components: { sprite: { image: 'assets/characters/hero.rig.json', animation: 'idle' } } },
  ],
}

function files(): Record<string, string> {
  const tables: Record<string, DataTable> = {}
  for (const id of ['weapons', 'armor']) tables[id] = TABLE_PRESETS.find((p) => p.id === id)!.make(tables)
  tables.armor = { ...tables.armor!, rows: tables.armor!.rows.map((r) => (r.id === 'leather-cap' ? { ...r, worn: 'art/gear/helmet.png' } : r)) }
  tables.weapons = {
    ...tables.weapons!,
    fields: [...tables.weapons!.fields, { key: 'wornColors', label: 'Worn colors', type: 'list', fields: [{ key: 'from', type: 'color' }, { key: 'to', type: 'color' }] }],
    rows: [...tables.weapons!.rows.map((r) => ({ ...r, worn: 'art/gear/sword.png' })), { id: 'gold-sword', name: 'Gold sword', worn: 'art/gear/sword.png', wornColors: [{ from: '#c8d0e0', to: '#e0c040' }] }],
  }
  const eq = INVENTORY_PRESETS.find((p) => p.id === 'equipment')!.make(tables)
  return {
    'data/weapons.data.json': serializeDataTable(tables.weapons!),
    'data/armor.data.json': serializeDataTable(tables.armor!),
    'data/equipment.inventory.json': serializeInventory({ ...eq, spaces: 6 }),
  }
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const settle = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
}

type ViewSheet = { view: { rigOverrides: { gear?: Record<string, { item: string; look: string; colors?: [string, string][]; hint?: string }> }; sheet: { rig?: { loaded: { rig: { parts: { name: string }[] } }; composed: { clips: Record<string, unknown> } } } | null } }
const viewOf = (sprite: unknown) => (sprite as ViewSheet).view
const gearParts = (sprite: unknown) => (viewOf(sprite).sheet?.rig?.loaded.rig.parts ?? []).map((p) => p.name).filter((n) => n.startsWith('gear:'))

describe('gear on characters in the game', () => {
  it('shows what the player equips, in every animation, and takes it off again', async () => {
    t = await createTestGame(scene, [], { spriteIO: io(), data: files() })
    const hero = t.world.getEntity('player')!
    await settle(() => hero.sprite!.ready)
    const gear = t.game.inventories.get('equipment')
    expect(gear.add('armor/leather-cap')).toBe(1)
    expect(gear.equip('armor/leather-cap')).toBe(true)
    expect(viewOf(hero.sprite).rigOverrides.gear).toEqual({ head: { item: 'armor/leather-cap', look: 'art/gear/helmet.png', hint: 'head' } })
    await settle(() => gearParts(hero.sprite).includes('gear:head'))
    expect(gearParts(hero.sprite)).toEqual(['gear:head'])
    expect(hero.sprite!.rig!.worn).toEqual({ head: 'armor/leather-cap' })
    // Every animation of the character is composed with it (the parts list is the dressed character's).
    expect(Object.keys(viewOf(hero.sprite).sheet!.rig!.composed.clips)).toEqual(expect.arrayContaining(['idle', 'run', 'attack']))
    // A sword goes in the hand (the hero's "item" mount), recolored for the gold one.
    gear.add('weapons/gold-sword')
    gear.equip('weapons/gold-sword')
    expect(viewOf(hero.sprite).rigOverrides.gear!['main-hand']).toEqual({ item: 'weapons/gold-sword', look: 'art/gear/sword.png', colors: [['#c8d0e0', '#e0c040']], hint: 'main-hand' })
    await settle(() => gearParts(hero.sprite).includes('gear:main-hand'))
    const hand = hero.sprite!.rig!.point('gear:main-hand')
    expect(hand).not.toBeNull()
    // Taken off: gone from the character.
    expect(gear.unequip('head')).toBe(true)
    expect(viewOf(hero.sprite).rigOverrides.gear!.head).toBeUndefined()
    await settle(() => !gearParts(hero.sprite).includes('gear:head'))
    expect(gearParts(hero.sprite)).toEqual(['gear:main-hand'])
    expect(t.errors).toEqual([])
  })

  it('follows a row\'s look changing while playing, and dresses an NPC through game code', async () => {
    t = await createTestGame(scene, [], { spriteIO: io(), data: files() })
    const hero = t.world.getEntity('player')!
    const guard = t.world.getEntity('guard')!
    await settle(() => hero.sprite!.ready && guard.sprite!.ready)
    const gear = t.game.inventories.get('equipment')
    gear.add('weapons/iron-sword')
    gear.equip('weapons/iron-sword')
    t.game.data.set('weapons', 'iron-sword', 'wornColors', [{ from: '#202020', to: '#803020' }])
    expect(viewOf(hero.sprite).rigOverrides.gear!['main-hand']!.colors).toEqual([['#202020', '#803020']])
    // Anyone else wears things through `rig.wear` (no inventory needed).
    guard.sprite!.rig!.wear('head', 'armor/leather-cap')
    expect(guard.sprite!.rig!.worn).toEqual({ head: 'armor/leather-cap' })
    await settle(() => gearParts(guard.sprite).includes('gear:head'))
    expect(() => guard.sprite!.rig!.wear('head', 'armor/nope')).toThrow(/no item "armor\/nope"/)
    guard.sprite!.rig!.wear('head', null)
    expect(guard.sprite!.rig!.worn).toEqual({})
    // The guard is nobody's inventory owner: the player's things never show on it.
    expect(viewOf(guard.sprite).rigOverrides.gear ?? {}).toEqual({})
  })

  it('keeps it through a save: Continue dresses the character again', async () => {
    const saving = { ...scene, entities: scene.entities.map((e) => (e.id === 'cam' ? { ...e, components: { ...e.components, behaviors: { GameRules: { goal: 'none', save: 'on' } } } } : e)) }
    t = await createTestGame(saving, [], { spriteIO: io(), data: files() })
    t.step(2)
    const gear = t.game.inventories.get('equipment')
    gear.add('armor/leather-cap')
    gear.equip('armor/leather-cap')
    t.step(1)
    expect(t.game.save.write()).toBe(true)
    const text = t.saved.text
    t.dispose()
    t = await createTestGame(saving, [], { spriteIO: io(), data: files(), save: text })
    await new Promise((r) => setTimeout(r, 0))
    t.step(3)
    const hero = t.world.getEntity('player')!
    expect(t.game.inventories.get('equipment').slots.head?.item).toBe('armor/leather-cap')
    expect(viewOf(hero.sprite).rigOverrides.gear?.head?.item).toBe('armor/leather-cap')
  })

  it('shows only slots that show: a slot with no "shows" never draws', async () => {
    const f = files()
    const eq = JSON.parse(f['data/equipment.inventory.json']!)
    eq.slots = eq.slots.map((s: { id: string }) => (s.id === 'head' ? { ...s, shows: undefined } : s))
    f['data/equipment.inventory.json'] = JSON.stringify(eq)
    t = await createTestGame(scene, [], { spriteIO: io(), data: f })
    const hero = t.world.getEntity('player')!
    const gear = t.game.inventories.get('equipment')
    gear.add('armor/leather-cap')
    gear.equip('armor/leather-cap')
    expect(viewOf(hero.sprite).rigOverrides.gear ?? {}).toEqual({})
  })
})

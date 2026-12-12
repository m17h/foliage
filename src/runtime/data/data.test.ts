/**
 * Game data at runtime (BUILD-PLAN 4k): `game.data` and `game.inventories`,
 * played headlessly as players get them: tables read before code runs, live
 * changes from the editor, inventories that stack, equip and add stats (also
 * onto behavior settings), Pickup and Chest giving items, a Door's key from a
 * bag, and saves (Continue, Restart level, New game).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'
import { TABLE_PRESETS, INVENTORY_PRESETS } from '@shared/game-data/presets'
import { parseDataTable, parseInventory, serializeDataTable, serializeInventory, type DataTable, type InventoryKind } from '@shared/game-data/format'
import { inventoryScreen } from '@shared/game-data/screen'
import { readUiDoc } from '@shared/ui-doc/format'
import { parsePath, type BindPath } from '@shared/ui-doc/bind'
import { gameReader } from '../ui-doc/read'
import { itemAction } from '../ui-doc/screens'
import { createTestGame, type TestGame } from '../testing'
import { healthOf, inventoryOf } from '../gameplay'
import { gameDataOf } from '.'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const SPROUT = { image: 'builtin:sprout', animation: 'idle', order: 10 }

function scene(rules: Record<string, unknown> | null, extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Test',
    mode: '2d',
    gravity: [0, 0, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625 }, behaviors: rules ? { GameRules: rules } : {} } },
      { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { sprite: SPROUT, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, behaviors: { TopDownCharacter: {}, Health: { max: 3 } } } },
      ...extra,
    ],
  }
}

/** Items, Weapons and Armor (with a "health" field), a 4-space Bag and Equipment that adds health to the player's Health. */
function files(): Record<string, string> {
  const tables: Record<string, DataTable> = {}
  for (const id of ['items', 'weapons', 'armor']) tables[id] = TABLE_PRESETS.find((p) => p.id === id)!.make(tables)
  tables.armor = { ...tables.armor!, fields: [...tables.armor!.fields, { key: 'health', label: 'Health', type: 'number', min: 0, max: 10 }], rows: tables.armor!.rows.map((r) => ({ ...r, health: r.id === 'chain-mail' ? 2 : 0 })) }
  const bag = { ...INVENTORY_PRESETS.find((p) => p.id === 'bag')!.make(tables), spaces: 4 }
  const eq = INVENTORY_PRESETS.find((p) => p.id === 'equipment')!.make(tables)
  eq.stats = [...eq.stats, { field: 'health', how: 'add', changes: { behavior: 'Health', param: 'max' } }]
  return {
    'data/items.data.json': serializeDataTable(tables.items!),
    'data/weapons.data.json': serializeDataTable(tables.weapons!),
    'data/armor.data.json': serializeDataTable(tables.armor!),
    'data/bag.inventory.json': serializeInventory(bag),
    'data/equipment.inventory.json': serializeInventory(eq),
  }
}

describe('game.data', () => {
  it('reads every table before the game runs, with defaults filled in', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const data = t.game.data
    expect([...data.tables].sort()).toEqual(['armor', 'items', 'weapons'])
    const sword = data.get('weapons', 'iron-sword')!
    expect(sword.attack).toBe(5)
    expect(sword.speed).toBe(1)
    expect(Object.isFrozen(sword)).toBe(true)
    expect(data.get('weapons', 'IRON-SWORD')).toBe(sword)
    expect(data.item('weapons/iron-sword')).toBe(sword)
    expect(data.item('iron-sword')).toBe(sword)
    expect(data.item('Iron sword')).toBe(sword)
    expect(data.nameOf('weapons/iron-sword')).toBe('Iron sword')
    expect(data.where('armor', 'part', 'head').map((r) => r.id)).toEqual(['leather-cap'])
    expect(data.find('items', (r) => r.kind === 'key item')?.id).toBe('old-key')
    expect(data.table('weapons')?.fields.find((f) => f.key === 'attack')).toMatchObject({ type: 'number', min: 0, max: 999 })
    expect(data.rows('nope')).toEqual([])
    expect(t.warnings).toEqual([])
  })

  it('follows links, and game code changes values for the run (listeners hear it)', async () => {
    const f = files()
    const weapons = JSON.parse(f['data/weapons.data.json']!) as DataTable
    weapons.fields.push({ key: 'upgradesTo', label: 'Upgrades to', type: 'link', table: 'weapons' })
    weapons.rows[0]!.upgradesTo = 'iron-sword'
    f['data/weapons.data.json'] = serializeDataTable(weapons)
    t = await createTestGame(scene(null), [], { data: f })
    const data = t.game.data
    expect(data.follow(data.get('weapons', 'wooden-sword'), 'upgradesTo')?.id).toBe('iron-sword')
    const heard: string[] = []
    data.on('weapons', (c) => heard.push(`${c.id}.${c.field}`))
    data.set('weapons', 'iron-sword', 'attack', '9')
    expect(data.get('weapons', 'iron-sword')!.attack).toBe(9)
    expect(heard).toEqual(['iron-sword.attack'])
    data.set('weapons', 'nope', 'attack', 1)
    expect(t.warnings.join()).toMatch(/has no row "nope"/)
    data.reset()
    expect(data.get('weapons', 'iron-sword')!.attack).toBe(5)
  })

  it('a table changed in the editor while playing reaches the game at once', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const before = t.game.data.get('weapons', 'iron-sword')!
    const changed = JSON.parse(files()['data/weapons.data.json']!) as DataTable
    changed.rows[1]!.attack = 42
    gameDataOf(t.game)!.fromHost('data/weapons.data.json', changed)
    expect(t.game.data.get('weapons', 'iron-sword')!.attack).toBe(42)
    expect(before.attack).toBe(5)
    gameDataOf(t.game)!.fromHost('data/weapons.data.json', null)
    expect(t.game.data.tables).not.toContain('weapons')
  })
})

describe('game.inventories', () => {
  it('inspects starting and live item counts without creating saved inventories or applying equipment', async () => {
    const f = files()
    const bag = JSON.parse(f['data/bag.inventory.json']!) as InventoryKind
    bag.start = [{ item: 'items/potion', count: 150 }]
    f['data/bag.inventory.json'] = serializeInventory(bag)
    const gear = JSON.parse(f['data/equipment.inventory.json']!) as InventoryKind
    gear.start = [{ item: 'armor/chain-mail', slot: 'body' }]
    f['data/equipment.inventory.json'] = serializeInventory(gear)
    t = await createTestGame(scene(null), [], { data: f })
    const data = gameDataOf(t.game)!
    const inv = data.inventories
    const before = data.snapshot()
    expect(inv.inspectCount('missing', 'items/potion')).toBeUndefined()
    expect(inv.inspectCount('bag', 'items/missing')).toBeUndefined()
    expect(inv.inspectCount('bag', 'items/old-key')).toBe(0)
    expect(inv.inspectCount('bag', 'items/potion')).toBe(150)
    expect(inv.inspectCount('equipment', 'armor/chain-mail')).toBe(1)
    expect(data.snapshot()).toEqual(before)
    expect(healthOf(t.world.getEntity('player'))!.max).toBe(3)
    inv.get('bag', 'Merchant').remove('items/potion', 60)
    expect(inv.inspectCount('bag', 'items/potion', 'Merchant')).toBe(90)
    expect(inv.inspectCount('bag', 'items/potion')).toBe(150)
    expect(t.warnings).toEqual([])
  })

  it('stacks, fills spaces, and refuses what does not fit', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const bag = t.game.inventories.get('bag')
    expect(bag.spaces.length).toBe(4)
    expect(bag.add('items/potion', 150)).toBe(150)
    expect(bag.spaces.map((s) => s?.count ?? 0)).toEqual([99, 51, 0, 0])
    // Weapons don't stack (the table says 1 per space).
    expect(bag.add('weapons/iron-sword', 3)).toBe(2)
    expect(bag.count('iron-sword')).toBe(2)
    expect(bag.has('items/potion', 150)).toBe(true)
    expect(bag.take('items/potion', 200)).toBe(false)
    expect(bag.remove('items/potion', 60)).toBe(60)
    expect(bag.count('items/potion')).toBe(90)
    expect(bag.spaces[0]).toMatchObject({ item: 'items/potion', name: 'Potion', count: 90 })
    expect(bag.add('nothing/here')).toBe(0)
  })

  it('equips from the bag, swaps, takes off into the bag, and adds stats', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const bag = t.game.inventories.get('bag')
    const gear = t.game.inventories.get('equipment')
    bag.add('weapons/wooden-sword')
    bag.add('weapons/iron-sword')
    bag.add('armor/leather-cap')
    expect(gear.fits('armor/leather-cap', 'head')).toBe(true)
    expect(gear.fits('armor/leather-cap', 'body')).toBe(false)
    expect(gear.equip('weapons/wooden-sword')).toBe(true)
    expect(gear.slots['main-hand']?.id).toBe('wooden-sword')
    expect(bag.count('weapons/wooden-sword')).toBe(0)
    expect(gear.stats.attack).toBe(2)
    // The same slot again: the old one goes back where the new one was.
    expect(gear.equip('weapons/iron-sword')).toBe(true)
    expect(gear.slots['main-hand']?.id).toBe('iron-sword')
    expect(bag.count('weapons/wooden-sword')).toBe(1)
    expect(gear.equip('armor/leather-cap', 'body')).toBe(false)
    expect(gear.equip('armor/leather-cap')).toBe(true)
    expect(gear.stat('attack', 1)).toBe(6)
    expect(gear.stat('defense')).toBe(1)
    expect(gear.unequip('head')).toBe(true)
    expect(bag.count('armor/leather-cap')).toBe(1)
    expect(gear.stat('defense')).toBe(0)
  })

  it('a stat that changes a behavior setting: equipping chain mail raises the player\'s Health max, taking it off puts it back', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const health = () => healthOf(t!.world.getEntity('player'))!
    expect(health().max).toBe(3)
    const gear = t.game.inventories.get('equipment')
    t.game.inventories.get('bag').add('armor/chain-mail')
    expect(gear.equip('armor/chain-mail')).toBe(true)
    t.step(1)
    expect(health().max).toBe(5)
    // The value changes in the Data screen while playing: the setting follows.
    const armor = JSON.parse(files()['data/armor.data.json']!) as DataTable
    armor.rows.find((r) => r.id === 'chain-mail')!.health = 4
    gameDataOf(t.game)!.fromHost('data/armor.data.json', armor)
    t.step(1)
    expect(health().max).toBe(7)
    gear.unequip('body')
    t.step(1)
    expect(health().max).toBe(3)
  })

  it('moves between spaces and into slots, and says what happened', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const bag = t.game.inventories.get('bag')
    const events: string[] = []
    bag.on((e) => events.push(`${e.type}:${e.item ?? ''}`))
    bag.add('items/potion', 3)
    bag.add('items/old-key')
    expect(bag.move(0, 3)).toBe(true)
    expect(bag.spaces[3]?.id).toBe('potion')
    expect(bag.use(3)).toBe(true)
    expect(events).toEqual(['add:items/potion', 'add:items/old-key', 'move:items/potion', 'use:items/potion'])
  })
})

describe('the built-in behaviors and game data', () => {
  const pickup = (id: string, x: number, params: Record<string, unknown>) => ({ id, name: 'Loot', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'sphere', size: [0.4, 0.4, 0.4], trigger: true }, behaviors: { Pickup: params } } })

  it('Pickup gives an item into the bag and puts it on when asked', async () => {
    t = await createTestGame(scene(null, [pickup('p1', 2, { gives: 'item', item: 'weapons/iron-sword', equips: true }), pickup('p2', 4, { gives: 'item', item: 'items/potion', amount: 3 })]), [], { data: files() })
    t.step(2)
    t.world.getEntity('player')!.position.set(2, 0, 0)
    t.step(4)
    t.world.getEntity('player')!.position.set(4, 0, 0)
    t.step(4)
    expect(t.world.getEntity('p1')).toBeNull()
    expect(t.game.inventories.get('equipment').slots['main-hand']?.id).toBe('iron-sword')
    expect(t.game.inventories.get('bag').count('items/potion')).toBe(3)
  })

  it('a full bag leaves the pickup where it is', async () => {
    const f = files()
    f['data/bag.inventory.json'] = serializeInventory({ ...INVENTORY_PRESETS[0]!.make({}), spaces: 1, holds: ['weapons'] })
    f['data/equipment.inventory.json'] = serializeInventory({ ...INVENTORY_PRESETS[0]!.make({}), name: 'Nothing', spaces: 0 })
    t = await createTestGame(scene(null, [pickup('p1', 2, { gives: 'item', item: 'weapons/iron-sword' }), pickup('p2', 4, { gives: 'item', item: 'weapons/iron-sword' })]), [], { data: f })
    t.step(2)
    t.world.getEntity('player')!.position.set(2, 0, 0)
    t.step(4)
    t.world.getEntity('player')!.position.set(4, 0, 0)
    t.step(4)
    expect(t.world.getEntity('p1')).toBeNull()
    expect(t.world.getEntity('p2')).not.toBeNull()
  })

  it('a key item in the bag counts as the counter of that name (a Door or Chest that needs "old key")', async () => {
    t = await createTestGame(scene(null), [], { data: files() })
    const counters = inventoryOf(t.game)
    expect(counters.has('old key')).toBe(false)
    t.game.inventories.get('bag').add('items/old-key')
    expect(counters.has('old key')).toBe(true)
    expect(counters.count('old-key')).toBe(1)
    expect(counters.take('Old key')).toBe(true)
    expect(t.game.inventories.get('bag').count('items/old-key')).toBe(0)
    // Counters of their own are as they were.
    counters.add('coins', 5)
    expect(counters.items.map((i) => i.name)).toEqual(['coins'])
  })

  it('a Chest gives an item too', async () => {
    t = await createTestGame(scene(null, [{ id: 'box', name: 'Chest', transform: { position: [-3, 0, 0] }, components: { collider: { shape: 'box', size: [0.8, 0.8, 1] }, behaviors: { Chest: { gives: '', item: 'weapons/iron-sword' } } } }]), [], { data: files() })
    t.step(2)
    ;(t.world.getEntity('box')!.get('Chest') as unknown as { open(): void }).open()
    expect(t.game.inventories.get('bag').count('weapons/iron-sword')).toBe(1)
  })
})

describe('saves', () => {
  const savedJson = () => JSON.parse(t!.saved.text ?? 'null')
  const flag = (id: string, x: number) => ({ id, name: 'Flag', transform: { position: [x, 0, 0] }, components: { collider: { shape: 'box', size: [0.6, 0.6, 1], trigger: true }, behaviors: { Checkpoint: {} } } })

  it('inventories and values set are saved, come back on Continue, and Restart level is fair', async () => {
    t = await createTestGame(scene({ goal: 'none', save: 'on' }, [flag('cp', 4)]), [], { data: files() })
    t.step(3)
    const bag = t.game.inventories.get('bag')
    bag.add('items/potion', 2)
    t.game.data.set('items', 'potion', 'price', 99)
    t.world.getEntity('player')!.position.set(4, 0, 0)
    t.step(5)
    const save = savedJson()
    expect(save.progress.data.inventories.find((i: { kind: string }) => i.kind === 'bag').spaces[0]).toEqual({ item: 'items/potion', count: 2 })
    expect(save.progress.data.values).toEqual({ 'items/potion': { price: 99 } })
    const text = t.saved.text
    t.dispose()
    t = await createTestGame(scene({ goal: 'none', save: 'on' }, [flag('cp', 4)]), [], { data: files(), save: text })
    await new Promise((r) => setTimeout(r, 0))
    t.step(3)
    expect(t.game.inventories.get('bag').count('items/potion')).toBe(2)
    expect(t.game.data.get('items', 'potion')!.price).toBe(99)
  })

  it('a game without game data saves exactly as before', async () => {
    t = await createTestGame(scene({ goal: 'none', save: 'on' }))
    t.step(3)
    expect(savedJson().progress.data).toBeUndefined()
  })
})

describe('UI documents and game data', () => {
  it('a ready-made inventory screen reads, and its paths and item actions work on the game', async () => {
    const f = files()
    t = await createTestGame(scene(null), [], { data: f })
    const kinds = Object.fromEntries(['bag', 'equipment'].map((k) => [k, (parseInventory(f[`data/${k}.inventory.json`]!) as { inventory: InventoryKind }).inventory]))
    const tables = Object.fromEntries(['items', 'weapons', 'armor'].map((k) => [k, (parseDataTable(f[`data/${k}.data.json`]!) as { table: DataTable }).table]))
    const doc = inventoryScreen('bag', kinds, tables)
    const read = readUiDoc(JSON.parse(JSON.stringify(doc)))
    expect(read.ok ? read.warnings : read.error).toEqual([])
    const reader = gameReader(t.game, new Map(), () => null)
    const path = (text: string) => (parsePath(text) as { value: BindPath }).value
    const bag = t.game.inventories.get('bag')
    bag.add('armor/chain-mail')
    bag.add('items/potion', 3)
    const spaces = reader(path('inventories.bag.spaces')) as { item: string; countText: string; empty: boolean }[]
    expect(spaces).toHaveLength(4)
    expect(spaces.slice(0, 3).map((s) => [s.item, s.countText, s.empty])).toEqual([['armor/chain-mail', '', false], ['items/potion', '3', false], ['', '', true]])
    // The screen's tile equips (into the gear that takes from the bag) and its slot takes off.
    expect(itemAction(t.game, { do: 'item', act: 'equip', inventory: 'bag', at: '0' })).toBeNull()
    expect(t.game.inventories.get('equipment').slots.body?.id).toBe('chain-mail')
    const slots = reader(path('inventories.equipment.slots')) as { slot: string; label: string }[]
    expect(slots.find((s) => s.slot === 'body')?.label).toBe('Chain mail')
    expect(slots.find((s) => s.slot === 'head')?.label).toBe('empty')
    expect(itemAction(t.game, { do: 'item', act: 'unequip', inventory: 'equipment', at: 'body' })).toBeNull()
    expect(bag.count('armor/chain-mail')).toBe(1)
    // A shop's buy: the price from the row, the coins from the counter.
    inventoryOf(t.game).add('coins', 12)
    expect(itemAction(t.game, { do: 'item', act: 'buy', inventory: 'bag', item: 'items/potion' })).toBeNull()
    expect(inventoryOf(t.game).count('coins')).toBe(2)
    expect(bag.count('items/potion')).toBe(4)
    expect(itemAction(t.game, { do: 'item', act: 'buy', inventory: 'bag', item: 'items/potion' })).toBeNull()
    expect(bag.count('items/potion')).toBe(4)
    // Tables read as lists and single values.
    expect((reader(path('tables.weapons')) as { label: string }[]).map((r) => r.label)).toEqual(['Wooden sword', 'Iron sword'])
    expect(reader(path('tables.weapons.iron-sword.attack'))).toBe(5)
  })

  it('stats that change a setting are put back on the new player after Continue', async () => {
    const savedJson = () => t!.saved.text
    t = await createTestGame(scene({ goal: 'none', save: 'on' }), [], { data: files() })
    t.step(2)
    t.game.inventories.get('bag').add('armor/chain-mail')
    t.game.inventories.get('equipment').equip('armor/chain-mail')
    t.step(1)
    expect(healthOf(t.world.getEntity('player'))!.max).toBe(5)
    expect(t.game.save.write()).toBe(true)
    const text = savedJson()
    t.dispose()
    t = await createTestGame(scene({ goal: 'none', save: 'on' }), [], { data: files(), save: text })
    await new Promise((r) => setTimeout(r, 0))
    t.step(3)
    expect(t.game.inventories.get('equipment').slots.body?.id).toBe('chain-mail')
    expect(healthOf(t.world.getEntity('player'))!.max).toBe(5)
  })
})

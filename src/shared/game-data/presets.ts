/**
 * Starting points for tables and inventories: offered on the Data screen,
 * never required, and changed in every way once made (they are ordinary
 * files). Each fits many kinds of games; none assumes an RPG.
 */
import {
  DATA_FORMAT,
  DATA_VERSION,
  INVENTORY_FORMAT,
  INVENTORY_VERSION,
  type DataField,
  type DataIcon,
  type DataRow,
  type DataTable,
  type InventoryKind,
  type InventorySlot,
  type StatRule,
} from './format'

export interface TablePreset {
  id: string
  name: string
  icon: DataIcon
  /** One plain line: what it is for. */
  blurb: string
  /** `tables`: the project's tables, so links point at tables that are there. */
  make(tables?: Readonly<Record<string, DataTable>>): DataTable
}

export interface InventoryPreset {
  id: string
  name: string
  icon: DataIcon
  blurb: string
  /** `tables`: the project's tables (id → table), so slots and what it holds fit what is there. */
  make(tables: Readonly<Record<string, DataTable>>): InventoryKind
}

const name: DataField = { key: 'name', label: 'Name', type: 'text' }
const picture: DataField = { key: 'picture', label: 'Picture', type: 'asset', kind: 'image' }
const description: DataField = { key: 'description', label: 'Description', type: 'text', long: true }
const price: DataField = { key: 'price', label: 'Price', type: 'number', min: 0, max: 999999, whole: true }
/** How it looks on a character (gear: docs/design/2026-12-10-gear.md); empty uses its picture. */
const worn: DataField = { key: 'worn', label: 'Worn look', type: 'asset', kind: 'image', description: 'How it looks on a character: a picture, or a sprite sheet with a drawing per facing. Empty: its picture.' }
const stat = (key: string, label: string, max = 999, extra: Partial<Extract<DataField, { type: 'number' }>> = {}): DataField => ({ key, label, type: 'number', min: 0, max, whole: true, ...extra })

const table = (n: string, icon: DataIcon, fields: DataField[], rows: DataRow[], extra: Partial<DataTable> = {}): DataTable => ({
  format: DATA_FORMAT,
  version: DATA_VERSION,
  name: n,
  icon,
  ...extra,
  fields,
  rows,
})

export const TABLE_PRESETS: readonly TablePreset[] = [
  {
    id: 'items',
    name: 'Items',
    icon: 'potion',
    blurb: 'Things to pick up, carry and use',
    make: () =>
      table('Items', 'potion', [name, picture, description, { key: 'kind', label: 'Kind', type: 'choice', options: ['usable', 'key item', 'material'] }, stat('heals', 'Heals'), price], [
        { id: 'potion', name: 'Potion', picture: '', description: 'Heals a little.', kind: 'usable', heals: 2, price: 10 },
        { id: 'old-key', name: 'Old key', picture: '', description: 'Opens an old door.', kind: 'key item', heals: 0, price: 0 },
      ], { stack: 99 }),
  },
  {
    id: 'weapons',
    name: 'Weapons',
    icon: 'sword',
    blurb: 'What can be held to fight with',
    make: () =>
      table('Weapons', 'sword', [name, picture, worn, description, { key: 'kind', label: 'Kind', type: 'choice', options: ['sword', 'axe', 'bow', 'staff'] }, stat('attack', 'Attack'), { key: 'speed', label: 'Speed', type: 'number', min: 0.1, max: 5, step: 0.1, default: 1, unit: '×' }, price], [
        { id: 'wooden-sword', name: 'Wooden sword', picture: '', description: 'Better than nothing.', kind: 'sword', attack: 2, speed: 1, price: 15 },
        { id: 'iron-sword', name: 'Iron sword', picture: '', description: 'Sharp and sturdy.', kind: 'sword', attack: 5, speed: 1, price: 60 },
      ], { stack: 1 }),
  },
  {
    id: 'armor',
    name: 'Armor',
    icon: 'shield',
    blurb: 'What can be worn, by where it goes',
    make: () =>
      table('Armor', 'shield', [name, picture, worn, description, { key: 'part', label: 'Worn on', type: 'choice', options: ['head', 'body', 'hands', 'feet', 'shield'] }, stat('defense', 'Defense'), price], [
        { id: 'leather-cap', name: 'Leather cap', picture: '', description: '', part: 'head', defense: 1, price: 20 },
        { id: 'chain-mail', name: 'Chain mail', picture: '', description: '', part: 'body', defense: 4, price: 120 },
      ], { stack: 1, one: 'armor piece' }),
  },
  {
    id: 'enemies',
    name: 'Enemies',
    icon: 'skull',
    blurb: 'Who the player faces and what they drop',
    make: (tables = {}) =>
      table('Enemies', 'skull', [
        name,
        picture,
        stat('health', 'Health', 99999, { min: 1, default: 3 }),
        stat('attack', 'Attack'),
        stat('defense', 'Defense'),
        { key: 'speed', label: 'Speed', type: 'number', min: 0, max: 50, step: 0.1, default: 2, unit: 'm/s' },
        stat('points', 'Points', 999999),
        { key: 'drops', label: 'Drops', type: 'list', fields: [tables.items ? { key: 'item', label: 'Item', type: 'link', table: 'items' } : { key: 'item', label: 'Item', type: 'text' }, { key: 'chance', label: 'Chance', type: 'number', min: 0, max: 100, whole: true, unit: '%', default: 50 }] },
      ], [{ id: 'slime', name: 'Slime', picture: '', health: 3, attack: 1, defense: 0, speed: 1.5, points: 10, drops: [] }]),
  },
  {
    id: 'skills',
    name: 'Skills',
    icon: 'sparkles',
    blurb: 'Moves, spells or powers and what they cost',
    make: () =>
      table('Skills', 'sparkles', [name, picture, description, stat('cost', 'Cost'), stat('power', 'Power'), { key: 'cooldown', label: 'Cooldown', type: 'number', min: 0, max: 600, step: 0.1, unit: 's' }, { key: 'target', label: 'Target', type: 'choice', options: ['self', 'one', 'all', 'area'] }], [
        { id: 'fireball', name: 'Fireball', picture: '', description: 'A ball of fire.', cost: 3, power: 6, cooldown: 1.5, target: 'one' },
      ]),
  },
  {
    id: 'characters',
    name: 'Characters',
    icon: 'user',
    blurb: 'Who can be played or met, with their stats',
    make: () =>
      table('Characters', 'user', [name, picture, description, stat('health', 'Health', 99999, { min: 1, default: 5 }), stat('attack', 'Attack'), stat('defense', 'Defense'), { key: 'speed', label: 'Speed', type: 'number', min: 0, max: 50, step: 0.1, default: 4, unit: 'm/s' }], [
        { id: 'hero', name: 'Hero', picture: '', description: '', health: 5, attack: 1, defense: 0, speed: 4 },
      ]),
  },
  {
    id: 'levels',
    name: 'Levels',
    icon: 'map',
    blurb: 'Stages in order, with their scene and rules',
    make: () =>
      table('Levels', 'map', [name, { key: 'scene', label: 'Scene', type: 'asset', kind: 'scene' }, picture, { key: 'timeLimit', label: 'Time limit', type: 'number', min: 0, max: 3600, whole: true, unit: 's' }, { key: 'music', label: 'Music', type: 'asset', kind: 'sound' }, { key: 'unlocked', label: 'Open from the start', type: 'yesno' }, { key: 'next', label: 'Next level', type: 'link', table: 'levels' }], [
        { id: 'level-1', name: 'Level 1', scene: '', picture: '', timeLimit: 0, music: '', unlocked: true, next: '' },
      ]),
  },
  {
    id: 'dialogue',
    name: 'Dialogue',
    icon: 'message',
    blurb: 'Lines people say, with choices that lead on',
    make: () =>
      table('Dialogue', 'message', [{ key: 'speaker', label: 'Speaker', type: 'text' }, { key: 'portrait', label: 'Portrait', type: 'asset', kind: 'image' }, { key: 'line', label: 'Line', type: 'text', long: true }, { key: 'next', label: 'Then', type: 'link', table: 'dialogue' }, { key: 'choices', label: 'Choices', type: 'list', fields: [{ key: 'text', label: 'Says', type: 'text' }, { key: 'goTo', label: 'Goes to', type: 'link', table: 'dialogue' }] }], [
        { id: 'hello', speaker: 'Guide', portrait: '', line: 'Hello there!', next: '', choices: [] },
      ], { title: 'line', one: 'line' }),
  },
  {
    id: 'vehicles',
    name: 'Vehicles',
    icon: 'car',
    blurb: 'Cars, ships or mounts and how they drive',
    make: () =>
      table('Vehicles', 'car', [name, picture, { key: 'model', label: '3D model', type: 'asset', kind: 'model' }, { key: 'topSpeed', label: 'Top speed', type: 'number', min: 0, max: 500, whole: true, unit: 'km/h', default: 160 }, { key: 'acceleration', label: 'Acceleration', type: 'number', min: 0, max: 10, step: 0.1, default: 5 }, { key: 'handling', label: 'Handling', type: 'number', min: 0, max: 10, step: 0.1, default: 5 }, { key: 'color', label: 'Color', type: 'color', default: '#d94f3d' }, price], [
        { id: 'hatchback', name: 'Hatchback', picture: '', model: '', topSpeed: 150, acceleration: 4, handling: 6, color: '#3d7fd9', price: 0 },
        { id: 'roadster', name: 'Roadster', picture: '', model: '', topSpeed: 210, acceleration: 7, handling: 5, color: '#d94f3d', price: 5000 },
      ], { stack: 1 }),
  },
  {
    id: 'upgrades',
    name: 'Upgrades',
    icon: 'wrench',
    blurb: 'Parts or perks that improve something',
    make: () =>
      table('Upgrades', 'wrench', [name, picture, { key: 'part', label: 'Part', type: 'choice', options: ['engine', 'tires', 'brakes', 'body'] }, { key: 'topSpeed', label: 'Top speed', type: 'number', min: -100, max: 100, whole: true, unit: 'km/h' }, { key: 'handling', label: 'Handling', type: 'number', min: -5, max: 5, step: 0.1 }, price], [
        { id: 'sport-tires', name: 'Sport tires', picture: '', part: 'tires', topSpeed: 0, handling: 1.5, price: 800 },
        { id: 'turbo', name: 'Turbo', picture: '', part: 'engine', topSpeed: 25, handling: -0.5, price: 2500 },
      ], { stack: 1 }),
  },
  {
    id: 'cards',
    name: 'Cards',
    icon: 'cards',
    blurb: 'A card game’s cards: cost, power, rarity',
    make: () =>
      table('Cards', 'cards', [name, picture, description, stat('cost', 'Cost', 20), stat('power', 'Power'), stat('health', 'Health'), { key: 'rarity', label: 'Rarity', type: 'choice', options: ['common', 'rare', 'epic', 'legendary'] }], [
        { id: 'spark', name: 'Spark', picture: '', description: '', cost: 1, power: 2, health: 1, rarity: 'common' },
      ], { stack: 3 }),
  },
  {
    id: 'buildings',
    name: 'Buildings',
    icon: 'home',
    blurb: 'What can be built: cost, time, what it makes',
    make: () =>
      table('Buildings', 'home', [name, picture, { key: 'object', label: 'Object', type: 'asset', kind: 'object' }, stat('cost', 'Cost', 999999), { key: 'buildTime', label: 'Build time', type: 'number', min: 0, max: 3600, step: 0.5, unit: 's' }, { key: 'makes', label: 'Makes', type: 'text' }, { key: 'size', label: 'Size', type: 'choice', options: ['1×1', '2×2', '3×3'] }], [
        { id: 'farm', name: 'Farm', picture: '', object: '', cost: 50, buildTime: 10, makes: 'food', size: '2×2' },
      ]),
  },
]

export const BLANK_TABLE: TablePreset = {
  id: 'table',
  name: 'Table',
  icon: 'table',
  blurb: 'Your own fields from the start',
  make: () => table('Table', 'table', [name], []),
}

/** A slot that takes rows of `tableId` (where `field` is `value`, when the table has that field), or anything when the table isn't there. */
function slot(id: string, n: string, tables: Readonly<Record<string, DataTable>>, tableId: string, field?: string, value?: string): InventorySlot {
  const t = tables[tableId]
  if (!t) return { id, name: n, shows: id }
  const hasField = field && t.fields.some((f) => f.key === field && f.type === 'choice' && (!value || f.options.includes(value)))
  return { id, name: n, takes: { tables: [tableId], ...(hasField && value ? { field, is: [value] } : {}) }, shows: id }
}

const inventory = (n: string, icon: DataIcon, extra: Partial<InventoryKind>): InventoryKind => ({
  format: INVENTORY_FORMAT,
  version: INVENTORY_VERSION,
  name: n,
  icon,
  spaces: 0,
  holds: [],
  slots: [],
  stats: [],
  start: [],
  ...extra,
})

/** Stats added up from what is worn, for number fields the slots' tables have. */
function statsFor(tables: Readonly<Record<string, DataTable>>, ids: string[], keys: string[]): StatRule[] {
  return keys.filter((k) => ids.some((t) => tables[t]?.fields.some((f) => f.key === k && f.type === 'number'))).map((field) => ({ field, how: 'add' as const }))
}

export const INVENTORY_PRESETS: readonly InventoryPreset[] = [
  {
    id: 'bag',
    name: 'Bag',
    icon: 'backpack',
    blurb: 'Spaces for what the player carries',
    make: () => inventory('Bag', 'backpack', { spaces: 20 }),
  },
  {
    id: 'equipment',
    name: 'Equipment',
    icon: 'shirt',
    blurb: 'Slots for what is worn or held, adding to stats',
    make: (tables) =>
      inventory('Equipment', 'shirt', {
        slots: [
          slot('head', 'Head', tables, 'armor', 'part', 'head'),
          slot('body', 'Body', tables, 'armor', 'part', 'body'),
          slot('hands', 'Hands', tables, 'armor', 'part', 'hands'),
          slot('feet', 'Feet', tables, 'armor', 'part', 'feet'),
          slot('main-hand', 'Main hand', tables, 'weapons'),
          slot('off-hand', 'Off hand', tables, 'armor', 'part', 'shield'),
        ],
        stats: statsFor(tables, ['weapons', 'armor'], ['attack', 'defense']),
        ...(tables.bag || Object.keys(tables).length ? { bag: 'bag' } : {}),
      }),
  },
  {
    id: 'hotbar',
    name: 'Hotbar',
    icon: 'zap',
    blurb: 'A few quick spaces, picked with number keys',
    make: () => inventory('Hotbar', 'zap', { spaces: 8 }),
  },
  {
    id: 'garage',
    name: 'Garage',
    icon: 'car',
    blurb: 'Vehicles owned, and the one in use',
    make: (tables) => inventory('Garage', 'car', { spaces: 10, holds: tables.vehicles ? ['vehicles'] : [], slots: [slot('driving', 'Driving', tables, 'vehicles')] }),
  },
  {
    id: 'parts',
    name: 'Parts',
    icon: 'wrench',
    blurb: 'Upgrade slots that add to what they are fitted on',
    make: (tables) =>
      inventory('Parts', 'wrench', {
        slots: ['engine', 'tires', 'brakes', 'body'].map((p) => slot(p, p.charAt(0).toUpperCase() + p.slice(1), tables, 'upgrades', 'part', p)),
        stats: statsFor(tables, ['upgrades'], ['topSpeed', 'handling']),
      }),
  },
]

export const BLANK_INVENTORY: InventoryPreset = {
  id: 'inventory',
  name: 'Inventory',
  icon: 'box',
  blurb: 'Your own spaces and slots from the start',
  make: () => inventory('Inventory', 'box', { spaces: 12 }),
}

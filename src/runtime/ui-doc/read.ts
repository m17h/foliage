/**
 * What a UI document's paths read (bind.ts): the running game's state, or
 * made-up values for the editor's previews and Claude's pictures. Reading
 * never changes anything; `writeValue` is the one way a `set` or `toggle`
 * action (a slider, a switch) changes the game.
 */
import type { BindPath, BindReader } from '@shared/ui-doc/bind'
import { DEFAULT_CONTROLS } from '@shared/controls'
import type { Game } from '../api'
import { actionHint } from '../bindings'
import { findPlayer, healthOf, iconFor, inventoryOf, loopRules, stillInScene } from '../gameplay/kit'
import { gameDataOf, type DataRow, type GameDataImpl, type ItemStack } from '../data'

/** A row as UI documents see it: its fields, and `label`, `picture` and `item` ("table/id"). */
function rowView(data: GameDataImpl, table: string, row: DataRow): Record<string, unknown> {
  return { ...row, label: data.nameOf(row), picture: data.pictureOf(row), item: `${table}/${row.id}` }
}

/** A space or slot as UI documents see it (empty ones too, so a grid shows every space). */
function stackView(stack: ItemStack | null, index: number | string): Record<string, unknown> {
  if (!stack) return { index, empty: true, item: '', label: '', picture: '', count: 0, countText: '' }
  return { ...(stack.row ?? {}), index, empty: false, item: stack.item, id: stack.id, table: stack.table, label: stack.name, picture: stack.picture, count: stack.count, countText: stack.count > 1 ? String(stack.count) : '' }
}

/** `tables.*` and `inventories.*`: game data for UI documents. */
function readGameData(game: Game, p: BindPath): unknown {
  const data = gameDataOf(game)
  if (!data || !p.keys[0]) return undefined
  if (p.root === 'tables') {
    const [a, b] = p.keys as [string, string | undefined]
    if (b === undefined) return data.rowsOf(a).map((r) => rowView(data, a, r))
    const row = data.rowOf(a, b)
    return row ? dig(rowView(data, a, row), p.keys.slice(2)) : undefined
  }
  // inventories.<kind>.of.<owner>.<...>: someone else's (a car's parts, a chest, a shop); else the player's.
  const other = p.keys[1] === 'of' && p.keys[2] ? p.keys[2] : null
  const keys = other ? [p.keys[0]!, ...p.keys.slice(3)] : p.keys
  const [a, b, c] = keys as [string, string | undefined, string | undefined]
  const kind = data.kinds.get(a)
  if (!kind) return undefined
  const box = data.inventories.get(a, other ?? 'player')
  switch (b) {
    case 'spaces':
      return box.spaces.map((s, i) => stackView(s, i))
    case 'slots':
      return kind.slots.map((slot) => {
        const view = stackView(box.slots[slot.id] ?? null, slot.id)
        return { ...view, label: view.empty ? 'empty' : view.label, slot: slot.id, slotName: slot.name }
      })
    case 'slot':
      return c ? dig({ ...stackView(box.slots[c] ?? null, c), slotName: kind.slots.find((s) => s.id === c)?.name ?? c }, keys.slice(3)) : undefined
    case 'stats':
      return c ? (box.stats[c] ?? 0) : box.stats
    case 'used':
      return box.spaces.filter(Boolean).length
    case 'size':
      return box.spaces.length
    case 'count':
      return c ? box.count(keys.slice(2).join('/')) : box.items().reduce((n, s) => n + s.count, 0)
    default:
      return undefined
  }
}

/**
 * GameRules' side of its screens when they are UI documents: the actions of its cards (start,
 * continue, newGame, resume, restart, next, quit, help, settings, close) and what `rules.*` reads.
 */
export interface ScreenRules {
  /** Does a card action now; false when it means nothing here. */
  run(action: string): boolean
  /** `rules.<key>` (lives, time, timeLeft, goal, text, state, saved, checkpoint, next, title). */
  read(key: string): unknown
  /** The menu sound (moving between choices); empty: silent. */
  menuSound?: string
}

const NAMES = (name: string) => [name, name.replace(/_/g, ' ')]

function counterOf(game: Game, key: string): { name: string; count: number } {
  const inv = inventoryOf(game)
  for (const n of NAMES(key)) {
    const count = inv.count(n)
    if (count || inv.items.some((i) => i.name.toLowerCase() === n.toLowerCase())) return { name: n, count }
  }
  return { name: key.replace(/_/g, ' '), count: 0 }
}

function dig(value: unknown, keys: readonly string[]): unknown {
  let at = value
  for (const k of keys) {
    if (at === null || at === undefined || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[k]
  }
  return at
}

/** Reads the running game. `data`: game.screens.data; `rules`: GameRules' when it has screens of its own. */
export function gameReader(game: Game, data: Map<string, unknown>, rules: () => ScreenRules | null): BindReader {
  const totals = new Map<string, number>()
  return (p: BindPath): unknown => {
    const [a, b, c] = p.keys
    switch (p.root) {
      case 'inventory': {
        const inv = inventoryOf(game)
        if (a === 'items') return inv.items.map((i) => ({ name: i.name, count: i.count, icon: i.icon ?? iconFor(i.name) }))
        if (!a) return undefined
        const { name, count } = counterOf(game, a)
        if (b === 'icon') return inv.items.find((i) => i.name.toLowerCase() === name.toLowerCase())?.icon ?? iconFor(name)
        if (b === 'total') {
          const left = stillInScene(game, name)
          const k = name.toLowerCase()
          // Once the level said how many there are, the total stays (as the HUD's counters do).
          if (left !== null) totals.set(k, count + left)
          return left !== null ? count + left : (totals.get(k) ?? null)
        }
        return count
      }
      case 'player': {
        const player = findPlayer(game)
        if (a === 'name') return player?.name ?? ''
        const h = healthOf(player)
        if (a === 'health') return h?.amount ?? 0
        if (a === 'maxHealth') return h?.max ?? 0
        if (a === 'healthFraction') return h ? h.fraction : 0
        return undefined
      }
      case 'rules': {
        const r = rules()
        if (r) return a ? r.read(a) : undefined
        if (a === 'lives') return loopRules(game)?.livesLeft() ?? null
        return undefined
      }
      case 'settings': {
        const s = game.settings
        if (!s) return undefined
        if (a === 'volume') return b ? s.volume(b as never) : undefined
        if (a === 'fullscreen') return s.fullscreen
        return a ? dig(s.get(a), p.keys.slice(1)) : undefined
      }
      case 'save':
        return a ? dig(game.save?.get(a), p.keys.slice(1)) : undefined
      case 'sliders':
        return a ? game.sliders?.get(a) : undefined
      case 'data':
        return a ? dig(data.get(a), p.keys.slice(1)) : undefined
      case 'tables':
      case 'inventories':
        return readGameData(game, p)
      case 'scene':
        if (a === 'path') return game.scenePath
        if (a === 'name') return sceneName(game.scenePath)
        return undefined
      case 'game':
        if (a === 'paused') return game.paused
        if (a === 'device') return game.input?.device ?? 'keyboard'
        if (a === 'name') return game.projectName
        return undefined
      default:
        void c
        return undefined
    }
  }
}

/** "scenes/level-2.scene.json" → "Level 2". */
export function sceneName(path: string): string {
  const base = (path.split('/').pop() ?? '').replace(/\.scene\.json$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : ''
}

/** Made-up values (`doc.sample` first: {"inventory.gold": 12}); numbers look like a game in progress. */
export function sampleReader(sample: Readonly<Record<string, unknown>> = {}, projectName = 'My game'): BindReader {
  const known: Record<string, unknown> = {
    'inventory.items': [
      { name: 'coins', count: 3, icon: 'coin' },
      { name: 'keys', count: 1, icon: 'key' },
    ],
    'player.health': 3,
    'player.maxHealth': 5,
    'player.healthFraction': 0.6,
    'player.name': 'Hero',
    'rules.lives': 3,
    'rules.time': 65,
    'rules.timeLeft': 45,
    'rules.goal': 'Collect all 10 coins',
    'rules.text': 'Coins 10 / 10  ·  Time 1:05',
    'rules.state': 'playing',
    'rules.saved': false,
    'rules.checkpoint': false,
    'rules.next': false,
    'rules.title': projectName,
    'settings.fullscreen': false,
    'scene.name': 'Level 1',
    'scene.path': 'scenes/main.scene.json',
    'game.paused': true,
    'game.device': 'keyboard',
    'game.name': projectName,
  }
  return (p: BindPath): unknown => {
    if (Object.hasOwn(sample, p.text)) return sample[p.text]
    if (Object.hasOwn(known, p.text)) return known[p.text]
    const [a, b] = p.keys
    switch (p.root) {
      case 'inventory':
        // As the built-in HUD's preview: coins 3 of 10, anything else 1 (no total known).
        if (b === 'total') return (a ?? 'coins') === 'coins' ? 10 : undefined
        if (b === 'icon') return iconFor(a ?? 'coins')
        return (a ?? 'coins') === 'coins' ? 3 : 1
      case 'settings':
        return a === 'volume' ? 0.8 : undefined
      case 'sliders':
        return 0.5
      case 'player':
      case 'rules':
        return undefined
      case 'data':
      case 'save':
        return undefined
      default:
        return undefined
    }
  }
}

/**
 * Key names for `keys` nodes in previews and pictures (no game): the menus' keys, and an input
 * action's keyboard keys in the default controls ("move" → "WASD", "jump" → "Space").
 */
export function sampleKeys(name: string): string[] {
  if (name === 'pick') return ['Space', 'Enter']
  if (name === 'back' || name === 'pause') return ['Esc']
  if (name === 'choose') return ['↑ ↓']
  const action = DEFAULT_CONTROLS.actions.find((a) => a.id === name)
  if (action) return [actionHint(action, 'keyboard', { layout: 'xbox', platform: 'other' })]
  if (name === 'move') return ['↑ ↓']
  return [name.charAt(0).toUpperCase() + name.slice(1)]
}

/** Writes a value for a `set` or `toggle` action; false (with why) when the path can't be written. */
export function writeValue(game: Game, data: Map<string, unknown>, p: BindPath, value: unknown): string | null {
  const [a, b] = p.keys
  switch (p.root) {
    case 'settings': {
      if (a === 'volume' && b) {
        const n = Number(value)
        if (!Number.isFinite(n)) return `the volume needs a number from 0 to 1 (got ${JSON.stringify(value)})`
        game.settings.setVolume(b as never, Math.max(0, Math.min(1, n)))
        return null
      }
      if (a === 'fullscreen') {
        void game.settings.setFullscreen(!!value)
        return null
      }
      if (!a) return 'name the setting (settings.<key>)'
      game.settings.set(a, value)
      return null
    }
    case 'save':
      if (!a) return 'name the value (save.<key>)'
      game.save.set(a, value)
      return null
    case 'sliders': {
      if (!a) return 'name the slider (sliders.<id>)'
      game.sliders.set(a, value as never)
      return null
    }
    case 'data':
      if (!a) return 'name the value (data.<key>)'
      data.set(a, value)
      return null
    case 'inventory': {
      if (!a) return 'name the counter (inventory.<name>)'
      const n = Number(value)
      if (!Number.isFinite(n)) return `a counter needs a number (got ${JSON.stringify(value)})`
      inventoryOf(game).set(counterOf(game, a).name, Math.max(0, Math.round(n)))
      return null
    }
    default:
      return `${p.text} can't be changed`
  }
}

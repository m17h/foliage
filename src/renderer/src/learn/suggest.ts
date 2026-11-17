/**
 * What the AI panel suggests before anything is asked: requests that fit the
 * open project (2D platformer, 2D top-down, 3D with or without terrain), how
 * far along the scene is, and what is selected ("Give Knight an attack"; several
 * selected objects are named together).
 * Each suggestion only fills the chat box. Pure, so it is tested.
 */

export type GameKind = 'platformer' | 'top-down' | '3d'

export type SelectedKind = 'player' | 'enemy' | 'model' | 'sprite' | 'shape' | 'light' | 'terrain' | 'effect' | 'sound' | 'object'

export interface SuggestContext {
  kind: GameKind
  /** Nothing in the scene but cameras and lights. */
  empty: boolean
  hasPlayer: boolean
  hasTerrain: boolean
  /** The selected objects, if any (describeSelection); `attacks`: how they fight (attacksOf), so a fighter is not offered an attack. */
  selection: { name: string; kind: SelectedKind; attacks?: Attacks | null; many?: boolean } | null
}

interface EntityLike { id: string; name: string; components: Record<string, unknown> }

export type Attacks = 'melee' | 'ranged' | 'both' | 'none'

const PLAYERS = ['PlatformerCharacter', 'TopDownCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter']
const ENEMIES = ['Enemy', 'Patroller', 'Wanderer']
/** How each character behavior fights when its "Attacks" setting is left alone (runtime/builtin). */
const ATTACK_DEFAULTS: Record<string, Attacks> = { TopDownCharacter: 'melee', ThirdPersonCharacter: 'melee', PlatformerCharacter: 'none', FirstPersonCharacter: 'none', Enemy: 'melee' }

/** How a character or Enemy fights (its "Attacks" setting), or null when it has no such behavior. */
export function attacksOf(components: Record<string, unknown>): Attacks | null {
  const behaviors = (components.behaviors ?? {}) as Record<string, { attack?: unknown } | undefined>
  for (const [name, fallback] of Object.entries(ATTACK_DEFAULTS)) {
    const b = behaviors[name]
    if (!b) continue
    const a = b.attack
    return a === 'melee' || a === 'ranged' || a === 'both' || a === 'none' ? a : fallback
  }
  return null
}

/** What a selected object is, from its parts (behaviors first: they say what it does). */
export function selectedKind(components: Record<string, unknown>): SelectedKind {
  const behaviors = (components.behaviors ?? {}) as Record<string, unknown>
  if (PLAYERS.some((b) => behaviors[b])) return 'player'
  if (ENEMIES.some((b) => behaviors[b])) return 'enemy'
  if (components.terrain) return 'terrain'
  if (components.effect) return 'effect'
  if (components.sound) return 'sound'
  if (components.model) return 'model'
  if (components.sprite) return 'sprite'
  if (components.light) return 'light'
  if (components.mesh) return 'shape'
  return 'object'
}

/**
 * Whether the scene has a player: a built-in character behavior, or one the user coded
 * (a behavior named like a player, hero, character or controller), a "player" tag, or an
 * object named Player or Hero.
 */
export function hasPlayer(entities: readonly EntityLike[]): boolean {
  return entities.some((e) => {
    if (selectedKind(e.components) === 'player') return true
    const behaviors = Object.keys((e.components.behaviors ?? {}) as Record<string, unknown>)
    if (behaviors.some((b) => !ENEMIES.includes(b) && /player|hero|character|controller/i.test(b))) return true
    const tags = e.components.tags
    if (Array.isArray(tags) && tags.some((t) => typeof t === 'string' && t.toLowerCase() === 'player')) return true
    return /^(player|hero)\b/i.test(e.name) || /^(player|hero)\b/i.test(e.id)
  })
}

/** One name for the selected objects: "Knight", "Knight and Slime", "Knight, Slime and Oak", or "the 5 selected objects". */
export function selectionName(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length > 3) return `the ${names.length} selected objects`
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** What the suggestions say about the selection: all selected objects by name; their kind and attacks when they share them. */
export function describeSelection(selected: readonly EntityLike[]): SuggestContext['selection'] {
  if (!selected.length) return null
  const kinds = new Set(selected.map((e) => selectedKind(e.components)))
  const attacks = new Set(selected.map((e) => attacksOf(e.components)))
  return {
    name: selectionName(selected.map((e) => e.name)),
    kind: kinds.size === 1 ? [...kinds][0]! : 'object',
    attacks: attacks.size === 1 ? [...attacks][0]! : null,
    ...(selected.length > 1 ? { many: true } : {}),
  }
}

function forSelection(name: string, kind: SelectedKind, game: GameKind, attacks: Attacks | null, many = false): string[] {
  const its = many ? 'their' : 'its'
  switch (kind) {
    case 'player':
      // Already fights: something to fight, or the other kind of attack.
      if (attacks === 'melee') return [`Add an enemy for ${name} to fight`, `Give ${name} a bow too, on the secondary button`]
      if (attacks === 'ranged') return [`Add an enemy for ${name} to fight`, `Give ${name} a sword for close up too`]
      if (attacks === 'both') return [`Add an enemy for ${name} to fight`, `Make ${name}’s hits feel heavier`]
      return [`Give ${name} an attack: a sword swing on the attack key that hurts enemies`, `Make ${name} feel snappier to control`]
    case 'enemy':
      // The kit's Enemy already chases and has health; the older Patroller and Wanderer do not.
      if (attacks) return [`Make ${name} drop a coin when defeated`, attacks === 'ranged' ? `Make ${name} keep ${its} distance and shoot faster` : `Make ${name} shoot from a distance instead`]
      return [`Make ${name} chase the player when it gets close`, `Give ${name} health so it can be defeated`]
    case 'model':
      if (many) return game === '3d' ? [`Give ${name} idle, walk and run animations`] : [`Turn ${name} into pixel art in 8 directions`]
      return game === '3d' ? [`Give ${name} idle, walk and run animations`, `Make ${name} the playable character`] : [`Turn ${name} into pixel art in 8 directions and make it playable`]
    case 'sprite':
      return [`Animate ${name}`, `Give ${name} a soft glow and a shadow`]
    case 'shape':
      return [`Give ${name} a mossy stone material`, `Turn ${name} into something that looks finished`]
    case 'light':
      return [`Make ${name} flicker like a torch`]
    case 'terrain':
      return ['Add a river and a path through the terrain', 'Plant a forest on the hills']
    case 'effect':
      return [`Make ${name} bigger and warmer`]
    case 'sound':
      return [`Make ${name} quieter and only heard up close`]
    case 'object':
      return [`Explain what ${name} ${many ? 'do' : 'does'}`]
  }
}

const FIRST: Record<GameKind, string[]> = {
  platformer: ['Make a platformer character that runs and jumps', 'Build a first level with ground and a few platforms', 'Give the level a parallax background of hills and sky'],
  'top-down': ['Make a top-down character that walks in 8 directions', 'Build a small village: a few houses, a well and a dirt path', 'Make a pixel knight from a 3D model and make it playable'],
  '3d': ['Make a player I can run around and jump with', 'Build a small forest clearing with a campfire in the middle', 'Make a terrain with hills, a river and trees'],
}

const NEXT: Record<GameKind, string[]> = {
  platformer: ['Add enemies that patrol the platforms', 'Add coins to collect and a counter on screen', 'Make the level longer with a few harder jumps'],
  'top-down': ['Add a character to talk to', 'Add enemies that wander and chase me', 'Add a door that opens with a key'],
  '3d': ['Add coins to collect and a counter on screen', 'Make it rain, with wet surfaces', 'Give the scene a golden-hour mood'],
}

/** About four suggestions, the selection's first, never the same one twice. */
export function suggestRequests(ctx: SuggestContext, limit = 4): string[] {
  const out: string[] = []
  const add = (text: string) => {
    if (!out.includes(text) && out.length < limit) out.push(text)
  }
  if (ctx.selection) for (const s of forSelection(ctx.selection.name, ctx.selection.kind, ctx.kind, ctx.selection.attacks ?? null, ctx.selection.many).slice(0, 2)) add(s)
  if (ctx.empty) {
    for (const s of FIRST[ctx.kind]) add(s)
  } else {
    if (!ctx.hasPlayer) add(FIRST[ctx.kind][0]!)
    if (ctx.kind === '3d' && !ctx.hasTerrain) add('Add a terrain with hills and trees around this scene')
    for (const s of NEXT[ctx.kind]) add(s)
  }
  add(ctx.kind === '3d' ? 'Suggest a few small 3D games I could make here' : 'Suggest a few small 2D games I could make here')
  return out
}

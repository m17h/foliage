/**
 * Telling the player what to do and how (blind quality review round 2, Q8):
 * what the player's character can actually do (move, jump, attack, use,
 * dodge, sprint, look), read from its live settings and the project's
 * controls; whether the level's enemies can be beaten by the player; whether
 * anything in the level can cost a life; and the controls hint built from
 * that, in the names of the device in use ("WASD Move · Space Jump" on a
 * keyboard, "Left stick Move · A Jump" on a controller).
 *
 * GameRules uses these for its goal ("Automatic" only picks "defeat every
 * enemy" when the player can defeat them), its lives (shown only where
 * something can cost one) and its "how to play" panel. A project's own
 * behaviors can use them too.
 */
import { Vector3 } from 'three'
import type { Entity, Game, InputDevice } from '../api'
import { inputDisplayName } from '@shared/key-names'
import { PLAYER_BEHAVIORS, usableOf } from './kit'

/**
 * The player character, looked up now: the first object with a player character behavior, else
 * tagged "player". (Not findPlayer: that keeps its answer for the frame, and these run as the level
 * starts, when an answer from before the player was made would be kept.)
 */
function currentPlayer(game: Game): Entity | null {
  for (const name of PLAYER_BEHAVIORS) {
    const found = game.findByBehavior(name).find((e) => !e.destroyed)
    if (found) return found
  }
  return game.findByTag('player').find((e) => !e.destroyed) ?? null
}

/** The live settings of a behavior attached to `entity` (read them, don't change them), or null. */
export function behaviorSettings(entity: Entity | null | undefined, behavior: string): Readonly<Record<string, unknown>> | null {
  const instances = (entity as unknown as { instances?: readonly { name: string; params?: { values?: Record<string, unknown> } }[] } | null)?.instances
  return instances?.find((i) => i.name === behavior)?.params?.values ?? null
}

/** True when the behavior attached to `entity` is the engine's (not the project's own, nor a copy of the engine's). */
function engineBehavior(entity: Entity, behavior: string): boolean {
  const instances = (entity as unknown as { instances?: readonly { name: string; behavior?: { info?: { source?: string } } }[] }).instances
  const source = instances?.find((i) => i.name === behavior)?.behavior?.info?.source
  return typeof source === 'string' && source.startsWith('engine:')
}

/** Engine behaviors that never hurt anyone when put on the player. */
const HARMLESS_ON_PLAYER = new Set(['Health', 'Hud', 'GameRules', 'Checkpoint', 'Talk', 'Sign', 'Companion', 'Ladder', 'CameraZone', 'Timer', 'DayNightClock', 'TriggerArea', 'ThirdPersonCamera', 'AngleCamera', 'FollowCamera2D', 'Pickup'])
const CHARACTERS = ['ThirdPersonCharacter', 'PlatformerCharacter', 'TopDownCharacter', 'FirstPersonCharacter'] as const

/** What the player's character can do, and with which input action. */
export interface PlayerAbilities {
  /** The player's character behavior ("ThirdPersonCharacter"...), or null without one. */
  character: string | null
  /** Side view (a platformer): moves left and right. */
  side: boolean
  jump: boolean
  /** The move action's up keys also jump (PlatformerCharacter "↑ jumps too"). */
  upJumps: boolean
  /** The action that swings or shoots, and which it does. */
  attack: { action: string; kind: 'melee' | 'ranged' | 'both' } | null
  /** Shoots with this action when it both swings and shoots. */
  shoot: string | null
  /** Dodges, rolls or dashes with this action ("Dodge" or "Dash"). */
  dodge: { action: string; label: string } | null
  /** Runs faster while this is held. */
  sprint: string | null
  /** Uses things in front (doors, chests, signs, people) with this action, when the level has any. */
  use: string | null
  /** Turns the camera with "look" (3D). */
  look: boolean
  /** Lands on enemies to hurt them (side view). */
  stomps: boolean
  /** The player has behaviors of the project's own: it may fight in ways the engine can't see. */
  custom: boolean
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** Whether the project's controls have this action (a character's setting may name one that is gone). */
export function hasAction(game: Game, id: string): boolean {
  if (!id) return false
  const doc = (game.input as { controlsDoc?: { actions?: readonly { id: string }[] } }).controlsDoc
  return doc?.actions ? doc.actions.some((a) => a.id === id) : true
}

/** Something in the level the player can use with "interact" (a door, chest, sign, lever, someone to talk to). */
export function levelHasUsables(game: Game, player: Entity | null = currentPlayer(game)): boolean {
  if (!player) return false
  for (const e of game.entities) {
    if (e === player || e.destroyed || !e.active || !e.behaviors.length) continue
    if (usableOf(e, player).some((u) => u.text)) return true
  }
  return false
}

/** What the player's character can do (read from its live settings). */
export function playerAbilities(game: Game, player: Entity | null = currentPlayer(game)): PlayerAbilities {
  const none: PlayerAbilities = { character: null, side: false, jump: false, upJumps: false, attack: null, shoot: null, dodge: null, sprint: null, use: null, look: false, stomps: false, custom: false }
  if (!player) return none
  const character = CHARACTERS.find((c) => player.behaviors.includes(c)) ?? null
  const custom = player.behaviors.some((b) => !HARMLESS_ON_PLAYER.has(b) && !(CHARACTERS as readonly string[]).includes(b) && !engineBehavior(player, b))
  if (!character) return { ...none, custom }
  const p = behaviorSettings(player, character) ?? {}
  const out: PlayerAbilities = { ...none, character, custom }
  const action = (v: unknown, fallback: string) => {
    const id = typeof v === 'string' ? v : fallback
    return hasAction(game, id) ? id : ''
  }
  const fights = (kind: string) => kind === 'melee' || kind === 'ranged' || kind === 'both'
  switch (character) {
    case 'ThirdPersonCharacter': {
      out.jump = num(p.jumpHeight, 1.2) > 0 && hasAction(game, 'jump')
      const kind = str(p.attack) || 'melee'
      const with_ = action(p.attackAction, 'primary')
      if (fights(kind) && with_ && (kind !== 'melee' || num(p.damage, 1) > 0)) out.attack = { action: with_, kind: kind as 'melee' | 'ranged' | 'both' }
      if (kind === 'both') out.shoot = action(p.shootAction, 'secondary') || null
      const dodge = action(p.dodgeAction, 'dodge')
      if (dodge) out.dodge = { action: dodge, label: 'Dodge' }
      out.sprint = hasAction(game, 'sprint') ? 'sprint' : null
      // A fixed angle from above (AngleCamera) is not turned with "look".
      out.look = !game.findByBehavior('AngleCamera').length
      break
    }
    case 'FirstPersonCharacter':
      // Its "attack" only plays the arms' swing: it hurts nothing.
      out.jump = num(p.jumpHeight, 1) > 0 && hasAction(game, 'jump')
      out.sprint = hasAction(game, 'sprint') ? 'sprint' : null
      out.look = true
      break
    case 'PlatformerCharacter': {
      out.side = true
      out.jump = hasAction(game, 'jump')
      out.upJumps = p.upJumps === true && hasAction(game, 'move')
      const kind = str(p.attack) || 'none'
      const with_ = action(p.attackAction, 'primary')
      if (fights(kind) && with_) out.attack = { action: with_, kind: kind as 'melee' | 'ranged' | 'both' }
      if (kind === 'both') out.shoot = action(p.shootAction, 'secondary') || null
      const dash = action(p.dashAction, 'dodge')
      if (num(p.dashSpeed) > 0 && dash) out.dodge = { action: dash, label: 'Dash' }
      out.stomps = true
      break
    }
    case 'TopDownCharacter': {
      const kind = str(p.attack) || 'melee'
      const with_ = action(p.attackAction, 'primary')
      if (fights(kind) && with_) out.attack = { action: with_, kind: kind as 'melee' | 'ranged' | 'both' }
      if (kind === 'both') out.shoot = action(p.shootAction, 'secondary') || null
      const dodge = action(p.dodgeAction, 'dodge')
      if (p.dodge !== false && dodge) out.dodge = { action: dodge, label: 'Dodge' }
      out.sprint = action(p.runAction, 'sprint') || null
      break
    }
  }
  const use = action(p.interactAction, 'interact')
  if (use && levelHasUsables(game, player)) out.use = use
  return out
}

/**
 * Whether the player can defeat this enemy (it has Health, and the player has an attack, stomps it in
 * a side view, or the level has shots or traps of the player's side). Without an enemy: any enemy.
 */
export function playerCanDefeat(game: Game, enemy?: Entity | null, abilities: PlayerAbilities = playerAbilities(game)): boolean {
  if (enemy && !enemy.health) return false
  if (abilities.attack || abilities.custom) return true
  if (abilities.stomps) {
    if (!enemy) return game.findByBehavior('Enemy').some((e) => behaviorSettings(e, 'Enemy')?.stomp !== false)
    if (behaviorSettings(enemy, 'Enemy')?.stomp !== false) return true
  }
  // Shots of the player's side placed in the level, and traps that hurt only enemies.
  if (game.findByBehavior('Projectile').some((e) => behaviorSettings(e, 'Projectile')?.team === 'player')) return true
  return game.findByBehavior('Hazard').some((e) => behaviorSettings(e, 'Hazard')?.hurts === 'enemies' && num(behaviorSettings(e, 'Hazard')?.damage, 1) > 0)
}

/** What in the level can cost the player a life, or null when nothing can (falls are tested apart). */
export function levelThreat(game: Game): 'enemies' | 'hazards' | null {
  for (const e of game.findByBehavior('Enemy')) {
    if (e.destroyed) continue
    const s = behaviorSettings(e, 'Enemy') ?? {}
    if (num(s.touchDamage, 1) > 0 || (str(s.attack) !== 'none' && num(s.damage, 1) > 0)) return 'enemies'
  }
  // A spawner may bring enemies later; shots of the enemies' side hurt.
  if (game.findByBehavior('Spawner').some((e) => !e.destroyed)) return 'enemies'
  if (game.findByBehavior('Projectile').some((e) => !e.destroyed && behaviorSettings(e, 'Projectile')?.team !== 'player')) return 'enemies'
  for (const e of game.findByBehavior('Hazard')) {
    if (e.destroyed) continue
    const s = behaviorSettings(e, 'Hazard') ?? {}
    if (s.hurts !== 'enemies' && (num(s.damage, 1) > 0 || s.sendBack === true)) return 'hazards'
  }
  return null
}

const _from = new Vector3()
const _dir = new Vector3()
const _at = new Vector3()
const DOWN = new Vector3(0, -1, 0)

/**
 * Whether the player can fall out of the level (and so lose a life to a fall). A side view falls
 * when its character respawns below the level; a top-down view never falls. In 3D, from where the
 * player stands, rays all around at waist height look for an open edge (nothing in the way: the
 * ground ends somewhere out there), and the ground along them for holes. A walled village or
 * arena is closed; a floating island, an open terrain edge or platforms over the void are not.
 */
export function playerCanFall(game: Game, player: Entity | null = currentPlayer(game)): boolean {
  if (!player) return false
  const character = CHARACTERS.find((c) => player.behaviors.includes(c))
  if (!character) return false
  const p = behaviorSettings(player, character) ?? {}
  if (game.sceneMode === '2d') return character === 'PlatformerCharacter' && game.physics.gravity.y < 0
  if (character !== 'ThirdPersonCharacter' && character !== 'FirstPersonCharacter') return false
  if (!(num(p.fallRespawn, 8) > 0)) return false
  // Walkers (enemies, people, the player) are not walls.
  const skip = [player, ...['Enemy', 'Companion', 'Wanderer', 'Patroller', 'ThirdPersonCharacter', 'FirstPersonCharacter'].flatMap((b) => game.findByBehavior(b))]
  const start = player.getWorldPosition(_from)
  const ground = game.physics.raycast(_at.copy(start).setY(start.y + 1), DOWN, 50, { exclude: skip })
  const floor = ground ? ground.point.y : start.y
  const RAYS = 24
  const FAR = 400
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2
    _dir.set(Math.cos(a), 0, Math.sin(a))
    const eye = _at.set(start.x, floor + 1, start.z)
    const hit = game.physics.raycast(eye, _dir, FAR, { exclude: skip })
    if (!hit) return true
    // Holes in the ground on the way (a gap between platforms, a pit with no bottom).
    const reach = Math.max(0, hit.distance - 0.6)
    for (let d = 1.5; d < reach; d += 1.5) {
      const probe = new Vector3(start.x + _dir.x * d, floor + 1.2, start.z + _dir.z * d)
      if (!game.physics.raycast(probe, DOWN, 1000, { exclude: skip })) return true
    }
  }
  return false
}

/** One entry of the controls hint: the key or button, and what it does ("Space", "Jump"). */
export interface ControlHint {
  keys: string
  label: string
}

/** Short names for a compact hint ("Left mouse button" reads "Click"); the Settings screen's key columns use them too. */
export function shortName(text: string): string {
  return text
    .replace(/^Left mouse button$/, 'Click')
    .replace(/^Right mouse button$/, 'Right click')
    .replace(/^Middle mouse button$/, 'Middle click')
    .replace(/^(Left|Right) (Shift|Ctrl|Alt|Option|Control|Command)$/, '$2')
    .replace(/^Up Arrow$/, '↑')
    .replace(/^Down Arrow$/, '↓')
    .replace(/^Left Arrow$/, '←')
    .replace(/^Right Arrow$/, '→')
    .replace(/^Arrow keys$/, '↑ ← ↓ →')
}

/** The keys that move left and right in a side view ("A D", "← →"), from the move action's keys. */
function sideKeys(game: Game): string | null {
  if (!hasAction(game, 'move')) return null
  const keys = game.input.keysOf('move')
  const left = keys.left.find((k) => !/^Gamepad/.test(k))
  const right = keys.right.find((k) => !/^Gamepad/.test(k))
  return left && right ? `${shortName(inputDisplayName(left))} ${shortName(inputDisplayName(right))}` : null
}

/** "Space" -> "Space / ↑": the jump key plus the move action's first keyboard up key (heroes whose ↑ jumps too). */
function withUpKey(game: Game, jumpKeys: string): string {
  const up = game.input.keysOf('move').up.find((k) => !/^Gamepad/.test(k))
  if (!up) return jumpKeys
  const name = shortName(inputDisplayName(up))
  return jumpKeys.includes(name) ? jumpKeys : `${jumpKeys} / ${name}`
}

/** Something in the level to hit: an enemy, a spawner of them, a breakable, anything else with Health. */
export function levelHasTargets(game: Game, player: Entity | null = currentPlayer(game)): boolean {
  for (const name of ['Enemy', 'Spawner', 'Breakable', 'Health']) if (game.findByBehavior(name).some((e) => e !== player && !e.destroyed)) return true
  return false
}

/**
 * The controls hint for the player's character, in the names of `device` (default: the one in
 * use): move, look, jump, attack, shoot, sprint, dodge and use, each only when the character can
 * and the level gives it a use (no "Attack" with nothing to hit, no "Dodge" with nothing that hurts,
 * no "Use" with nothing to use).
 */
export function controlsHint(game: Game, device: InputDevice = game.input.device, abilities: PlayerAbilities = playerAbilities(game)): ControlHint[] {
  if (!abilities.character) return []
  const input = game.input
  const key = (action: string) => shortName(input.hint(action, device))
  const out: ControlHint[] = []
  const targets = !!(abilities.attack || abilities.shoot) && levelHasTargets(game)
  // A platformer's dash is a way to move; a roll or a dodge is for getting out of harm's way.
  const dodge = abilities.dodge && (abilities.dodge.label === 'Dash' || !!levelThreat(game))
  if (hasAction(game, 'move')) out.push({ keys: abilities.side && device !== 'gamepad' ? sideKeys(game) ?? key('move') : key('move'), label: 'Move' })
  if (abilities.look && hasAction(game, 'look')) out.push({ keys: key('look'), label: 'Look' })
  if (abilities.jump) out.push({ keys: abilities.upJumps && device !== 'gamepad' ? withUpKey(game, key('jump')) : key('jump'), label: 'Jump' })
  if (abilities.attack && targets) out.push({ keys: key(abilities.attack.action), label: abilities.attack.kind === 'ranged' ? 'Shoot' : 'Attack' })
  if (abilities.shoot && targets) out.push({ keys: key(abilities.shoot), label: 'Shoot' })
  if (abilities.sprint) out.push({ keys: key(abilities.sprint), label: abilities.character === 'TopDownCharacter' ? 'Run' : 'Sprint' })
  if (abilities.dodge && dodge) out.push({ keys: key(abilities.dodge.action), label: abilities.dodge.label })
  if (abilities.use) out.push({ keys: key(abilities.use), label: 'Use' })
  return out
}

/** A hint written by hand, with `{action}` replaced by its key or button on the device in use ("Press {jump} to jump"). */
export function fillHint(game: Game, text: string, device: InputDevice = game.input.device): string {
  return text.replace(/\{([a-zA-Z][\w-]*)\}/g, (all, id: string) => (hasAction(game, id) ? shortName(game.input.hint(id, device)) : all))
}

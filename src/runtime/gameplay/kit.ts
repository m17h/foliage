/**
 * The gameplay kit's shared parts at runtime: finding the player, health
 * and teams, dealing damage and healing, hit areas, the inventory and
 * checkpoints (kept for the whole run, across scenes), and links between
 * objects ("when this lever is pulled, open that door").
 *
 * Everything takes the `game` and entities through the public API, so
 * behaviors copied into a project (they import only "engine") use the same.
 */
import { Quaternion, Vector3 } from 'three'
import type { Entity, Game } from '../api'
import { canHurt, type DamageOutcome } from './rules'
import type { DamageInfo, HealthApi, Inventory, InventoryItem, Link } from './types'
import type { TraceEntry } from '@shared/event-trace'
import { payloadText, refOf, traceOf } from '../trace'
import { GAME_ACTIONS as LINK_GAME_ACTIONS } from '@shared/gameplay/links'
import { gameDataOf, type SavedGameData } from '../data'

// --- per game state -----------------------------------------------------------------------

interface KitState {
  inventory: InventoryImpl
  checkpoint: { scene: string; position: Vector3 } | null
  playerFrame: number
  player: Entity | null
  /** The thing a character's "interact" found last (usableInFront), for the prompt to stand by it. */
  usable: { entity: Entity; frame: number } | null
  /** The inventory (and game data: inventories, values set) as it was when the running scene started: starting the level over puts it back (gameplay/loop.ts). */
  entry: { scene: string; items: InventoryItem[]; data: SavedGameData | null } | null
  /** The scene's game rules (GameRules), when it has them: they decide what a lost life and a finished level do. */
  loop: LoopRules | null
  /** Lives carried into the next start of a scene (a restart after a defeat, the next level); null: a fresh game. */
  lives: number | null
  /** The next scene start is a restart or the next level (the title card shows only at the first start). */
  again: boolean
}

const states = new WeakMap<object, KitState>()

function stateOf(game: Game): KitState {
  let s = states.get(game)
  if (!s) states.set(game, (s = { inventory: new InventoryImpl((name, count) => traceOf(game)?.record({ kind: 'counter', event: name, value: String(count) }), { count: (name) => gameDataOf(game)?.heldByPlayer(name) ?? 0, take: (name, n) => gameDataOf(game)?.takeFromPlayer(name, n) ?? 0 }), checkpoint: null, playerFrame: -1, player: null, usable: null, entry: null, loop: null, lives: null, again: false }))
  return s
}

// --- the game loop's hooks (GameRules: gameplay/loop.ts) -----------------------------------

/**
 * What a scene's game rules decide (the GameRules behavior registers them;
 * without it every hook answers as the game did before: the player comes
 * back, an exit shows its own message).
 */
export interface LoopRules {
  /** The player lost a life: 'defeated' (its health ran out) or 'fell' (off the world). 'back': it comes back; 'over': game over, it stays down. */
  lifeLost(entity: Entity, why: 'defeated' | 'fell'): 'back' | 'over'
  /**
   * An exit that ends the level was reached. 'won': the rules show the win (the exit does nothing
   * more); 'notYet': the goal isn't met (they said so; the exit stays usable).
   */
  finished(exit: Entity, by: Entity | null): 'won' | 'notYet'
  /** Lives the player has now (carried over when the level starts over after a defeat); null: no lives are counted. */
  livesLeft(): number | null
  /** Whether the run may be saved now (playing; not on a title, win or game-over screen). Without it: always. */
  canSave?(): boolean
}

/** Sets (or with null clears) the running scene's game rules. */
export function setLoopRules(game: Game, rules: LoopRules | null): void {
  stateOf(game).loop = rules
}

/** The running scene's game rules, or null. */
export function loopRules(game: Game): LoopRules | null {
  return stateOf(game).loop
}

/**
 * The player's health ran out (Health calls this). True when that is game
 * over: it stays down and the game rules show the game-over screen.
 */
export function playerDefeated(game: Game, entity: Entity): boolean {
  return stateOf(game).loop?.lifeLost(entity, 'defeated') === 'over'
}

/**
 * The player fell off the world (the character behaviors call this right
 * before they bring it back). True when that was its last life; it is still
 * brought back, and the game rules show the game-over screen.
 */
export function playerFell(game: Game, entity: Entity): boolean {
  return stateOf(game).loop?.lifeLost(entity, 'fell') === 'over'
}

/**
 * An exit ended the level (Teleport "Ends the level"). 'won': the game rules show the win;
 * 'notYet': their goal isn't met yet; null: no game rules (the exit shows its own message).
 */
export function levelFinished(game: Game, exit: Entity, by: Entity | null): 'won' | 'notYet' | null {
  return stateOf(game).loop?.finished(exit, by) ?? null
}

/** Lives carried into the next start (set before a restart or the next level; null: start fresh). Marks the next start as a restart. */
export function carryLives(game: Game, lives: number | null): void {
  const s = stateOf(game)
  s.lives = lives
  s.again = true
}

/** True (once) when this start of the scene is a restart or the next level, not the game's first start. */
export function takeRestarted(game: Game): boolean {
  const s = stateOf(game)
  const again = s.again
  s.again = false
  return again
}

/** Takes the lives carried in (once), or null when the game starts fresh. */
export function takeCarriedLives(game: Game): number | null {
  const s = stateOf(game)
  const lives = s.lives
  s.lives = null
  return lives
}

/** The running scene started (the engine calls this before building it): remembers the inventory to put back when the level starts over. */
export function sceneEntered(game: Game): void {
  const s = stateOf(game)
  s.entry = { scene: game.scenePath, items: s.inventory.snapshot(), data: gameDataOf(game)?.snapshot() ?? null }
  traceOf(game)?.sceneStarted(game.scenePath)
  s.loop = null
}

/** The inventory as the running scene began (what starting the level over puts back). */
export function levelEntry(game: Game): InventoryItem[] {
  const s = stateOf(game)
  return s.entry && s.entry.scene === game.scenePath ? s.entry.items.map((i) => ({ ...i })) : s.inventory.snapshot()
}

/** Continuing a saved game: the inventory (and game data) now, and as the running scene began. */
export function restoreRun(game: Game, items: readonly SavedEntry[], entry: readonly SavedEntry[], data: SavedGameData | null = null, dataEntry: SavedGameData | null = null): void {
  const s = stateOf(game)
  const full = (list: readonly SavedEntry[]): InventoryItem[] => list.map((i) => ({ name: i.name, count: i.count, icon: i.icon || iconFor(i.name) }))
  s.inventory.restore(full(items))
  gameDataOf(game)?.restore(data)
  s.entry = { scene: game.scenePath, items: full(entry), data: dataEntry ?? data }
}

/** Game data as the running scene began (what a save keeps for starting the level over). */
export function levelEntryData(game: Game): SavedGameData | null {
  const s = stateOf(game)
  return s.entry && s.entry.scene === game.scenePath ? s.entry.data : (gameDataOf(game)?.snapshot() ?? null)
}

type SavedEntry = { name: string; count: number; icon?: string }

/** A new run from the start (quitting to the title): nothing carried, nothing held, no checkpoint; the title card shows again. */
export function resetRun(game: Game): void {
  const s = stateOf(game)
  s.inventory.restore([])
  // Inventories start over with what they start with; values game code set go.
  gameDataOf(game)?.restore(null)
  s.checkpoint = null
  s.entry = null
  s.lives = null
  s.again = false
}

/**
 * Puts the run back as it was when the running scene started: the
 * inventory (coins taken in this try are back in the level, so the counter
 * reads "0 / 10" again, not "10 / 20") and no checkpoint of this scene.
 */
export function rewindLevel(game: Game): void {
  const s = stateOf(game)
  const items = s.entry && s.entry.scene === game.scenePath ? s.entry.items : []
  s.inventory.restore(items)
  if (s.entry && s.entry.scene === game.scenePath) gameDataOf(game)?.restore(s.entry.data)
  if (s.checkpoint?.scene === game.scenePath) s.checkpoint = null
}

/**
 * Warns once (in the console) when a usable or blocking thing has no
 * Collision: the player's "interact" finds things by touching their
 * collider, and a closed door blocks with it.
 */
export function needsCollision(entity: Entity, behavior: string, why: string): boolean {
  if (entity.collider) return true
  console.warn(`${behavior}: "${entity.name}" has no Collision, so ${why}. In the inspector: Add, then Collision.`)
  return false
}

// --- using things ("interact") ---------------------------------------------------------------

export interface Usable {
  api: { interact: (by: Entity) => void; prompt?: (by: Entity) => string | null }
  /** Its prompt ("Open", "Talk"), or null. */
  text: string | null
}

/** The behaviors of an object (or of its nearest parent that has any) that can be used, with their prompts. */
export function usableOf(target: Entity | null, by: Entity): Usable[] {
  const out: Usable[] = []
  for (let t = target; t; t = t.parent) {
    for (const name of t.behaviors) {
      const api = t.get(name) as Usable['api'] | null
      if (api && typeof api.interact === 'function') out.push({ api, text: typeof api.prompt === 'function' ? api.prompt(by) : null })
    }
    if (out.length) break
  }
  return out
}

const _useDir = new Vector3()
const _useAt = new Vector3()

/**
 * The thing a character would use: the first usable object along `dir` from
 * `from` within `reach` (areas it stands in, like a camera zone, are looked
 * through; a wall stops the look). 3D also takes the nearest usable thing
 * just in front, for low chests and levers a chest-high ray misses.
 */
export function usableInFront(game: Game, by: Entity, from: Vector3, dir: Vector3, reach: number): Entity | null {
  const found = findUsable(game, by, from, dir, reach)
  stateOf(game).usable = found ? { entity: usableOwner(found) ?? found, frame: game.time.frame } : null
  return found
}

/** The object of `target` (or its nearest parent) whose behaviors can be used. */
function usableOwner(target: Entity): Entity | null {
  for (let t: Entity | null = target; t; t = t.parent) {
    for (const name of t.behaviors) {
      const api = t.get(name) as Usable['api'] | null
      if (api && typeof api.interact === 'function') return t
    }
  }
  return null
}

/**
 * The thing a character's "interact" found last, while it is current (this
 * frame or the one before): the prompt ("E  Open") is drawn by it.
 */
export function lastUsable(game: Game): Entity | null {
  const u = stateOf(game).usable
  return u && !u.entity.destroyed && game.time.frame - u.frame <= 1 ? u.entity : null
}

function findUsable(game: Game, by: Entity, from: Vector3, dir: Vector3, reach: number): Entity | null {
  _useDir.copy(dir)
  if (_useDir.lengthSq() < 1e-9) return null
  _useDir.normalize()
  const exclude: Entity[] = [by]
  for (let i = 0; i < 6; i++) {
    const hit = game.physics.raycast(from, _useDir, reach, { exclude, includeTriggers: true })
    if (!hit) break
    if (usableOf(hit.entity, by).length) return hit.entity
    if (!hit.entity.collider?.trigger) break
    exclude.push(hit.entity)
  }
  if (game.sceneMode === '2d') {
    // Side and top views: what the character stands at or touches (a door it is in front of, whichever
    // way it faces), nearest first, a little ahead of its middle.
    _useAt.copy(from).addScaledVector(_useDir, reach * 0.25)
    let near: Entity | null = null
    let nearD = Infinity
    for (const e of game.physics.overlapSphere(_useAt, reach * 0.75, { exclude: by, includeTriggers: true })) {
      if (!usableOf(e, by).length) continue
      const d = e.getWorldPosition(_useAt.clone()).distanceToSquared(from)
      if (d < nearD) {
        nearD = d
        near = e
      }
    }
    return near
  }
  _useAt.copy(from).addScaledVector(_useDir, reach * 0.5)
  let best: Entity | null = null
  let bestD = Infinity
  for (const e of game.physics.overlapSphere(_useAt, reach * 0.6, { exclude: by, includeTriggers: true })) {
    if (!usableOf(e, by).length) continue
    const d = e.getWorldPosition(_useAt.clone()).distanceToSquared(from)
    if (d < bestD) {
      bestD = d
      best = e
    }
  }
  return best
}

/** Behaviors that make an object the player character. */
export const PLAYER_BEHAVIORS = ['TopDownCharacter', 'PlatformerCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'] as const

/** The player character: the first object with a player character behavior, else tagged "player" (looked up once a frame). */
export function findPlayer(game: Game): Entity | null {
  const s = stateOf(game)
  const frame = game.time.frame
  if (s.playerFrame === frame && (!s.player || !s.player.destroyed)) return s.player
  s.playerFrame = frame
  let found: Entity | null = null
  for (const name of PLAYER_BEHAVIORS) {
    found = game.findByBehavior(name).find((e) => !e.destroyed) ?? null
    if (found) break
  }
  s.player = found ?? game.findByTag('player').find((e) => !e.destroyed) ?? null
  return s.player
}

// --- health and teams ----------------------------------------------------------------------

/** The Health of an object or of the nearest parent that has one. */
export function healthOf(entity: Entity | null | undefined): HealthApi | null {
  for (let e = entity ?? null; e; e = e.parent) {
    if (e.destroyed) return null
    const h = e.get('Health') as HealthApi | null
    if (h) return h
  }
  return null
}

/** The object that takes hits for `entity` (it, or the parent with Health or a `takeDamage`). */
export function damageOwner(entity: Entity | null | undefined): Entity | null {
  for (let e = entity ?? null; e; e = e.parent) {
    if (e.destroyed) return null
    if (e.get('Health')) return e
    for (const name of e.behaviors) if (typeof (e.get(name) as { takeDamage?: unknown } | null)?.takeDamage === 'function') return e
  }
  return null
}

/** Team of an object: its Health's, else a `team` value, else "player" for the player and "enemy" for enemies, else ''. */
export function teamOf(entity: Entity | null | undefined): string {
  if (!entity) return ''
  const h = healthOf(entity)
  if (h && h.team) return h.team
  const own = entity.data<string>('team')
  if (typeof own === 'string') return own
  if (entity.hasTag('player') || PLAYER_BEHAVIORS.some((b) => entity.behaviors.includes(b))) return 'player'
  if (entity.hasTag('enemy') || entity.behaviors.includes('Enemy') || entity.behaviors.includes('Patroller')) return 'enemy'
  return entity.parent ? teamOf(entity.parent) : ''
}

const isEntity = (v: unknown): v is Entity => !!v && typeof v === 'object' && 'behaviors' in (v as object) && 'object3D' in (v as object)

/**
 * Hurts an object: its Health (or a behavior's `takeDamage`, or the older
 * `hurt({ from })` of the engine's characters). Same-team hits do nothing.
 */
export function damage(game: Game, target: Entity | null | undefined, info: DamageInfo | number = {}): DamageOutcome {
  const hit: DamageInfo = typeof info === 'number' ? { amount: info } : info
  const owner = damageOwner(target) ?? target ?? null
  if (!owner || owner.destroyed) return 'ignored'
  const team = hit.team ?? (isEntity(hit.from) ? teamOf(hit.from) : '')
  if (!canHurt(team, teamOf(owner))) return 'ignored'
  const health = healthOf(owner)
  if (health) return health.damage({ ...hit, team })
  for (const name of owner.behaviors) {
    const api = owner.get(name) as { takeDamage?: (i: DamageInfo) => DamageOutcome; hurt?: (o: unknown) => boolean } | null
    if (typeof api?.takeDamage === 'function') return api.takeDamage({ ...hit, team })
  }
  for (const name of owner.behaviors) {
    const api = owner.get(name) as { hurt?: (o: unknown) => boolean } | null
    if (typeof api?.hurt === 'function') return api.hurt({ from: hit.from ?? undefined }) ? 'hurt' : 'safe'
  }
  void game
  return 'ignored'
}

/** Heals an object's Health; returns how much it gained. */
export function heal(target: Entity | null | undefined, amount: number): number {
  return healthOf(target)?.heal(amount) ?? 0
}

const _box = new Vector3()
const _quat = new Quaternion()

/**
 * Objects that can take a hit inside a box (a sword's reach, an explosion):
 * one per object that takes damage, never `attacker` or its own parts, and
 * only those `team` may hurt. 2D: the box lies on the game plane.
 */
export function hitArea(game: Game, center: Vector3, size: Vector3, options: { attacker?: Entity | null; team?: string; rotation?: Quaternion } = {}): Entity[] {
  _box.copy(size)
  const found = game.physics.overlapBox(center, _box, options.rotation ?? _quat.identity(), { exclude: options.attacker ?? undefined, includeTriggers: false })
  const out: Entity[] = []
  const team = options.team ?? teamOf(options.attacker)
  for (const e of found) {
    const owner = damageOwner(e)
    if (!owner || owner === options.attacker || out.includes(owner)) continue
    if (options.attacker && isPartOf(owner, options.attacker)) continue
    if (!canHurt(team, teamOf(owner))) continue
    out.push(owner)
  }
  return out
}

function isPartOf(entity: Entity, of: Entity): boolean {
  for (let e: Entity | null = entity; e; e = e.parent) if (e === of) return true
  return false
}

// --- inventory -----------------------------------------------------------------------------

/** Icons for counters without one, by name. */
export function iconFor(name: string): string {
  const n = name.toLowerCase()
  if (/coin|gold|money|cash/.test(n)) return 'coin'
  if (/key/.test(n)) return 'key'
  if (/gem|crystal|diamond|ruby|jewel/.test(n)) return 'gem'
  if (/(^|[^a-z])rings?([^a-z]|$)/.test(n)) return 'ring'
  if (/heart|life|lives/.test(n)) return 'heart'
  if (/star/.test(n)) return 'star'
  if (/potion|flask/.test(n)) return 'potion'
  if (/arrow/.test(n)) return 'arrow'
  if (/bomb/.test(n)) return 'bomb'
  if (/apple|fruit|food/.test(n)) return 'apple'
  if (/scroll|letter|note|map/.test(n)) return 'scroll'
  return 'star'
}

class InventoryImpl implements Inventory {
  /**
   * `onCount`: a counter changed (the event trace hears it). `held`: things of game data the player
   * holds in inventories by that id or name (a Door that needs "gold key" opens for the Gold key item).
   */
  constructor(private readonly onCount?: (name: string, count: number) => void, private readonly held?: { count(name: string): number; take(name: string, count: number): number }) {}
  private map = new Map<string, InventoryItem>()
  private listeners = new Map<string, Set<(count: number, name: string) => void>>()

  private norm(name: string): string {
    return String(name ?? '').trim().toLowerCase()
  }
  count(name: string): number {
    return (this.map.get(this.norm(name))?.count ?? 0) + (this.held?.count(this.norm(name)) ?? 0)
  }
  has(name: string, count = 1): boolean {
    return this.count(name) >= count
  }
  add(name: string, count = 1, icon?: string): number {
    const k = this.norm(name)
    if (!k) return 0
    let item = this.map.get(k)
    if (!item) this.map.set(k, (item = { name: String(name).trim(), count: 0, icon: icon || iconFor(k) }))
    else if (icon) item.icon = icon
    item.count = Math.max(0, item.count + (Number.isFinite(count) ? count : 0))
    this.emit(k, item.count, item.name)
    return item.count
  }
  take(name: string, count = 1): boolean {
    if (!this.has(name, count)) return false
    // Counters first, then things held in inventories.
    const own = Math.min(count, this.map.get(this.norm(name))?.count ?? 0)
    if (own) this.add(name, -own)
    if (count > own) this.held?.take(this.norm(name), count - own)
    return true
  }
  set(name: string, count: number): void {
    this.add(name, count - (this.map.get(this.norm(name))?.count ?? 0))
  }
  get items(): readonly InventoryItem[] {
    return [...this.map.values()]
  }
  on(name: string, fn: (count: number, name: string) => void): () => void {
    const k = name === '*' ? '*' : this.norm(name)
    let set = this.listeners.get(k)
    if (!set) this.listeners.set(k, (set = new Set()))
    set.add(fn)
    return () => set!.delete(fn)
  }
  clear(): void {
    for (const item of this.map.values()) {
      item.count = 0
      this.emit(this.norm(item.name), 0, item.name)
    }
    this.map.clear()
  }
  /** A copy of what it holds. */
  snapshot(): InventoryItem[] {
    return [...this.map.values()].map((i) => ({ ...i }))
  }
  /** Holds exactly `items` again (listeners hear every counter that changed). */
  restore(items: readonly InventoryItem[]): void {
    const keep = new Map(items.map((i) => [this.norm(i.name), i]))
    for (const [k, item] of [...this.map]) {
      if (keep.has(k)) continue
      this.map.delete(k)
      if (item.count) this.emit(k, 0, item.name)
    }
    for (const [k, i] of keep) {
      const was = this.map.get(k)?.count ?? 0
      this.map.set(k, { ...i })
      if (was !== i.count) this.emit(k, i.count, i.name)
    }
  }
  private emit(k: string, count: number, name: string): void {
    this.onCount?.(name, count)
    for (const fn of [...(this.listeners.get(k) ?? []), ...(this.listeners.get('*') ?? [])]) {
      try {
        fn(count, name)
      } catch (error) {
        console.error(error)
      }
    }
  }
}

/** The player's inventory for the whole run (`game.inventory`). */
export function inventoryOf(game: Game): Inventory {
  return stateOf(game).inventory
}

/** What a pickup or chest still holds for a counter (their `holds`). */
type Holds = { name: string; amount: number; again: boolean } | null

/**
 * How many of a counter the scene still holds (pickups not taken, chests not
 * opened), for the HUD's "3 / 10". Null when nothing in the scene gives it,
 * or something that does comes back (then there is no total).
 */
export function stillInScene(game: Game, name: string): number | null {
  const key = name.trim().toLowerCase()
  let left = 0
  let any = false
  for (const behavior of ['Pickup', 'Chest']) {
    for (const e of game.findByBehavior(behavior)) {
      if (e.destroyed) continue
      const holds = (e.get(behavior) as { holds?: Holds } | null)?.holds
      if (!holds || holds.name.trim().toLowerCase() !== key || holds.amount <= 0) continue
      if (holds.again) return null
      any = true
      left += holds.amount
    }
  }
  return any ? left : null
}

// --- checkpoints ---------------------------------------------------------------------------

/** Remembers where the player comes back after a defeat (Checkpoint does this when touched). Saved progress is written then (when the game saves). */
export function setCheckpoint(game: Game, position: Vector3): void {
  stateOf(game).checkpoint = { scene: game.scenePath, position: position.clone() }
  kitHooks.checkpoint?.(game)
}

/** Parts of the kit that listen in (gameplay/progress.ts saves at a checkpoint). */
export const kitHooks: { checkpoint?: (game: Game) => void } = {}

/** The checkpoint of the running scene, or null. */
export function checkpointOf(game: Game): Vector3 | null {
  const c = stateOf(game).checkpoint
  return c && c.scene === game.scenePath ? c.position : null
}

// --- links ---------------------------------------------------------------------------------

/** Actions every link can do without a behavior to do them (shared/gameplay/links.ts). */
export { GAME_ACTIONS } from '@shared/gameplay/links'
/** Game actions that need no object (shared/gameplay/links.ts). */
const UNTARGETED: ReadonlySet<string> = new Set(LINK_GAME_ACTIONS.filter((a) => !('target' in a)).map((a) => a.name as string))

const entityListeners = new WeakMap<Entity, Map<string, Set<(info: any) => void>>>()

/** Listens to an object's gameplay events ('opened', 'pulled', 'defeated'...). Returns a function that stops. */
export function onEvent(entity: Entity, event: string, fn: (info: any) => void): () => void {
  let map = entityListeners.get(entity)
  if (!map) entityListeners.set(entity, (map = new Map()))
  let set = map.get(event)
  if (!set) map.set(event, (set = new Set()))
  set.add(fn)
  return () => set!.delete(fn)
}

/** Says something happened to an object: its listeners, the game's `events` (with `entity`) and its links hear it. */
export function fire(game: Game, entity: Entity, event: string, info: Record<string, unknown> = {}): void {
  const payload = { ...info, entity }
  const trace = traceOf(game)
  const own = [...(entityListeners.get(entity)?.get(event) ?? []), ...(entityListeners.get(entity)?.get('*') ?? [])]
  for (const fn of own) {
    try {
      fn({ ...payload, event })
    } catch (error) {
      console.error(error)
      trace?.record({ kind: 'error', source: refOf(entity), event, reason: `code listening to “${event}” failed: ${errorText(error)}` })
    }
  }
  const links = entity.data<unknown>('links')
  const matching = Array.isArray(links) ? (links as Link[]).filter((link) => !!link && typeof link === 'object' && link.when === event) : []
  if (trace) {
    // The event first, then what it ran (each link's own entry).
    const listeners = own.length + listenersOf(game, event)
    trace.record({ kind: 'event', source: refOf(entity), event, info: payloadText(info), listeners, links: matching.length })
    trace.quiet++
  }
  try {
    game.events.emit(event, payload)
  } finally {
    if (trace) trace.quiet--
  }
  if (!matching.length) return
  for (const link of matching) {
    try {
      runLink(game, entity, link, info)
    } catch (error) {
      console.warn(`${entity.name}: the link "${link.when} → ${link.do}" failed: ${errorText(error)}`)
    }
  }
}

/**
 * Says (in the event trace, while the game is traced) that an object let an event pass and why:
 * "Trigger area “Gate zone”: entered ignored: it reacts only once". Nothing fires; links don't run.
 */
export function ignoredEvent(game: Game, entity: Entity, event: string, reason: string): void {
  traceOf(game)?.record({ kind: 'event', source: refOf(entity), event, reason })
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Listeners of a game event (`game.events.on`), when the bus can say. */
function listenersOf(game: Game, event: string): number {
  const bus = game.events as { listenerCount?: (name: string) => number }
  return typeof bus.listenerCount === 'function' ? bus.listenerCount(event) : 0
}

/** A link's trace entry without its result. */
function linkEntry(source: Entity, link: Link, target: Entity | null): Omit<TraceEntry, 'seq' | 't' | 'count'> {
  const value = link.value === undefined ? undefined : String(link.value).slice(0, 80)
  const index = Array.isArray(source.data<unknown>('links')) ? (source.data<Link[]>('links') ?? []).indexOf(link) : -1
  return {
    kind: 'link', source: refOf(source), event: link.when, action: link.do,
    // Game actions without a target ("message", "give") act on no object: the sentence names none.
    target: target && (link.target || !UNTARGETED.has(link.do)) ? refOf(target) : null,
    ...(!target && link.target && link.target !== 'self' ? { wanted: link.target } : {}),
    ...(value ? { value } : {}),
    ...(index >= 0 ? { index } : {}),
  }
}

/** Why a link's target isn't there, in plain words. */
function missingReason(game: Game, wanted: string): string {
  if (wanted === 'player') return 'there is no player in the game now'
  const gone = traceOf(game)?.goneInfo(wanted)
  return gone ? `“${gone.name}” was removed at ${gone.t.toFixed(1)} s` : `there is no object “${wanted}” in the game`
}

/** The object a link names: its id, "self", "player", or a name. */
export function linkTarget(game: Game, source: Entity, target: string | null | undefined): Entity | null {
  if (!target || target === 'self') return source
  if (target === 'player') return findPlayer(game)
  return game.getEntity(target) ?? game.findByName(target)
}

/** Messages and other UI a link can show; the gameplay UI registers itself here. */
export const linkUI: { message?: (game: Game, text: string) => void } = {}

/**
 * Does one link's action now. Returns false when nothing could do it (said once in the console).
 * While the game is traced its result is recorded, with the reason when it failed; an error thrown
 * by the action is recorded too and passed on.
 */
export function runLink(game: Game, source: Entity, link: Link, info: Record<string, unknown> = {}): boolean {
  const trace = traceOf(game)
  const target = linkTarget(game, source, link.target)
  const result = (ok: boolean, reason?: string): boolean => {
    trace?.record({ ...linkEntry(source, link, target), ok, ...(reason ? { reason } : {}) })
    return ok
  }
  try {
    return doLink(game, source, target, link, info, result)
  } catch (error) {
    result(false, `it broke: ${errorText(error)}`)
    throw error
  }
}

function doLink(game: Game, source: Entity, target: Entity | null, link: Link, info: Record<string, unknown>, result: (ok: boolean, reason?: string) => boolean): boolean {
  const value = link.value === undefined ? '' : String(link.value)
  const here = (target ?? source).getWorldPosition(new Vector3())
  // Did nothing, as before the trace (the return value stays true); the trace says why.
  const empty = (what: string) => (result(false, `it has no ${what}, so nothing happened`), true)
  const missing = () => result(false, missingReason(game, link.target ?? ''))
  switch (link.do) {
    case 'message':
      if (!value) return empty('message')
      linkUI.message?.(game, value)
      return result(true)
    case 'sound':
      game.sound.play(value || 'switch', { at: target ?? source })
      return result(true)
    case 'effect':
      if (!value) return empty('effect')
      game.effects?.spawn(value, here)
      return result(true)
    case 'spawn':
      if (!value) return empty('object to spawn')
      game.spawn(value, { position: here })
      return result(true)
    case 'scene': {
      if (!value) return empty('scene')
      const path = value.endsWith('.scene.json') ? value : `${value}.scene.json`
      const loading = game.loadScene(path) as Promise<void> | undefined
      // A scene that can't load is reported where it loads; the trace says which link asked for it.
      if (loading && typeof loading.catch === 'function') loading.catch((error) => traceOf(game)?.record({ ...linkEntry(source, link, target), ok: false, reason: `the scene “${path}” could not load: ${errorText(error)}` }))
      return result(true)
    }
    case 'slider': {
      const [id, v] = value.split('=').map((s) => s.trim())
      const n = Number(v)
      if (!id || !Number.isFinite(n)) return (result(false, `the value should read like “speed = 3” (it is “${value}”)`), true)
      game.sliders.set(id, n)
      return result(true)
    }
    case 'give': {
      const m = /^(.*?)(?:\s+(-?\d+(?:\.\d+)?))?$/.exec(value.trim())
      if (!m || !m[1]) return empty('thing to give (e.g. “coins 5”)')
      inventoryOf(game).add(m[1], m[2] ? Number(m[2]) : 1)
      return result(true)
    }
    case 'enable':
      if (!target) return missing()
      target.enabled = true
      return result(true)
    case 'disable':
      if (!target) return missing()
      target.enabled = false
      return result(true)
    case 'destroy':
      if (!target) return missing()
      if (!target.destroyed) target.destroy()
      return result(true)
    case 'checkpoint':
      setCheckpoint(game, here)
      return result(true)
  }
  if (!target) {
    warnOnce(source, `${source.name}: the link "${link.when} → ${link.do}" has no object to act on ("${link.target ?? ''}" is not in the scene).`)
    return missing()
  }
  let done = false
  for (const name of target.behaviors) {
    const api = target.get(name) as Record<string, unknown> | null
    const fn = api?.[link.do]
    if (typeof fn === 'function') {
      ;(fn as (by: Entity, value?: unknown, info?: unknown) => void).call(api, source, link.value, info)
      done = true
    }
  }
  if (!done) {
    warnOnce(source, `${source.name}: "${target.name}" can't "${link.do}" (none of its behaviors does that).`)
    return result(false, target.behaviors.length ? `its behaviors (${target.behaviors.slice(0, 4).join(', ')}) don't do “${link.do}”` : `it has no behaviors to do “${link.do}”`)
  }
  return result(true, target.enabled === false ? `but “${target.name}” is turned off, so it may not show` : undefined)
}

const warned = new WeakMap<Entity, Set<string>>()
function warnOnce(entity: Entity, message: string): void {
  let set = warned.get(entity)
  if (!set) warned.set(entity, (set = new Set()))
  if (set.has(message)) return
  set.add(message)
  console.warn(message)
}

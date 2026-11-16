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

// --- per game state -----------------------------------------------------------------------

interface KitState {
  inventory: InventoryImpl
  checkpoint: { scene: string; position: Vector3 } | null
  playerFrame: number
  player: Entity | null
}

const states = new WeakMap<object, KitState>()

function stateOf(game: Game): KitState {
  let s = states.get(game)
  if (!s) states.set(game, (s = { inventory: new InventoryImpl(), checkpoint: null, playerFrame: -1, player: null }))
  return s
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
  if (game.sceneMode === '2d') return null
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
  private map = new Map<string, InventoryItem>()
  private listeners = new Map<string, Set<(count: number, name: string) => void>>()

  private norm(name: string): string {
    return String(name ?? '').trim().toLowerCase()
  }
  count(name: string): number {
    return this.map.get(this.norm(name))?.count ?? 0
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
    this.add(name, -count)
    return true
  }
  set(name: string, count: number): void {
    this.add(name, count - this.count(name))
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
  private emit(k: string, count: number, name: string): void {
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

// --- checkpoints ---------------------------------------------------------------------------

/** Remembers where the player comes back after a defeat (Checkpoint does this when touched). */
export function setCheckpoint(game: Game, position: Vector3): void {
  stateOf(game).checkpoint = { scene: game.scenePath, position: position.clone() }
}

/** The checkpoint of the running scene, or null. */
export function checkpointOf(game: Game): Vector3 | null {
  const c = stateOf(game).checkpoint
  return c && c.scene === game.scenePath ? c.position : null
}

// --- links ---------------------------------------------------------------------------------

/** Actions every link can do without a behavior to do them (shared/gameplay/links.ts). */
export { GAME_ACTIONS } from '@shared/gameplay/links'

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
  for (const fn of [...(entityListeners.get(entity)?.get(event) ?? []), ...(entityListeners.get(entity)?.get('*') ?? [])]) {
    try {
      fn({ ...payload, event })
    } catch (error) {
      console.error(error)
    }
  }
  game.events.emit(event, payload)
  const links = entity.data<unknown>('links')
  if (!Array.isArray(links)) return
  for (const link of links as Link[]) {
    if (!link || typeof link !== 'object' || link.when !== event) continue
    try {
      runLink(game, entity, link, info)
    } catch (error) {
      console.warn(`${entity.name}: the link "${link.when} → ${link.do}" failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

/** The object a link names: its id, "self", "player", or a name. */
export function linkTarget(game: Game, source: Entity, target: string | null | undefined): Entity | null {
  if (!target || target === 'self') return source
  if (target === 'player') return findPlayer(game)
  return game.getEntity(target) ?? game.findByName(target)
}

/** Messages and other UI a link can show; the gameplay UI registers itself here. */
export const linkUI: { message?: (game: Game, text: string) => void } = {}

/** Does one link's action now. Returns false when nothing could do it (said once in the console). */
export function runLink(game: Game, source: Entity, link: Link, info: Record<string, unknown> = {}): boolean {
  const target = linkTarget(game, source, link.target)
  const value = link.value === undefined ? '' : String(link.value)
  const here = (target ?? source).getWorldPosition(new Vector3())
  switch (link.do) {
    case 'message':
      if (value) linkUI.message?.(game, value)
      return true
    case 'sound':
      game.sound.play(value || 'switch', { at: target ?? source })
      return true
    case 'effect':
      if (value) game.effects?.spawn(value, here)
      return true
    case 'spawn':
      if (value) game.spawn(value, { position: here })
      return true
    case 'scene':
      if (value) void game.loadScene(value.endsWith('.scene.json') ? value : `${value}.scene.json`)
      return true
    case 'slider': {
      const [id, v] = value.split('=').map((s) => s.trim())
      const n = Number(v)
      if (id && Number.isFinite(n)) game.sliders.set(id, n)
      return true
    }
    case 'give': {
      const m = /^(.*?)(?:\s+(-?\d+(?:\.\d+)?))?$/.exec(value.trim())
      if (m && m[1]) inventoryOf(game).add(m[1], m[2] ? Number(m[2]) : 1)
      return true
    }
    case 'enable':
      if (target) target.enabled = true
      return !!target
    case 'disable':
      if (target) target.enabled = false
      return !!target
    case 'destroy':
      if (target && !target.destroyed) target.destroy()
      return !!target
    case 'checkpoint':
      setCheckpoint(game, here)
      return true
  }
  if (!target) {
    warnOnce(source, `${source.name}: the link "${link.when} → ${link.do}" has no object to act on ("${link.target ?? ''}" is not in the scene).`)
    return false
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
  if (!done) warnOnce(source, `${source.name}: "${target.name}" can't "${link.do}" (none of its behaviors does that).`)
  return done
}

const warned = new WeakMap<Entity, Set<string>>()
function warnOnce(entity: Entity, message: string): void {
  let set = warned.get(entity)
  if (!set) warned.set(entity, (set = new Set()))
  if (set.has(message)) return
  set.add(message)
  console.warn(message)
}

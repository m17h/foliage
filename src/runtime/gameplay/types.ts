/**
 * Public types of the gameplay kit (health, damage, inventory, links), as
 * game code sees them through `engine` (`entity.health`, `game.inventory`).
 */
import type { Vector3 } from 'three'
import type { Entity } from '../api'
import type { DamageOutcome } from './rules'

export type { DamageOutcome } from './rules'

/** One hit. */
export interface DamageInfo {
  /** Health points taken (hearts: 1 = one heart). Default 1. */
  amount?: number
  /** Who or what did it (knockback pushes away from it; the hurt one turns on it). */
  from?: Entity | Vector3 | null
  /** Team of the attacker: things on the same team are not hurt (see `canHurt`). Default: `from`'s team. */
  team?: string
  /** How far it is pushed (1 = normal, 0 = not at all). Default 1. */
  knockback?: number
  /** What kind of hit: 'melee', 'shot', 'hazard', 'touch', 'fall', or anything. */
  kind?: string
  /** Hurts even during the moment of safety after a hit (falling into a pit). */
  ignoreSafe?: boolean
}

export interface HurtEvent {
  entity: Entity
  amount: number
  from: Entity | Vector3 | null
  kind: string
  /** Unit vector away from `from` in world space (zero when unknown). */
  push: Vector3
  knockback: number
}

/** `entity.health`: the Health behavior of an object. */
export interface HealthApi {
  readonly amount: number
  readonly max: number
  /** 0..1. */
  readonly fraction: number
  readonly defeated: boolean
  /** Can't be hurt right now (just hit, dodging). */
  readonly safe: boolean
  /** The team it is on ("player", "enemy", ""). */
  team: string
  /** Takes a hit; says what happened. */
  damage(info?: DamageInfo | number): DamageOutcome
  /** Gains health up to max; returns how much. */
  heal(amount: number): number
  /** Changes max (and fills up when `fill`). */
  setMax(max: number, fill?: boolean): void
  /** Defeated at once. */
  kill(): void
  /** Back from defeat with `amount` (default full). */
  revive(amount?: number): void
  /** Can't be hurt for `seconds` (dodges, respawns). */
  makeSafe(seconds: number): void
  /**
   * A block: while set, hits for which it returns true are blocked (no
   * damage, a smaller push). The character behaviors set it while blocking.
   */
  blocker: ((hit: DamageInfo & { from: Entity | Vector3 | null }) => boolean) | null
  /** 'hurt', 'healed', 'defeated', 'revived', 'blocked' or 'changed'. Returns a function that stops listening. */
  on(event: 'hurt' | 'healed' | 'defeated' | 'revived' | 'blocked' | 'changed', fn: (info: any) => void): () => void
}

/** One kind of thing the player carries: coins, keys, potions... */
export interface InventoryItem {
  /** Name as written on the card ("coins", "gold key"). */
  name: string
  count: number
  /** Icon: a built-in one ("coin", "key", "heart", "gem", "star", "potion", "arrow", "bomb", "apple", "scroll") or a project image. */
  icon: string
}

/**
 * `game.inventory`: counters and items the player carries, kept across
 * scenes for the whole run. Names are case-insensitive ("Coins" = "coins").
 */
export interface Inventory {
  count(name: string): number
  has(name: string, count?: number): boolean
  /** Adds (or with a negative count removes) and returns the new count. */
  add(name: string, count?: number, icon?: string): number
  /** Takes `count` if there are that many; false (and takes nothing) otherwise. */
  take(name: string, count?: number): boolean
  set(name: string, count: number): void
  readonly items: readonly InventoryItem[]
  /** Calls `fn(count, name)` when a counter changes ('*' for all). Returns a function that stops listening. */
  on(name: string, fn: (count: number, name: string) => void): () => void
  clear(): void
}

/** A link on an object: when it does `when`, `do` happens (to `target`, or to the game). */
export interface Link {
  when: string
  do: string
  target?: string | null
  value?: string | number | boolean
}

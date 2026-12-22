// How the pieces find each other. Events: 'strike' {x,z,size,radius}, 'rumble' {x,z,size,radius},
// 'complaint' {who,why}, 'wish-done' {id}, 'chapter' n, 'lamp-out', 'lamp-on', 'fan' true|false, 'evaporated'.
import type { Entity, Game } from 'engine'

export interface StormApi {
  readonly x: number
  readonly z: number
  readonly y: number
  readonly size: number
  readonly cap: number
  readonly radius: number
  readonly raining: boolean
  readonly rainX: number
  readonly rainZ: number
  readonly rainRadius: number
  readonly coffee: number
  readonly drinking: '' | 'sea' | 'coffee'
  grow(cm: number, softly?: boolean): void
  push(x: number, z: number): void
  setCap(cm: number): void
  cheer(): void
  freeze(on: boolean): void
  reform(): void
  glideTo(x: number, z: number): void
}
export interface WishApi {
  readonly active: boolean
  readonly done: boolean
  readonly progress: number
  readonly title: string
  readonly kind: string
  readonly chapter: number
  readonly minSize: number
  readonly at: { x: number; z: number }
  /** Granted in an earlier sitting. */
  readonly before: boolean
  setProgress(p: number): void
  complete(): void
  settle(): void
}
export interface FolkApi {
  say(text: string, seconds?: number): void
  cheer(seconds?: number): void
  readonly calm: boolean
}
export interface StoryApi {
  readonly chapter: number
  readonly dark: boolean
  readonly playing: boolean
  readonly complaints: number
  readonly granted: number
  readonly party: boolean
}

const one = <T>(game: Game, name: string): T | null => (game.findByBehavior(name)[0]?.get(name) as unknown as T) ?? null
export const storm = (game: Game) => one<StormApi>(game, 'Storm')
export const story = (game: Game) => one<StoryApi>(game, 'Forecast')
export const wish = (e: Entity) => e.get('Wish') as unknown as WishApi | null
export const folk = (e: Entity | null | undefined) => (e?.get('TinyPerson') as unknown as FolkApi) ?? null

/** Rain falling on a circle at (x, z): 0 none .. 1 right under a storm of ordinary size, more for a big one. */
export function rainOn(game: Game, x: number, z: number, radius: number): number {
  const s = storm(game)
  if (!s?.raining) return 0
  const reach = s.rainRadius + radius
  const d = Math.hypot(s.rainX - x, s.rainZ - z)
  return d > reach ? 0 : Math.min(1, (reach - d) / (radius * 0.9 + 0.2)) * (0.7 + s.size * 0.12)
}

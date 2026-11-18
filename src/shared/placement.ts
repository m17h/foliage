/**
 * Placement lint: things that should stand on something but don't. The
 * rules (what should stand, what may float) and the lines Claude reads live
 * here; the measuring is done where the colliders are (runtime/placement.ts
 * for objects, `tilePlacementIssues` below for a map's own trees and decor).
 *
 * What should stand, in a scene with gravity:
 *   - objects tagged "grounded"
 *   - bodies gravity pulls down (dynamic, gravityScale not 0) and the
 *     built-in walkers (PlatformerCharacter, Patroller, Enemy, ...)
 *   - 2D kit things that stand: trees, rocks, chests, doors, buildings,
 *     walking characters (not coins, gems, bats, vines, platforms, backdrops)
 * Never checked: anything tagged "floats" (flying enemies, hanging lamps,
 * secrets in walls), things on a 2D layer that scrolls at its own rate
 * (backdrops, foreground), cameras, lights, tile parts, and parts of another
 * object (a hat on a hero moves with the hero).
 */
import type { SceneDoc } from './scene'
import type { TilemapDoc } from './tilemap/format'
import type { TilemapData } from './tilemap/data'
import type { MapResolver } from './tilemap/autotile'
import { cellInfo } from './tilemap/query'

/** Opt out: an object tagged this may hover or sit where it is (no placement lines about it). */
export const FLOATS_TAG = 'floats'
/** Opt in: an object tagged this should stand on something (custom art the lint cannot guess). */
export const GROUNDED_TAG = 'grounded'

/** Built-in behaviors that walk on the ground under gravity. */
export const GROUND_WALKERS: ReadonlySet<string> = new Set(['PlatformerCharacter', 'Patroller', 'Enemy', 'Companion', 'Wanderer', 'ThirdPersonCharacter', 'FirstPersonCharacter'])

/** Gap (m) under something standing still before it counts as floating (a pixel or two of art is fine). */
export const FLOAT_GAP = 0.08
/** Gap (m) under something gravity pulls before it is worth a line (it drops when play starts). */
export const DROP_GAP = 0.5
/** How deep (m) something may sit in solid ground or a wall before it counts as stuck inside. */
export const SINK_DEPTH = 0.12
/** How far down (m) the lint looks for ground. */
export const LOOK_DOWN = 40

/** Kit items that never stand on the ground (they float, hang, are ground themselves or are backdrops). */
const KIT_FLOATING: ReadonlySet<string> = new Set([
  // platformer pieces: ground themselves, or hanging, or backdrops
  'platform-grass', 'platform-grass-small', 'platform-wood', 'platform-stone', 'moving-platform', 'ladder', 'vines',
  'bg-trees', 'bg-hills', 'bg-hills-far', 'bg-mountains',
  // flying or hanging creatures
  'bat', 'spider',
  // wall-mounted, on furniture, or ground pieces themselves
  'torch', 'banner', 'candle', 'shelf', 'lever', 'lever-on', 'ramp', 'stairs-up', 'stairs-down',
  'roof-piece', 'chimney', 'house-wall', 'house-wall-window', 'house-wall-door', 'bridge', 'bridge-vertical', 'bridge-rail',
])
/** Kit categories whose things stand (items: coins, gems and keys float on purpose). */
const KIT_STANDING_CATEGORIES: ReadonlySet<string> = new Set(['nature', 'village', 'indoor', 'characters'])
const KIT_STANDING_PLATFORMER: ReadonlySet<string> = new Set(['spring', 'checkpoint', 'exit-door', 'spike-row'])

/** Whether a 2D kit item stands on the ground (side view). `flat` items lie on the ground: they stand too. */
export function kitItemStands(item: { id: string; category: string }): boolean {
  if (KIT_FLOATING.has(item.id)) return false
  if (item.category === 'platformer') return KIT_STANDING_PLATFORMER.has(item.id)
  return KIT_STANDING_CATEGORIES.has(item.category)
}

/**
 * Who a collider's object is, as told: a part of a placed copy (a crate's "Body") is told as the
 * copy ("Crate 3"), anything else as itself.
 */
export function ownerOf(doc: Pick<SceneDoc, 'entities'>): (id: string) => { id: string; name: string } {
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  return (id) => {
    for (let e = byId.get(id), d = 0; e && d < 64; e = e.parent ? byId.get(e.parent) : undefined, d++) {
      if ((e.components as { copyOf?: unknown }).copyOf) return { id: e.id, name: e.name }
    }
    const self = byId.get(id)
    return { id, name: self?.name ?? id }
  }
}

// --- lines ---------------------------------------------------------------------------------------

export type PlacementProblem =
  /** Stands still in the air: `gap` m above the nearest ground below (null: nothing below). */
  | { kind: 'floats'; gap: number | null }
  /** Gravity pulls it: it drops `gap` m when play starts (null: falls out of the world). */
  | { kind: 'drops'; gap: number | null }
  /** Sits `depth` m inside `what` (a map's solid tiles or a named object; null depth: a pickup whose middle is inside). */
  | { kind: 'inside'; depth: number | null; what: string }
  /** Outside the map's area. */
  | { kind: 'outside'; map: string }
  /** A pickup no one can get to (from the level generator's reachability check). */
  | { kind: 'unreachable' }
  /** Side view: a pit of the map a short hop can't climb out of (cells `x0`..`x1` on row `row`), from the reach check. */
  | { kind: 'pit'; x0: number; x1: number; row: number }
  /**
   * 3D: the player can walk (or jump) off the world from its start, reaching `edge` with nothing below;
   * `over` is a wall on the way that its jump clears (`clears` m above the ground), null through a gap or an open edge.
   */
  | { kind: 'escapes'; edge: [number, number, number]; over: { name: string; height: number } | null; clears: number; between?: readonly string[] }
  /**
   * 3D: a wall that holds the player in can be climbed from `from` (a crate or prop next to it): from its
   * top (`top` m, `gap` m from the wall) the jump reaches `reaches` m, over the wall's top (`wallTop`).
   * `away`: how far from the wall the prop no longer lets a running jump onto it.
   */
  | { kind: 'climbable'; from: { id: string; name: string }; top: number; gap: number; wallTop: number; reaches: number; away: number }
  /** 3D: looks like a wall or fence but has no collision (everything walks through it). */
  | { kind: 'passable' }

export interface PlacementIssue {
  id: string
  name: string
  /** Where it is in the scene file (world meters). */
  at: [number, number, number]
  problem: PlacementProblem
}

const m = (v: number) => `${Math.round(v * 100) / 100} m`
const where = (at: readonly number[], planar: boolean) => `[${(planar ? at.slice(0, 2) : at).map((v) => Math.round(v * 100) / 100).join(', ')}]`

/** One short line for an object. */
export function issueLine(issue: PlacementIssue, planar: boolean): string {
  const who = `"${issue.name}" (${issue.id}) at ${where(issue.at, planar)}`
  const p = issue.problem
  switch (p.kind) {
    case 'floats':
      return p.gap === null ? `${who} stands on nothing (no ground below)` : `${who} floats ${m(p.gap)} above the ground`
    case 'drops':
      return p.gap === null ? `${who} has no ground below: it falls out of the world` : `${who} starts ${m(p.gap)} above the ground (drops when play starts)`
    case 'inside':
      return p.depth === null ? `${who} is inside ${p.what}: it can't be reached` : `${who} is ${m(p.depth)} inside ${p.what}`
    case 'outside':
      return `${who} is outside the map ${p.map}`
    case 'unreachable':
      return `${who} can't be reached from the start`
    case 'pit':
      return `${who} has a pit a short hop can't climb out of at cells ${p.x0}-${p.x1}, row ${p.row}: a player who taps jump is stuck in it. Give it a step one cell high or make it one cell deep`
    case 'escapes': {
      const between = p.between ?? []
      const how = p.over
        ? `jumping over "${p.over.name}" (${m(p.over.height)} tall; the jump clears ${m(p.clears)})`
        : between.length >= 2 ? `through the gap between "${between[0]}" and "${between[1]}"` : between.length === 1 ? `through a gap by "${between[0]}"` : 'through a gap or an open edge'
      return `${who} can leave the playable area: ${how} it reaches ${where(p.edge, planar)} with nothing below. Close it with something the player can see: walls, a fence or rocks taller than ${m(Math.ceil((p.clears + 0.3) * 10) / 10)} that overlap at the corners, or on a terrain a rim of steep land at its edge (terrain_edit rim), a cliff or water. Avoid invisible walls in open land; off the world it falls and respawns`
    }
    case 'climbable':
      return `${who} holds the player in but can be climbed from "${p.from.name}" (${p.from.id}): from its top (${m(p.top)} up, ${m(p.gap)} from the wall) the jump reaches ${m(p.reaches)}, ${m(p.reaches - p.wallTop)} over the wall's top (${m(p.wallTop)}), and past the wall it leaves the playable area. Make the wall taller than ${m(Math.ceil((p.reaches + 0.1) * 10) / 10)} or keep "${p.from.name}" more than ${m(Math.ceil(p.away * 10) / 10)} from it`
    case 'passable':
      return `${who} looks like a wall but has no collision: everything walks through it (add a static body and collider)`
  }
}

/** A map's own trees and decor that are misplaced (cell coordinates as the tilemap tools use them). */
export interface TileIssue {
  x: number
  y: number
  terrain: string
  problem: 'floats' | 'slope' | 'inside' | 'outside'
}

const TILE_WORDS: Record<TileIssue['problem'], string> = {
  floats: 'not on ground',
  slope: 'on a slope, not flat ground',
  inside: 'overlapping solid ground',
  outside: 'partly outside the map',
}

/** Lines for one map: per terrain and problem, the first few cells. */
export function tileIssueLines(map: string, issues: readonly TileIssue[], perLine = 6): string[] {
  const groups = new Map<string, TileIssue[]>()
  for (const i of issues) {
    const key = `${i.terrain}\u0000${i.problem}`
    const list = groups.get(key)
    if (list) list.push(i)
    else groups.set(key, [i])
  }
  return [...groups.values()].map((list) => {
    const first = list[0]!
    const cells = list.slice(0, perLine).map((i) => `(${i.x},${i.y})`).join(' ')
    const more = list.length > perLine ? ` +${list.length - perLine} more` : ''
    return `map ${map}: ${list.length} ${first.terrain} ${TILE_WORDS[first.problem]} at cells ${cells}${more}`
  })
}

/** The report Claude reads: the lines, at most `max`, and how to opt out. Empty when all is well. */
export function placementLines(objects: readonly PlacementIssue[], tiles: readonly string[], planar: boolean, max = 10): string[] {
  const lines = [...objects.map((i) => issueLine(i, planar)), ...tiles]
  if (!lines.length) return []
  const shown = lines.slice(0, max)
  if (lines.length > max) shown.push(`…and ${lines.length - max} more`)
  return shown
}

/** Said once under the lines. */
export const PLACEMENT_HINT = `Move them onto the ground (or out of walls); when the object they are inside is what's misplaced (a leftover ground strip), move or delete that instead; tag "${FLOATS_TAG}" on things meant to hover.`

// --- a map's own trees and decor -------------------------------------------------------------------

/** Side view decor that grows on the ground (vines, chains and torches hang; spikes may sit anywhere). */
const GROUND_DECOR: ReadonlySet<string> = new Set(['grass-tufts', 'side-flowers', 'side-rocks', 'side-mushrooms'])

/**
 * Trees, bushes and ground decor painted on a map that are misplaced. Side
 * view: a tree (object terrain, anchored at its bottom middle cell) needs
 * flat solid ground under its trunk and no solid ground inside its picture;
 * ground decor needs ground under it and must not be inside ground. Both
 * views: an object's picture must lie inside the map. Pure and cheap: one
 * pass over the map's painted cells.
 */
export function tilePlacementIssues(doc: TilemapDoc, data: TilemapData, r: MapResolver): TileIssue[] {
  const out: TileIssue[] = []
  const side = doc.view === 'side'
  const info = (x: number, y: number) => cellInfo(doc, data, r, x, y)
  const solidAt = (x: number, y: number) => {
    const c = info(x, y)
    return c.blocks || c.slope !== null
  }
  for (let li = 0; li < doc.layers.length; li++) {
    const chunks = data.layers[li]
    if (!chunks) continue
    for (const [key, cells] of chunks) {
      const cx = key % 65536
      const cy = Math.floor(key / 65536)
      for (let i = 0; i < cells.length; i++) {
        const v = cells[i]!
        if (!v) continue
        const t = r.terrainOf(v)
        if (!t) continue
        const kind = t.spec.kind
        if (kind !== 'object' && !(side && kind === 'decor' && GROUND_DECOR.has(t.spec.id))) continue
        const x = cx * 32 + (i & 31)
        const y = cy * 32 + (i >> 5)
        if (!data.inside(x, y)) continue
        const issue = (problem: TileIssue['problem']) => out.push({ x, y, terrain: t.id, problem })
        if (kind === 'decor') {
          const own = info(x, y)
          if (own.blocks) issue('inside')
          else if (!solidAt(x, y + 1) && !info(x, y + 1).oneWay) issue('floats')
          continue
        }
        const [w, h] = t.spec.footprint ?? [1, 1]
        const left = x - Math.floor(w / 2)
        const top = y - (h - 1)
        if (left < 0 || top < 0 || left + w > data.width) {
          issue('outside')
          continue
        }
        if (!side) continue
        // The trunk: the middle column (two for an even width).
        const trunk = w % 2 ? [x] : [x - 1, x]
        let inside = false
        for (let yy = top; yy <= y && !inside; yy++) for (let xx = left; xx < left + w; xx++) if (solidAt(xx, yy)) { inside = true; break }
        if (inside) { issue('inside'); continue }
        const under = trunk.map((xx) => info(xx, y + 1))
        if (under.some((c) => c.slope !== null)) issue('slope')
        else if (under.some((c) => !c.blocks && !c.oneWay)) issue('floats')
      }
    }
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x)
}

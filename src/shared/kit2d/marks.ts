/**
 * The contract between maps and the 2D kit's sets: a map (a tilemap's
 * starting map, the place brush, the AI) says WHERE things belong with
 * marks; the kit's sets say WHAT goes there (`dressMarks` in sets.ts).
 *
 * Coordinates are world meters, y up (a 2D scene's XY plane). A tile is
 * one meter in both looks. Anchors follow the kit's rule: the pivot is at
 * the feet, the bottom-center of the footprint's front edge.
 */

export const MARK_KINDS = [
  'player-start',
  'building',
  'door',
  'yard',
  'plaza',
  'path',
  'forest-edge',
  'room',
  'camp',
  'field',
  'water-edge',
  'clearing',
  'tree',
  'prop',
  'enemy',
  'item',
  'chest',
  'spawn',
  'exit',
] as const
export type MarkKind = (typeof MARK_KINDS)[number]

export type Facing = 'up' | 'down' | 'left' | 'right'

/** An axis-aligned rectangle in world meters: x, y = its lower-left corner. */
export interface MarkRect {
  x: number
  y: number
  w: number
  h: number
}

export interface Mark {
  kind: MarkKind
  /** Optional id (e.g. ties a door to its building). */
  id?: string
  /** A point mark (door, camp, tree, prop, enemy, item, chest, spawn, exit, player-start). */
  at?: [number, number]
  /** An area (building, yard, plaza, room, field, clearing). */
  rect?: MarkRect
  /** A line (path, forest-edge, water-edge), in order. */
  points?: [number, number][]
  /** Which way it faces: a building's door side (default down), a door's outward side. */
  facing?: Facing
  /** forest-edge: which side of the line the forest is on (relative to walking along `points`). */
  side?: 'left' | 'right'
  /** Ask for a set by name ("village-square") instead of the kind's default. */
  set?: string
  /** A specific kit item for `prop`, `tree`, `enemy`, `item`, `chest`, `building` marks ("oak", "cottage"). */
  item?: string
}

export interface DressOptions {
  look: 'classic' | 'rich'
  view: 'top' | 'side'
  seed?: number
  /** Restrict to these sets (by name). */
  sets?: string[]
  /** True where nothing may be placed (solid tiles, water, other placements the map made). World meters. */
  blocked?: (x: number, y: number) => boolean
  /** How full to dress (0..1, default 0.6). */
  density?: number
}

export interface Placement {
  /** Reusable object source: "2D kit/<id>" (resolved to the look and view by the caller or `kitObjectPath`). */
  source: string
  /** The item's feet (its pivot), world meters. */
  x: number
  y: number
  flipX?: boolean
  /** Which mark made it (index into the marks given). */
  mark?: number
}

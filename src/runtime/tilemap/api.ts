/**
 * What game code sees of a tilemap (`game.tilemap`, `entity.tilemap`).
 * Positions are WORLD coordinates (meters, y up) unless a name says cell;
 * a cell is one meter. Cells count x right and y DOWN from the map's
 * top-left cell, as in the map file and the AI's text grids.
 *
 *   const info = game.tilemap?.infoAt(p.x, p.y)        // { terrain: 'water', blocks: true, ... }
 *   const path = game.tilemap?.findPath(enemy.position, player.position)
 *   game.tilemap?.setTerrain(x, y, 'path')              // a door opens, crops grow
 *   for (const plot of game.tilemap?.places('building') ?? []) ...
 */
import type { Vector2, Vector3 } from 'three'

export interface TileInfo {
  /** The terrain underfoot (top layer that is not decoration), or ''. */
  terrain: string
  /** What each layer holds there, top first. */
  layers: { layer: string; terrain: string }[]
  blocks: boolean
  oneWay: boolean
  ladder: boolean
  /** Water at this very point (seen from above, a shore tile of the project's own may be wet in a corner only). */
  water: boolean
  hazard: boolean
  /** Side view ramps: which way it rises, or null. */
  slope: 'right' | 'left' | null
  /** Footstep sound surface: grass, dirt, stone, wood, sand, snow, water, metal. */
  surface: string
  /** Path-finding cost (1 normal, below 1 preferred like roads, above 1 avoided). */
  cost: number
}

export interface MapPlace {
  id: string
  kind: string
  tags: string[]
  facing: string | null
  side: string | null
  /** Cells (x right, y down). */
  cell: { x: number; y: number; w: number; h: number }
  /** World point: bottom-center of a footprint (on its door side), the bottom-center of a point's cell. */
  world: Vector3
  /** World size of a footprint. */
  size: Vector2
  /** World points of a line place (paths, edges, exits). */
  points: Vector3[]
}

export interface FindSpotOptions {
  /** Cells the spot must have free [w, h] (default [1, 1]). */
  size?: [number, number]
  /** Near this world point (or [x, y] world). */
  near?: Vector3 | [number, number]
  /** Within this many cells of `near` (default 12). */
  radius?: number
  /** Only on these terrains. */
  on?: string[]
  /** Not on these terrains (default: path and water are avoided). */
  avoid?: string[]
  /** Inside a marked place of this kind (and tag). */
  kind?: string
  tag?: string
  seed?: number
}

export interface PathOptions {
  /** Moves diagonally too (default true; never cuts corners). */
  diagonal?: boolean
  /** Terrains to keep off. */
  avoid?: string[]
  /** Give up after visiting this many cells. */
  maxCells?: number
  /** Same as maxCells. */
  maxSteps?: number
  /** Half width of what walks, m (default 0.3): wider than half a cell keeps off cells next to blocked ones. */
  radius?: number
}

export interface Tilemap {
  /** True once the map is loaded. */
  readonly ready: boolean
  /** Cells across and down. */
  readonly width: number
  readonly height: number
  /** 'top' (seen from above) or 'side' (platformer). */
  readonly kind: string
  /** The cell at a world point ({ x, y } cells; may be outside the map). */
  cellAt(x: number, y: number): { x: number; y: number }
  /** World point at the center of a cell. */
  cellToWorld(cx: number, cy: number, target?: Vector3): Vector3
  /** What is at a world point (all layers). */
  infoAt(x: number, y: number): TileInfo
  /** The terrain painted on a layer (default: underfoot) at a world point, or ''. */
  terrainAt(x: number, y: number, layer?: string): string
  /** Same as terrainAt, or the explicit tile's name. */
  tileAt(x: number, y: number, layer?: string): string
  /** True where a character can walk (top-down: not blocked, not a hazard). */
  isWalkable(x: number, y: number): boolean
  /** Solid tiles, and things already placed there with `markBlocked`. */
  blocked(x: number, y: number): boolean
  /** Marks cells as taken by something placed (findSpot and paths keep off). World point and size in cells. */
  markBlocked(x: number, y: number, size?: [number, number], blocked?: boolean): void
  /** World points from near `from` to `to` along walkable cells (cell centers, first step to goal), or null. */
  findPath(from: { x: number; y: number } | [number, number], to: { x: number; y: number } | [number, number], options?: PathOptions): Vector3[] | null
  /** Same as isWalkable; `radius` (m, default 0.3) also keeps that far from blocked cells. */
  walkable(x: number, y: number, radius?: number): boolean
  /** Changes a cell while playing (world point; `terrain` '' clears). Pictures, colliders and paths follow. */
  setTerrain(x: number, y: number, terrain: string, layer?: string): void
  /** Fills a rectangle of cells (cell coordinates) with a terrain ('' clears). */
  fillCells(cx: number, cy: number, w: number, h: number, terrain: string, layer?: string): void
  /** Marked places (player start, building plots, prop spots...), optionally of a kind and tag. */
  places(kind?: string, tag?: string): MapPlace[]
  /** One marked place by id. */
  place(id: string): MapPlace | null
  /** A free spot for something of `size` cells, or null. */
  findSpot(options?: FindSpotOptions): { x: number; y: number; world: Vector3 } | null
  /** Calls `fn` after cells change (while playing). Returns a function that stops it. */
  onChange(fn: (cells: { x: number; y: number; w: number; h: number }) => void): () => void
}

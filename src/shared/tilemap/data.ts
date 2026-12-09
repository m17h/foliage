/**
 * A tilemap's cells in memory: per layer, chunks of 32 x 32 cell values
 * (Uint16: 0 empty, 1..255 a terrain, 256.. an explicit tile; see
 * format.ts). Chunks are made when first written, so an empty 4096 x 4096
 * map costs nothing. Every write marks its chunk dirty (to save) and tells
 * listeners which chunks changed (views redraw them, colliders rebuild).
 */
import { CHUNK, type TilemapDoc } from './format'

export type ChunkKey = number
export const chunkKey = (cx: number, cy: number): ChunkKey => cy * 65536 + cx
export const chunkOf = (key: ChunkKey): [number, number] => [key % 65536, Math.floor(key / 65536)]

export const EMPTY = 0
export const TILE_BASE = 256

/** How far a cell's picture looks at other cells (side-view shading reaches about 9 cells): edits redraw chunks this near. */
export const PICTURE_REACH = 10

export type ChunkListener = (keys: ReadonlySet<ChunkKey>) => void

export class TilemapData {
  /** Per layer index: chunk key -> cells (row-major, 32 x 32). */
  readonly layers: Map<ChunkKey, Uint16Array>[]
  readonly chunksX: number
  readonly chunksY: number
  /** Chunks changed since the last save. */
  readonly dirty = new Set<ChunkKey>()
  readonly listeners = new Set<ChunkListener>()
  /** Bumped on every change (cheap "did anything change" checks). */
  version = 0
  /** Called once before each write to a chunk's cells (undo snapshots taken only of what changes). */
  beforeWrite: ((key: ChunkKey) => void) | null = null
  /** Also called before each write to a chunk's cells, kept whatever `beforeWrite` is set to (the editor's live link to a running game). */
  readonly writeHooks = new Set<(key: ChunkKey) => void>()
  private pending: Set<ChunkKey> | null = null
  private batchDepth = 0

  constructor(
    readonly width: number,
    readonly height: number,
    layerCount: number,
  ) {
    this.layers = Array.from({ length: layerCount }, () => new Map())
    this.chunksX = Math.ceil(width / CHUNK)
    this.chunksY = Math.ceil(height / CHUNK)
  }

  static forDoc(doc: TilemapDoc): TilemapData {
    return new TilemapData(doc.size[0], doc.size[1], doc.layers.length)
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height
  }

  get(layer: number, x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return EMPTY
    const chunk = this.layers[layer]?.get(chunkKey(x >> 5, y >> 5))
    return chunk ? chunk[(y & 31) * CHUNK + (x & 31)]! : EMPTY
  }

  /** The chunk's cells (null when it was never written). */
  chunk(layer: number, key: ChunkKey): Uint16Array | null {
    return this.layers[layer]?.get(key) ?? null
  }

  /** Sets one cell; true when it changed. */
  set(layer: number, x: number, y: number, value: number): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false
    const map = this.layers[layer]
    if (!map) return false
    const key = chunkKey(x >> 5, y >> 5)
    let chunk = map.get(key)
    const i = (y & 31) * CHUNK + (x & 31)
    if (!chunk) {
      if (value === EMPTY) return false
      this.willWrite(key)
      chunk = new Uint16Array(CHUNK * CHUNK)
      map.set(key, chunk)
    } else {
      if (chunk[i] === value) return false
      this.willWrite(key)
    }
    chunk[i] = value
    this.changed(key)
    // Pictures depend on neighbours (side-view depth shading on cells up to PICTURE_REACH away):
    // a cell near a chunk border changes the next chunk's pictures too.
    const lx = x & 31
    const ly = y & 31
    const R = PICTURE_REACH
    if (lx < R || lx > 31 - R || ly < R || ly > 31 - R) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx * R
        const ny = y + dy * R
        if ((dx || dy) && this.inside(nx, ny) && (nx >> 5 !== x >> 5 || ny >> 5 !== y >> 5)) this.touched(chunkKey(nx >> 5, ny >> 5))
      }
    }
    return true
  }

  /** Replaces a whole chunk of one layer (loading, undo). */
  setChunk(layer: number, key: ChunkKey, cells: Uint16Array | null): void {
    const map = this.layers[layer]
    if (!map) return
    this.willWrite(key)
    if (!cells || cells.every((v) => v === EMPTY)) map.delete(key)
    else map.set(key, cells)
    this.changed(key)
    const [cx, cy] = chunkOf(key)
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx
      const ny = cy + dy
      if ((dx || dy) && nx >= 0 && ny >= 0 && nx < this.chunksX && ny < this.chunksY) this.touched(chunkKey(nx, ny))
    }
  }

  private willWrite(key: ChunkKey): void {
    this.beforeWrite?.(key)
    for (const fn of this.writeHooks) fn(key)
  }

  /** Groups many writes into one notification. */
  batch<T>(fn: () => T): T {
    this.batchDepth++
    try {
      return fn()
    } finally {
      this.batchDepth--
      if (this.batchDepth === 0) this.flush()
    }
  }

  private changed(key: ChunkKey): void {
    this.dirty.add(key)
    this.touched(key)
  }

  /** A chunk's pictures must be redrawn (it, or a neighbour on its border, changed). */
  touched(key: ChunkKey): void {
    this.version++
    ;(this.pending ??= new Set()).add(key)
    if (this.batchDepth === 0) this.flush()
  }

  private flush(): void {
    const keys = this.pending
    this.pending = null
    if (!keys?.size) return
    for (const fn of this.listeners) fn(keys)
  }

  /** Every chunk key that holds anything in any layer. */
  usedChunks(): Set<ChunkKey> {
    const out = new Set<ChunkKey>()
    for (const map of this.layers) for (const key of map.keys()) out.add(key)
    return out
  }

  /** A copy of every layer's chunk (undo snapshots). */
  snapshotChunk(key: ChunkKey): (Uint16Array | null)[] {
    return this.layers.map((map) => {
      const c = map.get(key)
      return c ? c.slice() : null
    })
  }

  restoreChunk(key: ChunkKey, cells: readonly (Uint16Array | null)[]): void {
    this.batch(() => cells.forEach((c, layer) => this.setChunk(layer, key, c ? c.slice() : null)))
  }

  /** Counts of each value in a layer (summaries). */
  counts(layer: number): Map<number, number> {
    const out = new Map<number, number>()
    for (const chunk of this.layers[layer]?.values() ?? []) for (const v of chunk) if (v) out.set(v, (out.get(v) ?? 0) + 1)
    return out
  }

  /** A layer added or removed in the description: keeps the others' cells. */
  withLayers(order: readonly (number | null)[]): TilemapData {
    const next = new TilemapData(this.width, this.height, order.length)
    order.forEach((from, i) => {
      if (from === null) return
      for (const [k, c] of this.layers[from] ?? []) next.layers[i]!.set(k, c)
    })
    return next
  }
}

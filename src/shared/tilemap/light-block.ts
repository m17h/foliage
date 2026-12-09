/**
 * Which tiles block 2D light (shadows, layers2d/shadows.ts): walls and solid
 * tiles on layers that collide, except water, slopes and one-way platforms,
 * and except terrains marked `blocksLight: false` (or a map marked so).
 *
 * A blocking cell also says how deep light reaches into it from the side that
 * faces the light (cells): a top-down wall's face is lit to its height (the
 * south face of a dungeon wall under a torch), side-view ground one cell (its
 * grassy rim), so walls never turn black where light falls on them.
 *
 * Pure and cheap: `LightBlockGrid` keeps one byte per cell per 32 x 32 chunk
 * and works a chunk out again only when its cells changed.
 */
import { CHUNK, type TilemapDoc } from './format'
import { chunkKey, type ChunkKey, type TilemapData } from './data'
import { faceRow, type MapResolver } from './autotile'

/** The map's tiles block light at all (its `blocksLight`, default true). */
export function mapBlocksLight(doc: Pick<TilemapDoc, 'blocksLight'>): boolean {
  return doc.blocksLight !== false
}

/** A terrain blocks light when it is solid (its own `blocksLight` can turn that off). */
export function terrainBlocksLight(doc: Pick<TilemapDoc, 'terrains'>, terrainId: string): boolean {
  return doc.terrains.find((t) => t.id === terrainId)?.blocksLight !== false
}

/**
 * How deep light reaches into the cell (x, y) from the side facing it, in
 * cells, when the cell blocks light; 0 when light passes it.
 */
export function cellLightBlock(doc: TilemapDoc, data: TilemapData, r: MapResolver, x: number, y: number): number {
  if (!data.inside(x, y)) return 0
  for (let li = doc.layers.length - 1; li >= 0; li--) {
    const layer = doc.layers[li]!
    if (!layer.collide || !layer.visible) continue
    const v = data.get(li, x, y)
    if (!v) continue
    const t = r.terrainOf(v)
    const m = r.meaningOfValue(v)
    if (!m) continue
    const kind = t?.spec.kind
    if (m.floor) return 0
    if (!m.blocks || m.water || m.oneWay || kind === 'slope') continue
    if (t && doc.terrains[t.index]?.blocksLight === false) continue
    if (kind === 'cliff' && faceRow(data, r, li, x, y, 'cliff', t!.spec.height ?? 2) < 0) continue
    // Seen from above, a wall's face is as tall as the wall; side view and everything else: one cell.
    return doc.view === 'top' && (kind === 'wall' || kind === 'cliff') ? Math.max(1, t!.spec.height ?? 2) : 1
  }
  return 0
}

/** Bytes per cell: 0 light passes, else depth (cells) * DEPTH_SCALE. */
export const DEPTH_SCALE = 32

/** Light-blocking cells of one map, per chunk, kept up to date with its cells. */
export class LightBlockGrid {
  private readonly chunks = new Map<ChunkKey, Uint8Array>()
  private readonly listener = (keys: ReadonlySet<ChunkKey>) => {
    for (const k of keys) {
      // A cell's answer looks at the cells below it (wall faces): neighbours change too.
      this.chunks.delete(k)
      this.chunks.delete(k + 65536)
      this.chunks.delete(k - 65536)
    }
    this.version++
  }
  /** Bumped when any cell's answer may have changed. */
  version = 0

  constructor(
    readonly doc: TilemapDoc,
    readonly data: TilemapData,
    readonly resolver: MapResolver,
  ) {
    data.listeners.add(this.listener)
  }

  /** The cell's byte (see DEPTH_SCALE); 0 outside the map. */
  at(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.data.width || y >= this.data.height || !mapBlocksLight(this.doc)) return 0
    const cx = x >> 5
    const cy = y >> 5
    const key = chunkKey(cx, cy)
    let chunk = this.chunks.get(key)
    if (!chunk) {
      chunk = new Uint8Array(CHUNK * CHUNK)
      const any = this.data.layers.some((l) => l.has(key)) || this.data.layers.some((l) => l.has(chunkKey(cx, cy + 1)))
      if (any) {
        for (let j = 0; j < CHUNK; j++) {
          for (let i = 0; i < CHUNK; i++) {
            const d = cellLightBlock(this.doc, this.data, this.resolver, cx * CHUNK + i, cy * CHUNK + j)
            chunk[j * CHUNK + i] = Math.min(255, Math.round(d * DEPTH_SCALE))
          }
        }
      }
      this.chunks.set(key, chunk)
    }
    return chunk[(y & 31) * CHUNK + (x & 31)]!
  }

  dispose(): void {
    this.data.listeners.delete(this.listener)
    this.chunks.clear()
  }
}

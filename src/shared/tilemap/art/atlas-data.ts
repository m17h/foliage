/**
 * A built-in atlas as plain data: what a worker posts back and what is kept
 * between sessions (pixels as buffers, the layout as text).
 */
import type { TilemapLook, TilemapView } from '../format'
import { builtinTerrain } from '../terrains'
import type { AtlasPic, AtlasSlot, TerrainPics, TileAtlas } from './atlas'

export interface AtlasData {
  version: number
  look: TilemapLook
  view: TilemapView
  tile: number
  width: number
  height: number
  pixels: ArrayBuffer
  normals: ArrayBuffer
  /** Slots, pictures and terrains, as JSON. */
  layout: string
  buildMs: number
  /** The game palette it was drawn in ('' or absent: the kit's colors). */
  palette?: string
}

interface TerrainLayout extends Omit<TerrainPics, 'spec' | 'blob' | 'blobs'> {
  blobs: number[][]
}

interface Layout {
  slots: AtlasSlot[]
  pics: AtlasPic[]
  terrains: TerrainLayout[]
}

export function atlasToData(atlas: TileAtlas, version: number): AtlasData {
  const terrains: TerrainLayout[] = []
  for (const t of atlas.terrains.values()) {
    const { spec: _spec, blob: _blob, blobs, ...rest } = t
    terrains.push({ ...rest, blobs: (blobs ?? []).map((b) => Array.from(b)) })
  }
  const layout: Layout = { slots: atlas.slots, pics: atlas.pics, terrains }
  return {
    version,
    look: atlas.look,
    view: atlas.view,
    tile: atlas.tile,
    width: atlas.width,
    height: atlas.height,
    pixels: atlas.pixels.slice().buffer,
    normals: atlas.normals.slice().buffer,
    layout: JSON.stringify(layout),
    buildMs: atlas.buildMs,
    palette: atlas.palette ?? '',
  }
}

/** The atlas back from its data; null when it does not fit (another version, a damaged copy). */
export function atlasFromData(data: AtlasData, version: number): TileAtlas | null {
  try {
    if (data.version !== version) return null
    const size = data.width * data.height * 4
    if (data.pixels.byteLength !== size || data.normals.byteLength !== size) return null
    const layout = JSON.parse(data.layout) as Layout
    const terrains = new Map<string, TerrainPics>()
    for (const t of layout.terrains) {
      const spec = builtinTerrain(t.id)
      if (!spec) return null
      const blobs = t.blobs.map((b) => Int32Array.from(b))
      terrains.set(t.id, { ...t, spec, blobs, blob: blobs[0] ?? new Int32Array(256).fill(-1) })
    }
    return {
      look: data.look,
      view: data.view,
      tile: data.tile,
      width: data.width,
      height: data.height,
      pixels: new Uint8ClampedArray(data.pixels),
      normals: new Uint8ClampedArray(data.normals),
      slots: layout.slots,
      pics: layout.pics,
      terrains,
      buildMs: data.buildMs,
      palette: data.palette ?? '',
    }
  } catch {
    return null
  }
}

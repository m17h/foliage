/**
 * Whether a tile map's walls and solid tiles block 2D light (shadows), for
 * the whole map and per terrain. One undo step each, like the map's other
 * settings (actions.ts).
 */
import type { TilemapDoc } from '@shared/tilemap/format'
import { getTilemap, tilemapDocChanged } from './store'
import { pushWorldStep } from '@/terrain/store'

function setDoc(file: string, label: string, change: (doc: TilemapDoc) => TilemapDoc): void {
  const map = getTilemap(file)
  if (!map) return
  const before = map.doc
  const after = change(before)
  if (after === before) return
  const set = (doc: TilemapDoc) => {
    const m = getTilemap(file)
    if (!m) return
    m.doc = doc
    tilemapDocChanged(file)
  }
  set(after)
  pushWorldStep(file, label, { undo: () => set(before), redo: () => set(after) })
}

/** The map's walls and solid tiles block light (true: the default, written as nothing). */
export function setTilemapBlocksLight(file: string, on: boolean): void {
  setDoc(file, on ? 'Walls block light' : 'Light passes walls', (doc) => {
    if ((doc.blocksLight !== false) === on) return doc
    const { blocksLight: _old, ...rest } = doc
    return on ? rest : { ...rest, blocksLight: false }
  })
}

/** Steps of one cell in this terrain's edge as straight diagonals, or as its square pieces. */
export function setTerrainDiagonals(file: string, terrainId: string, on: boolean): void {
  setDoc(file, on ? 'Straight diagonals' : 'Square steps', (doc) => ({ ...doc, terrains: doc.terrains.map((t) => (t.id === terrainId ? { ...t, diagonals: on } : t)) }))
}

/** One terrain's solid tiles block light (true: the default, written as nothing). */
export function setTerrainBlocksLight(file: string, terrainId: string, on: boolean): void {
  setDoc(file, on ? 'Terrain blocks light' : 'Light passes terrain', (doc) => {
    const index = doc.terrains.findIndex((t) => t.id === terrainId)
    const terrain = doc.terrains[index]
    if (!terrain || (terrain.blocksLight !== false) === on) return doc
    const { blocksLight: _old, ...rest } = terrain
    const terrains = doc.terrains.map((t, i) => (i === index ? (on ? rest : { ...rest, blocksLight: false }) : t))
    return { ...doc, terrains }
  })
}

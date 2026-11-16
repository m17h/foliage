/**
 * The tile painter in the 2D viewport (the terrain brushes' 2D sibling).
 * While a tilemap is selected and a tool is on, a left drag paints terrains
 * cell by cell (edges fit themselves as you go), Shift erases, and every
 * stroke is one undo step. Rectangle, fill and pick work on the same cells.
 * Painting touches only the chunks under the brush, so it stays instant on
 * a 4096 x 4096 map.
 */
import { BufferAttribute, BufferGeometry, Color, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Plane, Vector3, type Ray } from 'three'
import { create } from 'zustand'
import { EMPTY } from '@shared/tilemap/data'
import { cellInfo, chunkShapes } from '@shared/tilemap/query'
import { layerIndex, terrainValue } from '@shared/tilemap/ops'
import { builtinTerrain } from '@shared/tilemap/terrains'
import { sceneStore } from '@/store/scene'
import type { TilemapView } from '@runtime/tilemap/view'
import type { EditorTilemaps } from './views'
import { beginTilemapEdit, getTilemap, tileStrokeEnded, tileStrokeStarted, tilemapDocChanged, type TilemapEdit } from './store'

export type TileTool = 'paint' | 'rect' | 'fill' | 'pick' | 'stamp' | 'copy'

/**
 * A block of tiles to place in one click: copied from the map or picked from
 * a sheet. Cells hold terrain ids or explicit tile refs (`builtin/oak/0`,
 * `tilesets/house.png/14`), row-major; null leaves the map's cell as it is.
 */
export interface TileStamp {
  w: number
  h: number
  /** Per layer id (or '' for each terrain's usual layer). */
  layers: { layer: string; cells: (string | null)[] }[]
  /** Where it came from, for the bar's title ("copy 6 x 4", "house.png 3 x 2"). */
  name: string
}

export interface TileToolState {
  /** The tilemap object the tools belong to. */
  mapId: string | null
  tool: TileTool | null
  terrain: string
  /** Layer id, or '' for the terrain's usual layer. */
  layer: string
  size: number
  erase: boolean
  showCollision: boolean
  recent: string[]
  stamp: TileStamp | null
  setTool(mapId: string | null, tool: TileTool | null): void
  setTerrain(id: string): void
  patch(p: Partial<Pick<TileToolState, 'layer' | 'size' | 'erase' | 'showCollision' | 'stamp'>>): void
}

export const useTileTools = create<TileToolState>((set, get) => ({
  mapId: null,
  tool: null,
  terrain: 'grass',
  layer: '',
  size: 1,
  erase: false,
  showCollision: false,
  recent: ['grass', 'path', 'water', 'stone-wall', 'flowers'],
  stamp: null,
  setTool: (mapId, tool) => set({ mapId: tool ? mapId : get().mapId, tool }),
  setTerrain: (id) => set((s) => ({ terrain: id, erase: false, tool: s.tool === 'pick' || !s.tool ? 'paint' : s.tool, recent: [id, ...s.recent.filter((r) => r !== id)].slice(0, 8) })),
  patch: (p) => set(p),
}))
export const tileTools = useTileTools

const _plane = new Plane(new Vector3(0, 0, 1), 0)
const _p = new Vector3()

let current: TilePainter | null = null
export function currentTilePainter(): TilePainter | null {
  return current
}

export class TilePainter {
  private stroke: { edit: TilemapEdit | null; view: TilemapView; path: string; last: [number, number] | null; start: [number, number]; erase: boolean; placed?: [number, number] } | null = null
  private cursor: LineSegments | null = null
  private cursorParent: Group | null = null
  private collision: Mesh | null = null
  private collisionKey = ''
  private shift = false
  private readonly unsubscribe: () => void
  /** Timing of the last stroke (scripted checks). */
  lastStroke = { cells: 0, events: 0, avgMs: 0, maxMs: 0 }
  private timing = { events: 0, total: 0, max: 0, cells: 0 }

  constructor(
    private readonly maps: EditorTilemaps,
    private readonly requestRender: () => void,
  ) {
    current = this
    this.unsubscribe = tileTools.subscribe(() => {
      this.refreshCollision()
      this.requestRender()
    })
  }

  get active(): boolean {
    const { tool, mapId } = tileTools.getState()
    return !!tool && !!mapId && !!this.maps.view(mapId) && sceneStore.getState().selection.includes(mapId)
  }

  get stroking(): boolean {
    return !!this.stroke
  }

  setShift(on: boolean): void {
    this.shift = on
  }

  private target(): { view: TilemapView; path: string } | null {
    const { mapId } = tileTools.getState()
    if (!mapId) return null
    const view = this.maps.view(mapId)
    const path = this.maps.file(mapId)
    return view && path ? { view, path } : null
  }

  /** Cell under a ray (map cells, x right, y down), or null off the map plane. */
  private cellAt(view: TilemapView, ray: Ray): [number, number] | null {
    view.object.updateWorldMatrix(true, false)
    const origin = new Vector3().setFromMatrixPosition(view.object.matrixWorld)
    _plane.constant = -origin.z
    if (!ray.intersectPlane(_plane, _p)) return null
    return [Math.floor(_p.x - origin.x), Math.floor(origin.y - _p.y)]
  }

  // --- pointer ---------------------------------------------------------------------------------

  down(ray: Ray, e: { shiftKey: boolean; altKey?: boolean }): boolean {
    if (!this.active) return false
    const t = this.target()
    if (!t) return false
    const cell = this.cellAt(t.view, ray)
    if (!cell) return false
    const state = tileTools.getState()
    const map = getTilemap(t.path)
    if (!map) return false
    if (state.tool === 'pick') {
      this.pick(cell)
      return true
    }
    if (state.tool === 'copy') {
      // A rectangle to copy: no edit, the stamp is taken when the drag ends.
      this.stroke = { edit: null, view: t.view, path: t.path, last: cell, start: cell, erase: false }
      this.showCursor(t.view, cell, cell)
      return true
    }
    if (state.tool === 'stamp') {
      if (!state.stamp) return false
      const edit = beginTilemapEdit(t.path, `Place ${state.stamp.name}`)
      if (!edit) return false
      tileStrokeStarted()
      this.stroke = { edit, view: t.view, path: t.path, last: cell, start: cell, erase: false }
      this.timing = { events: 0, total: 0, max: 0, cells: 0 }
      this.placeStamp(cell)
      return true
    }
    const erase = state.erase || e.shiftKey
    const label = erase ? 'Erase tiles' : state.tool === 'fill' ? `Fill ${state.terrain}` : state.tool === 'rect' ? `Rectangle of ${state.terrain}` : `Paint ${state.terrain}`
    const edit = beginTilemapEdit(t.path, label)
    if (!edit) return false
    tileStrokeStarted()
    this.stroke = { edit, view: t.view, path: t.path, last: null, start: cell, erase }
    this.timing = { events: 0, total: 0, max: 0, cells: 0 }
    if (state.tool === 'fill') {
      this.fill(cell)
      this.end(false)
      return true
    }
    if (state.tool === 'paint') this.dabLine(cell, cell)
    else this.showCursor(t.view, cell, cell)
    this.stroke.last = cell
    return true
  }

  move(ray: Ray): void {
    const s = this.stroke
    if (!s) return
    const cell = this.cellAt(s.view, ray)
    if (!cell) return
    const tool = tileTools.getState().tool
    if (tool === 'stamp') {
      // Dragging lays copies side by side (a stamp's width or height apart).
      const st = tileTools.getState().stamp
      const at = s.placed ?? s.start
      if (st && (Math.abs(cell[0] - at[0]) >= st.w || Math.abs(cell[1] - at[1]) >= st.h)) {
        const nx = at[0] + Math.trunc((cell[0] - at[0]) / st.w) * st.w
        const ny = at[1] + Math.trunc((cell[1] - at[1]) / st.h) * st.h
        this.placeStamp([nx, ny])
      }
      this.showCursor(s.view, cell, cell)
      return
    }
    if (tool === 'rect' || tool === 'copy') {
      this.showCursor(s.view, s.start, cell)
      s.last = cell
      return
    }
    if (s.last && s.last[0] === cell[0] && s.last[1] === cell[1]) return
    this.dabLine(s.last ?? cell, cell)
    s.last = cell
  }

  hover(ray: Ray, shift: boolean): void {
    this.shift = shift
    if (!this.active) {
      this.hideCursor()
      return
    }
    const t = this.target()
    if (!t) return
    const cell = this.cellAt(t.view, ray)
    if (!cell) return this.hideCursor()
    this.showCursor(t.view, cell, cell)
  }

  end(cancel: boolean): void {
    const s = this.stroke
    if (!s) return
    this.stroke = null
    if (!s.edit) {
      // Copy: the dragged rectangle becomes the stamp, ready to place.
      if (!cancel && s.last) this.copy(s.path, s.start, s.last)
      this.requestRender()
      return
    }
    tileStrokeEnded()
    if (!cancel && tileTools.getState().tool === 'rect' && s.last) {
      const [x0, x1] = [Math.min(s.start[0], s.last[0]), Math.max(s.start[0], s.last[0])]
      const [y0, y1] = [Math.min(s.start[1], s.last[1]), Math.max(s.start[1], s.last[1])]
      this.paintCells(s, x0, y0, x1, y1, () => true)
    }
    if (s.edit.commit()) this.refreshCollision(true)
    this.lastStroke = { cells: this.timing.cells, events: this.timing.events, avgMs: this.timing.events ? Math.round((this.timing.total / this.timing.events) * 100) / 100 : 0, maxMs: Math.round(this.timing.max * 100) / 100 }
    this.requestRender()
  }

  // --- painting ----------------------------------------------------------------------------------

  /** Puts the current stamp with its top-left cell at `at` (empty stamp cells leave the map as it is). */
  private placeStamp(at: [number, number]): void {
    const s = this.stroke
    const st = tileTools.getState().stamp
    const map = s ? getTilemap(s.path) : null
    if (!s || !s.edit || !st || !map) return
    const started = performance.now()
    const terrains = map.doc.terrains.length
    const tiles = map.doc.tiles.length
    s.edit.touchCells(at[0], at[1], at[0] + st.w - 1, at[1] + st.h - 1)
    map.data.batch(() => {
      for (const part of st.layers) {
        for (let k = 0; k < part.cells.length; k++) {
          const ref = part.cells[k]
          if (!ref) continue
          const x = at[0] + (k % st.w)
          const y = at[1] + Math.floor(k / st.w)
          if (!map.data.inside(x, y)) continue
          try {
            const value = terrainValue(map.doc, ref)
            // Its own layer when this map has it, else the one chosen in the bar, else the tile's usual one.
            const chosen = map.doc.layers.some((l) => l.id === part.layer) ? part.layer : tileTools.getState().layer
            const layer = layerIndex(map.doc, chosen || undefined, /^builtin\/([a-z0-9-]+)/.exec(ref)?.[1] ?? ref)
            if (map.data.set(layer, x, y, value)) this.timing.cells++
          } catch {
            // A tile the map cannot take (too many kinds): skipped.
          }
        }
      }
    })
    if (map.doc.terrains.length !== terrains || map.doc.tiles.length !== tiles) tilemapDocChanged(s.path)
    s.placed = at
    const ms = performance.now() - started
    this.timing.events++
    this.timing.total += ms
    this.timing.max = Math.max(this.timing.max, ms)
  }

  /** Takes the cells of a rectangle (every layer) as the stamp and switches to placing it. */
  private copy(path: string, a: [number, number], b: [number, number]): void {
    const map = getTilemap(path)
    if (!map) return
    const x0 = Math.max(0, Math.min(a[0], b[0]))
    const y0 = Math.max(0, Math.min(a[1], b[1]))
    const x1 = Math.min(map.data.width - 1, Math.max(a[0], b[0]))
    const y1 = Math.min(map.data.height - 1, Math.max(a[1], b[1]))
    if (x1 < x0 || y1 < y0) return
    const w = x1 - x0 + 1
    const h = y1 - y0 + 1
    const layers = map.doc.layers
      .map((l, li) => {
        const cells: (string | null)[] = []
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const v = map.data.get(li, x, y)
          if (!v) cells.push(null)
          else if (v < 256) {
            const t = map.doc.terrains[v - 1]
            cells.push(t ? (t.source ?? t.id) : null)
          } else cells.push(map.doc.tiles[v - 256] ?? null)
        }
        return { layer: l.id, cells }
      })
      .filter((l) => l.cells.some(Boolean))
    if (!layers.length) return
    tileTools.getState().patch({ stamp: { w, h, layers, name: `copy ${w} x ${h}` } })
    tileTools.getState().setTool(tileTools.getState().mapId, 'stamp')
  }

  private valueAndLayer(path: string): { value: number; layer: number; docChanged: boolean } | null {
    const map = getTilemap(path)
    if (!map) return null
    const state = tileTools.getState()
    const before = map.doc.terrains.length
    try {
      const value = this.stroke?.erase ? EMPTY : terrainValue(map.doc, state.terrain)
      const layer = layerIndex(map.doc, state.layer || undefined, state.terrain)
      return { value, layer, docChanged: map.doc.terrains.length !== before }
    } catch {
      return null
    }
  }

  private paintCells(s: NonNullable<TilePainter['stroke']>, x0: number, y0: number, x1: number, y1: number, test: (x: number, y: number) => boolean): void {
    const started = performance.now()
    const map = getTilemap(s.path)
    const vl = this.valueAndLayer(s.path)
    if (!map || !vl) return
    if (vl.docChanged) tilemapDocChanged(s.path)
    s.edit?.touchCells(x0, y0, x1, y1)
    const spec = builtinTerrain(tileTools.getState().terrain)
    // Erasing with no layer chosen clears the top layer that has something there.
    const eraseTop = s.erase && !tileTools.getState().layer
    map.data.batch(() => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (!test(x, y)) continue
        if (eraseTop) {
          for (let l = map.doc.layers.length - 1; l >= 0; l--) if (map.data.get(l, x, y)) {
            if (map.data.set(l, x, y, EMPTY)) this.timing.cells++
            break
          }
          continue
        }
        // Objects (trees) and sparse decor: keep their spacing when painting a big brush.
        if (!s.erase && spec?.kind === 'object' && tileTools.getState().size > 1 && ((x * 7 + y * 13) % 3 !== 0 || (x + y) % 2)) continue
        if (map.data.set(vl.layer, x, y, vl.value)) this.timing.cells++
      }
    })
    const ms = performance.now() - started
    this.timing.events++
    this.timing.total += ms
    this.timing.max = Math.max(this.timing.max, ms)
  }

  /** A square of `size` cells at each cell on the line a -> b. */
  private dabLine(a: [number, number], b: [number, number]): void {
    const s = this.stroke
    if (!s) return
    const size = tileTools.getState().size
    const half = Math.floor((size - 1) / 2)
    const round = size >= 4
    const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), 1)
    const cells: [number, number][] = []
    for (let i = 0; i <= steps; i++) cells.push([Math.round(a[0] + ((b[0] - a[0]) * i) / steps), Math.round(a[1] + ((b[1] - a[1]) * i) / steps)])
    const xs = cells.map((c) => c[0])
    const ys = cells.map((c) => c[1])
    const r = size / 2
    this.paintCells(s, Math.min(...xs) - half, Math.min(...ys) - half, Math.max(...xs) - half + size - 1, Math.max(...ys) - half + size - 1, (x, y) =>
      cells.some(([cx, cy]) => {
        const dx = x - (cx - half)
        const dy = y - (cy - half)
        if (dx < 0 || dy < 0 || dx >= size || dy >= size) return false
        return !round || (dx + 0.5 - r) ** 2 + (dy + 0.5 - r) ** 2 <= r * r + 0.5
      }),
    )
    this.showCursor(s.view, b, b)
  }

  /** Flood fill of the region of equal cells on the target layer (8 directions off; at most 250,000 cells). */
  private fill(cell: [number, number]): void {
    const s = this.stroke
    if (!s) return
    const map = getTilemap(s.path)
    const vl = this.valueAndLayer(s.path)
    if (!map || !vl || !map.data.inside(cell[0], cell[1])) return
    const from = map.data.get(vl.layer, cell[0], cell[1])
    if (from === vl.value) return
    const W = map.data.width
    const seen = new Uint8Array(W * map.data.height)
    const stack: number[] = [cell[1] * W + cell[0]]
    const cells: number[] = []
    while (stack.length && cells.length < 250000) {
      const i = stack.pop()!
      if (seen[i]) continue
      seen[i] = 1
      const x = i % W
      const y = (i / W) | 0
      if (map.data.get(vl.layer, x, y) !== from) continue
      cells.push(i)
      if (x > 0) stack.push(i - 1)
      if (x < W - 1) stack.push(i + 1)
      if (y > 0) stack.push(i - W)
      if (y < map.data.height - 1) stack.push(i + W)
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const i of cells) {
      x0 = Math.min(x0, i % W)
      x1 = Math.max(x1, i % W)
      y0 = Math.min(y0, (i / W) | 0)
      y1 = Math.max(y1, (i / W) | 0)
    }
    const set = new Set(cells)
    this.paintCells(s, x0, y0, x1, y1, (x, y) => set.has(y * W + x))
  }

  /** Takes the terrain under the cursor (top layer first) as the brush. */
  private pick(cell: [number, number]): void {
    const t = this.target()
    const map = t ? getTilemap(t.path) : null
    if (!map) return
    for (let l = map.doc.layers.length - 1; l >= 0; l--) {
      const v = map.data.get(l, cell[0], cell[1])
      if (v && v < 256) {
        tileTools.getState().setTerrain(map.doc.terrains[v - 1]!.id)
        tileTools.getState().patch({ layer: map.doc.layers[l]!.id })
        return
      }
    }
  }

  // --- cursor and collision overlay ---------------------------------------------------------------

  private showCursor(view: TilemapView, a: [number, number], b: [number, number]): void {
    const state = tileTools.getState()
    const size = state.tool === 'paint' ? state.size : 1
    const half = Math.floor((size - 1) / 2)
    let x0 = Math.min(a[0], b[0]) - (a === b ? half : 0)
    let y0 = Math.min(a[1], b[1]) - (a === b ? half : 0)
    let x1 = Math.max(a[0], b[0]) + (a === b ? size - half : 1)
    let y1 = Math.max(a[1], b[1]) + (a === b ? size - half : 1)
    if (state.tool === 'stamp' && state.stamp && a === b) {
      // The stamp's outline, its top-left at the cell.
      x0 = a[0]
      y0 = a[1]
      x1 = a[0] + state.stamp.w
      y1 = a[1] + state.stamp.h
    }
    if (!this.cursor) {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(new Float32Array(24), 3))
      this.cursor = new LineSegments(g, new LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }))
      this.cursor.renderOrder = 5000
      this.cursor.frustumCulled = false
      this.cursor.userData.editorOnly = true
    }
    if (this.cursorParent !== view.object) {
      this.cursor.removeFromParent()
      view.object.add(this.cursor)
      this.cursorParent = view.object
    }
    const erase = this.shift || tileTools.getState().erase
    ;(this.cursor.material as LineBasicMaterial).color = new Color(erase ? 0xff7a6e : 0xffffff)
    const p = this.cursor.geometry.getAttribute('position') as BufferAttribute
    const z = 0.01
    p.set([x0, -y0, z, x1, -y0, z, x1, -y0, z, x1, -y1, z, x1, -y1, z, x0, -y1, z, x0, -y1, z, x0, -y0, z])
    p.needsUpdate = true
    this.cursor.visible = true
    this.requestRender()
  }

  hideCursor(): void {
    if (this.cursor?.visible) {
      this.cursor.visible = false
      this.requestRender()
    }
  }

  /** Shows what collides (on demand): red solid, blue water, orange hazards, green one-way and ladders. */
  refreshCollision(force = false): void {
    const state = tileTools.getState()
    const t = state.showCollision && state.mapId ? this.target() : null
    const map = t ? getTilemap(t.path) : null
    const key = map ? `${t!.path}|${map.data.version}` : ''
    if (!force && key === this.collisionKey) return
    this.collisionKey = key
    this.collision?.removeFromParent()
    this.collision?.geometry.dispose()
    this.collision = null
    if (!t || !map) {
      this.requestRender()
      return
    }
    const resolver = t.view.resolver
    if (!resolver) return
    const pos: number[] = []
    const col: number[] = []
    const quad = (x: number, y: number, w: number, h: number, c: [number, number, number]) => {
      const a = [x, -y, 0.005, x + w, -y, 0.005, x + w, -(y + h), 0.005, x, -y, 0.005, x + w, -(y + h), 0.005, x, -(y + h), 0.005]
      pos.push(...a)
      for (let i = 0; i < 6; i++) col.push(...c)
    }
    for (let cy = 0; cy < map.data.chunksY; cy++) for (let cx = 0; cx < map.data.chunksX; cx++) {
      const s = chunkShapes(map.doc, map.data, resolver, cx, cy)
      for (const r of s.solid) quad(r.x, r.y, r.w, r.h, [1, 0.25, 0.2])
      for (const r of s.oneWay) quad(r.x, r.y, r.w, 0.3, [0.3, 1, 0.4])
      for (const r of s.ladder) quad(r.x, r.y, r.w, r.h, [0.3, 1, 0.4])
      for (const r of s.water) quad(r.x, r.y, r.w, r.h, [0.3, 0.6, 1])
      for (const r of s.hazard) quad(r.x, r.y, r.w, r.h, [1, 0.6, 0.1])
      for (const sl of s.slopes) quad(sl.x, sl.y, 1, 1, [1, 0.85, 0.2])
    }
    if (map.doc.view === 'top') {
      // Top-down water blocks: tint it blue rather than red.
      for (let y = 0; y < map.data.height && pos.length < 6e6; y++) for (let x = 0; x < map.data.width; x++) {
        const info = cellInfo(map.doc, map.data, resolver, x, y)
        if (info.water && info.blocks) quad(x, y, 1, 1, [0.3, 0.6, 1])
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3))
    this.collision = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.38, depthTest: false, depthWrite: false }))
    this.collision.renderOrder = 4000
    this.collision.frustumCulled = false
    this.collision.userData.editorOnly = true
    t.view.object.add(this.collision)
    this.requestRender()
  }

  dispose(): void {
    this.unsubscribe()
    this.cursor?.removeFromParent()
    this.collision?.removeFromParent()
    if (current === this) current = null
  }
}

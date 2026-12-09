/**
 * Solid tiles for effect particles in 2D (`SolidSpans`, ./plane.ts) read from
 * the tilemaps in a scene: where physics is not running (the editor's view),
 * particles still land on the map's solid and one-way tiles. In Play the game
 * asks physics instead, which knows every fixed collider too.
 */
import { Vector3, type Object3D } from 'three'
import { cellInfo } from '@shared/tilemap/query'
import type { TilemapView } from '../tilemap/view'
import type { SolidSpans } from './plane'

const _origin = new Vector3()
const _scale = new Vector3()

/** Spans of solid tiles under the scene `root` (its tilemaps, found again when `stale()` says so). */
export function tileSpans(root: Object3D): { spans: SolidSpans; invalidate(): void } {
  let maps: TilemapView[] | null = null
  const collect = (): TilemapView[] => {
    if (maps) return maps
    const found: TilemapView[] = []
    root.traverse((object) => {
      const view = object.userData.tilemapView as TilemapView | undefined
      if (view) found.push(view)
    })
    maps = found
    return found
  }
  const spans: SolidSpans = (x, yTop, yBottom, out) => {
    for (const view of collect()) {
      const doc = view.mapDoc
      const data = view.mapData
      const resolver = view.resolver
      if (!doc || !data || !resolver || !view.object.visible) continue
      view.object.getWorldPosition(_origin)
      view.object.getWorldScale(_scale)
      const sx = _scale.x || 1
      const sy = _scale.y || 1
      // Cells are 1 x 1 local units, x right and rows down from the map's origin.
      const lx = (x - _origin.x) / sx
      const cx = Math.floor(lx)
      if (cx < 0 || cx >= data.width) continue
      const rowTop = Math.max(0, Math.floor(-(yTop - _origin.y) / sy))
      const rowBottom = Math.min(data.height - 1, Math.floor(-(yBottom - _origin.y) / sy))
      let runTop: number | null = null
      let runBottom = 0
      const flush = () => {
        if (runTop !== null) out.push(_origin.y + runTop * sy, _origin.y + runBottom * sy)
        runTop = null
      }
      for (let cy = rowTop; cy <= rowBottom; cy++) {
        const info = cellInfo(doc, data, resolver, cx, cy)
        const top = -cy
        const bottom = -(cy + 1)
        if (info.slope) {
          // A slope's surface at this x (rises toward its high side).
          const f = lx - cx
          flush()
          out.push(_origin.y + (bottom + (info.slope === 'right' ? f : 1 - f)) * sy, _origin.y + bottom * sy)
          continue
        }
        if (info.blocks || info.oneWay) {
          if (runTop === null) runTop = top
          runBottom = bottom
          // A one-way platform is a thin top only.
          if (info.oneWay && !info.blocks) {
            runBottom = top - 0.3
            flush()
          }
        } else flush()
      }
      flush()
    }
  }
  return { spans, invalidate: () => (maps = null) }
}

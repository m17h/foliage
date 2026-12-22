/**
 * A tile map's living water (the map file's `water`; see shared/water): the
 * body of water drawn over its water tiles, made again when cells change
 * (at most a few times a second while painting). Maps without `water` have
 * none and draw exactly as before. Used by TilemapView, so the editor and
 * the game show the same water.
 */
import type { Object3D } from 'three'
import type { TilemapDoc } from '@shared/tilemap/format'
import { tilePixels } from '@shared/tilemap/format'
import type { TilemapData } from '@shared/tilemap/data'
import type { MapResolver } from '@shared/tilemap/autotile'
import { tileWaterShape, type TileWaterShape } from '@shared/water/tiles'
import { WetTiles } from '@shared/water/wet'
import { WaterBody, type WaterShapeInput } from './body'

/** Least time between two rebuilds while cells keep changing (ms). */
const REBUILD_GAP = 150

/** Local shapes (map local: x right, y up from the top-left corner) of a map's water. */
export function shapeInput(shape: TileWaterShape): WaterShapeInput {
  return {
    columns: shape.runs.map((r) => ({ x0: r.x, x1: r.x + 1, top: -r.top, bottom: -r.bottom, stretch: r.segment })),
    stretches: shape.segments.map((s) => ({ x0: s.x0, x1: s.x1, y: -s.y })),
    rects: shape.rects.map((r) => ({ x: r.x, y: -(r.y + r.h), w: r.w, h: r.h })),
  }
}

export class TileWater {
  body: WaterBody | null = null
  private stale = true
  private built = -Infinity
  private shapeKey = ''

  constructor(private readonly object: Object3D) {}

  /** Cells or the description changed: the shape is made again on the next update. */
  invalidate(): void {
    this.stale = true
  }

  /** Keeps the water in step with the map (call before drawing); `onChange` asks for another frame. */
  update(doc: TilemapDoc, data: TilemapData, resolver: MapResolver, onChange?: () => void): void {
    if (!doc.water) {
      this.dispose()
      return
    }
    const view = doc.view === 'side' ? 'side' : 'top'
    const artPixels = tilePixels(doc.look)
    let body = this.body
    const key = `${view}|${artPixels}`
    if (!body || key !== this.shapeKey) {
      this.dispose()
      body = this.body = new WaterBody(this.object, doc.water, { view, artPixels, hasArt: true, snap: true, entityId: this.object.userData.entityId as string | undefined })
      this.shapeKey = key
      this.stale = true
    } else body.setSettings(doc.water, view)
    body.entityId = this.object.userData.entityId as string | undefined
    if (!this.stale) return
    const now = performance.now()
    if (now - this.built < REBUILD_GAP) {
      onChange?.()
      return
    }
    this.stale = false
    this.built = now
    const wet = new WetTiles(doc, data, resolver)
    body.setShape(shapeInput(tileWaterShape(doc, data, (v) => resolver.meaningOfValue(v), (layer, x, y) => wet.at(layer, x, y))))
  }

  dispose(): void {
    this.body?.dispose()
    this.body = null
    this.shapeKey = ''
    this.stale = true
  }
}

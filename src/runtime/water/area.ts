/**
 * The Water area object (`components.water`, shared/water/format.ts): a
 * rectangle of water centered on its object, drawn by the water pass in the
 * object's layer. Side view: its top edge is the surface. The same view in
 * the editor and the game (`syncWaterArea` on the object's group).
 *
 * A see-nothing copy of its rectangle (`proxy`) is what clicks, box
 * selection and framing find; it never draws.
 */
import { DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, type Object3D } from 'three'
import { WaterAreaSchema, waterSettingsOf, type WaterArea } from '@shared/water/format'
import { WaterBody, type WaterShapeInput } from './body'

const proxyMaterial = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, visible: false })
proxyMaterial.name = 'Water area (picking)'

/** The rectangle of an area (local, centered): side view, one column under one stretch of surface. */
export function areaShape(area: Pick<WaterArea, 'size' | 'view'>): WaterShapeInput {
  const w = Math.max(0.1, area.size[0])
  const h = Math.max(0.1, area.size[1])
  if (area.view === 'top') return { columns: [], stretches: [], rects: [{ x: -w / 2, y: -h / 2, w, h }] }
  return {
    columns: [{ x0: -w / 2, x1: w / 2, top: h / 2, bottom: -h / 2, stretch: 0 }],
    stretches: [{ x0: -w / 2, x1: w / 2, y: h / 2 }],
    rects: [],
  }
}

export class WaterAreaView {
  readonly body: WaterBody
  readonly proxy: Mesh<PlaneGeometry, MeshBasicMaterial>
  private key = ''

  constructor(
    readonly group: Object3D,
    area: WaterArea,
    entityId?: string,
  ) {
    this.body = new WaterBody(group, waterSettingsOf(area), { view: area.view, artPixels: 0, hasArt: false, snap: false, entityId })
    this.proxy = new Mesh(new PlaneGeometry(1, 1), proxyMaterial)
    this.proxy.name = 'Water area'
    this.proxy.userData.entityId = entityId
    group.add(this.proxy)
    this.update(area)
  }

  update(area: WaterArea): void {
    this.body.setSettings(waterSettingsOf(area), area.view)
    const key = `${area.view}|${area.size[0]}|${area.size[1]}`
    if (key !== this.key) {
      this.key = key
      if (this.body.view !== area.view) this.body.view = area.view
      this.body.setShape(areaShape(area))
      this.proxy.scale.set(Math.max(0.1, area.size[0]), Math.max(0.1, area.size[1]), 1)
    }
  }

  dispose(): void {
    this.body.dispose()
    this.proxy.removeFromParent()
    this.proxy.geometry.dispose()
  }
}

/** Reads a `water` component leniently (missing fields take their defaults); null when it is not one. */
export function parseWaterArea(value: unknown): WaterArea | null {
  if (!value || typeof value !== 'object') return null
  const parsed = WaterAreaSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * Keeps an object's Water area in step with its `water` component (adds, updates or removes it).
 * Returns the view, or null when the object has none.
 */
export function syncWaterArea(group: Object3D, component: unknown, entityId?: string): WaterAreaView | null {
  const current = group.userData.waterArea as WaterAreaView | undefined
  const area = component === undefined ? null : parseWaterArea(component)
  if (!area) {
    if (current) {
      current.dispose()
      delete group.userData.waterArea
    }
    return null
  }
  if (current) {
    current.update(area)
    return current
  }
  const view = new WaterAreaView(group, area, entityId)
  group.userData.waterArea = view
  return view
}

/** Removes an object's Water area (the object is going away). */
export function removeWaterArea(group: Object3D): void {
  syncWaterArea(group, undefined)
}

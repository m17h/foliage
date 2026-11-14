/**
 * Brushes in the viewport: while a terrain mode is on, a left drag on the
 * ground is a stroke (one undo step), the brush circle follows the pointer
 * on the ground, Shift inverts (lower, erase, sharpen), a pen's pressure
 * scales the strength. Pointer samples (including the coalesced ones of a
 * fast drag) become evenly spaced dabs, so strokes are smooth at any speed.
 */
import { Vector3, type Ray } from 'three'
import { coverDab, paintDab, sculptDab, StrokePath, type Dab, type SculptOptions } from '@shared/terrain/brush'
import { undoPatch, type TerrainEdit } from '@shared/terrain/history'
import { eraseObjectsDab, scatterDab, type PlaceRequest } from '@shared/terrain/scatter'
import { coverChannels } from '@shared/terrain/rules'
import { smoothstep } from '@shared/terrain/noise'
import { layerSwatch } from '@runtime/terrain/layer-materials'
import type { TerrainView } from '@runtime/terrain/view'
import { sceneStore } from '@/store/scene'
import type { EditorTerrains } from './terrain-views'
import { beginEdit, commitEdit, getTerrain, strokeEnded, strokeStarted, type OpenTerrain } from './store'
import { terrainTools, type TerrainToolState } from './tools'

const _local = new Vector3()

export interface StrokeStats {
  /** Pointer events handled in the last stroke and their average cost (ms). */
  events: number
  dabs: number
  avgMs: number
  maxMs: number
}

const LABELS: Record<string, string> = {
  raise: 'Raise ground',
  lower: 'Lower ground',
  smooth: 'Smooth ground',
  flatten: 'Flatten ground',
  set: 'Set ground height',
  ramp: 'Ramp',
  noise: 'Roughen ground',
  erode: 'Erode',
  stamp: 'Stamp',
}

let current: TerrainBrushController | null = null
/** The viewport's brush controller (one viewport at a time). */
export function currentBrush(): TerrainBrushController | null {
  return current
}

export class TerrainBrushController {
  private stroke: {
    terrain: OpenTerrain
    view: TerrainView
    edit: TerrainEdit | null
    path: StrokePath
    settings: TerrainToolState
    flatten: number
    rampFrom: { x: number; z: number; h: number } | null
    last: { x: number; z: number; pressure: number } | null
    seed: number
  } | null = null
  private hovered: { view: TerrainView; x: number; z: number } | null = null
  private shift = false
  /** Timing of the last stroke (scripted checks). */
  lastStroke: StrokeStats = { events: 0, dabs: 0, avgMs: 0, maxMs: 0 }
  private timing = { events: 0, dabs: 0, total: 0, max: 0 }

  private readonly unsubscribe: () => void

  constructor(
    private readonly terrains: EditorTerrains,
    private readonly requestRender: () => void,
  ) {
    current = this
    // Mode or size changed: the circle and the gizmo follow.
    this.unsubscribe = terrainTools.subscribe(() => {
      this.refreshCursor()
      this.requestRender()
    })
  }

  /** A terrain mode is on for a terrain in the scene: the left button paints. */
  get active(): boolean {
    const { mode, terrainId } = terrainTools.getState()
    return !!mode && !!terrainId && !!this.terrains.view(terrainId) && sceneStore.getState().selection.includes(terrainId)
  }

  get stroking(): boolean {
    return !!this.stroke
  }

  private target(): { view: TerrainView; terrain: OpenTerrain } | null {
    const { terrainId } = terrainTools.getState()
    if (!terrainId) return null
    const view = this.terrains.view(terrainId)
    const file = this.terrains.file(terrainId)
    const terrain = file ? getTerrain(file) : null
    return view && terrain ? { view, terrain } : null
  }

  /** Terrain-local point under a ray, or null. */
  private hit(view: TerrainView, ray: Ray): { x: number; z: number; y: number } | null {
    const data = view.terrainData
    if (!data) return null
    view.toLocal(ray.origin, _local)
    const h = data.raycast(_local.x, _local.y, _local.z, ray.direction.x, ray.direction.y, ray.direction.z, 1e5)
    return h ? { x: h.x, z: h.z, y: h.y } : null
  }

  private cursorColor(state: TerrainToolState, invert: boolean): [number, number, number] {
    if (state.mode === 'sculpt') return invert ? [1, 0.62, 0.35] : [0.55, 0.78, 1]
    if (state.mode === 'paint') {
      if (invert) return [1, 0.5, 0.45]
      const target = this.target()
      const hex = layerSwatch(target?.terrain.doc.layers[state.paint.layer]?.material ?? 'grass')
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
      // Brighten so the ring shows on its own color.
      return c.map((v) => Math.min(1, v * 0.5 + 0.55)) as [number, number, number]
    }
    return invert || state.scatter.erase ? [1, 0.5, 0.45] : [0.6, 1, 0.55]
  }

  private showCursor(view: TerrainView, x: number, z: number, pressure = 1): void {
    const state = terrainTools.getState()
    const brush = state.mode ? state[state.mode] : null
    if (!brush) return
    const invert = this.shift
    const radius = state.pressureSize ? brush.radius * (0.35 + 0.65 * pressure) : brush.radius
    const from = this.stroke?.rampFrom ? ([this.stroke.rampFrom.x, this.stroke.rampFrom.z] as [number, number]) : null
    view.setBrush({ x, z, radius, falloff: brush.falloff, color: this.cursorColor(state, invert), strength: 0.75, from })
    this.hovered = { view, x, z }
    this.requestRender()
  }

  hideCursor(): void {
    if (this.hovered) {
      this.hovered.view.setBrush(null)
      this.hovered = null
      this.requestRender()
    }
  }

  /** The pointer moved without a button: the brush circle follows it. */
  hover(ray: Ray, shift: boolean): void {
    this.shift = shift
    if (!this.active) return this.hideCursor()
    const target = this.target()
    const point = target && this.hit(target.view, ray)
    if (!target || !point) return this.hideCursor()
    this.showCursor(target.view, point.x, point.z)
  }

  /** Shift pressed or released: the cursor shows the inverted brush. */
  setShift(shift: boolean): void {
    if (shift === this.shift) return
    this.shift = shift
    if (this.hovered) this.showCursor(this.hovered.view, this.hovered.x, this.hovered.z)
  }

  /** Settings changed (size, mode): redraw the circle where it is. */
  refreshCursor(): void {
    if (!this.active) return this.hideCursor()
    if (this.hovered) this.showCursor(this.hovered.view, this.hovered.x, this.hovered.z)
  }

  /** A press: starts a stroke when a mode is on. Returns true when the brush took the press. */
  begin(ray: Ray, e: PointerEvent): boolean {
    if (!this.active || e.button !== 0) return false
    const target = this.target()
    if (!target) return false
    const point = this.hit(target.view, ray)
    // A press off the terrain does nothing (it must not deselect the terrain mid-work).
    if (!point) return true
    const settings = terrainTools.getState()
    this.shift = e.shiftKey
    const tool = settings.sculpt.tool
    const label = settings.mode === 'sculpt' ? (tool === 'raise' && e.shiftKey ? LABELS.lower! : LABELS[tool]!) : settings.mode === 'paint' ? `Paint ${target.terrain.doc.layers[settings.paint.layer]?.name ?? 'layer'}` : settings.scatter.erase || e.shiftKey ? 'Erase scattered things' : 'Scatter'
    this.stroke = {
      terrain: target.terrain,
      view: target.view,
      edit: beginEdit(target.terrain.path, label),
      path: new StrokePath(() => this.spacing()),
      settings,
      flatten: point.y,
      rampFrom: settings.mode === 'sculpt' && tool === 'ramp' ? { x: point.x, z: point.z, h: point.y } : null,
      last: null,
      seed: (Math.random() * 1e9) | 0,
    }
    strokeStarted()
    this.timing = { events: 0, dabs: 0, total: 0, max: 0 }
    this.moveTo(point.x, point.z, pressureOf(e))
    return true
  }

  move(ray: Ray, e: PointerEvent): void {
    const stroke = this.stroke
    if (!stroke) return
    this.shift = e.shiftKey
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const samples = events.length ? events : [e]
    for (const sample of samples) {
      const r = this.rayFor ? this.rayFor(sample) : ray
      const point = this.hit(stroke.view, r)
      if (point) this.moveTo(point.x, point.z, pressureOf(sample))
    }
  }

  /** Ray of a coalesced pointer sample (set by the viewport). */
  rayFor: ((e: PointerEvent) => Ray) | null = null

  private spacing(): number {
    const s = this.stroke?.settings
    if (!s?.mode) return 1
    const brush = s[s.mode]
    if (s.mode === 'sculpt' && s.sculpt.tool === 'stamp') return brush.radius * 1.3
    return Math.max(0.2, brush.radius * (s.mode === 'scatter' ? 0.35 : 0.15))
  }

  private moveTo(x: number, z: number, pressure: number): void {
    const stroke = this.stroke!
    const started = performance.now()
    const dabs = stroke.path.to(x, z, pressure)
    stroke.last = { x, z, pressure }
    if (!(stroke.settings.mode === 'sculpt' && stroke.settings.sculpt.tool === 'ramp')) for (const dab of dabs) this.dab(dab)
    const ms = performance.now() - started
    this.timing.events++
    this.timing.dabs += dabs.length
    this.timing.total += ms
    this.timing.max = Math.max(this.timing.max, ms)
    this.showCursor(stroke.view, x, z, pressure)
  }

  private dab(dab: Dab): void {
    const stroke = this.stroke!
    const { terrain, edit, settings } = stroke
    const data = terrain.data
    const doc = terrain.doc
    const invert = this.shift
    if (settings.mode === 'sculpt') {
      const s = settings.sculpt
      const radius = settings.pressureSize ? s.radius * (0.35 + 0.65 * dab.pressure) : s.radius
      const options: SculptOptions = {
        tool: s.tool,
        radius,
        strength: s.strength,
        falloff: s.falloff,
        invert,
        target: s.tool === 'flatten' ? stroke.flatten : s.tool === 'set' ? s.height - stroke.view.object.matrixWorld.elements[13]! : undefined,
        stamp: s.stamp,
        noiseScale: s.noiseScale,
        seed: stroke.seed,
        limits: doc.heightRange,
        noiseEdge: s.naturalEdges ? 0.6 : 0,
      }
      sculptDab(data, edit, dab, options)
    } else if (settings.mode === 'paint') {
      const p = settings.paint
      const radius = settings.pressureSize ? p.radius * (0.35 + 0.65 * dab.pressure) : p.radius
      paintDab(data, edit, dab, { channel: p.layer, radius, strength: p.strength, falloff: p.falloff, invert, noiseEdge: p.noiseEdge, opacity: p.opacity, seed: stroke.seed })
    } else if (settings.mode === 'scatter') {
      const s = settings.scatter
      const erase = invert || s.erase
      const selected = new Set(s.types)
      const covers = coverChannels(doc)
      const types = doc.scatter.filter((t) => selected.has(t.id))
      const objects = types.filter((t) => t.kind === 'object')
      if (erase) {
        eraseObjectsDab(data, edit, dab, { radius: s.radius, strength: s.strength, falloff: s.falloff, types: objects.length ? new Set(objects.map((t) => t.id)) : undefined })
      } else if (objects.length) {
        // Density per 100 m²: from each type's spacing (a full brush fills about half the room there is).
        const requests: PlaceRequest[] = objects.map((type) => ({ type, density: (s.density * 50) / Math.max(1, type.spacing * type.spacing) }))
        const maxSlope = s.maxSlope
        scatterDab(data, doc, edit, dab, { radius: s.radius, strength: s.strength, falloff: s.falloff, requests, seed: stroke.seed })
        // Slope limit: thin out what landed on steep ground in this dab.
        if (maxSlope < 89) {
          data.removeObjects(dab.x, dab.z, s.radius, (o) => selected.has(o.type) && smoothstep(maxSlope - 3, maxSlope + 3, data.slopeAt(o.x, o.z)) > 0.5)
        }
      }
      for (const type of types.filter((t) => t.kind === 'cover')) {
        const channel = covers.get(type.id)
        if (channel === undefined) continue
        coverDab(data, edit, dab, { channel, radius: s.radius, strength: s.strength, falloff: s.falloff, invert: erase, density: s.density, noiseEdge: 0.4, seed: stroke.seed })
      }
    }
  }

  /** Ends the stroke (the release); one undo step. */
  end(cancel = false): void {
    const stroke = this.stroke
    if (!stroke) return
    if (!cancel && stroke.rampFrom && stroke.last) {
      const s = stroke.settings.sculpt
      const a = stroke.rampFrom
      const b = stroke.last
      const bh = stroke.terrain.data.heightAt(b.x, b.z)
      // One pass along the line from the start to the release.
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      const steps = Math.max(1, Math.ceil(length / Math.max(0.5, s.radius * 0.25)))
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        sculptDab(stroke.terrain.data, stroke.edit, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, pressure: 1 }, {
          tool: 'ramp', radius: s.radius, strength: Math.max(0.6, s.strength), falloff: s.falloff, ramp: { ax: a.x, az: a.z, ah: a.h, bx: b.x, bz: b.z, bh }, limits: stroke.terrain.doc.heightRange,
        })
      }
    }
    this.stroke = null
    strokeEnded()
    const t = this.timing
    this.lastStroke = { events: t.events, dabs: t.dabs, avgMs: t.events ? t.total / t.events : 0, maxMs: t.max }
    if (cancel && stroke.edit) {
      // Put back what the stroke changed.
      const patch = stroke.edit.finish()
      if (patch) undoPatch(stroke.terrain.data, patch)
      return
    }
    commitEdit(stroke.terrain.path, stroke.edit)
    if (this.hovered) this.showCursor(this.hovered.view, this.hovered.x, this.hovered.z)
  }

  dispose(): void {
    if (current === this) current = null
    this.unsubscribe()
    if (this.stroke) this.end(false)
    this.hideCursor()
  }
}

function pressureOf(e: PointerEvent): number {
  // Mice report 0.5 while a button is down; only pens and touch have real pressure.
  if (e.pointerType === 'pen' || e.pointerType === 'touch') return e.pressure > 0 ? e.pressure : 0.5
  return 1
}

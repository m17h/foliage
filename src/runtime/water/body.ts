/**
 * A body of 2D water: a tile map's water or a Water area (see ./tile-water.ts
 * and ./area.ts). It owns the mesh the water pass draws (its own render
 * layer, so no other draw sees it), its settings, and in side view the spring
 * columns of each stretch of surface (shared/water/waves.ts), stepped in Play
 * by ./system.ts and handed to the shader as a small texture.
 *
 * Geometry is in the owner's local coordinates (meters, y up): quads covering
 * the water, reaching MAX_WAVE above open surfaces so waves can rise, with
 * the surface's height (`aSurface`) and its stretch of surface (`aSeg`: where
 * its columns start in the wave texture and its left end; -1 under a ceiling).
 */
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  Object3D,
  RedFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from 'three'
import { resolveWater, type ResolvedWater, type WaterSettings, type WaterView } from '@shared/water/format'
import { COLUMNS_PER_METER, idleWave, WaveColumns } from '@shared/water/waves'
import { WATER_FRAGMENT, WATER_VERTEX } from './shader'

/** Render layer of water meshes (only the water pass's camera sees it). */
export const WATER_LAYER = 14
/** Widest row of the wave texture (columns). */
const WAVE_ROW = 1024
/** How far above an open surface the water's quads reach (waves rise into it), m. */
const MAX_REACH = 0.5

/** A stretch of surface in the owner's local coordinates. */
export interface WaterStretch {
  x0: number
  x1: number
  /** Local y of the still surface. */
  y: number
}

/** A column of water (local coordinates): from `top` (its surface when open) down to `bottom`. */
export interface WaterColumnSpan {
  x0: number
  x1: number
  top: number
  bottom: number
  /** Index of its stretch of surface, or -1 under a ceiling. */
  stretch: number
}

export interface WaterShapeInput {
  /** Side view: columns of water and the stretches of surface over them. */
  columns: WaterColumnSpan[]
  stretches: WaterStretch[]
  /** Top-down: rectangles of water (local x, y of the bottom-left corner, w, h). */
  rects: { x: number; y: number; w: number; h: number }[]
}

export interface WaterBodyOptions {
  view: WaterView
  /** Art pixels per meter of its own picture (tile maps), 0 to follow the scene. */
  artPixels: number
  /** It has a picture of its own (tile maps); a Water area is drawn by the water alone. */
  hasArt: boolean
  /** Lands on whole screen pixels like tiles do (tile maps). */
  snap: boolean
  /** The object game code knows it by (the map or area's entity id). */
  entityId?: string
}

const registry = new Set<WaterBody>()

/** Every body of water that exists (the pass and the system pick those under their scene). */
export function waterBodies(): ReadonlySet<WaterBody> {
  return registry
}

const _inv = new Matrix4()
const _p = new Vector3()

export class WaterBody {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  settings: ResolvedWater
  view: WaterView
  artPixels: number
  hasArt: boolean
  snap: boolean
  entityId: string | undefined
  stretches: WaterStretch[] = []
  columns: WaterColumnSpan[] = []
  rects: WaterShapeInput['rects'] = []
  /** Spring columns per stretch (made in Play by the water system; none in the editor). */
  waves: WaveColumns[] | null = null
  private texture: DataTexture | null = null
  private textureData: Float32Array | null = null
  private offsets: number[] = []
  private dirty = false
  /** The scene's wind for idle waves: 0..1 and its sideways direction. */
  wind = 0
  windToward = 1
  private disposed = false

  constructor(
    readonly owner: Object3D,
    settings: WaterSettings | undefined,
    options: WaterBodyOptions,
  ) {
    this.settings = resolveWater(settings)
    this.view = options.view
    this.artPixels = options.artPixels
    this.hasArt = options.hasArt
    this.snap = options.snap
    this.entityId = options.entityId
    const material = new ShaderMaterial({
      vertexShader: WATER_VERTEX,
      fragmentShader: WATER_FRAGMENT,
      uniforms: {
        tPicture: { value: null },
        tMirror: { value: null },
        tReflect: { value: null },
        tGlow: { value: null },
        tWaves: { value: null },
        uSize: { value: new Vector2(1, 1) },
        uLocal: { value: new Vector4(1, 0, 1, 0) },
        uGrid: { value: new Vector3() },
        uArt: { value: 0 },
        uTime: { value: 0 },
        uTop: { value: 0 },
        uHasArt: { value: 0 },
        uReflect: { value: 0 },
        uRipple: { value: 0 },
        uFade: { value: 1 },
        uWobble: { value: 0 },
        uShimmer: { value: 0 },
        uClear: { value: 1 },
        uSky: { value: 0 },
        uGlowOn: { value: 0 },
        uColor: { value: new Vector3(0.25, 0.5, 0.8) },
        uIdle: { value: new Vector3(0, 1, 0) },
        uRect: { value: new Vector4(0, 0, 0, 0) },
        uWavesSize: { value: new Vector2(0, 0) },
        uColumns: { value: COLUMNS_PER_METER },
        uSnap: { value: new Vector3(0, 1, 1) },
      },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      toneMapped: false,
      fog: false,
    })
    material.name = 'Water'
    this.mesh = new Mesh(new BufferGeometry(), material)
    this.mesh.name = 'Water'
    this.mesh.layers.set(WATER_LAYER)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = true
    this.mesh.userData.water = this
    owner.add(this.mesh)
    registry.add(this)
  }

  get active(): boolean {
    return !this.disposed && this.mesh.geometry.getAttribute('position') !== undefined
  }

  setSettings(settings: WaterSettings | undefined, view?: WaterView): void {
    this.settings = resolveWater(settings)
    if (view && view !== this.view) this.view = view
    if (this.waves) for (const w of this.waves) w.setWaves(this.settings.waves)
  }

  /** New shape (tile map cells changed, an area was resized). Waves start still again when the stretches change. */
  setShape(shape: WaterShapeInput): void {
    const same = sameStretches(this.stretches, shape.stretches)
    this.stretches = shape.stretches
    this.columns = shape.columns
    this.rects = shape.rects
    if (!same && this.waves) this.makeWaves()
    this.offsets = []
    let total = 0
    for (const s of this.stretches) {
      this.offsets.push(total)
      total += Math.max(2, Math.round((s.x1 - s.x0) * COLUMNS_PER_METER) + 1)
    }
    const geometry = buildGeometry(shape, this.view, this.offsets)
    this.mesh.geometry.dispose()
    this.mesh.geometry = geometry
    this.dirty = true
  }

  /** Spring columns for every stretch (Play). */
  makeWaves(): void {
    this.waves = this.stretches.map((s) => new WaveColumns(s.x1 - s.x0, this.settings.waves))
    this.dirty = true
  }

  /** Steps the springs (Play); true while something moves. */
  step(dt: number): boolean {
    if (!this.waves) return false
    let moving = false
    for (const w of this.waves) {
      if (w.settled) continue
      w.step(dt)
      moving = true
    }
    if (moving) this.dirty = true
    return moving
  }

  /** The wave texture for the shader (rebuilt only when the springs moved). */
  waveTexture(): { texture: DataTexture | null; width: number; height: number } {
    const waves = this.waves
    if (!waves || !waves.length) return { texture: null, width: 0, height: 0 }
    let total = 0
    for (const w of waves) total += w.count
    const width = Math.min(WAVE_ROW, Math.max(1, total))
    const height = Math.max(1, Math.ceil(total / width))
    if (!this.texture || this.texture.image.width !== width || this.texture.image.height !== height) {
      this.texture?.dispose()
      this.textureData = new Float32Array(width * height)
      this.texture = new DataTexture(this.textureData, width, height, RedFormat, FloatType)
      this.texture.magFilter = NearestFilter
      this.texture.minFilter = NearestFilter
      this.texture.generateMipmaps = false
      this.dirty = true
    }
    if (this.dirty) {
      const data = this.textureData!
      let at = 0
      for (const w of waves) {
        data.set(w.h, at)
        at += w.count
      }
      this.texture.needsUpdate = true
      this.dirty = false
    }
    return { texture: this.texture, width, height }
  }

  /** Local point of a world point. */
  toLocal(x: number, y: number, out = new Vector3()): Vector3 {
    this.mesh.updateWorldMatrix(true, false)
    _inv.copy(this.mesh.matrixWorld).invert()
    return out.set(x, y, 0).applyMatrix4(_inv)
  }

  private scaleY(): number {
    this.mesh.updateWorldMatrix(true, false)
    const e = this.mesh.matrixWorld.elements
    return Math.hypot(e[4]!, e[5]!) || 1
  }

  /** Height of the waves at local x on stretch `i` (springs and idle wind waves), local units. */
  waveAt(i: number, lx: number, time: number): number {
    const s = this.stretches[i]
    if (!s) return 0
    const springs = this.waves?.[i]?.heightAt(lx - s.x0) ?? 0
    return springs + idleWave(lx, time, this.wind, this.windToward, this.settings.waves)
  }

  /**
   * The stretch of surface over local x nearest to local y (the one whose water holds y, else the
   * closest), or -1.
   */
  stretchAt(lx: number, ly?: number): number {
    let best = -1
    let bestD = Infinity
    if (this.view !== 'side') return -1
    for (const c of this.columns) {
      if (c.stretch < 0 || lx < c.x0 || lx >= c.x1) continue
      const s = this.stretches[c.stretch]!
      if (ly === undefined) {
        if (best < 0 || s.y > this.stretches[best]!.y) best = c.stretch
        continue
      }
      const inside = ly <= c.top + 0.5 && ly >= c.bottom
      const d = inside ? 0 : Math.min(Math.abs(ly - c.top), Math.abs(ly - c.bottom))
      if (d < bestD) {
        bestD = d
        best = c.stretch
      }
    }
    return best
  }

  /** World height of the surface over world x (with waves), nearest to world y; null where there is none. */
  surfaceAt(x: number, y: number | undefined, time: number): number | null {
    const local = this.toLocal(x, y ?? 0, _p)
    const i = this.stretchAt(local.x, y === undefined ? undefined : local.y)
    if (i < 0) return null
    const ly = this.stretches[i]!.y + this.waveAt(i, local.x, time)
    _p.set(local.x, ly, 0).applyMatrix4(this.mesh.matrixWorld)
    return _p.y
  }

  /** How deep a world point is under the water (m, with waves), or -1 when it is not in it. */
  depthAt(x: number, y: number, time: number): number {
    const local = this.toLocal(x, y, _p)
    const lx = local.x
    const ly = local.y
    const k = this.scaleY()
    if (this.view === 'top') {
      for (const r of this.rects) if (lx >= r.x && lx < r.x + r.w && ly >= r.y && ly < r.y + r.h) return 0
      return -1
    }
    for (const c of this.columns) {
      if (lx < c.x0 || lx >= c.x1 || ly < c.bottom) continue
      const top = c.stretch >= 0 ? c.top + this.waveAt(c.stretch, lx, time) : c.top
      if (ly <= top) return (top - ly) * k
    }
    return -1
  }

  /** Pushes the surface at a world point: `velocity` m/s (negative pushes down), `radius` m. False where there is no surface. */
  push(x: number, y: number | undefined, velocity: number, radius = 0.4): boolean {
    if (!this.waves) return false
    const local = this.toLocal(x, y ?? 0, _p)
    const i = this.stretchAt(local.x, y === undefined ? undefined : local.y)
    if (i < 0) return false
    const k = this.scaleY()
    this.waves[i]!.push(local.x - this.stretches[i]!.x0, velocity / k, radius / k)
    return true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    registry.delete(this)
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture?.dispose()
    this.texture = null
  }
}

function sameStretches(a: readonly WaterStretch[], b: readonly WaterStretch[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i]!.x0 !== b[i]!.x0 || a[i]!.x1 !== b[i]!.x1 || a[i]!.y !== b[i]!.y) return false
  return true
}

/** Quads of the water (local coordinates), with each one's surface and stretch. */
export function buildGeometry(shape: WaterShapeInput, view: WaterView, offsets: readonly number[]): BufferGeometry {
  const quads: [number, number, number, number, number, number, number][] = []
  if (view === 'top') {
    for (const r of shape.rects) quads.push([r.x, r.y, r.x + r.w, r.y + r.h, r.y + r.h, -1, 0])
  } else {
    for (const c of shape.columns) {
      const open = c.stretch >= 0
      const reach = open ? MAX_REACH : 0
      quads.push([c.x0, c.bottom, c.x1, c.top + reach, c.top, open ? offsets[c.stretch]! : -1, open ? shape.stretches[c.stretch]!.x0 : 0])
    }
  }
  const n = quads.length
  const geometry = new BufferGeometry()
  if (!n) return geometry
  const pos = new Float32Array(n * 12)
  const surface = new Float32Array(n * 4)
  const seg = new Float32Array(n * 8)
  const index = n * 4 > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6)
  quads.forEach(([x0, y0, x1, y1, s, offset, sx0], i) => {
    pos.set([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0], i * 12)
    surface.set([s, s, s, s], i * 4)
    seg.set([offset, sx0, offset, sx0, offset, sx0, offset, sx0], i * 8)
    const b = i * 4
    index.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6)
  })
  geometry.setAttribute('position', new BufferAttribute(pos, 3))
  geometry.setAttribute('aSurface', new BufferAttribute(surface, 1))
  geometry.setAttribute('aSeg', new BufferAttribute(seg, 2))
  geometry.setIndex(new BufferAttribute(index, 1))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

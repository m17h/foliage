/**
 * Collider outlines drawn over a finished frame (the "colliders" pictures
 * Claude takes to compare what is drawn with what is physical). Thick
 * screen-space lines in colors that read on any art, always on top, in a
 * scene of their own rendered after everything else with the same camera,
 * so 2D layers, post-processing and pixel snapping are left alone. Used by
 * the running game (lines from Rapier) and the editor viewport (lines from
 * the scene's collider components and tile collision).
 */
import { Scene, type Camera, type WebGLRenderer, Vector2 } from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'

/** What a line outlines. */
export type OutlineKind = 'solid' | 'trigger' | 'oneWay'

/** Magenta solid, yellow triggers (pickups, zones), cyan one-way platforms: none is a common art color. */
export const OUTLINE_COLORS: Record<OutlineKind, number> = { solid: 0xff2bd6, trigger: 0xffd400, oneWay: 0x24e0ff }
/** The navmesh (where walkers can go, runtime/nav): bright green where it ends, faint green between its pieces, orange where each walker is headed. */
export type NavLineKind = 'navEdge' | 'navInner' | 'navPath'
const NAV_COLORS: Record<NavLineKind, number> = { navEdge: 0x2bff6a, navInner: 0x2bb85a, navPath: 0xff8a1f }
const NAV_WIDTHS: Record<NavLineKind, number> = { navEdge: 2.5, navInner: 1, navPath: 3 }
/** Line width in pixels of the picture. */
const WIDTH = 2

const _size = new Vector2()

export class OutlineOverlay {
  readonly scene = new Scene()
  private readonly lines = new Map<OutlineKind | NavLineKind, LineSegments2>()

  /** Segments as pairs of points (x, y, z, x, y, z, ...), world space. */
  set(kind: OutlineKind | NavLineKind, positions: ArrayLike<number>): void {
    let line = this.lines.get(kind)
    if (!positions.length) {
      if (line) line.visible = false
      return
    }
    if (!line) {
      const nav = kind in NAV_COLORS ? (kind as NavLineKind) : null
      const material = new LineMaterial({ color: nav ? NAV_COLORS[nav] : OUTLINE_COLORS[kind as OutlineKind], linewidth: nav ? NAV_WIDTHS[nav] : WIDTH, worldUnits: false, depthTest: false, depthWrite: false, transparent: true, opacity: kind === 'navInner' ? 0.55 : 1 })
      material.toneMapped = false
      line = new LineSegments2(new LineSegmentsGeometry(), material)
      line.frustumCulled = false
      line.renderOrder = kind === 'navInner' ? 0 : kind === 'solid' || kind === 'navEdge' ? 1 : 2
      this.lines.set(kind, line)
      this.scene.add(line)
    }
    line.geometry.dispose()
    const geometry = new LineSegmentsGeometry()
    geometry.setPositions(positions instanceof Float32Array ? positions : Float32Array.from(positions))
    line.geometry = geometry
    line.visible = true
  }

  clear(): void {
    for (const line of this.lines.values()) line.visible = false
  }

  get empty(): boolean {
    return ![...this.lines.values()].some((l) => l.visible)
  }

  /** Draws the outlines over what the renderer's canvas shows now (no clearing). */
  render(renderer: WebGLRenderer, camera: Camera): void {
    if (this.empty) return
    renderer.getDrawingBufferSize(_size)
    for (const line of this.lines.values()) (line.material as LineMaterial).resolution.set(_size.x, _size.y)
    const autoClear = renderer.autoClear
    const target = renderer.getRenderTarget()
    renderer.autoClear = false
    renderer.setRenderTarget(null)
    try {
      renderer.render(this.scene, camera)
    } finally {
      renderer.setRenderTarget(target)
      renderer.autoClear = autoClear
    }
  }

  dispose(): void {
    for (const line of this.lines.values()) {
      line.geometry.dispose()
      ;(line.material as LineMaterial).dispose()
    }
    this.lines.clear()
  }
}

/**
 * Editor helpers for entities without geometry:
 *   - billboarded, constant-size, pickable icons for cameras, lights and empties
 *   - when selected: camera frustums, point-light range spheres, spot cones and
 *     directional light rays
 *
 * In the flat 2D view every camera also shows the area the player will see
 * as a rectangle (for the viewport's aspect, which is what Play uses).
 *
 * Helpers live in their own group (not under the entity transforms) so entity
 * scale never distorts them; their world placement is copied from the synced
 * entity objects after each scene sync.
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Quaternion,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Camera,
  type Material,
} from 'three'
import type { CameraComponent, LightComponent } from '@shared/scene'
import type { CameraController } from './cameraController'
import { pixelPerfectFit } from '@runtime/render/sprites'
import { LAYER_HELPERS, RENDER_ORDER_HELPERS } from './constants'
import { IconAtlas, type IconKind } from './icons'
import type { SceneSync } from './sceneSync'

interface HelperEntry {
  id: string
  kind: IconKind
  icon: Sprite
  material: SpriteMaterial
  sizePx: number
  /** Selection-only helper lines. */
  shape: LineSegments<BufferGeometry, LineBasicMaterial> | null
  shapeKey: string
  /** Directional light rays keep a constant screen size. */
  shapeScreenPx: number
  visible: boolean
  tint: string
  /** Flat view: the camera's visible area. */
  frame: LineSegments<BufferGeometry, LineBasicMaterial> | null
  frameKey: string
  /** Opacity from selection and hover, before fading with distance. */
  opacity: number
  /** Drawn in the scene (not hidden or off). */
  shown: boolean
  /** The copy of a reusable object this helper is inside, if any. */
  copy: string | null
}

/** Icons fade and shrink between these camera distances (meters), so a busy scene stays readable. */
const FADE_NEAR = 30
const FADE_FAR = 150

/** The outermost copy a part belongs to (copy parts are "<copy id>/<part path>"), null for ordinary entities. */
function copyRootOf(id: string): string | null {
  const slash = id.indexOf('/')
  return slash > 0 ? id.slice(0, slash) : null
}

const LIGHT_HELPER_COLOR = '#f2d27a'
const CAMERA_HELPER_COLOR = '#d9dde8'
const FRUSTUM_ASPECT = 16 / 9

const _pos = new Vector3()
const _quat = new Quaternion()
const _scale = new Vector3()
const _ndc = new Vector3()
const _twist = new Quaternion()

/**
 * Half size of what a camera sees on the plane z = 0 for a viewport aspect:
 * the orthographic size, or the perspective frustum at the camera's height
 * above the plane (null when it looks away from it).
 */
export function cameraViewArea(camera: CameraComponent, cameraZ: number, aspect: number): { halfWidth: number; halfHeight: number } | null {
  let halfHeight: number
  if (camera.projection === 'orthographic') halfHeight = camera.orthoSize
  else {
    if (!(cameraZ > camera.near)) return null
    halfHeight = Math.tan(MathUtils.degToRad(camera.fov / 2)) * cameraZ
  }
  return { halfWidth: halfHeight * aspect, halfHeight }
}

/** Rotation of `q` around world Z only (its twist), for flat-view placement. */
export function twistAroundZ(q: Quaternion, out: Quaternion): Quaternion {
  out.set(0, 0, q.z, q.w)
  const length = Math.hypot(out.z, out.w)
  return length < 1e-9 ? out.identity() : out.set(0, 0, out.z / length, out.w / length)
}

function circle(points: number[], radius: number, plane: 'xy' | 'xz' | 'yz', z = 0, segments = 96): void {
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    const c0 = Math.cos(a0) * radius
    const s0 = Math.sin(a0) * radius
    const c1 = Math.cos(a1) * radius
    const s1 = Math.sin(a1) * radius
    if (plane === 'xy') points.push(c0, s0, z, c1, s1, z)
    else if (plane === 'xz') points.push(c0, z, s0, c1, z, s1)
    else points.push(z, c0, s0, z, c1, s1)
  }
}

function rect(points: number[], w: number, h: number, z: number): void {
  points.push(-w, -h, z, w, -h, z, w, -h, z, w, h, z, w, h, z, -w, h, z, -w, h, z, -w, -h, z)
}

function cameraShape(camera: CameraComponent): number[] {
  const points: number[] = []
  const near = camera.near
  if (camera.projection === 'perspective') {
    const far = Math.min(camera.far, Math.max(near * 2, 2.2))
    const t = Math.tan(MathUtils.degToRad(camera.fov / 2))
    const hn = near * t
    const wn = hn * FRUSTUM_ASPECT
    const hf = far * t
    const wf = hf * FRUSTUM_ASPECT
    rect(points, wn, hn, -near)
    rect(points, wf, hf, -far)
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      points.push(0, 0, 0, sx * wf, sy * hf, -far)
    }
    // "Up" marker above the far rectangle.
    points.push(-wf * 0.3, hf * 1.08, -far, wf * 0.3, hf * 1.08, -far)
    points.push(wf * 0.3, hf * 1.08, -far, 0, hf * 1.4, -far)
    points.push(0, hf * 1.4, -far, -wf * 0.3, hf * 1.08, -far)
  } else {
    const far = Math.min(camera.far, near + 4)
    const h = camera.orthoSize
    const w = h * FRUSTUM_ASPECT
    rect(points, w, h, -near)
    rect(points, w, h, -far)
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      points.push(sx * w, sy * h, -near, sx * w, sy * h, -far)
    }
    points.push(-w * 0.3, h * 1.08, -far, w * 0.3, h * 1.08, -far)
    points.push(w * 0.3, h * 1.08, -far, 0, h * 1.4, -far)
    points.push(0, h * 1.4, -far, -w * 0.3, h * 1.08, -far)
  }
  return points
}

function lightShape(light: LightComponent): number[] {
  const points: number[] = []
  switch (light.kind) {
    case 'point': {
      const r = light.range > 0 ? light.range : 1
      circle(points, r, 'xy')
      circle(points, r, 'xz')
      circle(points, r, 'yz')
      break
    }
    case 'spot': {
      const length = light.range > 0 ? light.range : 5
      const half = MathUtils.degToRad(Math.min(170, light.angle) / 2)
      const r = Math.tan(half) * length
      circle(points, r, 'xy', -length, 64)
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2
        points.push(0, 0, 0, Math.cos(a) * r, Math.sin(a) * r, -length)
      }
      break
    }
    case 'directional': {
      // Unit-sized rays; scaled to a constant screen size each frame.
      circle(points, 1, 'xy', 0, 48)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        const x = Math.cos(a)
        const y = Math.sin(a)
        points.push(x, y, 0, x, y, -3)
      }
      points.push(0, 0, 0, 0, 0, -4)
      break
    }
    case 'ambient':
      break
  }
  return points
}

export class HelperLayer {
  readonly group = new Group()
  private readonly atlas = new IconAtlas()
  private readonly entries = new Map<string, HelperEntry>()
  private selected = new Set<string>()
  private hovered: string | null = null
  /** Capture mode renders icons unselected and hides selection-only helpers. */
  private captureMode = false
  /** Flat view camera frames, for this viewport aspect (0 = off). */
  private frameAspect = 0
  private frameWidth = 0
  private frameHeight = 0
  private lastScene: SceneSync | null = null

  constructor(private readonly retireMaterial: (material: Material) => void) {
    this.group.name = 'EditorHelpers'
  }

  /** Rebuilds helpers to match the synced scene. Call after every scene sync or selection change. */
  sync(scene: SceneSync, selected: readonly string[], hovered: string | null): void {
    this.lastScene = scene
    this.selected = new Set(selected)
    this.hovered = hovered
    const alive = new Set<string>()

    for (const view of scene.views.values()) {
      const components = view.entity.components
      let kind: IconKind | null = null
      if (components.camera) kind = 'camera'
      else if (components.light) kind = components.light.kind
      else if (components.effect && !components.mesh && !components.sprite && !components.model) kind = 'effect'
      else if (components.sound && !components.mesh && !components.sprite && !components.model) kind = 'sound'
      // A copy of a reusable object is picked by its parts: no pivot icon for its root (a painted forest would be all icons).
      // Models are picked by their own meshes too (a painted field of rocks would be all icons).
      else if (!components.mesh && !components.sprite && !components.model && !(components as Record<string, unknown>).copyOf) kind = 'empty'
      if (!kind) continue
      alive.add(view.id)

      let entry = this.entries.get(view.id)
      if (entry && entry.kind !== kind) {
        this.destroyEntry(entry)
        this.entries.delete(view.id)
        entry = undefined
      }
      if (!entry) {
        entry = this.createEntry(view.id, kind)
        this.entries.set(view.id, entry)
      }

      // Lights, cameras and effects inside a copy of a reusable object show only while that copy is selected.
      entry.copy = copyRootOf(view.id)
      entry.shown = scene.isEffectivelyVisible(view.id)
      entry.visible = entry.shown && (!entry.copy || this.copySelected(entry.copy))
      // A decal shows its icon only while selected (it is picked by clicking where it shows).
      if ((components as Record<string, unknown>).decal && !this.selected.has(view.id)) entry.visible = false
      entry.tint = components.light && kind !== 'camera' ? components.light.color : '#ffffff'
      view.group.matrixWorld.decompose(_pos, _quat, _scale)
      entry.icon.position.copy(_pos)

      // Selection helper shape.
      let key = ''
      let points: (() => number[]) | null = null
      if (components.camera) {
        const cam = components.camera
        key = `cam:${cam.projection}:${cam.fov}:${cam.orthoSize}:${cam.near}:${cam.far}`
        points = () => cameraShape(cam)
      } else if (components.light && components.light.kind !== 'ambient') {
        const light = components.light
        key = `light:${light.kind}:${light.range}:${light.angle}`
        points = () => lightShape(light)
      }
      if (key !== entry.shapeKey) {
        if (entry.shape) {
          entry.shape.removeFromParent()
          entry.shape.geometry.dispose()
          this.retireMaterial(entry.shape.material)
          entry.shape = null
        }
        entry.shapeKey = key
        if (points) {
          const geometry = new BufferGeometry()
          geometry.setAttribute('position', new Float32BufferAttribute(points(), 3))
          const material = new LineBasicMaterial({
            color: components.camera ? CAMERA_HELPER_COLOR : LIGHT_HELPER_COLOR,
            transparent: true,
            opacity: 0.85,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
          })
          const shape = new LineSegments(geometry, material)
          shape.layers.set(LAYER_HELPERS)
          shape.renderOrder = RENDER_ORDER_HELPERS + 9
          shape.frustumCulled = false
          entry.shape = shape
          entry.shapeScreenPx = components.light?.kind === 'directional' ? 16 : 0
          this.group.add(shape)
        }
      }
      if (entry.shape) {
        entry.shape.position.copy(_pos)
        entry.shape.quaternion.copy(_quat)
      }
      this.updateFrame(entry, components.camera ?? null)
    }

    for (const [id, entry] of this.entries) {
      if (alive.has(id)) continue
      this.destroyEntry(entry)
      this.entries.delete(id)
    }
    this.applyStyles()
  }

  /**
   * Shows camera frames in the flat view for a game view of `width` x `height`
   * device pixels (the viewport, where Play runs), or hides them (null).
   */
  setCameraFrames(view: { width: number; height: number } | null): void {
    const width = view ? Math.max(1, view.width) : 0
    const height = view ? Math.max(1, view.height) : 0
    if (width === this.frameWidth && height === this.frameHeight) return
    this.frameWidth = width
    this.frameHeight = height
    this.frameAspect = view ? width / height : 0
    if (this.lastScene) this.sync(this.lastScene, [...this.selected], this.hovered)
  }

  private frameLines(halfWidth: number, halfHeight: number, opacity: number): LineSegments<BufferGeometry, LineBasicMaterial> {
    const points: number[] = []
    rect(points, halfWidth, halfHeight, 0)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
    const material = new LineBasicMaterial({
      color: CAMERA_HELPER_COLOR,
      transparent: true,
      opacity,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    const lines = new LineSegments(geometry, material)
    lines.layers.set(LAYER_HELPERS)
    lines.renderOrder = RENDER_ORDER_HELPERS + 8
    lines.frustumCulled = false
    return lines
  }

  /**
   * Flat view camera frame: the guaranteed area (2 × orthoSize high) and, for
   * pixel-perfect cameras, more faintly, what the game shows at the
   * viewport's current size (whole-pixel zoom shows a bit more).
   */
  private updateFrame(entry: HelperEntry, camera: CameraComponent | null): void {
    const area = camera && this.frameAspect > 0 ? cameraViewArea(camera, _pos.z, this.frameAspect) : null
    const fit =
      area && camera?.projection === 'orthographic' && camera.pixelPerfect
        ? pixelPerfectFit(this.frameWidth, this.frameHeight, camera.orthoSize, camera.pixelsPerUnit)
        : null
    const outer = fit && (fit.halfHeight > area!.halfHeight + 1e-9 || fit.halfWidth > area!.halfWidth + 1e-9) ? fit : null
    const key = area ? `${area.halfWidth}:${area.halfHeight}:${outer ? `${outer.halfWidth}:${outer.halfHeight}` : ''}` : ''
    if (key !== entry.frameKey) {
      entry.frameKey = key
      this.disposeFrame(entry)
      if (area) {
        const frame = this.frameLines(area.halfWidth, area.halfHeight, 0.55)
        if (outer) {
          const margin = this.frameLines(outer.halfWidth, outer.halfHeight, 0.22)
          margin.name = 'pixelPerfectArea'
          frame.add(margin)
        }
        entry.frame = frame
        this.group.add(frame)
      }
    }
    if (entry.frame) {
      entry.frame.position.set(_pos.x, _pos.y, 0)
      entry.frame.quaternion.copy(twistAroundZ(_quat, _twist))
    }
  }

  setHighlight(selected: readonly string[], hovered: string | null): void {
    this.selected = new Set(selected)
    this.hovered = hovered
    for (const entry of this.entries.values()) if (entry.copy) entry.visible = entry.shown && this.copySelected(entry.copy)
    this.applyStyles()
  }

  /** True when the copy or one of its parts is selected. */
  private copySelected(copy: string): boolean {
    for (const id of this.selected) if (id === copy || id.startsWith(`${copy}/`)) return true
    return false
  }

  setCaptureMode(on: boolean): void {
    if (this.captureMode === on) return
    this.captureMode = on
    this.applyStyles()
  }

  private applyStyles(): void {
    for (const entry of this.entries.values()) {
      const selected = !this.captureMode && this.selected.has(entry.id)
      const hovered = !this.captureMode && this.hovered === entry.id
      const map = this.atlas.get(entry.kind, selected ? 'selected' : 'normal')
      if (entry.material.map !== map) {
        entry.material.map = map
        entry.material.needsUpdate = true
      }
      entry.material.color.set(selected ? '#ffffff' : entry.tint)
      const base = entry.kind === 'empty' ? 0.7 : 0.94
      entry.opacity = hovered || selected ? 1 : base
      entry.material.opacity = entry.opacity
      entry.icon.visible = entry.visible
      if (entry.shape) entry.shape.visible = entry.visible && selected && this.frameAspect === 0
      if (entry.frame) {
        entry.frame.visible = entry.visible && !this.captureMode
        entry.frame.material.opacity = selected || hovered ? 0.95 : 0.55
        const margin = entry.frame.children[0] as LineSegments<BufferGeometry, LineBasicMaterial> | undefined
        if (margin) margin.material.opacity = selected || hovered ? 0.4 : 0.22
      }
    }
  }

  private createEntry(id: string, kind: IconKind): HelperEntry {
    const material = new SpriteMaterial({
      map: this.atlas.get(kind, 'normal'),
      depthTest: false,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    })
    const icon = new Sprite(material)
    icon.layers.set(LAYER_HELPERS)
    icon.renderOrder = RENDER_ORDER_HELPERS + 10
    icon.userData.entityId = id
    this.group.add(icon)
    return {
      id,
      kind,
      icon,
      material,
      sizePx: kind === 'empty' ? 16 : 26,
      shape: null,
      shapeKey: '',
      shapeScreenPx: 0,
      visible: true,
      shown: true,
      copy: null,
      opacity: 1,
      tint: '#ffffff',
      frame: null,
      frameKey: '',
    }
  }

  private destroyEntry(entry: HelperEntry): void {
    entry.icon.removeFromParent()
    this.retireMaterial(entry.material)
    if (entry.shape) {
      entry.shape.removeFromParent()
      entry.shape.geometry.dispose()
      this.retireMaterial(entry.shape.material)
    }
    this.disposeFrame(entry)
  }

  private disposeFrame(entry: HelperEntry): void {
    const frame = entry.frame
    if (!frame) return
    entry.frame = null
    frame.removeFromParent()
    frame.traverse((object) => {
      const lines = object as LineSegments<BufferGeometry, LineBasicMaterial>
      lines.geometry?.dispose()
      if (lines.material) this.retireMaterial(lines.material)
    })
  }

  /** Keeps icons (and directional rays) at a constant pixel size. Call when the camera changes. */
  updateScreenSize(controller: CameraController, viewHeightPx: number): void {
    for (const entry of this.entries.values()) {
      if (!entry.visible) continue
      const wpp = controller.worldPerPixelAt(entry.icon.position, viewHeightPx)
      const hoverBoost = this.hovered === entry.id && !this.captureMode ? 1.08 : 1
      // Far icons shrink and fade (not the selected or hovered one).
      let fade = 1
      if (controller.projection === 'perspective' && entry.opacity < 1) {
        const d = controller.camera.position.distanceTo(entry.icon.position)
        fade = 1 - MathUtils.clamp((d - FADE_NEAR) / (FADE_FAR - FADE_NEAR), 0, 1)
      }
      entry.material.opacity = entry.opacity * (0.3 + 0.7 * fade)
      entry.icon.scale.setScalar(wpp * entry.sizePx * hoverBoost * (0.55 + 0.45 * fade))
      if (entry.shape && entry.shapeScreenPx > 0) entry.shape.scale.setScalar(wpp * entry.shapeScreenPx)
    }
  }

  /** Topmost icon under a CSS-pixel position, if any. */
  pick(x: number, y: number, camera: Camera, width: number, height: number): string | null {
    let best: string | null = null
    let bestDepth = Infinity
    for (const entry of this.entries.values()) {
      if (!entry.visible) continue
      _ndc.copy(entry.icon.position).project(camera)
      if (_ndc.z < -1 || _ndc.z > 1) continue
      const sx = (_ndc.x * 0.5 + 0.5) * width
      const sy = (-_ndc.y * 0.5 + 0.5) * height
      const r = entry.sizePx * 0.5 + 2
      const dx = sx - x
      const dy = sy - y
      if (dx * dx + dy * dy > r * r) continue
      if (_ndc.z < bestDepth) {
        bestDepth = _ndc.z
        best = entry.id
      }
    }
    return best
  }

  /** Visible icon positions (for marquee selection). */
  forEachIcon(fn: (id: string, position: Vector3) => void): void {
    for (const entry of this.entries.values()) if (entry.visible) fn(entry.id, entry.icon.position)
  }

  dispose(): void {
    for (const entry of this.entries.values()) this.destroyEntry(entry)
    this.entries.clear()
    this.atlas.dispose()
  }
}

/**
 * Transform gizmo visuals and handle picking (move / rotate / scale).
 *
 * The gizmo lives in its own scene, rendered after the main scene with a
 * cleared depth buffer: always on top of the world, but its parts occlude
 * each other correctly. It keeps a constant screen size, fades out axes that
 * point at the camera, flips plane handles toward the camera, and clips the
 * back half of rotation rings. Colors follow the theme's axis colors.
 *
 * Drag math lives in `gizmoDrag.ts`; this file is only about how it looks and
 * which handle is under the pointer.
 *
 * In the flat 2D view (`flat`) only the in-plane handles remain: move X, Y
 * and free (center square), rotate around Z, scale X, Y and uniform.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Ray,
  Raycaster,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three'
import type { TransformTool } from '@/store/editor'
import { AXIS_COLORS, hexToRgb } from './constants'

export type GizmoMode = Exclude<TransformTool, 'select'>
export type HandleId = 'x' | 'y' | 'z' | 'xy' | 'yz' | 'xz' | 'view' | 'xyz'

/** Arrow length on screen, CSS pixels. */
export const GIZMO_SIZE_PX = 100
export const RING_RADIUS = 0.86
const VIEW_RING_RADIUS = 1.04

const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const
const AXIS_IDS = ['x', 'y', 'z'] as const

/** Handles shown in the flat 2D view, per mode. */
const FLAT_HANDLES: Record<GizmoMode, ReadonlySet<HandleId>> = {
  move: new Set<HandleId>(['x', 'y', 'view']),
  rotate: new Set<HandleId>(['z']),
  scale: new Set<HandleId>(['x', 'y', 'xyz']),
}

const HOVER_MIX = new Color('#ffffff')
const NEUTRAL = '#dfe2ea'

interface Visual {
  object: Mesh
  material: MeshBasicMaterial | ShaderMaterial
  color: Color
  opacity: number
}

interface Handle {
  id: HandleId
  group: Group
  visuals: Visual[]
  pickers: Mesh[]
  /** Fade factor from view alignment (0 hides the handle). */
  fade: number
  /** Axis index for axis handles, normal axis index for planes. */
  axis: number
}

const ringVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`
const ringFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform vec3 uCenter;
  uniform vec3 uToCamera;
  uniform float uClip;
  varying vec3 vWorld;
  void main() {
    if (uClip > 0.5 && dot(normalize(vWorld - uCenter), uToCamera) < -0.06) discard;
    gl_FragColor = vec4(uColor, uOpacity);
  }
`

function basic(color: string, opacity = 1, side: Material['side'] = 0): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color,
    opacity,
    transparent: true,
    depthTest: true,
    depthWrite: opacity >= 1,
    toneMapped: false,
    side,
  })
}

function ringMaterial(color: string, opacity: number, clip: boolean): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: ringVertex,
    fragmentShader: ringFragment,
    uniforms: {
      uColor: { value: new Vector3(...hexToRgb(color)) },
      uOpacity: { value: opacity },
      uCenter: { value: new Vector3() },
      uToCamera: { value: new Vector3(0, 0, 1) },
      uClip: { value: clip ? 1 : 0 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: true,
  })
}

const pickerMaterial = new MeshBasicMaterial({ visible: false, side: DoubleSide })

/** Rotates a Y-aligned geometry so it points along `axis`. */
function alignY(geometry: BufferGeometry, axis: number): BufferGeometry {
  if (axis === 0) geometry.rotateZ(-Math.PI / 2)
  else if (axis === 2) geometry.rotateX(Math.PI / 2)
  return geometry
}

const _v = new Vector3()
const _v2 = new Vector3()
const _q = new Quaternion()
const _flip = new Vector3()
const _qInv = new Quaternion()

export class TransformGizmo {
  readonly scene = new Scene()
  readonly root = new Group()
  private readonly modes: Record<GizmoMode, Group> = { move: new Group(), rotate: new Group(), scale: new Group() }
  private readonly handles: Record<GizmoMode, Handle[]> = { move: [], rotate: [], scale: [] }
  private readonly billboards: Object3D[] = []
  private readonly ringMaterials: ShaderMaterial[] = []
  private readonly geometries: BufferGeometry[] = []
  private readonly raycaster = new Raycaster()

  mode: GizmoMode = 'move'
  /** Flat 2D view: only in-plane handles. */
  flat = false
  hovered: HandleId | null = null
  active: HandleId | null = null
  /** World units per gizmo unit (constant screen size). */
  worldScale = 1
  readonly position = new Vector3()
  readonly orientation = new Quaternion()

  // Rotation feedback (sector showing the dragged angle)
  private readonly arc: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly arcPositions: Float32Array
  private static readonly ARC_SEGMENTS = 96

  // Scale feedback (stretched axis)
  private scaleStretch: [number, number, number] = [1, 1, 1]

  constructor() {
    this.scene.name = 'Gizmo'
    this.scene.add(this.root)
    for (const mode of ['move', 'rotate', 'scale'] as const) {
      this.modes[mode].visible = false
      this.root.add(this.modes[mode])
    }
    this.buildMove()
    this.buildRotate()
    this.buildScale()

    this.arcPositions = new Float32Array((TransformGizmo.ARC_SEGMENTS + 2) * 3)
    const arcGeometry = new BufferGeometry()
    arcGeometry.setAttribute('position', new BufferAttribute(this.arcPositions, 3))
    const indices: number[] = []
    for (let i = 0; i < TransformGizmo.ARC_SEGMENTS; i++) indices.push(0, i + 1, i + 2)
    arcGeometry.setIndex(indices)
    this.geometries.push(arcGeometry)
    this.arc = new Mesh(arcGeometry, basic('#ffffff', 0.22, DoubleSide))
    this.arc.material.depthWrite = false
    this.arc.material.depthTest = false
    this.arc.frustumCulled = false
    this.arc.visible = false
    this.arc.renderOrder = -1
    this.scene.add(this.arc)
  }

  private geo<T extends BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry)
    return geometry
  }

  private addHandle(mode: GizmoMode, id: HandleId, axis: number): Handle {
    const group = new Group()
    this.modes[mode].add(group)
    const handle: Handle = { id, group, visuals: [], pickers: [], fade: 1, axis }
    this.handles[mode].push(handle)
    return handle
  }

  private addVisual(handle: Handle, geometry: BufferGeometry, material: MeshBasicMaterial | ShaderMaterial, renderOrder = 0): Mesh {
    const mesh = new Mesh(this.geo(geometry), material)
    mesh.renderOrder = renderOrder
    handle.group.add(mesh)
    const color =
      material instanceof ShaderMaterial
        ? new Color().setRGB(...((material.uniforms.uColor!.value as Vector3).toArray() as [number, number, number]))
        : material.color.clone()
    const opacity = material instanceof ShaderMaterial ? (material.uniforms.uOpacity!.value as number) : material.opacity
    handle.visuals.push({ object: mesh, material, color, opacity })
    return mesh
  }

  private addPicker(handle: Handle, geometry: BufferGeometry, parent: Object3D = handle.group): Mesh {
    const mesh = new Mesh(this.geo(geometry), pickerMaterial)
    mesh.userData.handle = handle.id
    parent.add(mesh)
    handle.pickers.push(mesh)
    return mesh
  }

  // --- construction ---------------------------------------------------------

  private buildMove(): void {
    for (let i = 0; i < 3; i++) {
      const color = AXIS_COLORS[i]!
      const handle = this.addHandle('move', AXIS_IDS[i]!, i)
      const shaft = alignY(new CylinderGeometry(0.0105, 0.0105, 0.74, 10).translate(0, 0.1 + 0.37, 0), i)
      const head = alignY(new ConeGeometry(0.05, 0.19, 28).translate(0, 0.84 + 0.095, 0), i)
      this.addVisual(handle, shaft, basic(color))
      this.addVisual(handle, head, basic(color))
      this.addPicker(handle, alignY(new CylinderGeometry(0.075, 0.075, 0.98, 8).translate(0, 0.1 + 0.49, 0), i))
    }
    // Plane handles, colored by their normal axis. Normal axis index: xy->z, yz->x, xz->y.
    const planes: Array<[HandleId, number, number, number]> = [
      ['xy', 2, 0, 1],
      ['yz', 0, 1, 2],
      ['xz', 1, 0, 2],
    ]
    for (const [id, normal, a, b] of planes) {
      const handle = this.addHandle('move', id, normal)
      const geometry = new PlaneGeometry(0.2, 0.2)
      // PlaneGeometry lies in XY; orient so it spans axes a and b.
      if (normal === 0) geometry.rotateY(Math.PI / 2)
      else if (normal === 1) geometry.rotateX(-Math.PI / 2)
      const offset = new Vector3().setComponent(a, 0.27).setComponent(b, 0.27)
      geometry.translate(offset.x, offset.y, offset.z)
      this.addVisual(handle, geometry, basic(AXIS_COLORS[normal]!, 0.5, DoubleSide), 1)
      const picker = new PlaneGeometry(0.23, 0.23)
      if (normal === 0) picker.rotateY(Math.PI / 2)
      else if (normal === 1) picker.rotateX(-Math.PI / 2)
      picker.translate(offset.x, offset.y, offset.z)
      this.addPicker(handle, picker)
    }
    // Screen-plane handle in the center.
    const view = this.addHandle('move', 'view', -1)
    const billboard = new Group()
    view.group.add(billboard)
    this.billboards.push(billboard)
    const square = this.geo(new RingSquareGeometry(0.075, 0.016))
    const mesh = new Mesh(square, basic(NEUTRAL, 0.95, DoubleSide))
    mesh.renderOrder = 2
    billboard.add(mesh)
    view.visuals.push({ object: mesh, material: mesh.material, color: mesh.material.color.clone(), opacity: 0.95 })
    this.addPicker(view, new SphereGeometry(0.1, 12, 8))
  }

  private buildRotate(): void {
    for (let i = 0; i < 3; i++) {
      const handle = this.addHandle('rotate', AXIS_IDS[i]!, i)
      const ring = new TorusGeometry(RING_RADIUS, 0.011, 8, 160)
      // Torus lies in XY (axis Z); turn it so its axis is the handle axis.
      if (i === 0) ring.rotateY(Math.PI / 2)
      else if (i === 1) ring.rotateX(Math.PI / 2)
      const material = ringMaterial(AXIS_COLORS[i]!, 1, true)
      this.ringMaterials.push(material)
      this.addVisual(handle, ring, material)
      const picker = new TorusGeometry(RING_RADIUS, 0.075, 6, 64)
      if (i === 0) picker.rotateY(Math.PI / 2)
      else if (i === 1) picker.rotateX(Math.PI / 2)
      this.addPicker(handle, picker)
    }
    // Screen-space ring and the silhouette of the rotation sphere.
    const view = this.addHandle('rotate', 'view', -1)
    const billboard = new Group()
    view.group.add(billboard)
    this.billboards.push(billboard)
    const viewMaterial = ringMaterial(NEUTRAL, 0.75, false)
    this.ringMaterials.push(viewMaterial)
    const viewRing = new Mesh(this.geo(new TorusGeometry(VIEW_RING_RADIUS, 0.009, 6, 160)), viewMaterial)
    billboard.add(viewRing)
    view.visuals.push({
      object: viewRing,
      material: viewMaterial,
      color: new Color(NEUTRAL),
      opacity: 0.75,
    })
    this.addPicker(view, new TorusGeometry(VIEW_RING_RADIUS, 0.06, 6, 64), billboard)

    const silhouetteMaterial = ringMaterial('#9aa0ad', 0.35, false)
    this.ringMaterials.push(silhouetteMaterial)
    const silhouette = new Mesh(this.geo(new TorusGeometry(RING_RADIUS, 0.006, 6, 160)), silhouetteMaterial)
    billboard.add(silhouette)
  }

  private buildScale(): void {
    for (let i = 0; i < 3; i++) {
      const color = AXIS_COLORS[i]!
      const handle = this.addHandle('scale', AXIS_IDS[i]!, i)
      // Built along +Y inside an axis-aligned holder so it can be stretched while dragging.
      const holder = new Group()
      if (i === 0) holder.rotation.z = -Math.PI / 2
      else if (i === 2) holder.rotation.x = Math.PI / 2
      handle.group.add(holder)
      const shaft = new Mesh(this.geo(new CylinderGeometry(0.0105, 0.0105, 1, 10)), basic(color))
      shaft.name = 'shaft'
      const head = new Mesh(this.geo(new BoxGeometry(0.085, 0.085, 0.085)), basic(color))
      head.name = 'head'
      holder.add(shaft, head)
      handle.visuals.push({ object: shaft, material: shaft.material, color: new Color(color), opacity: 1 })
      handle.visuals.push({ object: head, material: head.material, color: new Color(color), opacity: 1 })
      this.addPicker(handle, alignY(new CylinderGeometry(0.075, 0.075, 0.98, 8).translate(0, 0.1 + 0.49, 0), i))
      this.layoutScaleAxis(holder, 1)
    }
    const uniform = this.addHandle('scale', 'xyz', -1)
    this.addVisual(uniform, new BoxGeometry(0.12, 0.12, 0.12), basic(NEUTRAL, 0.95), 2)
    this.addPicker(uniform, new BoxGeometry(0.17, 0.17, 0.17))
  }

  private layoutScaleAxis(holder: Object3D, stretch: number): void {
    const length = 0.76 * stretch
    const shaft = holder.getObjectByName('shaft')!
    const head = holder.getObjectByName('head')!
    shaft.scale.set(1, Math.max(0.001, Math.abs(length)), 1)
    shaft.position.set(0, 0.1 + length / 2, 0)
    head.position.set(0, 0.1 + length + 0.0425 * Math.sign(stretch || 1), 0)
  }

  // --- state ----------------------------------------------------------------

  setMode(mode: GizmoMode | null): void {
    for (const m of ['move', 'rotate', 'scale'] as const) this.modes[m].visible = m === mode
    if (mode) this.mode = mode
    this.root.visible = mode !== null
  }

  get visible(): boolean {
    return this.root.visible
  }

  setScaleStretch(stretch: [number, number, number] | null): void {
    this.scaleStretch = stretch ?? [1, 1, 1]
    for (const handle of this.handles.scale) {
      if (handle.axis < 0) continue
      this.layoutScaleAxis(handle.group.children[0]!, this.scaleStretch[handle.axis]!)
    }
  }

  /** Shows the swept rotation sector. `from` is a world direction in the rotation plane. */
  setArc(axis: Vector3 | null, from: Vector3 | null, angle: number, color: string): void {
    if (!axis || !from || Math.abs(angle) < 1e-6) {
      this.arc.visible = false
      return
    }
    const u = _v.copy(from).normalize()
    const w = _v2.crossVectors(axis, u).normalize()
    const r = RING_RADIUS * this.worldScale
    const total = Math.max(-Math.PI * 2, Math.min(Math.PI * 2, angle))
    const n = TransformGizmo.ARC_SEGMENTS
    const p = this.arcPositions
    p[0] = 0
    p[1] = 0
    p[2] = 0
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * total
      const c = Math.cos(t) * r
      const s = Math.sin(t) * r
      p[(i + 1) * 3] = u.x * c + w.x * s
      p[(i + 1) * 3 + 1] = u.y * c + w.y * s
      p[(i + 1) * 3 + 2] = u.z * c + w.z * s
    }
    this.arc.geometry.attributes.position!.needsUpdate = true
    this.arc.geometry.computeBoundingSphere()
    this.arc.material.color.set(color)
    this.arc.position.copy(this.position)
    this.arc.visible = true
  }

  /**
   * Places the gizmo and refreshes view-dependent styling. `toCamera` is the
   * unit direction from the gizmo toward the viewer.
   */
  update(position: Vector3, orientation: Quaternion, worldScale: number, cameraQuaternion: Quaternion, toCamera: Vector3): void {
    this.position.copy(position)
    this.orientation.copy(orientation)
    this.worldScale = worldScale
    this.root.position.copy(position)
    this.root.quaternion.copy(orientation)
    this.root.scale.setScalar(worldScale)

    // Billboards face the camera regardless of the gizmo orientation.
    _qInv.copy(orientation).invert()
    _q.copy(_qInv).multiply(cameraQuaternion)
    for (const billboard of this.billboards) billboard.quaternion.copy(_q)

    for (const material of this.ringMaterials) {
      ;(material.uniforms.uCenter!.value as Vector3).copy(position)
      ;(material.uniforms.uToCamera!.value as Vector3).copy(toCamera)
    }

    const dragging = this.active !== null
    for (const handle of this.handles[this.mode]) {
      // View alignment fades (frozen while dragging so the active handle never disappears).
      if (!dragging) handle.fade = this.flat && !FLAT_HANDLES[this.mode].has(handle.id) ? 0 : this.alignmentFade(handle, toCamera)
      // Flip plane handles toward the camera.
      if (this.mode === 'move' && handle.id.length === 2 && !dragging) {
        const flip = _flip.set(1, 1, 1)
        for (let a = 0; a < 3; a++) {
          if (a === handle.axis) continue
          _v.copy(AXES[a]!).applyQuaternion(orientation)
          flip.setComponent(a, _v.dot(toCamera) < 0 ? -1 : 1)
        }
        handle.group.scale.copy(flip)
      }
      this.styleHandle(handle)
    }
  }

  private alignmentFade(handle: Handle, toCamera: Vector3): number {
    if (handle.axis < 0) return 1
    _v.copy(AXES[handle.axis]!).applyQuaternion(this.orientation)
    const d = Math.abs(_v.dot(toCamera))
    if (this.mode === 'rotate') return 1
    if (handle.id.length === 2) {
      // Plane handle: hide when seen edge-on.
      return smooth(0.08, 0.22, d)
    }
    // Axis handle: hide when pointing at the camera.
    return 1 - smooth(0.94, 0.985, d)
  }

  private styleHandle(handle: Handle): void {
    const isActive = this.active === handle.id
    const isHover = !this.active && this.hovered === handle.id
    const dimmed = this.active !== null && !isActive
    handle.group.visible = handle.fade > 0.001
    for (const visual of handle.visuals) {
      const color = _color.copy(visual.color)
      if (isActive) color.lerp(HOVER_MIX, 0.45)
      else if (isHover) color.lerp(HOVER_MIX, 0.35)
      let opacity = visual.opacity
      if (isHover || isActive) opacity = Math.min(1, opacity + (opacity < 1 ? 0.3 : 0))
      if (dimmed) opacity *= 0.18
      opacity *= handle.fade
      if (visual.material instanceof ShaderMaterial) {
        ;(visual.material.uniforms.uColor!.value as Vector3).set(color.r, color.g, color.b)
        visual.material.uniforms.uOpacity!.value = opacity
        // While dragging a ring, show it whole.
        visual.material.uniforms.uClip!.value = isActive || handle.id === 'view' ? 0 : 1
      } else {
        visual.material.color.copy(color)
        visual.material.opacity = opacity
        visual.material.depthWrite = opacity >= 0.999
      }
    }
  }

  // --- picking --------------------------------------------------------------

  /** Returns the handle hit by `ray`, preferring small specific handles over long ones. */
  pick(ray: Ray, toCamera: Vector3): { id: HandleId; point: Vector3 } | null {
    if (!this.root.visible) return null
    this.root.updateMatrixWorld(true)
    this.raycaster.ray.copy(ray)
    let best: { id: HandleId; distance: number; priority: number; point: Vector3 } | null = null
    for (const handle of this.handles[this.mode]) {
      if (handle.fade < 0.35) continue
      for (const picker of handle.pickers) {
        const hits = this.raycaster.intersectObject(picker, false)
        for (const hit of hits) {
          if (this.mode === 'rotate' && handle.id !== 'view') {
            // Ignore the clipped back half of the rings.
            _v.copy(hit.point).sub(this.position).normalize()
            if (_v.dot(toCamera) < -0.1) continue
          }
          const priority = handle.id === 'view' || handle.id === 'xyz' ? 2 : handle.id.length === 2 ? 1 : 0
          if (this.mode === 'rotate') {
            // Rings overlap only at crossings: nearest wins.
            if (!best || hit.distance < best.distance) best = { id: handle.id, distance: hit.distance, priority, point: hit.point }
          } else if (!best || priority > best.priority || (priority === best.priority && hit.distance < best.distance)) {
            best = { id: handle.id, distance: hit.distance, priority, point: hit.point }
          }
          break
        }
      }
    }
    return best ? { id: best.id, point: best.point } : null
  }

  /** Re-applies hover/active styling (e.g. after the hovered handle changed). */
  restyle(): void {
    for (const handle of this.handles[this.mode]) this.styleHandle(handle)
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose()
    this.scene.traverse((object) => {
      const mesh = object as Mesh
      if (mesh.isMesh && mesh.material !== pickerMaterial) (mesh.material as Material).dispose()
    })
  }
}

const _color = new Color()

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** A square outline (frame) in the XY plane, used for the screen-plane move handle. */
class RingSquareGeometry extends BufferGeometry {
  constructor(half: number, thickness: number) {
    super()
    const o = half
    const i = half - thickness
    // Four quads forming a frame.
    const quads = [
      [-o, -o, o, -o, o, -i, -o, -i],
      [-o, i, o, i, o, o, -o, o],
      [-o, -i, -i, -i, -i, i, -o, i],
      [i, -i, o, -i, o, i, i, i],
    ]
    const positions: number[] = []
    const indices: number[] = []
    quads.forEach((q, k) => {
      for (let j = 0; j < 4; j++) positions.push(q[j * 2]!, q[j * 2 + 1]!, 0)
      const b = k * 4
      indices.push(b, b + 1, b + 2, b, b + 2, b + 3)
    })
    this.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    this.setIndex(indices)
  }
}

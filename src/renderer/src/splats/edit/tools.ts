/**
 * The splat shaping tools in the viewport (pointer tools, see
 * viewport/pointer-tools.ts), on the splat's collision for surfaces:
 *
 *   erase     brush over the splat: what is under the brush goes (a delete op of spheres)
 *   crop      drag a rectangle over the floor: only what is inside stays (Shift: what is inside goes)
 *   lasso     draw around something: then Delete, Hide or Split off
 *   clean     no pointer: the bar's strength and Apply
 *   unsolid   brush: no collision here (painted-away places of the collision settings)
 *   blocker   drag a rectangle on the floor: an invisible wall there
 *   floor     click the floor: that way is up
 *   size      click two points, then type their real distance
 *
 * Every change is one undo step of the world; shapes are stored in the
 * splat file's own frame (edit-ops.ts).
 */
import { BufferGeometry, Camera, Float32BufferAttribute, Group, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Plane, Ray, RingGeometry, Vector3, type Object3D } from 'three'
import { findEntity } from '@shared/scene-ops'
import { normalizeSplat, splatFixMatrix } from '@shared/splat/component'
import { shapeToFile, type EditShape } from '@shared/splat/edit-ops'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { pointerTools, type PointerTool } from '@/viewport/pointer-tools'
import { editorSplatWorlds, readCollisionSettings, setCollisionSettings } from '../world/actions'
import { changeEdits, setSplatRealSize, setSplatUp } from '../world/level'
import { shapingStore } from './shaping-store'

interface EngineBits {
  sync: { root: Group; views: Map<string, { group: Group }> }
  controller: { camera: Camera }
  requestRender?(): void
}

function engine(): EngineBits | null {
  return getViewportHandle() as unknown as EngineBits | null
}

function render(): void {
  engine()?.requestRender?.()
}

/** The splat object's world matrix x its fix: file frame -> world. */
function fileToWorld(id: string): Matrix4 | null {
  const doc = sceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  const c = e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
  const view = engine()?.sync.views.get(id)
  if (!c || !view) return null
  view.group.updateWorldMatrix(true, false)
  return view.group.matrixWorld.clone().multiply(new Matrix4().fromArray(splatFixMatrix(c)))
}

/** A world shape -> the file frame of splat `id`. */
export function worldShapeToFile(id: string, shape: EditShape): EditShape | null {
  const m = fileToWorld(id)
  if (!m) return null
  return shapeToFile(shape, m.invert().elements)
}

/** The splat's surface under a ray (its collision), else the floor plane through the object. */
function surfaceAt(id: string, ray: Ray): { point: Vector3; normal: Vector3 } | null {
  const world = editorSplatWorlds()?.world(id)
  const hit = world?.raycast(ray.origin, ray.direction, 1e4)
  if (hit) return hit
  const floor = world?.floor()
  const plane = new Plane().setFromNormalAndCoplanarPoint(floor?.up ?? new Vector3(0, 1, 0), floor?.point ?? new Vector3())
  const p = ray.intersectPlane(plane, new Vector3())
  return p ? { point: p, normal: plane.normal.clone() } : null
}

// ------------------------------------------------------------------ helpers drawn in the viewport

let helpers: Group | null = null

function helperRoot(): Group | null {
  const e = engine()
  if (!e) return null
  if (!helpers || helpers.parent !== e.sync.root) {
    helpers = new Group()
    helpers.name = 'Splat shaping'
    helpers.userData.editorOnly = true
    e.sync.root.add(helpers)
  }
  return helpers
}

function clearHelpers(): void {
  if (!helpers) return
  for (const c of [...helpers.children]) {
    helpers.remove(c)
    ;(c as Mesh).geometry?.dispose()
  }
}

const ringMaterial = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false })
const eraseMaterial = new MeshBasicMaterial({ color: 0xff7a59, transparent: true, opacity: 0.35, depthTest: false })
const lineMaterial = new LineBasicMaterial({ color: 0x5eead4, depthTest: false })

function noPick(o: Object3D): Object3D {
  o.raycast = () => {}
  o.userData.editorOnly = true
  o.renderOrder = 50
  return o
}

/** The brush circle on the surface. */
function ring(at: { point: Vector3; normal: Vector3 }, radius: number, material = ringMaterial): Mesh {
  const m = noPick(new Mesh(new RingGeometry(radius * 0.92, radius, 48), material)) as Mesh
  m.position.copy(at.point).addScaledVector(at.normal, 0.01)
  m.lookAt(at.point.clone().add(at.normal))
  return m
}

function showCursor(at: { point: Vector3; normal: Vector3 } | null, radius: number): void {
  const root = helperRoot()
  if (!root) return
  const old = root.getObjectByName('cursor')
  if (old) {
    root.remove(old)
    ;(old as Mesh).geometry.dispose()
  }
  if (at) {
    const r = ring(at, radius)
    r.name = 'cursor'
    root.add(r)
  }
  render()
}

function rectangle(a: Vector3, b: Vector3, up: Vector3, height: number): Line {
  const y0 = Math.min(a.y, b.y)
  const pts = [
    [a.x, y0, a.z], [b.x, y0, a.z], [b.x, y0, b.z], [a.x, y0, b.z], [a.x, y0, a.z],
    [a.x, y0 + height, a.z], [b.x, y0 + height, a.z], [b.x, y0 + height, b.z], [a.x, y0 + height, b.z], [a.x, y0 + height, a.z],
  ].flat()
  void up
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pts, 3))
  return noPick(new Line(g, lineMaterial)) as Line
}

// ------------------------------------------------------------------- the tools

/** Brush tools: erase (splats) and unsolid (collision). */
function brushTool(kind: 'erase' | 'unsolid'): PointerTool {
  let dabs: { center: [number, number, number]; radius: number }[] = []
  let last: Vector3 | null = null
  const dab = (id: string, ray: Ray) => {
    const at = surfaceAt(id, ray)
    if (!at) return
    const radius = shapingStore.getState().radius
    if (last && last.distanceTo(at.point) < radius * 0.5) return
    last = at.point.clone()
    dabs.push({ center: [at.point.x, at.point.y, at.point.z], radius })
    helperRoot()?.add(ring(at, radius, eraseMaterial))
    render()
  }
  return {
    down(ray) {
      const id = shapingStore.getState().id
      if (!id) return false
      dabs = []
      last = null
      dab(id, ray)
      return true
    },
    move(ray) {
      const id = shapingStore.getState().id
      if (id) dab(id, ray)
    },
    hover(ray) {
      const s = shapingStore.getState()
      if (s.id) showCursor(surfaceAt(s.id, ray), s.radius)
    },
    up() {
      const id = shapingStore.getState().id
      const strokes = dabs
      dabs = []
      clearHelpers()
      if (!id || !strokes.length) return
      const shapes = strokes.map((d) => worldShapeToFile(id, { kind: 'sphere', ...d })).filter((s): s is EditShape => !!s)
      if (kind === 'erase') {
        void changeEdits(id, 'Erase part of the splat', (edits) => {
          edits.ops.push({ op: 'delete', shapes, label: 'Erase' })
          return edits
        })
      } else {
        void readCollisionSettings(fileOf(id)).then((settings) =>
          setCollisionSettings(id, { removed: [...settings.removed, ...shapes.flatMap((s) => (s.kind === 'sphere' ? [{ center: s.center, radius: s.radius }] : []))] }, 'Paint away collision'),
        )
      }
    },
    cancel() {
      dabs = []
      clearHelpers()
      render()
    },
  }
}

function fileOf(id: string): string {
  const doc = sceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  return normalizeSplat((e?.components as { splat?: unknown } | undefined)?.splat)?.file ?? ''
}

/** Rectangle tools on the floor: crop and blocker. */
function rectangleTool(kind: 'crop' | 'blocker'): PointerTool {
  let a: Vector3 | null = null
  let b: Vector3 | null = null
  let shift = false
  const height = (id: string) => {
    if (kind === 'blocker') return 2.5
    const world = editorSplatWorlds()?.world(id)
    return (world?.data?.file?.floor?.top ?? 3) + 0.6
  }
  const show = (id: string) => {
    clearHelpers()
    if (a && b) helperRoot()?.add(rectangle(a, b, new Vector3(0, 1, 0), height(id)))
    render()
  }
  return {
    down(ray, e) {
      const id = shapingStore.getState().id
      if (!id) return false
      const at = surfaceAt(id, ray)
      if (!at) return true
      shift = e.shiftKey
      a = at.point.clone()
      // Crop boxes run from a little under the floor to over the top, wherever the press landed (a ceiling, a wall).
      const floor = editorSplatWorlds()?.world(id)?.floor()
      if (kind === 'crop') a.y = (floor?.point.y ?? a.y) - 0.3
      // Blockers stand on the ground under the press.
      else {
        const ground = editorSplatWorlds()?.world(id)?.groundBelow(a.x, a.y + 0.05, a.z, 50)
        if (ground) a.y = ground.point.y
      }
      b = a.clone()
      return true
    },
    move(ray) {
      const id = shapingStore.getState().id
      if (!id || !a) return
      const plane = new Plane(new Vector3(0, 1, 0), -a.y)
      const p = ray.intersectPlane(plane, new Vector3())
      if (p) b = p
      show(id)
    },
    up() {
      const id = shapingStore.getState().id
      const start = a, end = b
      a = b = null
      clearHelpers()
      render()
      if (!id || !start || !end || Math.abs(start.x - end.x) < 0.1 || Math.abs(start.z - end.z) < 0.1) return
      const h = height(id)
      const center: [number, number, number] = [(start.x + end.x) / 2, Math.min(start.y, end.y) + h / 2, (start.z + end.z) / 2]
      const size: [number, number, number] = [Math.abs(start.x - end.x), h, Math.abs(start.z - end.z)]
      const shape = worldShapeToFile(id, { kind: 'box', center, size })
      if (!shape || shape.kind !== 'box') return
      if (kind === 'crop') {
        void changeEdits(id, shift ? 'Cut away part of the splat' : 'Crop the splat', (edits) => {
          edits.ops.push(shift ? { op: 'delete', shapes: [shape], label: 'Cut away' } : { op: 'keep', shapes: [shape], label: 'Crop' })
          return edits
        })
      } else {
        const s = shape.size
        // Blockers turn about up only: keep the box's heading.
        const q = shape.rotation ?? [0, 0, 0, 1]
        const turn = Math.round(((2 * Math.atan2(q[1], q[3])) * 180) / Math.PI)
        void readCollisionSettings(fileOf(id)).then((settings) =>
          setCollisionSettings(id, { blockers: [...settings.blockers, { center: shape.center, size: s, ...(turn ? { turn } : {}) }] }, 'Add a blocker'),
        )
      }
    },
    hover(ray) {
      const s = shapingStore.getState()
      if (s.id) showCursor(surfaceAt(s.id, ray), 0.08)
    },
    cancel() {
      a = b = null
      clearHelpers()
    },
  }
}

/** The lasso: a polygon on the screen, through everything behind it. */
function lassoTool(): PointerTool {
  let points: [number, number][] = []
  let canvas: HTMLCanvasElement | null = null
  return {
    down(_ray, e, x, y) {
      if (!shapingStore.getState().id) return false
      canvas = e.target as HTMLCanvasElement
      points = [[x, y]]
      lassoPath.set(points)
      return true
    },
    move(_ray, _e, x, y) {
      const last = points[points.length - 1]!
      if (Math.hypot(last[0] - x, last[1] - y) < 4) return
      points.push([x, y])
      lassoPath.set(points)
    },
    up() {
      const id = shapingStore.getState().id
      const poly = points
      points = []
      lassoPath.set([])
      const cam = engine()?.controller.camera
      if (!id || poly.length < 3 || !cam || !canvas) return
      const w = canvas.clientWidth, h = canvas.clientHeight
      const persp = (cam as PerspectiveCamera).isPerspectiveCamera
      const p = cam as PerspectiveCamera
      cam.updateMatrixWorld()
      // Screen -> the camera's image plane at distance 1 (or camera units for an orthographic view).
      const tanY = persp ? Math.tan((p.fov * Math.PI) / 360) : 1
      const toPlane = ([sx, sy]: [number, number]): [number, number] => {
        const nx = (sx / w) * 2 - 1, ny = 1 - (sy / h) * 2
        if (persp) return [nx * tanY * p.aspect, ny * tanY]
        const o = cam as unknown as { left: number; right: number; top: number; bottom: number; zoom: number }
        return [((o.right - o.left) / 2 / o.zoom) * nx, ((o.top - o.bottom) / 2 / o.zoom) * ny]
      }
      const world: EditShape = { kind: 'prism', view: cam.matrixWorldInverse.toArray(), points: poly.map(toPlane), ...(persp ? {} : { ortho: true }) }
      const shape = worldShapeToFile(id, world)
      if (shape) shapingStore.setState({ selection: [shape] })
    },
    cancel() {
      points = []
      lassoPath.set([])
    },
  }
}

/** Click the floor: that way is up. */
function floorTool(): PointerTool {
  return {
    down(ray) {
      const id = shapingStore.getState().id
      if (!id) return false
      const at = surfaceAt(id, ray)
      if (!at) {
        toast.warning('Click on the splat', { description: 'Make its collision first if nothing is found.' })
        return true
      }
      shapingStore.setState({ tool: 'erase' })
      void setSplatUp(id, [at.normal.x, at.normal.y, at.normal.z]).then(() => toast.success('Up is set', { description: 'The splat is turned so that floor is level.' }))
      return true
    },
    hover(ray) {
      const s = shapingStore.getState()
      if (s.id) showCursor(surfaceAt(s.id, ray), 0.25)
    },
  }
}

/** Two clicks; the bar then asks for the distance. */
function sizeTool(): PointerTool {
  return {
    down(ray) {
      const s = shapingStore.getState()
      if (!s.id) return false
      const at = surfaceAt(s.id, ray)
      if (!at) return true
      const points = s.points.length >= 2 ? [] : [...s.points]
      points.push([at.point.x, at.point.y, at.point.z])
      shapingStore.setState({ points })
      clearHelpers()
      for (const p of points) helperRoot()?.add(ring({ point: new Vector3(...p), normal: at.normal }, 0.06))
      if (points.length === 2) {
        const g = new BufferGeometry()
        g.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
        helperRoot()?.add(noPick(new Line(g, lineMaterial)))
      }
      render()
      return true
    },
    hover(ray) {
      const s = shapingStore.getState()
      if (s.id) showCursor(surfaceAt(s.id, ray), 0.06)
    },
  }
}

/** Applies a real size from the two points. */
export function applyRealSize(metres: number): void {
  const s = shapingStore.getState()
  if (!s.id || s.points.length !== 2) return
  const k = setSplatRealSize(s.id, s.points[0]!, s.points[1]!, metres)
  shapingStore.setState({ points: [], tool: 'erase' })
  clearHelpers()
  if (k) toast.success('Real size set', { description: `Scaled ×${k.toFixed(3)}.` })
}

/** The polygon the lasso is drawing (screen pixels), for the overlay. */
export const lassoPath = {
  points: [] as [number, number][],
  listeners: new Set<() => void>(),
  set(points: [number, number][]) {
    this.points = points.slice()
    for (const l of this.listeners) l()
  },
}

const tools: Record<string, PointerTool> = {}

/** Keeps the active pointer tool in step with the shaping store. */
export function syncShapingTool(): () => void {
  const apply = () => {
    const s = shapingStore.getState()
    if (!s.id) {
      for (const t of Object.values(tools)) pointerTools.clear(t)
      clearHelpers()
      render()
      return
    }
    const tool = (tools[s.tool] ??=
      s.tool === 'erase' || s.tool === 'unsolid' ? brushTool(s.tool) : s.tool === 'crop' || s.tool === 'blocker' ? rectangleTool(s.tool) : s.tool === 'lasso' ? lassoTool() : s.tool === 'floor' ? floorTool() : s.tool === 'size' ? sizeTool() : { down: () => false })
    pointerTools.set(tool)
  }
  apply()
  return shapingStore.subscribe((s, prev) => {
    if (s.id !== prev.id || s.tool !== prev.tool) {
      clearHelpers()
      apply()
    }
  })
}

/** What to do with a lasso selection. */
export async function actOnSelection(action: 'delete' | 'hide' | 'split'): Promise<void> {
  const s = shapingStore.getState()
  const id = s.id
  const shapes = s.selection
  if (!id || !shapes) return
  shapingStore.setState({ selection: null })
  if (action === 'delete' || action === 'hide') {
    await changeEdits(id, action === 'hide' ? 'Hide part of the splat' : 'Delete part of the splat', (edits) => {
      edits.ops.push({ op: 'delete', shapes, label: action === 'hide' ? 'Hidden part' : 'Deleted part' })
      return edits
    })
    return
  }
  const { splitSplat } = await import('./split')
  await splitSplat(id, shapes)
}

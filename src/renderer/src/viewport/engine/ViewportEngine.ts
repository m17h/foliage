/**
 * ViewportEngine: the imperative core behind <Viewport>. Owns the renderer,
 * the three.js scene and every editor subsystem, subscribes to the stores,
 * routes input, and renders on demand (no perpetual loop: a frame is only
 * scheduled when something changed or the camera is still easing).
 *
 * Bindings (also listed in the final report for the shell's hints):
 *   LMB click                select (Shift / Ctrl / Cmd toggles), empty space clears
 *   LMB drag                 marquee select (Shift / Ctrl / Cmd adds)
 *   LMB drag on gizmo        transform (Ctrl / Cmd toggles snapping, Esc cancels)
 *   Double-click             frame the clicked entity
 *   Alt+LMB / RMB drag       orbit
 *   MMB / Shift+RMB / Shift+Alt+LMB drag   pan
 *   Wheel / pinch            zoom toward the cursor;  Ctrl+Alt+LMB drag  zoom
 *   RMB + W A S D Q E        fly (Shift = faster, wheel = fly speed)
 */
import { Box3, Quaternion, Scene, Sphere, Vector2, Vector3, type Mesh } from 'three'
import type { SceneDoc, Transform } from '@shared/scene'
import { findEntity, topLevelOnly, updateEntity } from '@shared/scene-ops'
import { editorStore, type EditorState } from '@/store/editor'
import { sceneStore, type SceneState } from '@/store/scene'
import type { ViewportCapture, ViewportHandle } from '../handle'
import { RenderBackend } from './backend'
import { captureView } from './capture'
import { CameraController, type CameraPose } from './cameraController'
import { LAYER_HELPERS, LAYER_SCENE } from './constants'
import { GIZMO_SIZE_PX, TransformGizmo, type HandleId } from './gizmo'
import { GizmoDrag, dragEntity, type SnapSettings } from './gizmoDrag'
import { Grid } from './grid'
import { HelperLayer } from './helpers'
import { vec3Equal } from './math'
import { OrientationGizmo, type AxisDirection } from './orientationGizmo'
import { OutlinePass, type ScissorRect } from './outline'
import { Overlay } from './overlay'
import { Picker } from './picking'
import { SceneSync } from './sceneSync'

type DragKind = 'pending' | 'marquee' | 'orbit' | 'pan' | 'zoom' | 'rmb' | 'gizmo'

interface PointerDrag {
  kind: DragKind
  pointerId: number
  button: number
  startX: number
  startY: number
  lastX: number
  lastY: number
  moved: boolean
  /** RMB drag became fly navigation (a fly key was pressed). */
  flying: boolean
}

const CLICK_SLOP_PX = 4
const FLY_KEYS: Record<string, [number, number, number]> = {
  KeyW: [0, 0, 1],
  KeyS: [0, 0, -1],
  KeyA: [-1, 0, 0],
  KeyD: [1, 0, 0],
  KeyE: [0, 1, 0],
  KeyQ: [0, -1, 0],
}

const DEFAULT_YAW = Math.PI / 4
const DEFAULT_PITCH = -0.52

const _box = new Box3()
const _box2 = new Box3()
const _sphere = new Sphere()
const _v = new Vector3()
const _v2 = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _ndc = new Vector2()
const _toCamera = new Vector3()

/** Editor camera per scene file, kept for the session (survives remounts). */
const savedPoses = new Map<string, CameraPose>()

export class ViewportEngine implements ViewportHandle {
  private readonly backend: RenderBackend
  private readonly scene = new Scene()
  private readonly sync = new SceneSync()
  private readonly helpers = new HelperLayer()
  private readonly grid = new Grid()
  private readonly controller = new CameraController()
  private readonly outline = new OutlinePass()
  private readonly gizmo = new TransformGizmo()
  private readonly orientation: OrientationGizmo
  private readonly overlay: Overlay
  private readonly picker: Picker
  private readonly highlightMeshes: Mesh[] = []

  private disposed = false
  private rafId = 0
  private needsRender = false
  private lastFrameTime = 0
  private shadowsDirty = true
  private readonly unsubscribers: Array<() => void> = []
  private readonly resizeObserver: ResizeObserver
  private dprQuery: MediaQueryList | null = null

  // Interaction
  private drag: PointerDrag | null = null
  private pointerX = 0
  private pointerY = 0
  private pointerInside = false
  private hoverDirty = false
  private hoveredId: string | null = null
  private hoveredHandle: HandleId | null = null
  private gizmoDrag: GizmoDrag | null = null
  private gizmoVerb = ''
  private modifierCtrl = false
  private readonly flyKeys = new Set<string>()

  // Camera memory per scene file
  private currentPath: string | null = null
  private hadDoc = false

  constructor(private readonly container: HTMLElement) {
    this.backend = new RenderBackend({
      onContextLost: () => cancelAnimationFrame(this.rafId),
      onContextRestored: () => {
        this.scene.environment = this.backend.environment
        this.shadowsDirty = true
        this.requestRender()
      },
    })
    const canvas = this.backend.canvas
    container.appendChild(canvas)

    this.overlay = new Overlay(container)
    this.orientation = new OrientationGizmo({
      snap: (dir) => this.snapView(dir),
      orbit: (dx, dy) => {
        this.controller.orbit(dx, dy)
        this.requestRender()
      },
      changed: () => {},
    })
    container.appendChild(this.orientation.element)
    this.picker = new Picker(this.sync, this.helpers, this.controller)

    // Scene graph
    this.scene.add(this.sync.root, this.sync.ambient, this.grid.mesh, this.helpers.group)
    this.scene.environment = this.backend.environment
    this.scene.environmentIntensity = 0.32
    for (const camera of [this.controller.perspective, this.controller.orthographic]) {
      camera.layers.set(LAYER_SCENE)
      camera.layers.enable(LAYER_HELPERS)
    }

    // Stores
    this.unsubscribers.push(sceneStore.subscribe((state, prev) => this.onSceneState(state, prev)))
    this.unsubscribers.push(editorStore.subscribe((state, prev) => this.onEditorState(state, prev)))
    const editor = editorStore.getState()
    this.controller.setProjection(editor.projection)
    this.grid.mesh.visible = editor.showGrid
    this.onSceneState(sceneStore.getState(), null)

    // Input
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('lostpointercapture', this.onLostCapture)
    canvas.addEventListener('pointerenter', this.onPointerEnter)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('dblclick', this.onDoubleClick)
    canvas.addEventListener('contextmenu', this.onContextMenu)
    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('keyup', this.onKeyUp, true)
    window.addEventListener('blur', this.onWindowBlur)

    // Sizing
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.watchPixelRatio()
    this.resize()
  }

  // --- lifecycle ------------------------------------------------------------

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    if (this.gizmoDrag) this.finishGizmoDrag(true)
    this.rememberPose()
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.resizeObserver.disconnect()
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange)
    const canvas = this.backend.canvas
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointercancel', this.onPointerCancel)
    canvas.removeEventListener('lostpointercapture', this.onLostCapture)
    canvas.removeEventListener('pointerenter', this.onPointerEnter)
    canvas.removeEventListener('pointerleave', this.onPointerLeave)
    canvas.removeEventListener('wheel', this.onWheel)
    canvas.removeEventListener('dblclick', this.onDoubleClick)
    canvas.removeEventListener('contextmenu', this.onContextMenu)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    window.removeEventListener('blur', this.onWindowBlur)

    this.sync.dispose()
    this.helpers.dispose()
    this.grid.dispose()
    this.outline.dispose()
    this.gizmo.dispose()
    this.orientation.dispose()
    this.overlay.dispose()
    this.scene.clear()
    this.backend.dispose()
  }

  private resize(): void {
    if (this.disposed) return
    const rect = this.container.getBoundingClientRect()
    this.backend.setSize(rect.width, rect.height)
    this.controller.setAspect(this.backend.width, this.backend.height)
    this.picker.setSize(this.backend.width, this.backend.height)
    this.outline.setSize(this.backend.bufferWidth, this.backend.bufferHeight)
    // Render synchronously so a resized canvas never shows a stretched frame.
    this.renderNow()
  }

  private watchPixelRatio(): void {
    this.dprQuery?.removeEventListener('change', this.onPixelRatioChange)
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    this.dprQuery.addEventListener('change', this.onPixelRatioChange)
  }

  private onPixelRatioChange = () => {
    this.watchPixelRatio()
    this.resize()
  }

  // --- store reactions ------------------------------------------------------

  private onSceneState(state: SceneState, prev: SceneState | null): void {
    if (this.disposed) return
    let render = false
    if (!prev || state.doc !== prev.doc) {
      this.applyDoc(state.doc, state.path)
      render = true
    }
    if (!prev || state.selection !== prev.selection) {
      this.sync.setHighlight(state.selection, this.hoveredId)
      this.helpers.setHighlight(state.selection, this.hoveredId)
      render = true
    }
    if (render) this.requestRender()
  }

  private applyDoc(doc: SceneDoc | null, path: string | null): void {
    // Remember the camera of the scene we are leaving.
    if (path !== this.currentPath) {
      this.rememberPose()
      this.currentPath = path
    }
    const changed = this.sync.sync(doc)
    if (changed) {
      this.helpers.sync(this.sync, sceneStore.getState().selection, this.hoveredId)
      this.sync.fitShadows()
      this.shadowsDirty = true
      if (this.sync.contentBounds(_box)) _box.getBoundingSphere(this.controller.sceneSphere)
      else this.controller.sceneSphere.set(_v.set(0, 0, 0), 10)
      this.controller.apply()
      if (this.hoveredId && !this.sync.views.has(this.hoveredId)) this.setHovered(null)
    }
    const hasDoc = doc !== null
    if (hasDoc && (!this.hadDoc || this.pendingViewRestore)) {
      this.pendingViewRestore = false
      const saved = path ? savedPoses.get(path) : undefined
      if (saved) this.controller.setPose(saved, false)
      else this.resetCamera(false)
    }
    this.hadDoc = hasDoc
  }

  private pendingViewRestore = false

  private rememberPose(): void {
    if (this.currentPath && this.hadDoc) savedPoses.set(this.currentPath, this.controller.getPose())
    this.pendingViewRestore = true
  }

  private onEditorState(state: EditorState, prev: EditorState): void {
    if (this.disposed) return
    if (state.projection !== prev.projection) this.controller.setProjection(state.projection)
    if (state.showGrid !== prev.showGrid) this.grid.mesh.visible = state.showGrid
    if (state.tool !== prev.tool && this.gizmoDrag) this.finishGizmoDrag(false)
    if (
      state.projection !== prev.projection ||
      state.showGrid !== prev.showGrid ||
      state.tool !== prev.tool ||
      state.space !== prev.space
    ) {
      this.requestHover()
      this.requestRender()
    }
  }

  // --- rendering ------------------------------------------------------------

  requestRender(): void {
    this.needsRender = true
    this.schedule()
  }

  /** Schedules hover picking; only renders if the hover state actually changes. */
  private requestHover(): void {
    this.hoverDirty = true
    this.schedule()
  }

  private schedule(): void {
    if (this.disposed || this.rafId || this.backend.contextLost) return
    this.rafId = requestAnimationFrame(this.frame)
  }

  private frame = (time: number) => {
    this.rafId = 0
    if (this.disposed || this.backend.contextLost) return
    const dt = this.lastFrameTime ? Math.min(0.1, Math.max(0, (time - this.lastFrameTime) / 1000)) : 1 / 60
    this.lastFrameTime = time
    const moving = this.controller.update(dt)
    if (moving) {
      this.needsRender = true
      this.hoverDirty = this.pointerInside
    } else {
      // Next interaction starts with a fresh dt.
      this.lastFrameTime = 0
    }
    if (this.hoverDirty && !moving) this.updateHover()
    if (this.needsRender) {
      this.needsRender = false
      this.renderView(false)
    }
    if (moving) this.schedule()
  }

  /** Immediate render outside the frame loop (resize, capture restore). */
  private renderNow(): void {
    if (this.disposed || this.backend.contextLost) return
    this.controller.apply()
    this.renderView(false)
  }

  private renderView(clean: boolean, pixelRatio = this.backend.pixelRatio): void {
    const renderer = this.backend.renderer
    const camera = this.controller.camera
    const viewHeight = this.backend.height

    this.grid.update(camera, this.controller.current.distance, pixelRatio)
    this.helpers.setCaptureMode(clean)
    this.helpers.updateScreenSize(this.controller, viewHeight)
    const gizmoVisible = !clean && this.placeGizmo()

    if (this.shadowsDirty) {
      renderer.shadowMap.needsUpdate = true
      this.shadowsDirty = false
    }
    renderer.setRenderTarget(null)
    renderer.setClearColor(this.sync.background, 1)
    renderer.clear(true, true, true)
    renderer.render(this.scene, camera)

    if (!clean && this.sync.hasHighlight()) {
      const rect = this.highlightRect()
      if (rect !== 'offscreen') this.outline.render(renderer, this.scene, camera, pixelRatio, rect)
    }
    if (gizmoVisible) {
      renderer.clearDepth()
      renderer.render(this.gizmo.scene, camera)
    }
    if (!clean) this.orientation.draw(camera.quaternion)
  }

  /** Screen rect (device px) covering highlighted meshes, null for full screen. */
  private highlightRect(): ScissorRect | null | 'offscreen' {
    const { selection } = sceneStore.getState()
    const ids = this.hoveredId ? [...selection, this.hoveredId] : selection
    const camera = this.controller.camera
    const w = this.backend.bufferWidth
    const h = this.backend.bufferHeight
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const meshes = this.highlightMeshes
    meshes.length = 0
    for (const id of ids) this.sync.collectMeshes(id, meshes)
    if (meshes.length === 0) return 'offscreen'
    const perspective = this.controller.projection === 'perspective'
    for (const mesh of meshes) {
      const geometry = mesh.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      _box2.copy(geometry.boundingBox!)
      for (let i = 0; i < 8; i++) {
        _v.set(i & 1 ? _box2.max.x : _box2.min.x, i & 2 ? _box2.max.y : _box2.min.y, i & 4 ? _box2.max.z : _box2.min.z)
        _v.applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
        if (perspective && _v.z > -this.controller.perspective.near) return null
        _v.applyMatrix4(camera.projectionMatrix)
        const x = (_v.x * 0.5 + 0.5) * w
        const y = (_v.y * 0.5 + 0.5) * h
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
    const pad = this.outline.reach(this.backend.pixelRatio)
    const x0 = Math.max(0, Math.floor(minX) - pad)
    const y0 = Math.max(0, Math.floor(minY) - pad)
    const x1 = Math.min(w, Math.ceil(maxX) + pad)
    const y1 = Math.min(h, Math.ceil(maxY) + pad)
    if (x1 <= x0 || y1 <= y0) return 'offscreen'
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
  }

  // --- gizmo ----------------------------------------------------------------

  private primaryView() {
    const { selection } = sceneStore.getState()
    const id = selection[selection.length - 1]
    return id ? this.sync.views.get(id) : undefined
  }

  /** Positions the gizmo on the primary selection. Returns whether it is visible. */
  private placeGizmo(): boolean {
    const { tool, space } = editorStore.getState()
    const view = this.primaryView()
    if (tool === 'select' || !view) {
      this.gizmo.setMode(null)
      return false
    }
    this.gizmo.setMode(tool)
    view.group.matrixWorld.decompose(_v, _q, _s)
    if (space === 'world' && tool !== 'scale') _q.identity()
    const camera = this.controller.camera
    const scale = this.controller.worldPerPixelAt(_v, this.backend.height) * GIZMO_SIZE_PX
    this.toCamera(_v, _toCamera)
    this.gizmo.update(_v, _q, scale, camera.quaternion, _toCamera)
    return true
  }

  private toCamera(point: Vector3, out: Vector3): Vector3 {
    const camera = this.controller.camera
    if (this.controller.projection === 'perspective') return out.copy(camera.position).sub(point).normalize()
    camera.getWorldDirection(out)
    return out.negate()
  }

  private snapSettings(): SnapSettings {
    const editor = editorStore.getState()
    return {
      enabled: editor.snapEnabled !== this.modifierCtrl,
      move: editor.snapMove,
      rotate: editor.snapRotate,
      scale: editor.snapScale,
    }
  }

  private startGizmoDrag(handle: HandleId, grabPoint: Vector3, x: number, y: number): boolean {
    const store = sceneStore.getState()
    const doc = store.doc
    const primary = this.primaryView()
    if (!doc || !primary) return false
    const { tool, space } = editorStore.getState()
    if (tool === 'select') return false

    const ids = topLevelOnly(doc, store.selection)
    // Primary first: it defines the pivot and the displayed values.
    const ordered = [primary.id, ...ids.filter((id) => id !== primary.id)]
    const entities = []
    for (const id of ordered) {
      const view = this.sync.views.get(id)
      if (!view) continue
      const parent = view.group.parent
      entities.push(
        dragEntity(
          id,
          view.entity.transform,
          parent && parent !== this.sync.root ? parent.matrixWorld : null,
          view.group.getWorldPosition(_v2),
        ),
      )
    }
    if (entities.length === 0) return false

    this.gizmoDrag = new GizmoDrag(
      {
        mode: tool,
        handle,
        space,
        pivot: this.gizmo.position.clone(),
        orientation: this.gizmo.orientation.clone(),
        gizmoScale: this.gizmo.worldScale,
        startX: x,
        startY: y,
        viewWidth: this.backend.width,
        viewHeight: this.backend.height,
      },
      entities,
      this.controller,
      grabPoint,
    )
    const verb = tool === 'move' ? 'Move' : tool === 'rotate' ? 'Rotate' : 'Scale'
    this.gizmoVerb = entities.length === 1 ? `${verb} ${primary.entity.name}` : `${verb} ${entities.length} entities`
    this.gizmo.active = handle
    this.gizmo.hovered = null
    this.gizmo.restyle()
    store.beginGesture()
    return true
  }

  private updateGizmoDrag(): void {
    const drag = this.gizmoDrag
    if (!drag) return
    const store = sceneStore.getState()
    if (!store.gestureBase) {
      // The gesture was ended elsewhere (undo, external file change): stop quietly.
      this.finishGizmoDrag(false, false)
      return
    }
    const result = drag.update(this.pointerX, this.pointerY, this.snapSettings())
    if (!result) return
    store.updateGesture((doc) => applyTransforms(doc, result.transforms))
    const color = this.gizmo.active ? axisColor(this.gizmo.active) : '#ffffff'
    if (result.arc) this.gizmo.setArc(result.arc.axis, result.arc.from, result.arc.angle, color)
    this.gizmo.setScaleStretch(result.stretch)
    this.overlay.showLabel(result.label, this.pointerX, this.pointerY)
    this.requestRender()
  }

  /** Ends the active gizmo drag: commits the gesture, or restores the start state when `cancel`. */
  private finishGizmoDrag(cancel: boolean, touchStore = true): void {
    if (!this.gizmoDrag) return
    this.gizmoDrag = null
    const store = sceneStore.getState()
    if (touchStore && store.gestureBase) {
      if (cancel) store.cancelGesture()
      else store.endGesture(this.gizmoVerb)
    }
    this.gizmo.active = null
    this.gizmo.setArc(null, null, 0, '#ffffff')
    this.gizmo.setScaleStretch(null)
    this.gizmo.restyle()
    this.overlay.hideLabel()
    if (this.drag?.kind === 'gizmo') this.endPointerDrag()
    this.hoverDirty = true
    this.requestRender()
  }

  // --- picking --------------------------------------------------------------

  private ndc(x: number, y: number): Vector2 {
    return _ndc.set((x / this.backend.width) * 2 - 1, -(y / this.backend.height) * 2 + 1)
  }

  private pickEntity(x: number, y: number) {
    return this.picker.pickEntity(x, y)
  }

  private pickGizmo(x: number, y: number) {
    if (!this.gizmo.visible) return null
    return this.gizmo.pick(this.picker.ray(x, y), this.toCamera(this.gizmo.position, _toCamera))
  }

  private updateHover(): void {
    this.hoverDirty = false
    if (this.drag || !this.pointerInside || this.gizmoDrag) {
      this.setHoveredHandle(null)
      this.setHovered(null)
      return
    }
    this.placeGizmo()
    const handle = this.pickGizmo(this.pointerX, this.pointerY)
    this.setHoveredHandle(handle?.id ?? null)
    const entity = handle ? null : this.pickEntity(this.pointerX, this.pointerY)
    this.setHovered(entity?.id ?? null)
  }

  private setHovered(id: string | null): void {
    if (id === this.hoveredId) return
    this.hoveredId = id
    const { selection } = sceneStore.getState()
    this.sync.setHighlight(selection, id)
    this.helpers.setHighlight(selection, id)
    this.requestRender()
  }

  private setHoveredHandle(handle: HandleId | null): void {
    if (handle === this.hoveredHandle) return
    this.hoveredHandle = handle
    this.gizmo.hovered = handle
    this.gizmo.restyle()
    this.requestRender()
  }

  // --- pointer input --------------------------------------------------------

  private localPoint(e: PointerEvent | WheelEvent | MouseEvent): [number, number] {
    const rect = this.backend.canvas.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  private setCursor(cursor: string): void {
    this.backend.canvas.style.cursor = cursor
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.drag) return
    const canvas = this.backend.canvas
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== canvas) active.blur()
    canvas.focus({ preventScroll: true })

    const [x, y] = this.localPoint(e)
    this.pointerX = x
    this.pointerY = y
    this.modifierCtrl = e.ctrlKey || e.metaKey
    let kind: DragKind | null = null

    if (e.button === 0) {
      if (e.altKey) kind = this.modifierCtrl ? 'zoom' : e.shiftKey ? 'pan' : 'orbit'
      else {
        this.placeGizmo()
        const handle = this.pickGizmo(x, y)
        if (handle && this.startGizmoDrag(handle.id, handle.point, x, y)) kind = 'gizmo'
        else kind = 'pending'
      }
    } else if (e.button === 1) {
      kind = 'pan'
      e.preventDefault()
    } else if (e.button === 2) {
      kind = e.shiftKey ? 'pan' : 'rmb'
    }
    if (!kind) return

    this.drag = {
      kind,
      pointerId: e.pointerId,
      button: e.button,
      startX: x,
      startY: y,
      lastX: x,
      lastY: y,
      moved: false,
      flying: false,
    }
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic or already-released pointers cannot be captured; dragging still works inside the canvas.
    }
    this.setHoveredHandle(kind === 'gizmo' ? this.hoveredHandle : null)
    if (kind !== 'gizmo' && kind !== 'pending') this.setHovered(null)
    this.updateCursor()
  }

  private onPointerMove = (e: PointerEvent) => {
    const [x, y] = this.localPoint(e)
    this.pointerX = x
    this.pointerY = y
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId) {
      if (!drag) {
        this.pointerInside = true
        this.requestHover()
      }
      return
    }
    const dx = x - drag.lastX
    const dy = y - drag.lastY
    drag.lastX = x
    drag.lastY = y
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) {
      drag.moved = true
      if (drag.kind === 'pending') drag.kind = 'marquee'
      this.updateCursor()
    }

    switch (drag.kind) {
      case 'orbit':
        this.controller.orbit(dx, dy)
        break
      case 'rmb':
        if (drag.flying) this.controller.look(dx, dy)
        else this.controller.orbit(dx, dy)
        break
      case 'pan':
        this.controller.pan(dx, dy, this.backend.height)
        break
      case 'zoom':
        this.controller.zoom(Math.exp((dy - dx) * 0.006), null)
        break
      case 'marquee':
        this.overlay.showMarquee(drag.startX, drag.startY, x, y)
        return
      case 'gizmo':
        this.modifierCtrl = e.ctrlKey || e.metaKey
        this.updateGizmoDrag()
        return
      case 'pending':
        return
    }
    this.requestRender()
  }

  private onPointerUp = (e: PointerEvent) => {
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId || e.button !== drag.button) return
    const [x, y] = this.localPoint(e)
    const additive = e.shiftKey || e.ctrlKey || e.metaKey
    switch (drag.kind) {
      case 'pending':
        this.clickSelect(x, y, additive)
        break
      case 'marquee':
        this.marqueeSelect(drag.startX, drag.startY, x, y, additive)
        break
      case 'gizmo':
        this.finishGizmoDrag(false)
        break
    }
    this.endPointerDrag()
  }

  private onPointerCancel = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return
    if (this.drag.kind === 'gizmo') this.finishGizmoDrag(false)
    this.endPointerDrag()
  }

  private onLostCapture = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return
    if (this.drag.kind === 'gizmo') this.finishGizmoDrag(false)
    this.endPointerDrag()
  }

  private endPointerDrag(): void {
    const drag = this.drag
    if (!drag) return
    this.drag = null
    const canvas = this.backend.canvas
    if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId)
    this.overlay.hideMarquee()
    if (drag.flying || this.flyKeys.size) {
      this.flyKeys.clear()
      this.controller.flyInput.set(0, 0, 0)
      this.controller.flyBoost = false
    }
    this.hoverDirty = true
    this.updateCursor()
    this.requestRender()
  }

  private onPointerEnter = () => {
    this.pointerInside = true
  }

  private onPointerLeave = () => {
    this.pointerInside = false
    if (!this.drag) {
      this.setHovered(null)
      this.setHoveredHandle(null)
    }
  }

  private onContextMenu = (e: MouseEvent) => e.preventDefault()

  private updateCursor(): void {
    const drag = this.drag
    if (!drag) return this.setCursor('default')
    switch (drag.kind) {
      case 'orbit':
        return this.setCursor(drag.moved ? 'grabbing' : 'grab')
      case 'rmb':
        return this.setCursor(drag.flying ? 'crosshair' : drag.moved ? 'grabbing' : 'default')
      case 'pan':
        return this.setCursor('move')
      case 'zoom':
        return this.setCursor('ns-resize')
      case 'marquee':
        return this.setCursor('crosshair')
      case 'gizmo':
        return this.setCursor('grabbing')
      default:
        return this.setCursor('default')
    }
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    if (this.gizmoDrag) return
    const drag = this.drag
    if (drag && drag.kind === 'rmb') {
      // Fly speed while holding RMB.
      const speed = this.controller.flySpeed * Math.exp(-Math.sign(e.deltaY) * 0.18)
      this.controller.flySpeed = Math.min(500, Math.max(0.05, speed))
      this.overlay.showToast(`Fly speed ${formatSpeed(this.controller.flySpeed)}`)
      return
    }
    let delta = e.deltaY
    if (e.deltaMode === 1) delta *= 33
    else if (e.deltaMode === 2) delta *= 400
    // Trackpad pinch arrives as ctrl+wheel with small deltas.
    if (e.ctrlKey) delta *= 6
    delta = Math.max(-400, Math.min(400, delta))
    const factor = Math.exp(delta * 0.0015)
    const [x, y] = this.localPoint(e)
    const ndc = this.ndc(x, y)
    let anchor: Vector3
    if (this.controller.projection === 'perspective') {
      const hit = this.pickEntity(x, y)
      anchor = hit?.point ?? this.controller.focalPointAt(ndc.x, ndc.y, new Vector3())
    } else {
      anchor = this.controller.focalPointAt(ndc.x, ndc.y, new Vector3())
    }
    this.controller.zoom(factor, anchor)
    this.requestRender()
  }

  private onDoubleClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.altKey) return
    const [x, y] = this.localPoint(e)
    if (this.pickGizmo(x, y)) return
    const hit = this.pickEntity(x, y)
    if (!hit) return
    sceneStore.getState().select(hit.id, 'replace')
    this.frameEntities([hit.id])
  }

  // --- selection ------------------------------------------------------------

  private clickSelect(x: number, y: number, additive: boolean): void {
    const store = sceneStore.getState()
    const hit = this.pickEntity(x, y)
    if (hit) store.select(hit.id, additive ? 'toggle' : 'replace')
    else if (!additive) store.clearSelection()
  }

  private marqueeSelect(x0: number, y0: number, x1: number, y1: number, additive: boolean): void {
    const ids = this.picker.pickRect({
      minX: Math.min(x0, x1),
      minY: Math.min(y0, y1),
      maxX: Math.max(x0, x1),
      maxY: Math.max(y0, y1),
    })
    const store = sceneStore.getState()
    const doc = store.doc
    const ordered = doc ? doc.entities.filter((e) => ids.has(e.id)).map((e) => e.id) : [...ids]
    if (ordered.length) store.select(ordered, additive ? 'add' : 'replace')
    else if (!additive) store.clearSelection()
  }

  // --- keyboard -------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if (this.gizmoDrag && !this.modifierCtrl) {
        this.modifierCtrl = true
        this.updateGizmoDrag()
      }
      return
    }
    if (e.key === 'Escape') {
      if (this.gizmoDrag) {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.finishGizmoDrag(true)
        return
      }
      if (this.drag?.kind === 'marquee') {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.endPointerDrag()
        return
      }
    }
    const drag = this.drag
    if (drag && drag.kind === 'rmb') {
      if (e.key === 'Shift') {
        this.controller.flyBoost = true
        return
      }
      const dir = FLY_KEYS[e.code]
      if (dir && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Keep these keys away from the global tool shortcuts while flying.
        e.preventDefault()
        e.stopImmediatePropagation()
        this.flyKeys.add(e.code)
        drag.flying = true
        this.controller.flyBoost = e.shiftKey
        this.updateFlyInput()
        this.updateCursor()
        this.requestRender()
      }
    }
  }

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if (this.gizmoDrag && this.modifierCtrl) {
        this.modifierCtrl = false
        this.updateGizmoDrag()
      }
      return
    }
    if (e.key === 'Shift') this.controller.flyBoost = false
    if (this.flyKeys.delete(e.code)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      this.updateFlyInput()
      this.requestRender()
    }
  }

  private onWindowBlur = () => {
    this.flyKeys.clear()
    this.updateFlyInput()
    this.modifierCtrl = false
    if (this.gizmoDrag) this.finishGizmoDrag(false)
    this.endPointerDrag()
  }

  private updateFlyInput(): void {
    const input = this.controller.flyInput.set(0, 0, 0)
    for (const code of this.flyKeys) {
      const dir = FLY_KEYS[code]
      if (dir) input.x += dir[0]
      if (dir) input.y += dir[1]
      if (dir) input.z += dir[2]
    }
  }

  // --- view commands --------------------------------------------------------

  private snapView(dir: AxisDirection): void {
    const goal = this.controller.goal
    const quarter = Math.PI / 2
    let yaw = goal.yaw
    let pitch = 0
    switch (dir) {
      case '+x':
        yaw = quarter
        break
      case '-x':
        yaw = -quarter
        break
      case '+z':
        yaw = 0
        break
      case '-z':
        yaw = Math.PI
        break
      case '+y':
        // Top and bottom views keep +X pointing right.
        yaw = 0
        pitch = -quarter
        break
      case '-y':
        yaw = 0
        pitch = quarter
        break
    }
    // Clicking the axis you already look down flips to the opposite view.
    const twoPi = Math.PI * 2
    const sameYaw = Math.abs(((((goal.yaw - yaw) % twoPi) + twoPi + Math.PI) % twoPi) - Math.PI) < 1e-3
    if (sameYaw && Math.abs(goal.pitch - pitch) < 1e-3) {
      if (pitch !== 0) pitch = -pitch
      else yaw += Math.PI
    }
    this.controller.setOrientation(yaw, pitch, true)
    this.requestRender()
  }

  private frameEntities(ids: readonly string[]): void {
    _box.makeEmpty()
    for (const id of ids) this.sync.expandByEntity(id, _box)
    if (_box.isEmpty()) return
    _box.getBoundingSphere(_sphere)
    this.controller.frame(_sphere, true)
    this.requestRender()
  }

  private resetCamera(animate: boolean): void {
    const target = new Vector3()
    let radius = 2
    if (this.sync.contentBounds(_box, { ignoreFlat: true })) {
      _box.getBoundingSphere(_sphere)
      target.copy(_sphere.center)
      radius = _sphere.radius
    }
    const fit = (radius / Math.sin((25 * Math.PI) / 180)) * 1.15
    this.controller.setPose(
      { target, yaw: this.defaultYaw(), pitch: DEFAULT_PITCH, distance: Math.max(8, fit) },
      animate,
    )
  }

  /**
   * Front-right or front-left 3/4 view, whichever sees the main directional
   * light from the side: shading and shadows read better than when looking
   * along the light.
   */
  private defaultYaw(): number {
    for (const view of this.sync.views.values()) {
      const light = view.light
      if (view.lightKind !== 'directional' || !light || !this.sync.isEffectivelyVisible(view.id)) continue
      // Direction toward the light, projected on the ground plane.
      view.group.matrixWorld.decompose(_v, _q, _s)
      _v2.set(0, 0, 1).applyQuaternion(_q)
      const fromX = _v2.x
      const fromZ = _v2.z
      if (Math.hypot(fromX, fromZ) < 1e-3) break
      const facing = (yaw: number) => Math.abs(Math.sin(yaw) * fromX + Math.cos(yaw) * fromZ)
      return facing(DEFAULT_YAW) <= facing(-DEFAULT_YAW) ? DEFAULT_YAW : -DEFAULT_YAW
    }
    return DEFAULT_YAW
  }

  // --- ViewportHandle -------------------------------------------------------

  focusSelection(): void {
    const { selection, doc } = sceneStore.getState()
    if (!doc) return
    if (selection.length) {
      this.frameEntities(selection)
      return
    }
    _box.makeEmpty()
    this.sync.contentBounds(_box)
    this.helpers.forEachIcon((_id, position) => _box.expandByPoint(position))
    if (_box.isEmpty()) _box.setFromCenterAndSize(_v.set(0, 0, 0), _v2.set(10, 10, 10))
    _box.getBoundingSphere(_sphere)
    this.controller.frame(_sphere, true)
    this.requestRender()
  }

  resetView(): void {
    this.resetCamera(true)
    this.requestRender()
  }

  async capture(maxSize = 1280): Promise<ViewportCapture> {
    if (this.disposed || this.backend.contextLost) throw new Error('The viewport is not available.')
    // Make sure the view reflects the latest document even if no frame ran yet.
    this.applyDoc(sceneStore.getState().doc, sceneStore.getState().path)
    this.controller.apply()
    return captureView(this.backend, maxSize, {
      render: (pixelRatio) => this.renderView(true, pixelRatio),
      restore: () => this.renderNow(),
    })
  }
}

// --- helpers ------------------------------------------------------------------

function applyTransforms(doc: SceneDoc, transforms: Map<string, Partial<Transform>>): SceneDoc {
  let next = doc
  for (const [id, patch] of transforms) {
    const entity = findEntity(next, id)
    if (!entity) continue
    const changed: Partial<Transform> = {}
    let any = false
    for (const key of ['position', 'rotation', 'scale'] as const) {
      const value = patch[key]
      if (value && !vec3Equal(value, entity.transform[key])) {
        changed[key] = value
        any = true
      }
    }
    if (any) next = updateEntity(next, id, { transform: changed })
  }
  return next
}

function axisColor(handle: HandleId): string {
  if (handle === 'x' || handle === 'yz') return '#f25468'
  if (handle === 'y' || handle === 'xz') return '#7fd04a'
  if (handle === 'z' || handle === 'xy') return '#4c8dff'
  return '#ffffff'
}

function formatSpeed(speed: number): string {
  return `${speed < 1 ? speed.toFixed(2) : speed < 10 ? speed.toFixed(1) : Math.round(speed)} m/s`
}


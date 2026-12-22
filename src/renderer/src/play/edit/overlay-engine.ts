/**
 * The paused game's overlay (BUILD-PLAN 4g, design §1.5 and §2): a
 * transparent canvas over the game's frame that takes every pointer event,
 * so nothing reaches the game while it is paused. It draws the editor's own
 * move / rotate / scale handles (`TransformGizmo`) with the camera the game
 * draws with, drags them with the editor's math (`GizmoDrag`, `FlatMove`),
 * and drives "Look around" with the editor's camera (`CameraController`).
 *
 * What is under the pointer comes from the game (session.ts `pick`, `hover`);
 * outlines are drawn by the game. Every change goes through `sceneStore`
 * (undo, autosave); the bridge carries it to the game and the known poses
 * follow at once, so handles never wait for the game.
 *
 * Input (the editor's own bindings):
 *   click                select (Shift: add or remove, Alt: what is behind; again on a
 *                        copy: the part inside); empty space lets go
 *   drag a handle        move / rotate / scale (Ctrl inverts snapping, Esc cancels)
 *   2D: drag an object   move it (and the rest of the selection)
 *   right-drag / Alt+drag   Look around (orbit; 2D: pan); middle or Shift+right-drag: pan
 *   wheel                Look around: zoom toward the pointer
 *   right click          the object menu
 *   drop from Assets     onto the object under the pointer, or into the world there
 */
import { Box3, MathUtils, OrthographicCamera, Plane, Quaternion, Sphere, Vector2, Vector3, WebGLRenderer } from 'three'
import { PICK_MAX, type EditCamera, type EntityPose, type PickHit } from '@shared/play'
import type { Transform, Vec3 } from '@shared/scene'
import { findEntity, topLevelOnly } from '@shared/scene-ops'
import { isModelPath } from '@shared/scene'
import { isConvertibleModelPath } from '@shared/model-convert'
import { clearAssetDrag, getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { withConvertedModel } from '@/lib/model-conversions'
import { droppedPaths, importPaths, isFileManagerDrag } from '@/panels/assets/import'
import { DEFAULT_IMPORT_FOLDER } from '@/panels/assets/import-model'
import { editorStore } from '@/store/editor'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { CameraController } from '@/viewport/engine/cameraController'
import { isSpriteAssetPath } from '@/viewport/engine/drop'
import { FlatMove, offsetTransforms, type FlatConstraint } from '@/viewport/engine/flatMove'
import { GIZMO_SIZE_PX, RING_RADIUS, TransformGizmo, type HandleId } from '@/viewport/engine/gizmo'
import { GizmoDrag, applyTransforms, axisColor, type DragEntity, type SnapSettings } from '@/viewport/engine/gizmoDrag'
import { twistAroundZ } from '@/viewport/engine/helpers'
import { Overlay } from '@/viewport/engine/overlay'
import { addDecal } from '@/surfaces/decal-actions'
import { addSoundObject, attachSound } from '@/sound/actions'
import { placeObject } from '@/world/actions'
import { setPastePointSource } from '@/world/clipboard'
import { dropIntent } from '@/world/drop-intent'
import { replaceImageOf, replaceModelOf, paintWithMaterial } from '@/world/drop-actions'
import { worldMatrix } from '@/world/transforms'
import { pixelArtScaleStep } from '@/world/placed-art'
import { loadGameWords, wordsOnScreen } from '@/live-numbers/words'
import { backdropReason, clickTarget, isBackdropHit } from './click'
import { partUnderHandles } from '@/world/structure'
import { loadUiDoc } from '@/ui-docs/store'
import { editTarget, nodeLabelOf, uiNodeType } from '@/ui-docs/ui-edit'
import { beginPausedUiDrag, type PausedUiDrag } from './ui-drag'
import { sameUi, uiClickTarget } from './ui-select'
import type { UiHit } from '@shared/play'
import { findNode as findUiNode } from '@shared/ui-doc/format'
import { registerPauseEditHandle, type PauseEditHandle } from './handle'
import * as session from './session'
import { scenePoseOf, tidyDragged } from './start-pose'
import { artPixel, startStep } from './actions'
import { snapFlatDrag } from './flat-snap'
import type { Box2, Guide } from '@/viewport/engine/snap2d'
import { pauseEditStore, type EditView } from './store'
import { stopTeaching, teach } from './teach'
import { clearBackdropNote, noteBackdrop } from './backdrop-note'
import type { LocalPose } from './undo-memory'
import { ViewCamera } from './view-camera'

const CLICK_SLOP_PX = 4
/** A press on the handles let go sooner than this, without moving, is a click on what they cover. */
const HANDLE_CLICK_MS = 350
/** A 2D drag's edges snap to a grid line closer than this (screen px). */
const SNAP_NEAR_PX = 8
/** 2D arrow keys: which way they nudge (x right, y up). */
const NUDGE_KEYS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
/** How far from the edge the off-screen arrow sits. */
const EDGE_INSET = 28

const _v = new Vector3()
const _v2 = new Vector3()
const _q = new Quaternion()
const _box = new Box3()
const _sphere = new Sphere()
const _ground = new Plane(new Vector3(0, 1, 0), 0)

type Press = {
  kind: 'press'
  pointerId: number
  button: number
  startX: number
  startY: number
  moved: boolean
  shift: boolean
  alt: boolean
  pick: Promise<session.PickAnswer | null>
  /** The press turned into a drag of what is under it (once the pick answers): an object (2D), or a piece of the game's UI. */
  body: 'no' | 'waiting' | 'moving' | 'ui'
  /** It began on the selected piece of the game's UI (a drag moves that piece). */
  onUi: boolean
  /** It began just outside the selected UI piece (a near miss of its handles): a drag there moves nothing. */
  halo?: boolean
}
type LookDrag = { kind: 'look'; pointerId: number; button: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean; pan: boolean; menu: boolean; alt: boolean }
type HandleDrag = { kind: 'handles'; pointerId: number; button: number; startX: number; startY: number; at: number; moved: boolean }
type DragState = Press | LookDrag | HandleDrag

interface Step {
  verb: string
  /** Where the dragged objects were (relative to the file's parent) before the step: undo puts them back there. */
  before: Map<string, LocalPose>
  /** The newest undo step before this one began. */
  stepBefore: number | null
}

export interface OverlayEvents {
  /** A right click without a drag (client coordinates): open the object menu there. */
  menu(clientX: number, clientY: number): void
}

const vec = (v: Vector3): Vec3 => [v.x, v.y, v.z]
const isLocked = (id: string): boolean => {
  const doc = sceneStore.getState().doc
  if (!doc) return false
  for (let e = findEntity(doc, id); e; e = e.parent ? findEntity(doc, e.parent) : undefined) if ((e.components as Record<string, unknown>).locked === true) return true
  return false
}

export class PausedEditOverlay implements PauseEditHandle {
  readonly canvas: HTMLCanvasElement
  private readonly renderer: WebGLRenderer
  private readonly gizmo = new TransformGizmo()
  private readonly view = new GameView()
  private readonly labels: Overlay
  private look: CameraController | null = null
  private lookSent = ''
  private rafId = 0
  private needsRender = true
  private lastTime = 0
  private width = 1
  private height = 1
  private drag: DragState | null = null
  private gizmoDrag: (Step & { drag: GizmoDrag }) | null = null
  private flatMove: (Step & { move: FlatMove; startWorld: Vector2; box: Box2; pivot: { x: number; y: number }; constraint: FlatConstraint }) | null = null
  /** 2D: arrow keys held, moving the selection a pixel (Shift: a grid cell) at a time; one undo step. */
  private nudge: (Step & { entities: DragEntity[]; dx: number; dy: number; keys: Set<string>; timer: number }) | null = null
  /** A piece of the game's UI being dragged by its body. */
  private uiDrag: PausedUiDrag | null = null
  private pointerX = 0
  private pointerY = 0
  private pointerInside = false
  private hoveredHandle: HandleId | null = null
  private modifierCtrl = false
  private modifierShift = false
  private disposed = false
  private readonly unsubscribers: Array<() => void> = []
  private readonly resizeObserver: ResizeObserver
  private dropPick: { x: number; y: number; busy: boolean; path: string | null; target: string | null } = { x: 0, y: 0, busy: false, path: null, target: null }

  constructor(private readonly container: HTMLElement, private readonly events: OverlayEvents) {
    this.renderer = new WebGLRenderer({ alpha: true, antialias: true })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.canvas = this.renderer.domElement
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', outline: 'none', touchAction: 'none' })
    this.canvas.tabIndex = 0
    this.canvas.dataset.pauseEdit = 'canvas'
    this.canvas.setAttribute('aria-label', 'Paused game: click anything to change it')
    container.appendChild(this.canvas)
    this.labels = new Overlay(container)

    const c = this.canvas
    c.addEventListener('pointerdown', this.onPointerDown)
    c.addEventListener('pointermove', this.onPointerMove)
    c.addEventListener('pointerup', this.onPointerUp)
    c.addEventListener('pointercancel', this.onPointerCancel)
    c.addEventListener('lostpointercapture', this.onPointerCancel)
    c.addEventListener('pointerleave', this.onPointerLeave)
    c.addEventListener('wheel', this.onWheel, { passive: false })
    c.addEventListener('contextmenu', this.onContextMenu)
    c.addEventListener('dblclick', this.onDoubleClick)
    container.addEventListener('dragenter', this.onDragOver)
    container.addEventListener('dragover', this.onDragOver)
    container.addEventListener('dragleave', this.onDragLeave)
    container.addEventListener('drop', this.onDrop)
    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('keyup', this.onKeyUp, true)
    window.addEventListener('blur', this.onBlur)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()

    this.unsubscribers.push(
      pauseEditStore.subscribe((state, previous) => {
        if (state.view !== previous.view) this.takeView(state.view)
        if (state.poses !== previous.poses || state.spawned !== previous.spawned) this.requestRender()
      }),
      sceneStore.subscribe((state, previous) => {
        if (state.selection !== previous.selection || state.doc !== previous.doc) this.requestRender()
        // The drag was ended elsewhere (undo, a reload from disk, Stop): let go quietly.
        if (!state.gestureBase && previous.gestureBase && (this.gizmoDrag || this.flatMove)) this.finishDrag(false, false)
      }),
      editorStore.subscribe((state, previous) => {
        if (state.tool !== previous.tool || state.space !== previous.space) {
          if (this.gizmoDrag || this.flatMove) this.finishDrag(false)
          this.requestRender()
        }
      }),
      registerPauseEditHandle(this),
      // Paste (Mod+V) puts things where the pointer is in the paused game.
      () => setPastePointSource(null),
    )
    setPastePointSource(async () => {
      if (!this.pointerInside) return null
      const x = this.pointerX
      const y = this.pointerY
      const answer = await session.pick(x, y, { max: 1, ui: false })
      return this.disposed ? null : this.dropPoint(x, y, answer?.hits[0] ?? null).position
    })
    this.takeView(pauseEditStore.getState().view)
    // The keyboard comes here (W, E, R, Delete, Mod+Z), not to the game.
    requestAnimationFrame(() => {
      if (!this.disposed && !this.container.contains(document.activeElement)) this.canvas.focus({ preventScroll: true })
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.endNudge()
    if (this.gizmoDrag || this.flatMove) this.finishDrag(false)
    this.endUiDrag(false)
    this.endUiNudge()
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    for (const off of this.unsubscribers) off()
    this.resizeObserver.disconnect()
    const c = this.canvas
    c.removeEventListener('pointerdown', this.onPointerDown)
    c.removeEventListener('pointermove', this.onPointerMove)
    c.removeEventListener('pointerup', this.onPointerUp)
    c.removeEventListener('pointercancel', this.onPointerCancel)
    c.removeEventListener('lostpointercapture', this.onPointerCancel)
    c.removeEventListener('pointerleave', this.onPointerLeave)
    c.removeEventListener('wheel', this.onWheel)
    c.removeEventListener('contextmenu', this.onContextMenu)
    c.removeEventListener('dblclick', this.onDoubleClick)
    this.container.removeEventListener('dragenter', this.onDragOver)
    this.container.removeEventListener('dragover', this.onDragOver)
    this.container.removeEventListener('dragleave', this.onDragLeave)
    this.container.removeEventListener('drop', this.onDrop)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    window.removeEventListener('blur', this.onBlur)
    pauseEditStore.setState({ offscreen: null, dropHint: null, dragging: false })
    stopTeaching()
    this.labels.dispose()
    this.gizmo.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.canvas.remove()
  }

  // --- view and drawing ---------------------------------------------------------------------------

  private resize(): void {
    const rect = this.container.getBoundingClientRect()
    this.width = Math.max(1, rect.width)
    this.height = Math.max(1, rect.height)
    this.renderer.setSize(this.width, this.height, false)
    if (this.look) {
      this.look.setAspect(this.width, this.height)
      this.look.setBufferSize(this.width * this.renderer.getPixelRatio(), this.height * this.renderer.getPixelRatio())
    }
    this.takeView(pauseEditStore.getState().view)
  }

  private takeView(view: EditView | null): void {
    if (!view) return
    this.view.take(view, this.width, this.height)
    this.gizmo.flat = view.flat
    this.requestRender()
  }

  requestRender(): void {
    this.needsRender = true
    this.schedule()
  }

  private schedule(): void {
    if (this.disposed || this.rafId) return
    this.rafId = requestAnimationFrame(this.frame)
  }

  private frame = (time: number): void => {
    this.rafId = 0
    if (this.disposed) return
    const dt = this.lastTime ? Math.min(0.1, Math.max(0, (time - this.lastTime) / 1000)) : 1 / 60
    this.lastTime = time
    let moving = false
    if (this.look) {
      moving = this.look.update(dt)
      this.sendLook()
    }
    if (!moving) this.lastTime = 0
    if (this.needsRender) {
      this.needsRender = false
      this.render()
    }
    if (moving) this.schedule()
  }

  private render(): void {
    const camera = this.view.camera
    const shown = this.placeGizmo()
    this.renderer.clear()
    if (shown && this.view.state) this.renderer.render(this.gizmo.scene, camera)
    this.updateOffscreen(shown)
  }

  /** The object the handles act on: the newest selected object of the scene the game plays, in the game now. */
  private primary(): { id: string; pose: EntityPose } | null {
    const scene = sceneStore.getState()
    if (!session.sceneIsLive(scene.path)) return null
    const poses = pauseEditStore.getState().poses
    for (let i = scene.selection.length - 1; i >= 0; i--) {
      const id = scene.selection[i]!
      const pose = poses[id]
      if (pose && !isLocked(id)) return { id, pose }
    }
    return null
  }

  /** Puts the handles on the primary selection. Returns whether they show. */
  private placeGizmo(): boolean {
    const { tool, space } = editorStore.getState()
    const primary = this.primary()
    const camera = this.view.camera
    if (tool === 'select' || !primary || !this.view.state) {
      this.gizmo.setMode(null)
      return false
    }
    this.gizmo.setMode(tool)
    const w = primary.pose.world
    _v.set(...w.position)
    _q.set(...w.quaternion)
    if (this.view.flat) {
      if (space === 'world' && tool !== 'scale') _q.identity()
      else twistAroundZ(_q, _q)
    } else if (space === 'world' && tool !== 'scale') _q.identity()
    const scale = this.view.worldPerPixelAt(_v) * GIZMO_SIZE_PX
    this.gizmo.update(_v, _q, scale, camera.quaternion, this.view.toCamera(_v, _v2))
    return true
  }

  /** The selection's pivot behind the camera or outside the view: an arrow at the edge points to it. */
  private updateOffscreen(shown: boolean): void {
    const store = pauseEditStore.getState()
    const scene = sceneStore.getState()
    const primary = this.primary()
    const pose = primary?.pose ?? store.spawned?.pose ?? null
    let next: typeof store.offscreen = null
    if (pose && this.view.state) {
      _v.set(...pose.world.position)
      const p = this.view.project(_v)
      const inside = !p.behind && p.x >= 0 && p.x <= this.width && p.y >= 0 && p.y <= this.height
      if (!inside) {
        const cx = this.width / 2
        const cy = this.height / 2
        let dx = p.x - cx
        let dy = p.y - cy
        if (p.behind) {
          dx = -dx
          dy = -dy
        }
        const angle = Math.atan2(dy, dx)
        const sx = (cx - EDGE_INSET) / Math.max(1e-6, Math.abs(Math.cos(angle)))
        const sy = (cy - EDGE_INSET) / Math.max(1e-6, Math.abs(Math.sin(angle)))
        const r = Math.min(sx, sy)
        const name = primary ? (scene.doc ? findEntity(scene.doc, primary.id)?.name : null) ?? primary.id : (store.spawned?.name ?? '')
        next = { x: Math.round(cx + Math.cos(angle) * r), y: Math.round(cy + Math.sin(angle) * r), angle: Math.round(MathUtils.radToDeg(angle)), name }
      }
    }
    const was = store.offscreen
    if (JSON.stringify(was) !== JSON.stringify(next)) pauseEditStore.setState({ offscreen: next })
  }

  // --- Look around --------------------------------------------------------------------------------

  get lookingAround(): boolean {
    return this.look !== null
  }

  setLookAround(on: boolean): void {
    if (on) this.startLook()
    else this.stopLook()
  }

  /** Starts the editor's camera exactly where the game's is (nothing jumps). */
  private startLook(): CameraController | null {
    if (this.look) return this.look
    const state = this.view.state
    if (!state) return null
    const c = new CameraController()
    const flat = this.view.flat
    c.setAspect(this.width, this.height)
    c.setBufferSize(this.width * this.renderer.getPixelRatio(), this.height * this.renderer.getPixelRatio())
    if (flat) c.setFlat(true)
    else c.setProjection(state.projection)
    if (state.projection === 'perspective') c.fov = state.fov
    const position = new Vector3(...state.position)
    const forward = new Vector3(0, 0, -1).applyQuaternion(_q.set(...state.quaternion))
    const yaw = flat ? 0 : Math.atan2(-forward.x, -forward.z)
    const pitch = flat ? 0 : Math.asin(MathUtils.clamp(forward.y, -1, 1))
    const tan = Math.tan(MathUtils.degToRad(c.fov / 2))
    let distance: number
    let target: Vector3
    if (state.projection === 'orthographic') {
      distance = Math.max(0.01, state.orthoHeight / Math.max(1e-6, state.zoom) / 2 / tan)
      target = flat ? new Vector3(position.x, position.y, 0) : position.clone().addScaledVector(forward, distance)
    } else {
      // Orbit around what the selection is, or what is in front.
      const primary = this.primary()
      const depth = primary ? new Vector3(...primary.pose.world.position).sub(position).dot(forward) : 0
      distance = depth > 0.5 ? depth : 10
      target = position.clone().addScaledVector(forward, distance)
    }
    c.setPose({ target, yaw, pitch, distance }, false)
    // Clip planes: the scene's size, from what the game showed.
    c.sceneSphere.set(target, Math.max(50, distance * 4))
    c.apply()
    this.look = c
    this.lookSent = ''
    pauseEditStore.setState({ lookAround: true })
    this.sendLook()
    return c
  }

  private stopLook(): void {
    if (!this.look) return
    this.look = null
    this.lookSent = ''
    session.setEditCamera(null)
    pauseEditStore.setState({ lookAround: false })
    this.requestRender()
  }

  /** The Look around camera as the game draws from it (sent when it changed). */
  private sendLook(): void {
    const c = this.look
    if (!c) return
    const camera = c.camera
    camera.updateMatrixWorld(true)
    const ortho = camera instanceof OrthographicCamera
    const state: EditCamera = {
      projection: ortho ? 'orthographic' : 'perspective',
      position: [camera.position.x, camera.position.y, camera.position.z],
      quaternion: [camera.quaternion.x, camera.quaternion.y, camera.quaternion.z, camera.quaternion.w],
      fov: c.fov,
      zoom: 1,
      near: camera.near,
      far: camera.far,
      orthoHeight: ortho ? (camera as OrthographicCamera).top - (camera as OrthographicCamera).bottom : 0,
    }
    const key = JSON.stringify(state)
    if (key === this.lookSent) return
    this.lookSent = key
    session.setEditCamera(state)
  }

  /** F: looks at the selection (bounds from where it is in the game). */
  frameSelection(): void {
    const store = pauseEditStore.getState()
    const scene = sceneStore.getState()
    const poses = scene.selection.map((id) => store.poses[id]).filter((p): p is EntityPose => !!p)
    if (store.spawned) poses.push(store.spawned.pose)
    if (!poses.length) return
    _box.makeEmpty()
    for (const pose of poses) {
      if (pose.bounds) {
        _box.expandByPoint(_v.set(...pose.bounds.min))
        _box.expandByPoint(_v.set(...pose.bounds.max))
      } else _box.expandByPoint(_v.set(...pose.world.position))
    }
    const c = this.startLook()
    if (!c) return
    if (this.view.flat) {
      const size = _box.getSize(_v)
      const center = _box.getCenter(_v2)
      c.frameFlat(center.x, center.y, Math.max(size.x, 1), Math.max(size.y, 1), true, 0.6)
    } else {
      _box.getBoundingSphere(_sphere)
      _sphere.radius = Math.max(0.5, _sphere.radius) * 1.6
      c.frame(_sphere, true)
    }
    this.schedule()
  }

  viewFrom(at: Vec3, from?: Vec3): void {
    const c = this.startLook()
    if (!c) return
    const pose = c.getPose()
    pose.target.set(...at)
    if (from && !this.view.flat) {
      const dir = new Vector3(...at).sub(new Vector3(...from))
      pose.distance = Math.max(0.05, dir.length())
      dir.normalize()
      pose.yaw = Math.atan2(-dir.x, -dir.z)
      pose.pitch = Math.asin(MathUtils.clamp(dir.y, -1, 1))
    }
    c.setPose(pose, false)
    c.apply()
    this.sendLook()
    this.requestRender()
  }

  screenOf(point: Vec3): { x: number; y: number; behind: boolean } {
    return this.view.project(new Vector3(...point))
  }

  /** Where the handles are on the view: the pivot and a point on each axis (arrows and scale handles at 60%, rings on the ring). */
  handlePoints(): ReturnType<PauseEditHandle['handlePoints']> {
    if (!this.placeGizmo()) return null
    const pivot = this.gizmo.position
    const rotate = editorStore.getState().tool === 'rotate'
    const at = (axis: number) => {
      const dir = new Vector3().setComponent(axis, 1).applyQuaternion(this.gizmo.orientation)
      if (rotate) {
        // A point on the ring around this axis: along the next axis.
        const other = new Vector3().setComponent((axis + 1) % 3, 1).applyQuaternion(this.gizmo.orientation)
        dir.copy(other).multiplyScalar(RING_RADIUS)
      } else dir.multiplyScalar(0.6)
      const p = this.view.project(dir.multiplyScalar(this.gizmo.worldScale).add(pivot))
      return { x: p.x, y: p.y }
    }
    const p = this.view.project(pivot)
    return { pivot: { x: p.x, y: p.y }, x: at(0), y: at(1), z: at(2) }
  }

  // --- pointer -----------------------------------------------------------------------------------

  private local(e: MouseEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  private pickHandle(x: number, y: number) {
    if (!this.gizmo.visible || !this.view.state) return null
    return this.gizmo.pick(this.view.rayAtPoint(x, y), this.view.toCamera(this.gizmo.position, _v2))
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.drag) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== this.canvas) active.blur()
    this.canvas.focus({ preventScroll: true })
    const [x, y] = this.local(e)
    this.pointerX = x
    this.pointerY = y
    this.modifierCtrl = e.ctrlKey || e.metaKey
    this.modifierShift = e.shiftKey
    let drag: DragState | null = null
    if (e.button === 0) {
      this.placeGizmo()
      const handle = e.altKey ? null : this.pickHandle(x, y)
      if (handle && this.startHandleDrag(handle.id, handle.point, x, y)) drag = { kind: 'handles', pointerId: e.pointerId, button: 0, startX: x, startY: y, at: performance.now(), moved: false }
      else {
        const pick = session.pick(x, y, { max: PICK_MAX })
        const edit = pauseEditStore.getState()
        const box = edit.uiDrag?.rect ?? edit.uiRect
        const within = (m: number) => !!edit.ui && !!box && !e.altKey && x >= box.x - m && x <= box.x + box.width + m && y >= box.y - m && y <= box.y + box.height + m
        const onUi = within(2)
        // Just missed a handle on the edge: never grabs what is around it (the card the button is on).
        const halo = !onUi && within(14)
        drag = { kind: 'press', pointerId: e.pointerId, button: 0, startX: x, startY: y, moved: false, shift: e.shiftKey || e.ctrlKey || e.metaKey, alt: e.altKey, pick, body: 'no', onUi, halo }
      }
    } else if (e.button === 1 || e.button === 2) {
      if (e.button === 1) e.preventDefault()
      drag = { kind: 'look', pointerId: e.pointerId, button: e.button, startX: x, startY: y, lastX: x, lastY: y, moved: false, pan: e.button === 1 || e.shiftKey || this.view.flat, menu: e.button === 2, alt: false }
    }
    if (!drag) return
    this.drag = drag
    try {
      this.canvas.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic pointers cannot be captured; the drag still works inside the canvas.
    }
    this.setHandleHover(drag.kind === 'handles' ? this.hoveredHandle : null)
    this.updateCursor()
  }

  private onPointerMove = (e: PointerEvent): void => {
    const [x, y] = this.local(e)
    this.pointerX = x
    this.pointerY = y
    this.pointerInside = true
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId) {
      if (!drag) this.hoverAt(x, y)
      return
    }
    if (drag.kind === 'handles') {
      if (Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) drag.moved = true
      this.modifierCtrl = e.ctrlKey || e.metaKey
      this.modifierShift = e.shiftKey
      this.updateDrag()
      return
    }
    if (drag.kind === 'press') {
      if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) {
        drag.moved = true
        if (drag.alt && !this.view.flat) {
          // Alt+drag: look around (the editor's orbit); Alt+click stays "what is behind".
          this.drag = { kind: 'look', pointerId: drag.pointerId, button: 0, startX: drag.startX, startY: drag.startY, lastX: drag.startX, lastY: drag.startY, moved: true, pan: false, menu: false, alt: true }
          this.updateCursor()
          return
        }
        // A press on the selected piece of the game's UI drags it at once.
        if (drag.halo) {
          // A near miss of a handle: nothing moves.
        } else if (drag.onUi) {
          this.beginUiDrag(drag, drag.startX, drag.startY)
          if (drag.body !== 'ui') drag.body = 'no'
        } else if (!drag.alt) {
          // A press that moves drags what is under it: a piece of the game's UI, or (2D) an object (the editor's direct drag).
          drag.body = 'waiting'
          void drag.pick.then((answer) => this.beginPressDrag(drag, answer))
        }
      }
      if (drag.body === 'ui') {
        this.uiDrag?.move({ x, y }, e.ctrlKey || e.metaKey)
        return
      }
      if (drag.body === 'moving') {
        this.modifierCtrl = e.ctrlKey || e.metaKey
        this.modifierShift = e.shiftKey
        this.updateDrag()
      }
      return
    }
    // Look around: orbit, pan.
    const dx = x - drag.lastX
    const dy = y - drag.lastY
    drag.lastX = x
    drag.lastY = y
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) {
      drag.moved = true
      session.hover(null)
      this.updateCursor()
    }
    if (!drag.moved) return
    const c = this.startLook()
    if (!c) return
    if (drag.pan) c.pan(dx, dy, this.height)
    else c.orbit(dx, dy)
    this.schedule()
  }

  private onPointerUp = (e: PointerEvent): void => {
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId || e.button !== drag.button) return
    this.endPointer()
    // What is under the pointer now (the outline and pill come back after a drag).
    const [x, y] = this.local(e)
    requestAnimationFrame(() => {
      if (!this.disposed && !this.drag) this.hoverAt(x, y)
    })
    if (drag.kind === 'handles') {
      // The handles sit on the middle of the thing: a quick click there is a click on it (the part inside), not a drag.
      const click = !drag.moved && performance.now() - drag.at < HANDLE_CLICK_MS
      this.finishDrag(click)
      if (click) {
        void session.pick(drag.startX, drag.startY, { max: PICK_MAX }).then((answer) => {
          const { doc, selection, select } = sceneStore.getState()
          const hit = answer?.hits.find((h) => !isLocked(h.id) && !isBackdropHit(h, doc))
          const part = hit && doc && !this.disposed ? partUnderHandles(doc, selection, hit.id) : null
          if (part) select(part, 'replace')
        })
      }
    } else if (drag.kind === 'press') {
      if (drag.body === 'ui') this.endUiDrag(false)
      else if ((drag.onUi || drag.halo) && drag.moved) return
      else if (drag.body === 'moving') this.finishDrag(false)
      // A short drag let go before the game answered is a click (2D, as before: it would have moved the object).
      // 2D: a quick drag let go before the game answered still moves what was under it (one step, to where it was let go).
      else if (drag.moved && drag.body === 'waiting' && this.view.flat) void drag.pick.then((answer) => this.quickBodyDrag(drag, answer, x, y))
      else if (!drag.moved) void drag.pick.then((answer) => this.click(answer, drag))
    } else if (drag.kind === 'look' && drag.menu && !drag.moved) {
      void this.openMenu(e.clientX, e.clientY, drag.startX, drag.startY)
    }
  }

  private onPointerCancel = (e: PointerEvent): void => {
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId) return
    this.endPointer()
    if (drag.kind === 'handles' || (drag.kind === 'press' && drag.body === 'moving')) this.finishDrag(false)
    if (drag.kind === 'press' && drag.body === 'ui') this.endUiDrag(false)
  }

  private endPointer(): void {
    const drag = this.drag
    if (!drag) return
    this.drag = null
    if (this.canvas.hasPointerCapture(drag.pointerId)) this.canvas.releasePointerCapture(drag.pointerId)
    this.updateCursor()
  }

  private onPointerLeave = (): void => {
    this.pointerInside = false
    if (this.drag) return
    this.setHandleHover(null)
    session.hover(null)
  }

  /** Hover: the handles first (here, at once), then what the game has under the pointer (outlined by the game). */
  private hoverAt(x: number, y: number): void {
    this.placeGizmo()
    const handle = this.pickHandle(x, y)
    this.setHandleHover(handle?.id ?? null)
    session.hover(handle ? null : { x, y })
  }

  private setHandleHover(handle: HandleId | null): void {
    if (handle === this.hoveredHandle) return
    this.hoveredHandle = handle
    this.gizmo.hovered = handle
    this.gizmo.restyle()
    this.requestRender()
  }

  private updateCursor(): void {
    const drag = this.drag
    this.canvas.style.cursor = !drag ? 'default' : drag.kind === 'handles' ? 'grabbing' : drag.kind === 'look' && drag.moved ? (drag.pan ? 'move' : 'grabbing') : drag.kind === 'press' && (drag.body === 'moving' || drag.body === 'ui') ? 'move' : 'default'
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    if (this.gizmoDrag || this.flatMove) return
    const c = this.startLook()
    if (!c) return
    let delta = e.deltaY
    if (e.deltaMode === 1) delta *= 33
    else if (e.deltaMode === 2) delta *= 400
    if (e.ctrlKey) delta *= 6
    delta = Math.max(-400, Math.min(400, delta))
    const [x, y] = this.local(e)
    const ndcX = (x / this.width) * 2 - 1
    const ndcY = -(y / this.height) * 2 + 1
    c.zoom(Math.exp(delta * 0.0015), c.focalPointAt(ndcX, ndcY, new Vector3()))
    this.schedule()
  }

  private onContextMenu = (e: MouseEvent): void => {
    // The menu opens on a right click without a drag (pointerup); the page's own never.
    e.preventDefault()
  }

  // --- selecting ------------------------------------------------------------------------------------

  private click(answer: session.PickAnswer | null, press: Press): void {
    if (this.disposed || !answer) return
    const scene = sceneStore.getState()
    const store = pauseEditStore.getState()
    const live = session.sceneIsLive(scene.path)
    const target = clickTarget(answer, { doc: live ? scene.doc : null, selection: scene.selection, spawned: store.spawned?.id ?? null, behind: press.alt, locked: live ? isLocked : undefined })
    if (target.kind !== 'none') clearBackdropNote()
    switch (target.kind) {
      case 'none':
        if (!press.shift) {
          scene.clearSelection()
          pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
        }
        // The click went through the sky or the ground: say so and why, with one click to make it clickable (Alt+click picks it too).
        if (target.backdrop) noteBackdrop(target.backdrop, backdropReason(target.backdrop))
        else clearBackdropNote()
        return
      case 'ui':
        // The game's own UI: the whole piece first, the part inside on the next click.
        scene.clearSelection()
        this.selectUi(uiClickTarget(target.ui, store.ui, uiNodeType))
        return
      case 'game':
        scene.clearSelection()
        pauseEditStore.setState({ spawned: target.hit, ui: null, uiRect: null })
        return
      case 'scene':
        pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
        scene.select(target.id, press.shift ? 'toggle' : 'replace')
        // The depth, taught when it is useful: inside copies, what is behind, your own camera.
        if (target.id !== target.hit.id) teach('copy', 'Click it again to pick the part inside')
        else if (!press.alt && answer.hits.length > 1) teach('behind', 'Alt+click picks what is behind it')
        else if (this.view.flat) teach('drag2d', 'Drag it to move it  ·  W E R: move, turn, size')
        else teach('look', 'Right-drag or the wheel: look around  ·  C: the game view again')
        return
    }
  }

  /** Right click: selects what is under the pointer (unless it is selected already), then the menu. */
  private async openMenu(clientX: number, clientY: number, x: number, y: number): Promise<void> {
    session.hover(null)
    const answer = await session.pick(x, y, { max: 1, ui: true })
    if (this.disposed) return
    const scene = sceneStore.getState()
    const live = session.sceneIsLive(scene.path)
    if (answer) {
      const target = clickTarget(answer, { doc: live ? scene.doc : null, selection: scene.selection, spawned: pauseEditStore.getState().spawned?.id ?? null, behind: false, locked: live ? isLocked : undefined })
      if (target.kind === 'scene' && !scene.selection.includes(target.id)) {
        pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
        scene.select(target.id, 'replace')
      } else if (target.kind === 'game') {
        scene.clearSelection()
        pauseEditStore.setState({ spawned: target.hit, ui: null, uiRect: null })
      } else if (target.kind === 'ui') {
        scene.clearSelection()
        const store = pauseEditStore.getState()
        if (!store.ui || !(sameUi(store.ui, target.ui) || sameUi(uiClickTarget(target.ui, null, uiNodeType), store.ui))) this.selectUi(uiClickTarget(target.ui, store.ui, uiNodeType))
      }
    }
    this.events.menu(clientX, clientY)
  }

  // --- dragging ------------------------------------------------------------------------------------------

  private snap(): SnapSettings {
    const editor = editorStore.getState()
    if (this.view.flat) {
      // Pixel art sizes in whole steps unless Ctrl is held (every art pixel stays the same size).
      const pixel = editor.tool === 'scale' ? pixelArtScaleStep(sceneStore.getState().doc, sceneStore.getState().selection) : null
      if (pixel) return { enabled: !this.modifierCtrl, move: this.gridCell(), rotate: editor.snapRotate, scale: pixel }
      return { enabled: editor.snap2dEnabled !== this.modifierCtrl, move: this.gridCell(), rotate: editor.snapRotate, scale: editor.snapScale }
    }
    return { enabled: editor.snapEnabled !== this.modifierCtrl, move: editor.snapMove, rotate: editor.snapRotate, scale: editor.snapScale }
  }

  private gridCell(): number {
    return getViewportHandle()?.gridCell2d?.() ?? 1 / 16
  }

  /** What the handles drag: the selection's top objects in the game now, primary first. */
  private dragEntities(): { entities: DragEntity[]; before: Map<string, LocalPose> } {
    const scene = sceneStore.getState()
    const doc = scene.doc
    const poses = pauseEditStore.getState().poses
    const primary = this.primary()
    const entities: DragEntity[] = []
    const before = new Map<string, LocalPose>()
    if (!doc || !primary) return { entities, before }
    const ids = topLevelOnly(doc, scene.selection).filter((id) => poses[id] && !isLocked(id))
    const ordered = ids.includes(primary.id) ? [primary.id, ...ids.filter((id) => id !== primary.id)] : ids
    for (const id of ordered) {
      const pose = poses[id]!
      const entity = findEntity(doc, id)
      const docParent = entity?.parent ? worldMatrix(doc, entity.parent) : null
      const { local, parentWorld } = scenePoseOf(pose, docParent)
      entities.push({ id, parentWorld, start: local, startWorldPosition: new Vector3(...pose.world.position) })
      before.set(id, { position: [...local.position] as Vec3, rotation: [...local.rotation] as Vec3, scale: [...local.scale] as Vec3 })
    }
    return { entities, before }
  }

  private verb(tool: string, count: number): string {
    const doc = sceneStore.getState().doc
    const primary = this.primary()
    const name = primary && doc ? (findEntity(doc, primary.id)?.name ?? 'object') : 'object'
    const verb = tool === 'move' ? 'Move' : tool === 'nudge' ? 'Nudge' : tool === 'rotate' ? 'Rotate' : 'Scale'
    return count === 1 ? `${verb} ${name}` : `${verb} ${count} objects`
  }

  private startHandleDrag(handle: HandleId, grabPoint: Vector3, x: number, y: number): boolean {
    const { tool, space } = editorStore.getState()
    if (tool === 'select' || !this.view.state) return false
    const { entities, before } = this.dragEntities()
    if (!entities.length) return false
    const stepBefore = sceneStore.getState().past.at(-1)?.id ?? null
    // 2D, world-aligned move: the editor's flat move (grid snapping, Shift locks the axis).
    if (this.view.flat && tool === 'move' && (handle === 'view' || this.gizmo.orientation.equals(_q.identity()))) {
      const constraint: FlatConstraint = handle === 'x' ? 'x' : handle === 'y' ? 'y' : null
      if (!this.beginFlatMove(entities, before, constraint, x, y, stepBefore)) return false
      this.gizmo.active = handle
      this.gizmo.hovered = null
      this.gizmo.restyle()
      return true
    }
    const pivot = this.gizmo.position.clone()
    this.view.current.distance = Math.max(0.5, this.view.camera.position.distanceTo(pivot))
    this.gizmoDrag = {
      drag: new GizmoDrag(
        { mode: tool, handle, space, pivot, orientation: this.gizmo.orientation.clone(), gizmoScale: this.gizmo.worldScale, startX: x, startY: y, viewWidth: this.width, viewHeight: this.height, flat: this.view.flat },
        entities,
        this.view,
        grabPoint,
      ),
      verb: this.verb(tool, entities.length),
      before,
      stepBefore,
    }
    this.gizmo.active = handle
    this.gizmo.hovered = null
    this.gizmo.restyle()
    sceneStore.getState().beginGesture()
    pauseEditStore.setState({ dragging: true })
    session.hover(null)
    return true
  }

  private beginFlatMove(entities: DragEntity[], before: Map<string, LocalPose>, constraint: FlatConstraint, x: number, y: number, stepBefore: number | null): boolean {
    const poses = pauseEditStore.getState().poses
    let moving: { minX: number; minY: number; maxX: number; maxY: number } | null = null
    for (const e of entities) {
      const b = poses[e.id]?.bounds
      const box = b ? { minX: b.min[0], minY: b.min[1], maxX: b.max[0], maxY: b.max[1] } : { minX: e.startWorldPosition.x, minY: e.startWorldPosition.y, maxX: e.startWorldPosition.x, maxY: e.startWorldPosition.y }
      moving = moving ? { minX: Math.min(moving.minX, box.minX), minY: Math.min(moving.minY, box.minY), maxX: Math.max(moving.maxX, box.maxX), maxY: Math.max(moving.maxY, box.maxY) } : box
    }
    const pivot = entities[0]!.startWorldPosition
    this.flatMove = {
      move: new FlatMove(entities, moving!, { x: pivot.x, y: pivot.y }, [], null),
      box: moving!,
      pivot: { x: pivot.x, y: pivot.y },
      constraint,
      startWorld: this.flatPoint(x, y),
      verb: this.verb('move', entities.length),
      before,
      stepBefore,
    }
    sceneStore.getState().beginGesture()
    pauseEditStore.setState({ dragging: true })
    session.hover(null)
    return true
  }

  /** Selects a piece of the game's UI (its document read for its name and for changing it). */
  private selectUi(ui: UiHit): void {
    const label = ui.doc && ui.node ? nodeLabelOf(ui.doc, ui.node) : null
    pauseEditStore.setState({ ui: label ? { ...ui, label } : ui, uiRect: ui.spot ?? ui.rect, spawned: null, uiOffer: null, uiTyping: false, uiWords: null })
    if (ui.doc && !label) {
      void loadUiDoc(ui.doc).then(() => {
        const now = pauseEditStore.getState().ui
        const named = ui.node ? nodeLabelOf(ui.doc!, ui.node) : null
        if (now && named && sameUi(now, ui)) pauseEditStore.setState({ ui: { ...now, label: named } })
      })
    }
  }

  /** A press that moved: the piece of the game's UI under it is selected (the whole piece first) and dragged; else (2D) the object. */
  private beginPressDrag(press: Press, answer: session.PickAnswer | null): void {
    if (this.disposed || this.drag !== press || press.body !== 'waiting') return
    if (answer?.ui && !answer.ui.veil) {
      sceneStore.getState().clearSelection()
      const store = pauseEditStore.getState()
      const pick = uiClickTarget(answer.ui, store.ui, uiNodeType)
      if (!sameUi(store.ui, pick)) this.selectUi(pick)
      press.body = 'no'
      const start = async () => {
        // Its document is read before it can be changed (the first time a piece of it is picked).
        if (pick.doc) await loadUiDoc(pick.doc)
        if (this.disposed || this.drag !== press) return
        this.beginUiDrag(press, press.startX, press.startY)
        if (press.body === 'ui') this.uiDrag?.move({ x: this.pointerX, y: this.pointerY }, this.modifierCtrl)
      }
      void start()
      return
    }
    if (this.view.flat) this.beginBodyDrag(press, answer)
    else press.body = 'no'
  }

  /** Starts dragging the selected UI piece by its body (or shows why it can't move on its own). */
  private beginUiDrag(press: Press, x: number, y: number): void {
    const ui = pauseEditStore.getState().ui
    if (!ui) return
    if (ui.doc && editTarget(ui).kind === 'none') return
    const drag = beginPausedUiDrag('move', { x, y })
    if (!drag) return
    this.uiDrag = drag
    press.body = 'ui'
    session.hover(null)
    this.canvas.style.cursor = 'move'
  }

  private endUiDrag(cancel: boolean): void {
    const drag = this.uiDrag
    if (!drag) return
    this.uiDrag = null
    if (cancel) drag.cancel()
    else drag.end()
    if (this.drag?.kind === 'press' && this.drag.body === 'ui') this.endPointer()
    this.updateCursor()
  }

  /** Double-click: the words of the piece of UI there are retyped in place (a document's text, a built-in card's words). */
  private onDoubleClick = (e: MouseEvent): void => {
    if (e.button !== 0 || e.altKey) return
    const [x, y] = this.local(e)
    void session.pick(x, y, { max: 1, ui: true }).then(async (answer) => {
      const hit = answer?.ui
      if (this.disposed || !hit || hit.veil) return
      if (hit.doc) await loadUiDoc(hit.doc)
      // Words the game's code wrote are retyped there (the piece itself has none).
      await loadGameWords()
      const code = wordsOnScreen(hit)
      if (this.disposed || (!code.length && !retypeable(hit))) return
      sceneStore.getState().clearSelection()
      this.selectUi(hit)
      if (code.length < 2) pauseEditStore.setState({ uiTyping: true, uiOffer: null, uiWords: code[0]?.id ?? null })
    })
  }

  /** 2D: the press on an object became a drag: select it if needed, then move the selection. */
  /** A 2D press-drag released before the pick answered: the same move, done at once to the release point. */
  private quickBodyDrag(press: Press, answer: session.PickAnswer | null, x: number, y: number): void {
    if (this.disposed || this.drag || press.body !== 'waiting') return
    this.beginBodyDrag(press, answer, true)
    if ((press.body as Press['body']) !== 'moving' || !this.flatMove) return this.click(answer, press)
    this.pointerX = x
    this.pointerY = y
    this.updateDrag()
    this.finishDrag(false)
  }

  private beginBodyDrag(press: Press, answer: session.PickAnswer | null, released = false): void {
    if (this.disposed || (this.drag !== press && !released) || press.body !== 'waiting') return
    press.body = 'no'
    if (!answer) return
    const scene = sceneStore.getState()
    const live = session.sceneIsLive(scene.path)
    const target = clickTarget(answer, { doc: live ? scene.doc : null, selection: scene.selection, spawned: null, behind: false, locked: live ? isLocked : undefined })
    if (target.kind !== 'scene') return
    // The ground (tile maps, terrain) is selected by a click, never dragged by its body.
    if (target.hit.kind === 'Tile map' || target.hit.kind === 'Terrain') return
    if (!scene.selection.includes(target.id)) {
      pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
      scene.select(target.id, press.shift ? 'add' : 'replace')
    }
    const { entities, before } = this.dragEntities()
    if (!entities.length) return
    const stepBefore = sceneStore.getState().past.at(-1)?.id ?? null
    if (!this.beginFlatMove(entities, before, null, press.startX, press.startY, stepBefore)) return
    press.body = 'moving'
    this.updateCursor()
    this.updateDrag()
  }

  private flatPoint(x: number, y: number): Vector2 {
    const ray = this.view.rayAtPoint(x, y)
    return new Vector2(ray.origin.x, ray.origin.y)
  }

  private updateDrag(): void {
    const store = sceneStore.getState()
    if (!store.gestureBase) return
    if (this.flatMove) {
      const f = this.flatMove
      const point = this.flatPoint(this.pointerX, this.pointerY)
      const editor = editorStore.getState()
      const snapOn = editor.snap2dEnabled !== this.modifierCtrl
      let dx = point.x - f.startWorld.x
      let dy = point.y - f.startWorld.y
      const constraint = f.constraint ?? (this.modifierShift ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null)
      let guides: Guide[] = []
      if (snapOn) {
        // Under the pointer, on whole art pixels; edges snap to the grid's lines only near them (a guide shows it).
        const threshold = SNAP_NEAR_PX * this.view.worldPerPixelAt(_v.set(f.pivot.x, f.pivot.y, 0))
        const snapped = snapFlatDrag(f.box, f.pivot, dx, dy, { cell: editor.snap2dGrid ? this.gridCell() : 0, pixel: artPixel(), threshold, constraint })
        dx = snapped.dx
        dy = snapped.dy
        guides = snapped.guides
      } else if (constraint === 'x') dy = 0
      else if (constraint === 'y') dx = 0
      const result = f.move.update(dx, dy, null, false)
      // Pixel art lands on whole pixels (and grid lines) already; anything else is kept to centimeters.
      const transforms = this.tidy(result.transforms, f.before, snapOn && artPixel() > 0)
      store.updateGesture((doc) => applyTransforms(doc, transforms))
      this.showGuides(guides)
      this.labels.showLabel(`${signed(result.dx)}, ${signed(result.dy)} m`, this.pointerX, this.pointerY)
      return
    }
    const drag = this.gizmoDrag
    if (!drag) return
    const snap = this.snap()
    const result = drag.drag.update(this.pointerX, this.pointerY, snap)
    if (!result) return
    const transforms = this.tidy(result.transforms, drag.before, snap.enabled)
    store.updateGesture((doc) => applyTransforms(doc, transforms))
    const color = this.gizmo.active ? axisColor(this.gizmo.active) : '#ffffff'
    if (result.arc) this.gizmo.setArc(result.arc.axis, result.arc.from, result.arc.angle, color)
    this.gizmo.setScaleStretch(result.stretch)
    this.labels.showLabel(result.label, this.pointerX, this.pointerY)
    this.requestRender()
  }

  /** Snapping guides of a 2D drag, from world lines to the view. */
  private showGuides(guides: readonly Guide[]): void {
    if (!guides.length) return this.labels.hideGuides()
    const at = (x: number, y: number) => this.view.project(_v2.set(x, y, 0))
    this.labels.showGuides(
      guides.map((g) => {
        const a = g.axis === 'x' ? at(g.value, g.from) : at(g.from, g.value)
        const b = g.axis === 'x' ? at(g.value, g.to) : at(g.to, g.value)
        return { x0: a.x, y0: a.y, x1: b.x, y1: b.y }
      }),
    )
  }

  /** What a drag writes: the moved axes tidied, the others as saved when the game has them there (start-pose.ts `tidyDragged`). */
  private tidy(transforms: Map<string, Partial<Transform>>, before: ReadonlyMap<string, LocalPose>, snapped: boolean): Map<string, Partial<Transform>> {
    const base = sceneStore.getState().gestureBase
    const out = new Map<string, Partial<Transform>>()
    const position = this.view.flat ? startStep() : 0.01
    for (const [id, patch] of transforms) {
      const start = before.get(id)
      const saved = base ? findEntity(base, id)?.transform : undefined
      out.set(id, start?.position && start.rotation && start.scale ? tidyDragged(patch, { position: start.position, rotation: start.rotation, scale: start.scale }, saved, { position, snapped }) : patch)
    }
    return out
  }

  /** Ends a drag of the handles: one undo step (and where things were in the game before it), or nothing when `cancel`. */
  private finishDrag(cancel: boolean, touchStore = true): void {
    const step = this.gizmoDrag ?? this.flatMove
    this.gizmoDrag = null
    this.flatMove = null
    if (step && touchStore) {
      const store = sceneStore.getState()
      if (store.gestureBase) {
        if (cancel) store.cancelGesture()
        else {
          store.endGesture(step.verb)
          session.rememberStep(step.before, step.stepBefore)
        }
      }
    }
    this.gizmo.active = null
    this.gizmo.setArc(null, null, 0, '#ffffff')
    this.gizmo.setScaleStretch(null)
    this.gizmo.restyle()
    this.labels.hideLabel()
    this.labels.hideGuides()
    if (this.drag?.kind === 'handles' || (this.drag?.kind === 'press' && this.drag.body === 'moving')) this.endPointer()
    pauseEditStore.setState({ dragging: false })
    this.requestRender()
  }

  // --- keys ------------------------------------------------------------------------------------------

  /** Arrow keys on a selected UI piece: a burst of presses is one move (one undo step). */
  private uiNudge: { drag: PausedUiDrag; dx: number; dy: number; timer: number } | null = null

  private nudgeUi(e: KeyboardEvent): boolean {
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const dir = arrows[e.key]
    if (!dir || e.ctrlKey || e.metaKey || e.altKey) return false
    const store = pauseEditStore.getState()
    if (!store.editing || !store.ui || store.uiTyping || this.drag || this.uiDrag) return false
    // Only when the paused game has the keyboard (never while typing in the inspector).
    const t = e.target
    if (t instanceof HTMLElement && t !== this.canvas && t !== document.body && !t.closest('[data-testid=pause-edit]')) return false
    if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return false
    e.preventDefault()
    e.stopImmediatePropagation()
    if (!this.uiNudge) {
      const drag = beginPausedUiDrag('move', { x: 0, y: 0 })
      if (!drag) return true
      this.uiNudge = { drag, dx: 0, dy: 0, timer: 0 }
    }
    const n = this.uiNudge
    const step = e.shiftKey ? 10 : 1
    n.dx += dir[0] * step
    n.dy += dir[1] * step
    n.drag.move({ x: n.dx, y: n.dy }, true)
    window.clearTimeout(n.timer)
    n.timer = window.setTimeout(() => this.endUiNudge(), 500)
    return true
  }

  private endUiNudge(): void {
    const n = this.uiNudge
    if (!n) return
    this.uiNudge = null
    window.clearTimeout(n.timer)
    n.drag.end()
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.nudgeUi(e)) return
    if (this.uiNudge && !/^Arrow/.test(e.key)) this.endUiNudge()
    const nudge = NUDGE_KEYS[e.key]
    if (nudge && this.view.flat && !e.ctrlKey && !e.metaKey && !e.altKey && !this.drag && !this.gizmoDrag && !this.flatMove && e.target === this.canvas) {
      if (!sceneStore.getState().selection.length) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const step = e.shiftKey ? this.gridCell() : artPixel() || 0.01
      this.nudgeBy(nudge[0] * step, nudge[1] * step, e.key)
      return
    }
    if (e.key === 'Control' || e.key === 'Meta') {
      if ((this.gizmoDrag || this.flatMove) && !this.modifierCtrl) {
        this.modifierCtrl = true
        this.updateDrag()
      }
      return
    }
    if (e.key === 'Shift' && this.flatMove && !this.modifierShift) {
      this.modifierShift = true
      this.updateDrag()
    }
    if (e.key === 'Escape' && (this.gizmoDrag || this.flatMove)) {
      // Esc cancels the drag (and does not also let go of the selection).
      e.preventDefault()
      e.stopImmediatePropagation()
      this.finishDrag(true)
    } else if (e.key === 'Escape' && this.uiDrag) {
      e.preventDefault()
      e.stopImmediatePropagation()
      this.endUiDrag(true)
    }
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.nudge && NUDGE_KEYS[e.key]) {
      this.nudge.keys.delete(e.key)
      if (this.nudge.keys.size === 0) this.endNudge()
    }
    if (e.key === 'Control' || e.key === 'Meta') {
      if ((this.gizmoDrag || this.flatMove) && this.modifierCtrl) {
        this.modifierCtrl = false
        this.updateDrag()
      }
    }
    if (e.key === 'Shift' && this.flatMove && this.modifierShift) {
      this.modifierShift = false
      this.updateDrag()
    }
  }

  private onBlur = (): void => {
    this.endNudge()
    this.endUiNudge()
    this.modifierCtrl = false
    this.modifierShift = false
    if (this.gizmoDrag || this.flatMove) this.finishDrag(false)
    this.endUiDrag(false)
    this.endPointer()
  }

  // --- 2D nudges ----------------------------------------------------------------------------------------

  /** Moves the selection by (dx, dy) more while arrow keys are held: one step, the same rules as a drag. */
  private nudgeBy(dx: number, dy: number, key: string): void {
    const store = sceneStore.getState()
    if (!this.nudge) {
      const { entities, before } = this.dragEntities()
      if (!entities.length) return
      const stepBefore = store.past.at(-1)?.id ?? null
      store.beginGesture()
      this.nudge = { entities, before, stepBefore, verb: this.verb('nudge', entities.length), dx: 0, dy: 0, keys: new Set(), timer: 0 }
    }
    const nudge = this.nudge
    if (!sceneStore.getState().gestureBase) {
      this.nudge = null
      return
    }
    nudge.keys.add(key)
    nudge.dx += dx
    nudge.dy += dy
    const transforms = this.tidy(offsetTransforms(nudge.entities, nudge.dx, nudge.dy, artPixel()), nudge.before, true)
    sceneStore.getState().updateGesture((doc) => applyTransforms(doc, transforms))
    this.labels.showLabel(`${signed(nudge.dx)}, ${signed(nudge.dy)} m`, this.pointerX, this.pointerY)
    // Safety net when a key-up never arrives (focus moved away).
    window.clearTimeout(nudge.timer)
    nudge.timer = window.setTimeout(() => this.endNudge(), 1500)
  }

  private endNudge(): void {
    const nudge = this.nudge
    if (!nudge) return
    this.nudge = null
    window.clearTimeout(nudge.timer)
    const store = sceneStore.getState()
    if (store.gestureBase) {
      store.endGesture(nudge.verb)
      session.rememberStep(nudge.before, nudge.stepBefore)
    }
    this.labels.hideLabel()
  }

  // --- drops from Assets ----------------------------------------------------------------------------

  /** Where a drop lands in the world: on what the game has there, else the ground (3D) or the plane (2D). */
  private dropPoint(x: number, y: number, hit: PickHit | null): { position: Vec3; normal: Vec3 } {
    if (this.view.flat) {
      const p = this.flatPoint(x, y)
      // Pixel art lands on whole art pixels.
      const pixel = artPixel()
      const at = (v: number) => (pixel ? Number((Math.round(v / pixel) * pixel).toFixed(6)) : v)
      return { position: [at(p.x), at(p.y), 0], normal: [0, 0, 1] }
    }
    if (hit) return { position: hit.point, normal: hit.normal ?? [0, 1, 0] }
    const ray = this.view.rayAtPoint(x, y)
    if (ray.intersectPlane(_ground, _v)) return { position: vec(_v), normal: [0, 1, 0] }
    const at = ray.at(10, _v)
    return { position: vec(at), normal: [0, 1, 0] }
  }

  private onDragOver = (e: DragEvent): void => {
    const fromFiles = isFileManagerDrag(e.dataTransfer) && !hasAssetDrag(e.dataTransfer)
    if (!fromFiles && !hasAssetDrag(e.dataTransfer)) return
    if (!sceneStore.getState().doc) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    const [x, y] = this.local(e)
    if (fromFiles) {
      pauseEditStore.setState({ dropHint: { x, y, text: 'Drop to import and place here' } })
      return
    }
    const path = withConvertedModel(peekAssetDrag())?.path ?? null
    this.dropPick.x = x
    this.dropPick.y = y
    this.dropPick.path = path
    // The game outlines what is under the pointer; the hint names what the drop does.
    session.hover({ x, y })
    this.refreshDropHint(e.altKey, e.shiftKey)
  }

  private refreshDropHint(alt: boolean, shift: boolean): void {
    const pickState = this.dropPick
    if (pickState.busy || !pickState.path) return
    pickState.busy = true
    const { x, y, path } = pickState
    void session.pick(x, y, { max: 1, ui: false }).then((answer) => {
      pickState.busy = false
      if (this.disposed || !path || pickState.path !== path) return
      const scene = sceneStore.getState()
      const hit = answer?.hits[0] ?? null
      const target = hit && session.sceneIsLive(scene.path) && scene.doc ? (findEntity(scene.doc, hit.id) ?? null) : null
      pickState.target = target?.id ?? null
      const intent = dropIntent(path, { target, alt, shift, flat: this.view.flat })
      pauseEditStore.setState({ dropHint: intent.hint ? { x, y, text: intent.hint } : null })
    })
  }

  private onDragLeave = (e: DragEvent): void => {
    const next = e.relatedTarget
    if (next instanceof Node && this.container.contains(next)) return
    this.dropPick.path = null
    pauseEditStore.setState({ dropHint: null })
    session.hover(null)
  }

  private onDrop = (e: DragEvent): void => {
    pauseEditStore.setState({ dropHint: null })
    this.dropPick.path = null
    // What was under the pointer while dragging is not news after the drop.
    session.hover(null)
    const [x, y] = this.local(e)
    if (isFileManagerDrag(e.dataTransfer) && !hasAssetDrag(e.dataTransfer)) {
      e.preventDefault()
      const paths = droppedPaths(e.dataTransfer)
      void Promise.all([importPaths(paths, DEFAULT_IMPORT_FOLDER, { offerNextStep: false }), session.pick(x, y, { max: 1, ui: false })]).then(([imported, answer]) => {
        const placeable = imported.filter((p) => isSpriteAssetPath(p) || isModelPath(p) || isConvertibleModelPath(p))
        if (!placeable.length || this.disposed) return
        void getViewportHandle()?.placeAssets(placeable, { world: this.dropPoint(x, y, answer?.hits[0] ?? null).position })
      })
      return
    }
    if (!hasAssetDrag(e.dataTransfer)) return
    e.preventDefault()
    const payload = getAssetDrag(e.dataTransfer) ?? peekAssetDrag()
    clearAssetDrag()
    const path = withConvertedModel(payload)?.path ?? null
    if (!path) return
    const alt = e.altKey
    const shift = e.shiftKey
    void session.pick(x, y, { max: 1, ui: false }).then((answer) => {
      if (this.disposed) return
      this.canvas.focus({ preventScroll: true })
      const scene = sceneStore.getState()
      const hit = answer?.hits[0] ?? null
      const live = session.sceneIsLive(scene.path)
      const target = hit && live && scene.doc ? (findEntity(scene.doc, hit.id) ?? null) : null
      const intent = dropIntent(path, { target, alt, shift, flat: this.view.flat })
      const place = this.dropPoint(x, y, hit)
      switch (intent.action) {
        case 'place-object':
          void placeObject(path, { world: place.position })
          return
        case 'decal':
          addDecal({ image: path, place })
          return
        case 'place-model':
        case 'place-sprite':
          void getViewportHandle()?.placeAssets([path], { world: place.position })
          return
        case 'replace-model':
          if (target) replaceModelOf(target, path)
          return
        case 'replace-image':
          if (target) replaceImageOf(target, path)
          return
        case 'material':
          if (target) paintWithMaterial(target, path)
          return
        case 'attach-sound':
          if (target) {
            attachSound([target.id], path)
            sceneStore.getState().select(target.id, 'replace')
          }
          return
        case 'place-sound': {
          const [px, py, pz] = place.position
          addSoundObject(path, this.view.flat ? [px, py, 0] : [px, py + 0.5, pz])
          return
        }
        case 'none':
          return
      }
    })
  }
}

/** The game's camera (view-camera.ts) and whether its view is flat (2D). */
class GameView extends ViewCamera {
  flat = false

  take(view: EditView, width: number, height: number): void {
    this.flat = view.flat
    this.set(view.camera, width, height)
  }
}

function signed(v: number): string {
  const n = Number(v.toFixed(3))
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`
}

/** A piece whose words can be retyped in place: a document node with text, a built-in card's words. */
export function retypeable(hit: UiHit): boolean {
  if (hit.kind === 'part') return hit.part === 'card' && !!hit.param
  if (hit.kind !== 'node' || !hit.doc || !hit.node) return false
  const target = editTarget(hit)
  if (target.kind !== 'node') return false
  const node = target.doc.nodes.length ? findUiNode(target.doc, hit.node) : null
  return !!node && typeof node.text === 'string'
}

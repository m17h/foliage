/**
 * ViewportEngine: the imperative core behind <Viewport>. Owns the renderer,
 * the three.js scene and every editor subsystem, subscribes to the stores,
 * routes input, and renders on demand (no perpetual loop: a frame is only
 * scheduled when something changed or the camera is still easing).
 *
 * Bindings, 3D view (also listed in the final report for the shell's hints):
 *   LMB click                select (Shift / Ctrl / Cmd toggles), empty space clears
 *   LMB drag                 marquee select (Shift / Ctrl / Cmd adds)
 *   LMB drag on gizmo        transform (Ctrl / Cmd toggles snapping, Esc cancels)
 *   Double-click             frame the clicked entity
 *   Alt+LMB / RMB drag       orbit
 *   MMB / Shift+RMB / Shift+Alt+LMB drag   pan
 *   Wheel / pinch            zoom toward the cursor;  Ctrl+Alt+LMB drag  zoom
 *   RMB + W A S D Q E        fly (Shift = faster, wheel = fly speed)
 *
 * Flat 2D view (the scene's view mode is `2d`): no orbit and no fly.
 *   LMB click / drag         select / marquee, as in 3D
 *   LMB drag on an object    move it (and the rest of the selection) in the plane;
 *                            not tile maps and terrains (the ground): a drag on them
 *                            box-selects, their gizmo moves them (flat-press.ts)
 *   Alt+LMB drag             marquee select, also when starting on an object
 *   LMB drag on gizmo        2D move / rotate / scale
 *     while moving: snapping to the grid and to other objects' edges and centers
 *     (guides show alignments), Ctrl / Cmd inverts snapping, Shift locks the axis
 *   MMB / RMB / Space+LMB drag   pan
 *   Wheel / pinch            zoom toward the cursor
 *   RMB click                context menu (arrange, frame, duplicate, delete)
 *   Arrow keys               nudge the selection one pixel (Shift: one grid cell)
 *
 * Dropping an image or sprite sheet from the Assets panel creates a sprite
 * entity where it lands (Alt: replaces the image of the sprite under the cursor;
 * over a 3D mesh, Alt makes the image the mesh's material). Images land as
 * `world/placed-art.ts` says: their sprite sheet when one is beside them, the
 * scene's pixel scale with hard pixel edges, collision for solid-looking art in
 * 2D platformer scenes and for models. A material file
 * (`*.material.json`) dropped on a mesh becomes its material.
 * Files dropped from the operating system's file manager are imported into
 * assets/ first, then placed the same way. A 3D model (.glb / .gltf) dropped
 * the same way creates a model entity standing on the surface under the
 * cursor (Alt: replaces the file of the model under the cursor).
 *
 * Model previews (inspector) play animations here without changing the
 * document; the view then renders continuously until they end.
 */
import { Raycaster } from 'three'
import { CylinderGeometry, DoubleSide, Mesh as ThreeMesh, MeshBasicMaterial, RingGeometry } from 'three'
import { wayOutScene } from '../way-out/snapshot'
import type { WayScene } from '../way-out/protocol'
import { Box3, Color, Group, MathUtils, Plane, Quaternion, Ray, Scene, Sphere, SRGBColorSpace, Vector2, Vector3, WebGLRenderTarget, type Mesh, PerspectiveCamera } from 'three'
import { isMaterialPath } from '@shared/material'
import type { ViewSize } from '@shared/player-view'
import { clearMood, findMood, moodEnvironment } from '@shared/look/moods'
import { sunRotationForTime } from '@shared/look/sun'
import { isModelPath, ModelComponentSchema, SpriteComponentSchema, type Entity, type SceneDoc, type SpriteComponent, type Transform } from '@shared/scene'
import { isConvertibleModelPath } from '@shared/model-convert'
import { modelPathsForPlacing, withConvertedModel } from '@/lib/model-conversions'
import { modelNameFromPath, ModelView } from '@runtime/render/models'
import { editorModelAssets } from '@/lib/model-assets'
import { modelPreviewStore } from '../model-preview'
import { CharacterTryDriver, characterTryStore } from '../character-try'
import { partUnderHandles } from '@/world/structure'
import { addEntity, createEntity, descendantsOf, findEntity, topLevelOnly, updateEntity } from '@shared/scene-ops'
import { DEFAULT_PIXELS_PER_UNIT, isImagePath } from '@shared/sprite'
import { setSpritePixelSnap, SpriteView } from '@runtime/render/sprites'
import { EditorSpriteCycles } from './color-cycles'
import { toast } from '@/components/ui'
import { clearAssetDrag, getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { droppedPaths, importPaths, isFileManagerDrag } from '@/panels/assets/import'
import { DEFAULT_IMPORT_FOLDER } from '@/panels/assets/import-model'
import { editorStore, type EditorState, type ViewMode } from '@/store/editor'
import { projectStore } from '@/store/project'
import { playStore } from '@/store/play'
import { sceneStore, type SceneState } from '@/store/scene'
import { placingStore } from '@/world/placing-store'
import { isSharedMaterial } from '@runtime/render/materials/library'
import { arrange, type ArrangeDirection, type ArrangeItem } from '../arrange'
import type { CaptureFrom, ViewportCapture, ViewportHandle } from '../handle'
import { RenderBackend } from './backend'
import { captureView } from './capture'
import { editorColliderLines } from './collider-outlines'
import { OutlineOverlay } from '@runtime/render/outline-overlay'
import type { CaptureColliders } from '@shared/engine-rpc'
import type { Camera, OrthographicCamera } from 'three'
import { CameraController, type CameraPose } from './cameraController'
import { LAYER_HELPERS, LAYER_SCENE, LAYER_SKY } from './constants'
import { findSunLight, sunAmong, WorldLook } from '@runtime/render/world/world-look'
import { filtersStore } from '@/filters/store'
import { filtersView, noteHiddenFilterChange, viewportFilters } from '@/filters/view'
import { SceneScan, useFastMatrices } from '@runtime/render/scan'
import { ProgramGate, materialLoading, programSignature } from '@runtime/render/warmup'
import { flatDropPosition, isSpriteAssetPath, spriteNameFromPath, surfaceDropPosition, type DropLayout } from './drop'
import { FlatMove, offsetTransforms, type FlatConstraint } from './flatMove'
import { GIZMO_SIZE_PX, TransformGizmo, type HandleId } from './gizmo'
import { GizmoDrag, applyTransforms, axisColor, dragEntity, type DragEntity, type SnapSettings } from './gizmoDrag'
import { PathLayer, beginPathDrag, updatePathDrag, type PathDrag } from './path-handles'
import { JointLayer, beginJointDrag, updateJointDrag, type JointDrag } from './joint-handles'
import { withJointChange } from '@/joints/actions'
import { pathPointStore, pickedPathPoint, removePathPointByHand, withPath } from '@/paths/store'
import { Grid } from './grid'
import { cameraViewArea, HelperLayer, twistAroundZ } from './helpers'
import { vec3Equal } from './math'
import { OrientationGizmo, type AxisDirection } from './orientationGizmo'
import { OutlinePass, outlineRect, type ScissorRect } from '@runtime/render/selection-outline'
import { Overlay, type ScreenGuide } from './overlay'
import { Picker } from './picking'
import { flatPressKind } from './flat-press'
import { boxOnView } from '@/tags/boxes'
import { SceneSync } from './sceneSync'
import { layerSceneInfo } from '@shared/layers2d/ops'
import { registerLayersView, viewRendered } from '@/layers2d/bridge'
import { intoActiveLayer } from '@/layers2d/placement'
import { shiftToDrawn } from '@/layers2d/picking'
import { TerrainBrushController } from '@/terrain/brush-controller'
import { SurfacePaintController } from '@/surfaces/paint-controller'
import { addDecal } from '@/surfaces/decal-actions'
import { isTextureImagePath } from '@shared/material'
import { WorldTools } from '@/world/viewport-tools'
import { CrowdRenderer } from '@runtime/render/crowd'
import { frameProfile, STAGE } from '@runtime/perf/profile'
import { beginRendererFrame, endRendererFrame, profileRenderer } from '@runtime/perf/renderer'
import { placeObject } from '@/world/actions'
import { replaceImageOf, replaceModelOf, paintWithMaterial } from '@/world/drop-actions'
import { fitsPixelScale, guessModelSolid, guessSpriteSolid, pixelArtScaleStep, scenePixelsPerUnit, solidModelCollider, solidSpriteCollider, withPlacedColliders, type ArtGuess, type PlacedModel, type PlacedSprite } from '@/world/placed-art'
import { loadArtChoices, rememberedSolid } from '@/world/art-choices'
import { noteArtGuess } from '@/world/art-guess'
import { previewSpritePath, spriteCoverage, spriteForPlacing } from '@/world/placed-art-io'
import { isObjectPath } from '@shared/objects/format'
import { isSoundDropPath, soundDropTarget } from '@/sound/viewport'
import { addSoundObject, attachSound } from '@/sound/actions'
import { editorTerrainSource } from '@/terrain/store'
import { editorTilemapSource } from '@/tilemap/store'
import { TilePainter } from '@/tilemap/painter'
import type { Box2, Guide, Snap2DOptions } from './snap2d'
import { dominantPixelsPerUnit, gridWorldSize, zoomPercent } from './view2d'

/** Where placed things go: a point of the view (CSS px) or a point of the world. */
export type PlaceAt = { x: number; y: number } | { world: [number, number, number] }

type DragKind = 'pending' | 'pending-body' | 'marquee' | 'orbit' | 'pan' | 'zoom' | 'rmb' | 'gizmo' | 'flatmove' | 'terrain' | 'world' | 'surface' | 'tiles' | 'path' | 'joint'

interface PointerDrag {
  kind: DragKind
  pointerId: number
  button: number
  startX: number
  startY: number
  lastX: number
  lastY: number
  moved: boolean
  /** When the press began (performance.now). */
  at: number
  /** RMB drag became fly navigation (a fly key was pressed). */
  flying: boolean
  /** Entity under the pointer at press (flat view direct drag). */
  hitId: string | null
  additive: boolean
}

/** The longest a picture waits for its shaders, and of that for its materials' files (then it shows them as they are). */
const CAPTURE_WAIT_MS = 90_000
const CAPTURE_READ_MS = 15_000

interface FlatMoveState {
  move: FlatMove
  startWorld: Vector2
  verb: string
}

interface NudgeState {
  entities: DragEntity[]
  dx: number
  dy: number
  keys: Set<string>
  timer: number
}

interface DropPreview {
  view: SpriteView
  path: string | null
  replaceId: string | null
}

const CLICK_SLOP_PX = 4
/** A press on the handles let go sooner than this, without moving, is a click on what they cover. */
const HANDLE_CLICK_MS = 350
/** Object snapping reach, CSS pixels. */
const SNAP_PX = 6
const FLY_KEYS: Record<string, [number, number, number]> = {
  KeyW: [0, 0, 1],
  KeyS: [0, 0, -1],
  KeyA: [-1, 0, 0],
  KeyD: [1, 0, 0],
  KeyE: [0, 1, 0],
  KeyQ: [0, -1, 0],
}
const NUDGE_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
}

const DEFAULT_YAW = Math.PI / 4
const DEFAULT_PITCH = -0.52
/** An empty 3D scene: looking slightly down, so the horizon sits in the upper third. */
const EMPTY_PITCH = -0.17

const _box = new Box3()
const _box2 = new Box3()
const _sphere = new Sphere()
const _v = new Vector3()
const _v2 = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _ndc = new Vector2()
const _toCamera = new Vector3()
const _ray = new Ray()
const _ground = new Plane(new Vector3(0, 1, 0), 0)
const _previewClear = new Color()

/** Editor view per scene file of a project, kept for the session (survives remounts). Keyed by `viewKey`. */
interface SavedView {
  mode: ViewMode
  projection: EditorState['projection']
  poses: Partial<Record<ViewMode, CameraPose>>
}
const savedViews = new Map<string, SavedView>()
/** Scene paths are project-relative and repeat across projects (scenes/main.scene.json). */
const viewKey = (scenePath: string) => `${projectStore.getState().project?.path ?? ''}|${scenePath}`

export class ViewportEngine implements ViewportHandle {
  private readonly backend: RenderBackend
  private readonly scene = new Scene()
  /** The frame's one walk of the scene's objects (runtime/render/scan.ts). */
  readonly scan = new SceneScan()
  /** Shaders compiling in the background; the view is drawn when they are ready (runtime/render/warmup.ts). */
  private compiling: Promise<void> | null = null
  private warmSignature = 0
  private readonly sync: SceneSync
  private readonly helpers: HelperLayer
  /** Paths: their lines, and point handles on the selected ones (path-handles.ts). */
  private readonly paths = new PathLayer()
  private pathDrag: PathDrag | null = null
  /** Joints: a selected object's joint points and lines (joint-handles.ts). */
  private readonly joints = new JointLayer()
  private jointDrag: JointDrag | null = null
  private readonly grid = new Grid()
  private readonly controller = new CameraController()
  private readonly outline = new OutlinePass()
  private readonly gizmo = new TransformGizmo()
  private readonly orientation: OrientationGizmo
  private readonly overlay: Overlay
  private readonly picker: Picker
  private readonly highlightMeshes: Mesh[] = []
  private readonly previewGroup = new Group()
  /** Terrain brushes (sculpt, paint, scatter) while a terrain mode is on. */
  readonly terrainBrush: TerrainBrushController
  /** The tile painter (2D) while a tilemap is selected and a tile tool is on. */
  readonly tilePainter: TilePainter
  /** World building: surfaces, riding and snapping while moving, the place brush, drops of reusable objects (world/viewport-tools.ts). */
  readonly world: WorldTools
  /** Painting a layer onto an object (surfaces/paint-controller.ts). */
  readonly surfacePaint: SurfacePaintController
  /** Sky, fog, sun, cascaded shadows and post-processing: the same code as the game (see @runtime/render/world). */
  private readonly look: WorldLook
  /** Alike meshes drawn instanced and a point-light budget, as in the game (@runtime/render/crowd). */
  readonly crowd: CrowdRenderer
  /** The last frame was drawn the cheaper way while the camera moved: draw a full one when it stops. */
  private liteFrame = false
  private cameraMoving = false

  private disposed = false
  private rafId = 0
  private needsRender = false
  /** The running (or paused) game covers the view: frames wait until it goes (the scene stays in sync). */
  private covered = false
  private lastFrameTime = 0
  private shadowsDirty = true
  private terrainShadowsDirty = false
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
  private modifierShift = false
  private readonly flyKeys = new Set<string>()

  // Flat 2D view
  private flat = false
  private flatMove: FlatMoveState | null = null
  private guides: Guide[] = []
  private spaceDown = false
  private nudge: NudgeState | null = null
  /** Set while dispatching the 2D context menu event (other context menus are blocked). */
  private openingMenu = false
  private dropPreview: DropPreview | null = null
  /** A model dragged from Assets: shown where it would land, or the model whose file Alt replaces. */
  private modelDrop: { view: ModelView; holder: Group; path: string; replaceId: string | null } | null = null
  /** Entities whose models preview their animation. */
  private previewIds: readonly string[] = []
  private readonly spriteCycles: EditorSpriteCycles
  /** "Try it" on a character (Model section): drives its animator in the view. */
  private readonly characterTry = new CharacterTryDriver(
    (id) => this.sync.views.get(id)?.model ?? null,
    () => this.controller.camera,
    (delta) => {
      this.controller.goal.target.add(delta)
      this.controller.current.target.add(delta)
      this.controller.apply()
    },
  )
  private ppuVersion = -1
  private ppu = DEFAULT_PIXELS_PER_UNIT
  /** Flat view framed everything while images were still loading: frame again once they are (until the user moves the view). */
  private autoFit = false

  // View memory per scene file
  /** `viewKey` of the scene shown. */
  private currentKey: string | null = null
  private hadDoc = false
  private poses: Partial<Record<ViewMode, CameraPose>> = {}
  private pendingViewRestore = false

  constructor(private readonly container: HTMLElement) {
    this.backend = new RenderBackend({
      onContextLost: () => cancelAnimationFrame(this.rafId),
      onContextRestored: () => {
        this.scene.environment = this.backend.environment
        this.look.contextRestored()
        this.look.setLegacyEnvironment(this.backend.environment)
        this.shadowsDirty = true
        this.requestRender()
      },
    })
    const canvas = this.backend.canvas
    container.appendChild(canvas)

    this.helpers = new HelperLayer(this.backend.materials.retire)
    this.sync = new SceneSync({
      retireMaterial: this.backend.materials.retire,
      url: (path) => projectFileUrl(path),
      onAssetChange: () => this.onSpriteAssetChange(),
      models: editorModelAssets(),
      onModelChange: () => this.onSpriteAssetChange(),
      onMaterialChange: () => this.requestRender(),
      onMaterialError: (message) => console.warn(message),
      onEffectChange: () => this.requestRender(),
      onTerrainChange: () => {
        // A terrain loaded or changed shape: what casts shadows changed (big terrains switch the sun to cascades).
        this.terrainShadowsDirty = true
        this.requestRender()
      },
      terrains: editorTerrainSource,
      tilemaps: editorTilemapSource,
      onTilemapChange: () => this.requestRender(),
    })
    // Color cycles of sprites keep moving in the viewport (color-cycles.ts).
    this.spriteCycles = new EditorSpriteCycles(() => this.sync.spriteViewsForCycles(), () => this.requestRender())
    this.terrainBrush = new TerrainBrushController(this.sync.terrains, () => this.requestRender())
    this.tilePainter = new TilePainter(this.sync.tilemaps, () => this.requestRender())
    this.terrainBrush.rayFor = (event) => {
      const [px, py] = this.localPoint(event)
      return this.picker.ray(px, py)
    }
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
    this.world = new WorldTools({
      sync: this.sync,
      picker: this.picker,
      controller: this.controller,
      previewGroup: this.previewGroup,
      flat: () => this.flat,
      size: () => ({ width: this.backend.width, height: this.backend.height }),
      requestRender: () => this.requestRender(),
      refresh: () => this.helpers.sync(this.sync, sceneStore.getState().selection, this.hoveredId),
    })
    this.surfacePaint = new SurfacePaintController({ sync: this.sync, previewGroup: this.previewGroup, requestRender: () => this.requestRender() })

    // Scene graph
    this.scene.add(this.sync.root, this.sync.ambient, this.grid.mesh, this.helpers.group, this.paths.group, this.joints.group, this.previewGroup)
    this.unsubscribers.push(pathPointStore.subscribe(() => {
      this.syncPaths()
      this.requestRender()
    }))
    this.scene.environment = this.backend.environment
    this.scene.environmentIntensity = 0.32
    this.crowd = new CrowdRenderer(this.sync.root, this.scene)
    // The renderer updates the scene's matrices in every render (scene, helpers, outlines): only what moved is recomputed.
    // oxlint-disable-next-line react/rules-of-hooks -- not a React hook: a three.js helper whose name starts with "use"
    useFastMatrices(this.scene)
    this.look = new WorldLook(this.backend.renderer, this.scene, {
      url: (path) => projectFileUrl(path),
      onChange: () => this.requestRender(),
      onError: (message) => console.warn(message),
      skyLayer: LAYER_SKY,
      meshes: () => this.scan.meshes,
    })
    this.look.setLegacyEnvironment(this.backend.environment)
    // Screen filters as in Play, only while "Show screen filters" is on (filters/view.ts): one that bends
    // the picture would put it off from the handles and clicks. The filters store compiles them and says their errors.
    const applyFilters = () => {
      this.look.filters.set(viewportFilters())
      this.requestRender()
    }
    applyFilters()
    this.unsubscribers.push(filtersStore.subscribe((state, previous) => {
      if (state.filters !== previous.filters) applyFilters()
      noteHiddenFilterChange(state, previous)
    }))
    this.unsubscribers.push(filtersView.subscribe((state, previous) => {
      if (state.show !== previous.show) applyFilters()
    }))
    // Effects light up after the frame's sun is final, and draw after the scene (soft, half resolution).
    this.look.effects = { lights: (look) => this.sync.effects.host.lights(look), pass: this.sync.effects.host.pass }
    // 2D layers: the editor shows a still picture (no drift) and lets the Layers panel reach the compositor.
    this.look.flat2d.animate = false
    this.unsubscribers.push(
      registerLayersView({
        renderer: this.backend.renderer,
        scene: this.scene,
        look: this.look,
        camera: () => this.controller.camera,
        background: () => this.sync.background,
        requestRender: () => this.requestRender(),
      }),
    )
    for (const camera of [this.controller.perspective, this.controller.orthographic]) {
      camera.layers.set(LAYER_SCENE)
      camera.layers.enable(LAYER_HELPERS)
    }

    // Stores
    this.unsubscribers.push(sceneStore.subscribe((state, prev) => this.onSceneState(state, prev)))
    this.unsubscribers.push(editorStore.subscribe((state, prev) => this.onEditorState(state, prev)))
    this.unsubscribers.push(modelPreviewStore.subscribe((state) => this.onModelPreview(state.ids, state.clips)))
    this.unsubscribers.push(characterTryStore.subscribe(() => this.schedule()))
    // Play covers the view (PlayLayer): drawing it then is wasted work, especially while the paused game is
    // changed (every drag step changes the scene); it draws once when Play stops.
    const coveredBy = (status: string) => status === 'playing' || status === 'paused'
    this.covered = coveredBy(playStore.getState().status)
    this.unsubscribers.push(
      playStore.subscribe((state) => {
        const covered = coveredBy(state.status)
        if (covered === this.covered) return
        this.covered = covered
        if (!covered) this.requestRender()
      }),
    )
    this.unsubscribers.push(
      projectStore.subscribe((state, prev) => {
        if (state.project?.path !== prev.project?.path) this.sync.spriteAssets.invalidateAll()
      }),
    )
    if (typeof window !== 'undefined' && window.bridge) {
      this.unsubscribers.push(
        bridge.on('project:fileChanged', (event) => {
          if (event.isDirectory) this.sync.spriteAssets.invalidateFolder(event.path)
          else {
            this.sync.spriteAssets.invalidate(event.path)
            this.sync.materials.invalidate(event.path)
            this.look.invalidateFile(event.path)
            this.sync.effects.fileChanged(event.path)
          }
        }),
      )
    }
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
    container.addEventListener('contextmenu', this.onContextMenu, true)
    container.addEventListener('dragenter', this.onDragOver)
    container.addEventListener('dragover', this.onDragOver)
    container.addEventListener('dragleave', this.onDragLeave)
    container.addEventListener('drop', this.onDrop)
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
    this.clearSpot()
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    this.outlineOverlay?.dispose()
    this.characterTry.end()
    if (this.gizmoDrag) this.finishGizmoDrag(true)
    if (this.flatMove) this.finishFlatMove(true)
    this.endNudge()
    this.rememberView()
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
    this.container.removeEventListener('contextmenu', this.onContextMenu, true)
    this.container.removeEventListener('dragenter', this.onDragOver)
    this.container.removeEventListener('dragover', this.onDragOver)
    this.container.removeEventListener('dragleave', this.onDragLeave)
    this.container.removeEventListener('drop', this.onDrop)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    window.removeEventListener('blur', this.onWindowBlur)

    this.clearDropPreview()
    this.clearModelDrop()
    this.terrainBrush.dispose()
    this.tilePainter.dispose()
    this.surfacePaint.dispose()
    this.world.dispose()
    this.crowd.dispose()
    this.spriteCycles.dispose()
    this.sync.dispose()
    this.helpers.dispose()
    this.paths.dispose()
    this.joints.dispose()
    this.grid.dispose()
    this.outline.dispose()
    this.gizmo.dispose()
    this.orientation.dispose()
    this.overlay.dispose()
    this.look.dispose()
    this.scene.clear()
    this.backend.dispose()
  }

  private resize(): void {
    if (this.disposed) return
    const rect = this.container.getBoundingClientRect()
    this.backend.setSize(rect.width, rect.height)
    this.controller.setBufferSize(this.backend.bufferWidth, this.backend.bufferHeight)
    this.controller.setAspect(this.backend.width, this.backend.height)
    this.picker.setSize(this.backend.width, this.backend.height)
    this.outline.setSize(this.backend.bufferWidth, this.backend.bufferHeight)
    if (this.flat) this.helpers.setCameraFrames(this.gameViewSize())
    // Render synchronously so a resized canvas never shows a stretched frame (docks opening resize it every
    // frame). Covered by the game there is nothing to see: it draws once when Play stops.
    if (this.covered) this.needsRender = true
    else this.renderNow()
  }

  /** Device-pixel size of the game view when playing (Play covers this viewport). */
  private gameViewSize(): { width: number; height: number } {
    return { width: this.backend.bufferWidth, height: this.backend.bufferHeight }
  }

  private viewAspect(): number {
    return this.backend.width / Math.max(1, this.backend.height)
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
      this.applyDoc(this.withPreview(state.doc), state.path, prev ? this.sync.doc : null)
      render = true
    }
    if (!prev || state.selection !== prev.selection) {
      this.sync.setHighlight(state.selection, this.hoveredId)
      this.helpers.setHighlight(state.selection, this.hoveredId)
      render = true
    }
    if (render) this.syncPaths()
    // Selected effects play in the editor.
    if (render) this.sync.effects.setPlaying(state.selection)
    if (render) this.requestRender()
  }

  private applyDoc(doc: SceneDoc | null, path: string | null, prevDoc: SceneDoc | null): void {
    // Remember the view of the scene we are leaving.
    const key = path ? viewKey(path) : null
    if (key !== this.currentKey) {
      this.rememberView()
      this.currentKey = key
    }
    if (doc && (!prevDoc || !this.hadDoc || prevDoc.environment !== doc.environment || prevDoc.mode !== doc.mode)) this.look.setEnvironment(doc.environment, doc.mode)
    // "Sort by where things stand" (runtime/render/sprites/stand-sort.ts): draw order only, as in Play.
    if (doc) this.scene.userData.sort2d = doc.mode === '2d' && doc.sort2d === 'feet' ? 'feet' : 'depth'
    // 2D layers: drawn by the layer compositor (render/layers2d); the camera's start is where parallax is measured from.
    if (doc && (!prevDoc || !this.hadDoc || prevDoc.layers !== doc.layers || prevDoc.mode !== doc.mode || prevDoc.entities !== doc.entities || prevDoc.gravity !== doc.gravity || prevDoc.sort2d !== doc.sort2d)) this.look.setLayers(layerSceneInfo(doc))
    const changed = this.sync.sync(doc)
    if (changed) this.spriteCycles.wake()
    if (changed) {
      this.helpers.sync(this.sync, sceneStore.getState().selection, this.hoveredId)
      this.sync.fitShadows()
      this.shadowsDirty = true
      this.updateSceneExtent()
      if (this.hoveredId && !this.sync.views.has(this.hoveredId)) this.setHovered(null)
      // Previews of models that are gone (or no longer have a model) end.
      for (const id of this.previewIds) if (!this.sync.views.get(id)?.model) modelPreviewStore.getState().set(id, false)
    }
    const hasDoc = doc !== null
    if (hasDoc && (!this.hadDoc || this.pendingViewRestore)) {
      this.pendingViewRestore = false
      const saved = key ? savedViews.get(key) : undefined
      this.poses = saved ? { ...saved.poses } : {}
      if (saved && saved.projection !== editorStore.getState().projection) editorStore.getState().setProjection(saved.projection)
      const mode = saved?.mode ?? (doc!.mode === '2d' ? '2d' : '3d')
      this.enterViewMode(mode, false)
      editorStore.getState().setViewMode(mode)
    } else if (doc && prevDoc && this.hadDoc && prevDoc.mode !== doc.mode) {
      // The scene was switched between 2D and 3D (scene settings): follow it.
      editorStore.getState().setViewMode(doc.mode === '2d' ? '2d' : '3d')
    }
    this.hadDoc = hasDoc
  }

  /** Scene extent for clip planes and the flat view's pan limits. */
  private updateSceneExtent(): void {
    if (this.sync.contentBounds(_box)) {
      _box.getBoundingSphere(this.controller.sceneSphere)
      this.controller.contentBounds2D = { minX: _box.min.x, minY: _box.min.y, maxX: _box.max.x, maxY: _box.max.y }
    } else {
      this.controller.sceneSphere.set(_v.set(0, 0, 0), 10)
      this.controller.contentBounds2D = null
    }
    this.controller.apply()
  }

  private onSpriteAssetChange(): void {
    if (this.disposed) return
    this.spriteCycles.wake()
    this.sync.root.updateMatrixWorld(true)
    this.sync.fitShadows()
    this.shadowsDirty = true
    this.updateSceneExtent()
    if (this.autoFit && this.flat) this.resetCamera(false)
    this.requestHover()
    this.requestRender()
  }

  /** Model previews started or ended: ended ones show their first frame again. */
  private onModelPreview(ids: readonly string[], clips: Readonly<Record<string, string>> = {}): void {
    if (this.disposed) return
    for (const id of this.previewIds) if (!ids.includes(id)) this.sync.resetModel(id)
    // The motion browser previews another clip than the component's.
    for (const id of ids) if (clips[id]) this.sync.views.get(id)?.model?.play(clips[id], { fade: 0.15 })
    this.previewIds = ids
    this.shadowsDirty = true
    this.requestRender()
  }

  private rememberView(): void {
    if (this.currentKey && this.hadDoc) {
      const mode: ViewMode = this.flat ? '2d' : '3d'
      savedViews.set(this.currentKey, {
        mode,
        projection: editorStore.getState().projection,
        poses: { ...this.poses, [mode]: this.controller.getPose() },
      })
    }
    this.pendingViewRestore = true
  }

  /** Switches the camera between the 3D view and the flat 2D view, restoring the scene's pose for it. */
  private enterViewMode(mode: ViewMode, keepCurrentPose: boolean): void {
    const flat = mode === '2d'
    const leaving = this.controller.getPose()
    const fromFlat = this.flat && !flat && keepCurrentPose
    if (flat !== this.flat && keepCurrentPose) this.poses[this.flat ? '2d' : '3d'] = leaving
    if (this.gizmoDrag) this.finishGizmoDrag(false)
    if (this.flatMove) this.finishFlatMove(false)
    this.endNudge()
    if (this.drag) this.endPointerDrag()
    this.flat = flat
    this.controller.setFlat(flat)
    if (!flat) this.controller.setProjection(editorStore.getState().projection)
    this.gizmo.flat = flat
    this.orientation.element.style.display = flat ? 'none' : ''
    this.helpers.setCameraFrames(flat ? this.gameViewSize() : null)
    this.updateGridMode()
    this.updateZoomBadge()
    const pose = this.poses[mode]
    if (pose) this.controller.setPose(pose, false)
    else if (fromFlat) {
      // First 3D look at a flat layout: a gentle three-quarter view of what the 2D view showed, to inspect depth.
      this.controller.setPose({ target: leaving.target.clone(), yaw: 0.55, pitch: -0.32, distance: leaving.distance * 1.25 }, false)
    } else this.resetCamera(false)
    this.requestHover()
    this.requestRender()
  }

  private onEditorState(state: EditorState, prev: EditorState): void {
    if (this.disposed) return
    if (state.viewMode !== prev.viewMode && (state.viewMode === '2d') !== this.flat) this.enterViewMode(state.viewMode, true)
    if (state.projection !== prev.projection && !this.flat) this.controller.setProjection(state.projection)
    if (state.showGrid !== prev.showGrid) this.grid.mesh.visible = state.showGrid
    if (state.tool !== prev.tool && this.gizmoDrag) this.finishGizmoDrag(false)
    if (state.tool !== prev.tool && this.flatMove && !this.drag?.hitId) this.finishFlatMove(false)
    if (state.grid2dSize !== prev.grid2dSize || state.grid2dUnit !== prev.grid2dUnit) {
      this.updateGridMode()
      this.updateZoomBadge()
    }
    if (
      state.projection !== prev.projection ||
      state.showGrid !== prev.showGrid ||
      state.tool !== prev.tool ||
      state.space !== prev.space ||
      state.grid2dSize !== prev.grid2dSize ||
      state.grid2dUnit !== prev.grid2dUnit
    ) {
      this.requestHover()
      this.requestRender()
    }
  }

  // --- flat view settings ---------------------------------------------------

  /** Pixels per unit of the scene: the value most of its sprites use. */
  private scenePixelsPerUnit(): number {
    if (this.ppuVersion !== this.sync.version) {
      this.ppuVersion = this.sync.version
      this.ppu = dominantPixelsPerUnit(this.sync.spritePixelsPerUnit(), DEFAULT_PIXELS_PER_UNIT)
    }
    return this.ppu
  }

  /** 2D grid cell in world units. */
  private gridCell(): number {
    const { grid2dSize, grid2dUnit } = editorStore.getState()
    return gridWorldSize(grid2dSize, grid2dUnit, this.scenePixelsPerUnit())
  }

  /** One image pixel in world units (the nudge step). */
  private pixelSize(): number {
    return 1 / this.scenePixelsPerUnit()
  }

  private updateGridMode(): void {
    const unit = editorStore.getState().grid2dUnit
    this.grid.setFlat(this.flat, this.gridCell(), unit === 'px' ? this.pixelSize() : 0)
  }

  private snap2dActive(): boolean {
    return editorStore.getState().snap2dEnabled !== this.modifierCtrl
  }

  private flatSnapOptions(): Snap2DOptions | null {
    if (!this.snap2dActive()) return null
    const editor = editorStore.getState()
    const wpp = this.controller.worldPerPixelAtTarget(this.controller.current, this.backend.height)
    return {
      grid: editor.snap2dGrid ? this.gridCell() : 0,
      objects: editor.snap2dObjects,
      threshold: SNAP_PX * wpp,
    }
  }

  private updateZoomBadge(): void {
    if (!this.flat) return this.overlay.hideBadge()
    const wpp = this.controller.worldPerPixelAtTarget(this.controller.goal, this.backend.height)
    const percent = zoomPercent(wpp, this.scenePixelsPerUnit())
    const { grid2dSize, grid2dUnit } = editorStore.getState()
    const zoom = percent >= 100 ? Math.round(percent) : percent >= 10 ? Math.round(percent) : Number(percent.toFixed(1))
    this.overlay.showBadge(`${zoom}%  ·  grid ${grid2dSize} ${grid2dUnit}`)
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
    this.cameraMoving = moving
    // A cheaper frame was shown while the camera moved: the still view gets the full look.
    if (!moving && this.liteFrame) this.needsRender = true
    const trying = this.characterTry.update(dt)
    if (trying) {
      this.needsRender = true
      this.shadowsDirty = true
    }
    // Effects of the selection (or all, when previewing them) play; nothing ticks when none is visible.
    const effects = this.sync.effects.animating && this.sync.effects.tick(dt, this.controller.camera)
    if (effects) this.needsRender = true
    // Plants and banners sway with the wind while effects play (and settle back when that stops).
    const swaying = this.sync.tickSway(dt, this.controller.camera)
    if (swaying) this.needsRender = true
    const previewing = this.previewIds.length > 0 || trying || effects || swaying
    if (this.previewIds.length > 0 && this.sync.animateModels(this.previewIds, dt)) {
      // Animated poses: redraw, and shadows follow.
      this.needsRender = true
      this.shadowsDirty = true
    }
    if (moving) {
      this.needsRender = true
      this.hoverDirty = this.pointerInside
    } else if (!previewing) {
      // Next interaction starts with a fresh dt.
      this.lastFrameTime = 0
    }
    if (this.hoverDirty && !moving && !this.covered) this.updateHover()
    if (this.needsRender && !this.covered) {
      this.needsRender = false
      this.renderView(false)
    }
    if (moving || previewing) this.schedule()
  }

  /** Immediate render outside the frame loop (resize, capture restore). */
  private renderNow(): void {
    if (this.disposed || this.backend.contextLost) return
    this.controller.apply()
    this.renderView(false)
  }

  /** Frames rendered so far (scripted checks: the viewport must not render while idle). */
  renderCount = 0

  /** CSS-pixel position of a world point in the viewport (scripted checks). */
  worldToScreen(x: number, y: number, z = 0): [number, number] {
    _v.set(x, y, z).project(this.controller.camera)
    return [(_v.x * 0.5 + 0.5) * this.backend.width, (-_v.y * 0.5 + 0.5) * this.backend.height]
  }

  /**
   * Renders `frames` frames while panning and zooming, waiting for the GPU
   * after each one; returns milliseconds per frame (scripted performance checks).
   */
  benchmark(frames = 60): { avg: number; p95: number; max: number } {
    const gl = this.backend.renderer.getContext()
    const pixel = new Uint8Array(4)
    const times: number[] = []
    const pose = this.controller.getPose()
    for (let i = 0; i < frames; i++) {
      this.controller.pan(Math.sin(i * 0.3) * 40, Math.cos(i * 0.2) * 25, this.backend.height)
      this.controller.zoom(i % 20 < 10 ? 0.97 : 1.03, null)
      this.controller.update(1)
      const start = performance.now()
      this.renderView(false)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      times.push(performance.now() - start)
    }
    this.controller.setPose(pose, false)
    this.renderNow()
    times.sort((a, b) => a - b)
    const avg = times.reduce((a, b) => a + b, 0) / times.length
    return { avg, p95: times[Math.floor(times.length * 0.95)] ?? avg, max: times[times.length - 1] ?? avg }
  }

  /** Asks for every program a frame needs, without drawing it or waiting (runtime/render/warmup.ts). */
  private askForPrograms(gate: ProgramGate, camera: PerspectiveCamera | OrthographicCamera, draw: () => void): void {
    const { renderer } = this.backend
    const shadows = renderer.shadowMap.needsUpdate
    renderer.shadowMap.needsUpdate = true
    try {
      gate.dryRun(() => {
        this.look.beginFrame(camera, sunAmong(this.scan.directional, this.sync.doc?.environment.sky?.sun), this.sync.casterRadius)
        this.crowd.begin(camera, this.scan)
        try {
          draw()
        } finally {
          this.crowd.end()
          this.look.endFrame()
        }
      })
    } catch {
      // A frame that fails here fails (and is reported) when it is drawn.
    } finally {
      renderer.shadowMap.needsUpdate = shadows
      this.look.forgetCaptures()
    }
  }

  private renderView(clean: boolean, pixelRatio = this.backend.pixelRatio): void {
    this.renderCount++
    const renderer = this.backend.renderer
    const camera = this.controller.camera
    const viewHeight = this.backend.height
    // Where the time goes (runtime/perf), as in Play.
    const profile = frameProfile
    profileRenderer(renderer)
    const frameStart = performance.now()
    profile.beginFrame(frameStart)
    beginRendererFrame(renderer)

    if (this.flat) this.updateGridMode()
    this.grid.update(camera, this.controller.current.distance, pixelRatio)
    this.helpers.setCaptureMode(clean)
    this.paths.setCaptureMode(clean)
    this.paths.updateScreenSize(this.controller, viewHeight)
    this.joints.setCaptureMode(clean)
    this.joints.updateScreenSize(this.controller, viewHeight)
    this.helpers.updateScreenSize(this.controller, viewHeight)
    const gizmoVisible = !clean && this.placeGizmo()
    // Billboard sprites need current parent matrices, then face the camera.
    if (this.sync.hasBillboards()) {
      this.scene.updateMatrixWorld()
      this.sync.faceCamera(camera)
    }
    // Pixel sprites land on whole device pixels in the flat view (as with the game's pixel-perfect camera).
    setSpritePixelSnap(this.flat, renderer.domElement.width, renderer.domElement.height)
    this.sync.prepareTerrains(camera, renderer)
    this.sync.effects.prepare(camera, renderer, this.scene, this.look.quality, this.flat ? this.scenePixelsPerUnit() : 0)
    if (this.terrainShadowsDirty) {
      this.terrainShadowsDirty = false
      this.sync.fitShadows()
      this.shadowsDirty = true
    }

    if (this.shadowsDirty) {
      renderer.shadowMap.needsUpdate = true
      this.shadowsDirty = false
    }
    // Scene, sky, fog and look as in Play (WorldLook); editor helpers on top, never graded or fogged.
    const look = this.look
    // Helpers are drawn after the picture (never graded, fogged or filtered).
    // (Effects that bend the picture bend only the picture, never the helpers.)
    // (2D water reflects and wobbles only the picture too.)
    const separateHelpers = look.active || look.filters.active || look.distortion.gather(this.scene) || look.water.gather(this.scene)
    const layers = camera.layers.mask
    if (separateHelpers) camera.layers.set(LAYER_SCENE)
    let t = performance.now()
    profile.add(STAGE.prepare, t - frameStart)
    // One walk of the scene's objects: matrices (only what moved), visible meshes and lights (runtime/render/scan.ts).
    this.scan.update(this.sync.root)
    let u = performance.now()
    profile.add(STAGE.matrices, u - t)
    const sun = sunAmong(this.scan.directional, this.sync.doc?.environment.sky?.sun)
    this.crowd.paused = this.flat || this.sync.doc?.mode === '2d'
    // As in Play: lights that may shine at once follow the quality (Low: fewer).
    this.crowd.lightBudget = look.qualitySettings.lightBudget
    // New things or changed materials (a scene opening, a model arriving, a light added): their shaders are
    // made in the background, several at once, and the last picture stays until they are ready, instead of
    // freezing the window while the first frame makes them one by one (runtime/render/warmup.ts).
    const gate = ProgramGate.of(renderer)
    if (!clean && !this.compiling) {
      const signature = programSignature(this.scan)
      if (signature !== this.warmSignature) {
        this.warmSignature = signature
        this.askForPrograms(gate, camera, () => look.draw(camera, this.sync.background, { writeDepth: true }))
        if (gate.pending > 0) {
          this.compiling = gate.whenReady(120_000, () => this.disposed || this.backend.contextLost).then(() => {
            this.compiling = null
            this.requestRender()
          })
        }
      }
    }
    if (this.compiling && !clean) {
      camera.layers.mask = layers
      this.needsRender = true
      this.shadowsDirty ||= renderer.shadowMap.needsUpdate
      endRendererFrame(renderer)
      profile.endFrame(performance.now())
      return
    }
    look.beginFrame(camera, sun, this.sync.casterRadius)
    if (look.shadowsFollowCamera) renderer.shadowMap.needsUpdate = true
    const lite = this.cameraMoving && !clean
    this.liteFrame = lite && look.usesPost
    t = performance.now()
    profile.add(STAGE.look, t - u)
    this.crowd.begin(camera, this.scan)
    u = performance.now()
    profile.add(STAGE.instancing, u - t)
    // What still waits for its material's pictures shows once they are here, not gray first.
    gate.held = 0
    gate.holding = clean ? null : this.scene
    try {
      look.draw(camera, this.sync.background, { writeDepth: true, lite })
    } finally {
      gate.holding = null
      if (gate.held) {
        this.shadowsDirty = true
        this.requestRender()
      }
      t = performance.now()
      profile.add(STAGE.draw, t - u)
      look.endFrame()
      this.crowd.end()
      profile.add(STAGE.instancing, performance.now() - t)
    }
    if (separateHelpers) {
      const fog = this.scene.fog
      this.scene.fog = null
      camera.layers.set(LAYER_HELPERS)
      renderer.render(this.scene, camera)
      this.scene.fog = fog
    }
    camera.layers.mask = layers

    if (!clean && this.sync.hasHighlight()) {
      // 2D layers: outlines follow where objects are drawn with Depth preview on.
      const unshift = shiftToDrawn(this.sync.root, camera)
      try {
        const rect = this.highlightRect()
        if (rect !== 'offscreen') this.outline.render(renderer, this.scene, camera, pixelRatio, rect)
      } finally {
        unshift()
      }
    }
    if (gizmoVisible) {
      renderer.clearDepth()
      this.backend.withDefaultSort(() => renderer.render(this.gizmo.scene, camera))
    }
    if (!clean && !this.flat) this.orientation.draw(camera.quaternion)
    if (!clean) this.drawGuides()
    if (this.flat && !clean) this.updateZoomBadge()
    // Overlays that follow the view (2D light handles).
    if (!clean) viewRendered()
    endRendererFrame(renderer)
    profile.endFrame(performance.now())
  }

  private drawGuides(): void {
    if (!this.guides.length || !this.flat) return this.overlay.hideGuides()
    const camera = this.controller.camera
    const w = this.backend.width
    const h = this.backend.height
    const toScreen = (x: number, y: number): [number, number] => {
      _v.set(x, y, 0).project(camera)
      return [(_v.x * 0.5 + 0.5) * w, (-_v.y * 0.5 + 0.5) * h]
    }
    const lines: ScreenGuide[] = this.guides.map((g) => {
      const a = g.axis === 'x' ? toScreen(g.value, g.from) : toScreen(g.from, g.value)
      const b = g.axis === 'x' ? toScreen(g.value, g.to) : toScreen(g.to, g.value)
      return { x0: a[0], y0: a[1], x1: b[0], y1: b[1] }
    })
    this.overlay.showGuides(lines)
  }

  /** Screen rect (device px) covering highlighted meshes, null for full screen. */
  private highlightRect(): ScissorRect | null | 'offscreen' {
    const { selection } = sceneStore.getState()
    const ids = this.hoveredId ? [...selection, this.hoveredId] : selection
    const meshes = this.highlightMeshes
    meshes.length = 0
    for (const id of ids) this.sync.collectMeshes(id, meshes)
    // Shared with the paused game's outlines (runtime/render/selection-outline.ts).
    return outlineRect(meshes, this.controller.camera, this.backend.bufferWidth, this.backend.bufferHeight, this.outline.reach(this.backend.pixelRatio))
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
    if (tool === 'select' || !view || this.terrainBrush.active) {
      this.gizmo.setMode(null)
      return false
    }
    this.gizmo.setMode(tool)
    view.group.matrixWorld.decompose(_v, _q, _s)
    if (this.flat) {
      // In-plane axes only: the rotation around Z, or none in world space.
      if (space === 'world' && tool !== 'scale') _q.identity()
      else twistAroundZ(_q, _q)
    } else if (space === 'world' && tool !== 'scale') _q.identity()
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
    if (this.flat) {
      // Pixel art sizes in whole steps unless Ctrl is held (every art pixel stays the same size).
      const store = sceneStore.getState()
      const pixel = editor.tool === 'scale' ? pixelArtScaleStep(store.doc, store.selection) : null
      return {
        enabled: pixel ? !this.modifierCtrl : this.snap2dActive(),
        move: this.gridCell(),
        rotate: editor.snapRotate,
        scale: pixel ?? editor.snapScale,
      }
    }
    return {
      enabled: editor.snapEnabled !== this.modifierCtrl,
      move: editor.snapMove,
      rotate: editor.snapRotate,
      scale: editor.snapScale,
    }
  }

  /** Drag entities for the current selection, primary first. */
  private selectionDragEntities(): DragEntity[] {
    const store = sceneStore.getState()
    const doc = store.doc
    const primary = this.primaryView()
    if (!doc || !primary) return []
    const ids = topLevelOnly(doc, store.selection)
    // Primary first: it defines the pivot and the displayed values.
    const ordered = ids.includes(primary.id) ? [primary.id, ...ids.filter((id) => id !== primary.id)] : ids
    const entities: DragEntity[] = []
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
    return entities
  }

  private startGizmoDrag(handle: HandleId, grabPoint: Vector3, x: number, y: number): boolean {
    const store = sceneStore.getState()
    const doc = store.doc
    const primary = this.primaryView()
    if (!doc || !primary) return false
    const { tool, space } = editorStore.getState()
    if (tool === 'select') return false

    // Flat view, world-aligned move handles: 2D move with grid and object snapping.
    if (this.flat && tool === 'move' && (handle === 'view' || this.gizmo.orientation.equals(_q.identity()))) {
      const constraint: FlatConstraint = handle === 'x' ? 'x' : handle === 'y' ? 'y' : null
      if (!this.startFlatMove(constraint, x, y)) return false
      this.gizmo.active = handle
      this.gizmo.hovered = null
      this.gizmo.restyle()
      return true
    }

    const entities = this.selectionDragEntities()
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
        flat: this.flat,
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
    if (tool === 'move') this.world.beginMove(entities)
    return true
  }

  /** Alt+drag on a move arrow: copies the selection (in the same undo step) and drags the copies. */
  private startCopyDrag(x: number, y: number): boolean {
    if (editorStore.getState().tool !== 'move' || this.flat) return false
    this.placeGizmo()
    const handle = this.pickGizmo(x, y)
    const original = this.primaryView()?.entity.name ?? 'object'
    if (!handle || !this.world.duplicateForDrag()) return false
    this.sync.root.updateMatrixWorld(true)
    this.placeGizmo()
    if (!this.startGizmoDrag(handle.id, handle.point, x, y)) {
      sceneStore.getState().cancelGesture()
      return false
    }
    const count = sceneStore.getState().selection.length
    this.gizmoVerb = count === 1 ? `Copy ${original}` : `Copy ${count} objects`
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
    // Riding surfaces (Shift), sides snapping to neighbors, the distance moved (world/viewport-tools.ts).
    const extra = this.world.adjustMove(result.transforms, this.pointerX, this.pointerY, this.modifierShift, this.modifierCtrl)
    if (extra) result.label = extra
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
    this.world.endMove()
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

  // --- paths: point handles (path-handles.ts) ------------------------------------

  private syncPaths(): void {
    const { doc, selection } = sceneStore.getState()
    this.joints.sync(this.sync, doc, selection, (id) => this.world.isLocked(id))
    const picked = pathPointStore.getState()
    // The picked point belongs to a selected path; selecting something else lets it go.
    if (picked.id && !selection.includes(picked.id)) {
      picked.pick(null)
      return
    }
    this.paths.sync(this.sync, doc, selection, pickedPathPoint(), (id) => this.world.isLocked(id))
  }

  /** A press on a path handle: picks the point and starts dragging it (a "+" adds a point first). */
  private startPathDrag(x: number, y: number, e: PointerEvent): boolean {
    if (!this.paths.editing || e.button !== 0) return false
    const hit = this.paths.pick(x, y, this.controller.camera, this.backend.width, this.backend.height)
    if (!hit) return false
    const store = sceneStore.getState()
    const ray = this.picker.ray(x, y)
    this.pathDrag = beginPathDrag(hit, ray, this.flat, e.shiftKey, this.controller.camera.getWorldDirection(new Vector3()))
    store.beginGesture()
    if (this.pathDrag.added) store.updateGesture((doc) => withPath(doc, hit.id, this.pathDrag!.base))
    pathPointStore.getState().pick(hit.id, this.pathDrag.index)
    return true
  }

  private updatePathDragNow(): void {
    const drag = this.pathDrag
    if (!drag) return
    const store = sceneStore.getState()
    if (!store.gestureBase) {
      this.pathDrag = null
      return
    }
    const step = this.flat ? (this.snap2dActive() ? this.gridCell() : 0) : this.snapSettings().enabled ? this.snapSettings().move : 0
    const next = updatePathDrag(drag, this.picker.ray(this.pointerX, this.pointerY), step)
    if (!next) return
    drag.moved = true
    store.updateGesture((doc) => withPath(doc, drag.id, next))
    this.requestRender()
  }

  /** Ends a path drag: one undo step when it moved or added a point; a plain click only picks the point. */
  private finishPathDrag(cancel: boolean): void {
    const drag = this.pathDrag
    if (!drag) return
    this.pathDrag = null
    const store = sceneStore.getState()
    if (!store.gestureBase) return
    if (cancel || (!drag.moved && !drag.added)) store.cancelGesture()
    else store.endGesture(drag.label)
    this.requestRender()
  }

  // --- joints: point handles (joint-handles.ts) ---------------------------------

  /** A press on a joint point of a selected object: starts dragging it. */
  private startJointDrag(x: number, y: number, e: PointerEvent): boolean {
    if (!this.joints.editing || e.button !== 0) return false
    const hit = this.joints.pick(x, y, this.controller.camera, this.backend.width, this.backend.height)
    const frames = hit ? this.joints.frames(hit.id) : null
    if (!hit || !frames) return false
    this.jointDrag = beginJointDrag(hit, frames, this.picker.ray(x, y), this.flat, e.shiftKey, this.controller.camera.getWorldDirection(new Vector3()))
    sceneStore.getState().beginGesture()
    return true
  }

  private updateJointDragNow(): void {
    const drag = this.jointDrag
    if (!drag) return
    const store = sceneStore.getState()
    if (!store.gestureBase) {
      this.jointDrag = null
      return
    }
    const step = this.flat ? (this.snap2dActive() ? this.gridCell() : 0) : this.snapSettings().enabled ? this.snapSettings().move : 0
    const change = updateJointDrag(drag, this.picker.ray(this.pointerX, this.pointerY), step)
    if (!change) return
    drag.moved = true
    store.updateGesture((doc) => withJointChange(doc, drag.id, change))
    this.requestRender()
  }

  /** Ends a joint drag: one undo step when it moved. */
  private finishJointDrag(cancel: boolean): void {
    const drag = this.jointDrag
    if (!drag) return
    this.jointDrag = null
    const store = sceneStore.getState()
    if (!store.gestureBase) return
    if (cancel || !drag.moved) store.cancelGesture()
    else store.endGesture(drag.kind === 'anchor' ? 'Move joint point' : 'Move joint hold point')
    this.requestRender()
  }

  // --- flat view: moving ------------------------------------------------------

  /** World XY point under a CSS-pixel position in the flat view. */
  private flatPoint(x: number, y: number, out = new Vector2()): Vector2 {
    const ray = this.picker.ray(x, y)
    return out.set(ray.origin.x, ray.origin.y)
  }

  /** XY bounds of an entity subtree in the flat view; entities without visuals are a point at their position. */
  private flatBounds(id: string): Box2 | null {
    const view = this.sync.views.get(id)
    if (!view) return null
    const meshes = this.sync.collectMeshes(id)
    if (meshes.length === 0) {
      view.group.getWorldPosition(_v)
      return { minX: _v.x, minY: _v.y, maxX: _v.x, maxY: _v.y }
    }
    _box.makeEmpty()
    for (const mesh of meshes) {
      const geometry = mesh.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      _box2.copy(geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      _box.union(_box2)
    }
    return { minX: _box.min.x, minY: _box.min.y, maxX: _box.max.x, maxY: _box.max.y }
  }

  private startFlatMove(constraint: FlatConstraint, x: number, y: number): boolean {
    const store = sceneStore.getState()
    const doc = store.doc
    const primary = this.primaryView()
    if (!doc || !primary) return false
    const entities = this.selectionDragEntities()
    if (entities.length === 0) return false

    // Everything that moves (with descendants), and its bounds.
    const movingIds = new Set<string>()
    let moving: Box2 | null = null
    for (const entity of entities) {
      movingIds.add(entity.id)
      for (const d of descendantsOf(doc, entity.id)) movingIds.add(d)
      const b = this.flatBounds(entity.id)
      if (!b) continue
      moving = moving
        ? { minX: Math.min(moving.minX, b.minX), minY: Math.min(moving.minY, b.minY), maxX: Math.max(moving.maxX, b.maxX), maxY: Math.max(moving.maxY, b.maxY) }
        : b
    }
    const pivotWorld = entities[0]!.startWorldPosition
    moving ??= { minX: pivotWorld.x, minY: pivotWorld.y, maxX: pivotWorld.x, maxY: pivotWorld.y }

    // Snap targets: visible objects near the view (far-away ones would only surprise).
    const camera = this.controller.orthographic
    const margin = (camera.right - camera.left) * 0.5
    const view = {
      minX: camera.position.x + camera.left - margin,
      maxX: camera.position.x + camera.right + margin,
      minY: camera.position.y + camera.bottom - margin,
      maxY: camera.position.y + camera.top + margin,
    }
    const targets: Box2[] = []
    for (const id of this.sync.views.keys()) {
      if (movingIds.has(id) || !this.sync.isEffectivelyVisible(id)) continue
      const b = this.flatBounds(id)
      if (!b || b.maxX < view.minX || b.minX > view.maxX || b.maxY < view.minY || b.minY > view.maxY) continue
      targets.push(b)
    }

    this.flatMove = {
      move: new FlatMove(entities, moving, { x: pivotWorld.x, y: pivotWorld.y }, targets, constraint),
      startWorld: this.flatPoint(x, y),
      verb: entities.length === 1 ? `Move ${primary.entity.name}` : `Move ${entities.length} entities`,
    }
    store.beginGesture()
    return true
  }

  private updateFlatMove(): void {
    const state = this.flatMove
    if (!state) return
    const store = sceneStore.getState()
    if (!store.gestureBase) {
      this.finishFlatMove(false, false)
      return
    }
    const point = this.flatPoint(this.pointerX, this.pointerY)
    const result = state.move.update(point.x - state.startWorld.x, point.y - state.startWorld.y, this.flatSnapOptions(), this.modifierShift)
    store.updateGesture((doc) => applyTransforms(doc, result.transforms))
    this.guides = result.guides
    this.overlay.showLabel(this.formatOffset(result.dx, result.dy), this.pointerX, this.pointerY)
    this.requestRender()
  }

  private formatOffset(dx: number, dy: number): string {
    const unit = editorStore.getState().grid2dUnit
    const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '')
    if (unit === 'px') {
      const ppu = this.scenePixelsPerUnit()
      const px = (v: number) => {
        const n = Math.round(v * ppu * 100) / 100
        return `${sign(n)}${Math.abs(n)}`
      }
      return `${px(dx)}, ${px(dy)} px`
    }
    const m = (v: number) => `${sign(v)}${Math.abs(Number(v.toFixed(3)))}`
    return `${m(dx)}, ${m(dy)} m`
  }

  private finishFlatMove(cancel: boolean, touchStore = true): void {
    const state = this.flatMove
    if (!state) return
    this.flatMove = null
    const store = sceneStore.getState()
    if (touchStore && store.gestureBase) {
      if (cancel) store.cancelGesture()
      else store.endGesture(state.verb)
    }
    this.guides = []
    this.overlay.hideGuides()
    this.overlay.hideLabel()
    if (this.gizmo.active) {
      this.gizmo.active = null
      this.gizmo.restyle()
    }
    if (this.drag?.kind === 'flatmove' || this.drag?.kind === 'gizmo') this.endPointerDrag()
    this.hoverDirty = true
    this.requestRender()
  }

  // --- flat view: nudging -------------------------------------------------------

  private nudgeBy(dx: number, dy: number, key: string): void {
    const store = sceneStore.getState()
    if (!this.nudge) {
      const entities = this.selectionDragEntities()
      if (!entities.length) return
      store.beginGesture()
      this.nudge = { entities, dx: 0, dy: 0, keys: new Set(), timer: 0 }
    }
    const nudge = this.nudge
    if (!store.gestureBase) {
      this.nudge = null
      return this.nudgeBy(dx, dy, key)
    }
    nudge.keys.add(key)
    nudge.dx += dx
    nudge.dy += dy
    const transforms = offsetTransforms(nudge.entities, nudge.dx, nudge.dy, this.pixelSize())
    store.updateGesture((doc) => applyTransforms(doc, transforms))
    this.overlay.showLabel(this.formatOffset(nudge.dx, nudge.dy), this.pointerX, this.pointerY)
    // Safety net when a key-up never arrives (focus moved away).
    window.clearTimeout(nudge.timer)
    nudge.timer = window.setTimeout(() => this.endNudge(), 1500)
    this.requestRender()
  }

  private endNudge(): void {
    const nudge = this.nudge
    if (!nudge) return
    this.nudge = null
    window.clearTimeout(nudge.timer)
    const store = sceneStore.getState()
    if (store.gestureBase) {
      const count = nudge.entities.length
      store.endGesture(count === 1 ? `Nudge ${this.sync.views.get(nudge.entities[0]!.id)?.entity.name ?? 'entity'}` : `Nudge ${count} entities`)
    }
    this.overlay.hideLabel()
  }

  // --- picking --------------------------------------------------------------

  private ndc(x: number, y: number): Vector2 {
    return _ndc.set((x / this.backend.width) * 2 - 1, -(y / this.backend.height) * 2 + 1)
  }

  private pickEntity(x: number, y: number) {
    // A path is picked by its line (drawn over everything, a few pixels wide to the pointer).
    const route = this.paths.pickLine(x, y, this.controller.camera, this.backend.width, this.backend.height)
    if (route) return { id: route, point: null }
    const hit = this.picker.pickEntity(x, y)
    // A decal is picked where it shows on a surface (it has no icon until selected).
    const decal = hit?.point ? this.sync.surfaces.decalAt(hit.point) : null
    return decal && hit ? { ...hit, id: decal } : hit
  }

  private pickGizmo(x: number, y: number) {
    if (!this.gizmo.visible) return null
    return this.gizmo.pick(this.picker.ray(x, y), this.toCamera(this.gizmo.position, _toCamera))
  }

  private updateHover(): void {
    this.hoverDirty = false
    if (this.drag || !this.pointerInside || this.gizmoDrag || this.flatMove) {
      this.setHoveredHandle(null)
      if (this.drag?.kind !== 'path' && this.paths.setHovered(null)) this.requestRender()
      if (this.drag?.kind !== 'joint' && this.joints.setHovered(null)) this.requestRender()
      if (!this.dropPreview?.replaceId) this.setHovered(null)
      return
    }
    // A path point under the pointer comes before the gizmo and objects (path-handles.ts).
    // A joint point of a selected object comes first (joint-handles.ts).
    const jointHit = this.joints.editing ? this.joints.pick(this.pointerX, this.pointerY, this.controller.camera, this.backend.width, this.backend.height) : null
    if (this.joints.setHovered(jointHit)) {
      this.requestRender()
      this.updateCursor()
    }
    if (jointHit) {
      if (this.paths.setHovered(null)) this.requestRender()
      this.setHoveredHandle(null)
      this.setHovered(null)
      return
    }
    const pathHit = this.paths.editing ? this.paths.pick(this.pointerX, this.pointerY, this.controller.camera, this.backend.width, this.backend.height) : null
    if (this.paths.setHovered(pathHit ? { id: pathHit.id, handle: pathHit.handle } : null)) {
      this.requestRender()
      this.updateCursor()
    }
    if (pathHit) {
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

  private localPoint(e: PointerEvent | WheelEvent | MouseEvent | DragEvent): [number, number] {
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
    this.endNudge()

    const [x, y] = this.localPoint(e)
    this.pointerX = x
    this.pointerY = y
    this.modifierCtrl = e.ctrlKey || e.metaKey
    this.modifierShift = e.shiftKey
    let kind: DragKind | null = null
    let hitId: string | null = null

    // A path point (or a "+" to add one) of a selected path takes the press first (path-handles.ts).
    if (e.button === 0 && !e.altKey && !(this.flat && this.spaceDown) && this.startJointDrag(x, y, e)) kind = 'joint'
    else if (e.button === 0 && !e.altKey && !(this.flat && this.spaceDown) && this.startPathDrag(x, y, e)) kind = 'path'
    else if (this.flat) {
      if (e.button === 0) {
        // Space pans, Alt box-selects, then the tile painter, the place brush, the gizmo; a press on an
        // object's body moves it, except tile maps and terrains (the ground): those select or box-select (flat-press.ts).
        const press = flatPressKind({
          space: this.spaceDown,
          alt: e.altKey,
          tilePainter: () => this.tilePainter.down(this.picker.ray(x, y), e),
          placeBrush: () => this.world.brushDown(this.picker.ray(x, y), e),
          gizmo: () => {
            this.placeGizmo()
            const handle = this.pickGizmo(x, y)
            return !!handle && this.startGizmoDrag(handle.id, handle.point, x, y)
          },
          pick: () => {
            const id = this.pickEntity(x, y)?.id
            const doc = sceneStore.getState().doc
            if (!id) return null
            return (doc && findEntity(doc, id)) || { id, components: {} }
          },
        })
        kind = press.kind
        hitId = press.hitId
      } else if (e.button === 1 || e.button === 2) {
        kind = 'pan'
        if (e.button === 1) e.preventDefault()
      }
    } else if (e.button === 0) {
      // Alt+drag on the move arrows copies the selection and moves the copies (Alt elsewhere orbits).
      if (e.altKey && !this.modifierCtrl && !e.shiftKey && this.startCopyDrag(x, y)) kind = 'gizmo'
      else if (e.altKey) kind = this.modifierCtrl ? 'zoom' : e.shiftKey ? 'pan' : 'orbit'
      else if (this.surfacePaint.begin(this.picker.ray(x, y), e)) kind = 'surface'
      else if (this.world.brushDown(this.picker.ray(x, y), e)) kind = 'world'
      else if (this.terrainBrush.begin(this.picker.ray(x, y), e)) kind = 'terrain'
      else {
        this.placeGizmo()
        const handle = this.pickGizmo(x, y)
        if (handle && this.startGizmoDrag(handle.id, handle.point, x, y)) kind = this.flatMove ? 'flatmove' : 'gizmo'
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
      at: performance.now(),
      flying: false,
      hitId,
      additive: e.shiftKey || e.ctrlKey || e.metaKey,
    }
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic or already-released pointers cannot be captured; dragging still works inside the canvas.
    }
    this.setHoveredHandle(kind === 'gizmo' ? this.hoveredHandle : null)
    if (kind !== 'gizmo' && kind !== 'pending' && kind !== 'pending-body') this.setHovered(null)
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
        if (!this.flat) this.terrainBrush.hover(this.picker.ray(x, y), e.shiftKey)
        else this.tilePainter.hover(this.picker.ray(x, y), e.shiftKey)
        this.world.brushHover(this.picker.ray(x, y), e.shiftKey)
        if (!this.flat && this.surfacePaint.active) this.surfacePaint.hover(this.picker.ray(x, y))
      }
      return
    }
    if (drag.kind === 'joint') {
      if (this.jointDrag?.moved || Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) this.updateJointDragNow()
      return
    }
    if (drag.kind === 'path') {
      // Moves once past the click slop: a click only picks the point.
      if (this.pathDrag?.moved || Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) this.updatePathDragNow()
      return
    }
    if (drag.kind === 'terrain') {
      this.terrainBrush.move(this.picker.ray(x, y), e)
      return
    }
    if (drag.kind === 'tiles') {
      this.tilePainter.move(this.picker.ray(x, y))
      return
    }
    if (drag.kind === 'surface') {
      this.surfacePaint.move(this.picker.ray(x, y))
      return
    }
    if (drag.kind === 'world') {
      this.world.brushMove(this.picker.ray(x, y))
      return
    }
    const dx = x - drag.lastX
    const dy = y - drag.lastY
    drag.lastX = x
    drag.lastY = y
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) {
      drag.moved = true
      if (drag.kind === 'pending') drag.kind = 'marquee'
      else if (drag.kind === 'pending-body') this.beginBodyDrag(drag)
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
        this.autoFit = false
        this.controller.pan(dx, dy, this.backend.height)
        break
      case 'zoom':
        this.controller.zoom(Math.exp((dy - dx) * 0.006), null)
        break
      case 'marquee':
        this.overlay.showMarquee(drag.startX, drag.startY, x, y)
        return
      case 'gizmo':
      case 'flatmove':
        this.modifierCtrl = e.ctrlKey || e.metaKey
        this.modifierShift = e.shiftKey
        if (this.flatMove) this.updateFlatMove()
        else this.updateGizmoDrag()
        return
      case 'pending':
      case 'pending-body':
        return
    }
    this.requestRender()
  }

  /** Flat view: the press on an object turned into a drag: select it if needed, then move the selection. */
  private beginBodyDrag(drag: PointerDrag): void {
    const id = drag.hitId
    const store = sceneStore.getState()
    if (!id || !store.doc) {
      drag.kind = 'marquee'
      return
    }
    if (!store.selection.includes(id)) store.select(id, drag.additive ? 'add' : 'replace')
    if (this.startFlatMove(null, drag.startX, drag.startY)) {
      drag.kind = 'flatmove'
      this.setHovered(null)
      this.updateFlatMove()
    } else drag.kind = 'marquee'
  }

  private onPointerUp = (e: PointerEvent) => {
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId || e.button !== drag.button) return
    const [x, y] = this.localPoint(e)
    const additive = e.shiftKey || e.ctrlKey || e.metaKey
    switch (drag.kind) {
      case 'pending':
      case 'pending-body':
        this.clickSelect(x, y, additive)
        break
      case 'marquee':
        this.marqueeSelect(drag.startX, drag.startY, x, y, additive)
        break
      case 'terrain':
        this.terrainBrush.end(false)
        break
      case 'tiles':
        this.tilePainter.end(false)
        break
      case 'world':
        this.world.brushUp()
        break
      case 'surface':
        this.surfacePaint.end()
        break
      case 'path':
        this.finishPathDrag(false)
        break
      case 'joint':
        this.finishJointDrag(false)
        break
      case 'gizmo':
      case 'flatmove': {
        // The handles sit on the middle of the thing: a quick click there goes to the part inside, as anywhere else on it.
        const click = drag.kind === 'gizmo' && !drag.moved && performance.now() - drag.at < HANDLE_CLICK_MS
        if (this.flatMove) this.finishFlatMove(click)
        else this.finishGizmoDrag(click)
        const under = click ? this.pickEntity(x, y) : null
        const { doc, selection, select } = sceneStore.getState()
        const part = under && doc ? partUnderHandles(doc, selection, under.id) : null
        if (part) select(part, 'replace')
        break
      }
    }
    // A right click without dragging opens the object menu (3D too: dragging orbits or flies).
    const menu = drag.button === 2 && !drag.moved && !drag.flying
    this.endPointerDrag()
    if (menu) this.openContextMenu(e, x, y)
  }

  private onPointerCancel = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return
    if (this.drag.kind === 'terrain') this.terrainBrush.end(false)
    if (this.drag.kind === 'tiles') this.tilePainter.end(false)
    if (this.drag.kind === 'world') this.world.brushUp()
    if (this.drag.kind === 'surface') this.surfacePaint.end()
    if (this.drag.kind === 'path') this.finishPathDrag(false)
    if (this.drag.kind === 'joint') this.finishJointDrag(false)
    if (this.flatMove) this.finishFlatMove(false)
    else if (this.drag.kind === 'gizmo') this.finishGizmoDrag(false)
    this.endPointerDrag()
  }

  private onLostCapture = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.pointerId) return
    if (this.drag.kind === 'terrain') this.terrainBrush.end(false)
    if (this.drag.kind === 'tiles') this.tilePainter.end(false)
    if (this.drag.kind === 'world') this.world.brushUp()
    if (this.drag.kind === 'path') this.finishPathDrag(false)
    if (this.drag.kind === 'joint') this.finishJointDrag(false)
    if (this.flatMove) this.finishFlatMove(false)
    else if (this.drag.kind === 'gizmo') this.finishGizmoDrag(false)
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
      this.terrainBrush.hideCursor()
      this.tilePainter.hideCursor()
      this.world.hideBrushCursor()
      this.surfacePaint.hideCursor()
      this.setHovered(null)
      this.setHoveredHandle(null)
    }
  }

  /** Native context menus never open; the 2D view opens its own on a right click without drag. */
  private onContextMenu = (e: MouseEvent) => {
    if (this.openingMenu) return
    e.preventDefault()
    e.stopPropagation()
  }

  /** Right click in the flat view: select what is under the cursor, then let the React context menu open. */
  private openContextMenu(e: PointerEvent, x: number, y: number): void {
    const store = sceneStore.getState()
    if (!store.doc) return
    const hit = this.pickEntity(x, y)
    if (hit && !store.selection.includes(hit.id)) store.select(hit.id, 'replace')
    this.openingMenu = true
    try {
      this.backend.canvas.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 2 }),
      )
    } finally {
      this.openingMenu = false
    }
  }

  private updateCursor(): void {
    const drag = this.drag
    if (!drag && (this.paths.hovering || this.joints.hovering)) return this.setCursor('grab')
    if (!drag) return this.setCursor(this.spaceDown && this.flat ? 'grab' : this.terrainBrush.active || this.tilePainter.active || this.world.brushActive || this.surfacePaint.active ? 'crosshair' : 'default')
    switch (drag.kind) {
      case 'orbit':
        return this.setCursor(drag.moved ? 'grabbing' : 'grab')
      case 'rmb':
        return this.setCursor(drag.flying ? 'crosshair' : drag.moved ? 'grabbing' : 'default')
      case 'pan':
        return this.setCursor(this.flat ? 'grabbing' : 'move')
      case 'zoom':
        return this.setCursor('ns-resize')
      case 'marquee':
        return this.setCursor('crosshair')
      case 'gizmo':
      case 'path':
      case 'joint':
        return this.setCursor('grabbing')
      case 'terrain':
      case 'tiles':
      case 'world':
      case 'surface':
        return this.setCursor('crosshair')
      case 'flatmove':
        return this.setCursor('move')
      default:
        return this.setCursor('default')
    }
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    if (this.gizmoDrag || this.flatMove) return
    this.autoFit = false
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
    // A part of a copy selects the whole copy first; clicking again goes into it (world/viewport-tools.ts).
    if (hit) store.select(this.world.selectTarget(hit.id), additive ? 'toggle' : 'replace')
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
    const ordered = [...new Set((doc ? doc.entities.filter((e) => ids.has(e.id)).map((e) => e.id) : [...ids]).map((id) => this.world.selectTarget(id, true)))]
    if (ordered.length) store.select(ordered, additive ? 'add' : 'replace')
    else if (!additive) store.clearSelection()
  }

  // --- keyboard -------------------------------------------------------------

  private keyboardTargetsViewport(e: KeyboardEvent): boolean {
    const target = e.target
    if (target === this.backend.canvas) return true
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return false
    return this.pointerInside && (target === document.body || target === document.documentElement)
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if ((this.gizmoDrag || this.flatMove) && !this.modifierCtrl) {
        this.modifierCtrl = true
        if (this.flatMove) this.updateFlatMove()
        else this.updateGizmoDrag()
      }
      return
    }
    if (e.key === 'Shift' && this.flatMove && !this.modifierShift) {
      this.modifierShift = true
      this.updateFlatMove()
    }
    if (e.key === 'Escape') {
      if (this.flatMove) {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.finishFlatMove(true)
        return
      }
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
      if (this.jointDrag) {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.finishJointDrag(true)
        this.endPointerDrag()
        return
      }
      if (this.pathDrag) {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.finishPathDrag(true)
        this.endPointerDrag()
        return
      }
      // Esc lets go of a picked path point first (a second Esc clears the selection).
      if (pickedPathPoint() && e.target === this.backend.canvas) {
        e.preventDefault()
        e.stopImmediatePropagation()
        pathPointStore.getState().pick(null)
        return
      }
    }
    // Delete with a picked path point removes that point, not the whole path.
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey && !this.drag && e.target === this.backend.canvas) {
      const picked = pickedPathPoint()
      if (picked) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!removePathPointByHand(picked.id, picked.index)) toast.info('A path keeps at least two points')
        return
      }
    }
    if (this.flat) {
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && this.keyboardTargetsViewport(e)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!this.spaceDown) {
          this.spaceDown = true
          this.updateCursor()
        }
        return
      }
      const nudge = NUDGE_KEYS[e.key]
      if (nudge && !e.ctrlKey && !e.metaKey && !e.altKey && !this.drag && e.target === this.backend.canvas) {
        if (sceneStore.getState().selection.length === 0) return
        e.preventDefault()
        e.stopImmediatePropagation()
        const step = e.shiftKey ? this.gridCell() : this.pixelSize()
        this.nudgeBy(nudge[0] * step, nudge[1] * step, e.key)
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
      if ((this.gizmoDrag || this.flatMove) && this.modifierCtrl) {
        this.modifierCtrl = false
        if (this.flatMove) this.updateFlatMove()
        else this.updateGizmoDrag()
      }
      return
    }
    if (e.key === 'Shift' && this.flatMove && this.modifierShift) {
      this.modifierShift = false
      this.updateFlatMove()
    }
    if (e.code === 'Space' && this.spaceDown) {
      this.spaceDown = false
      e.preventDefault()
      this.updateCursor()
    }
    if (this.nudge && NUDGE_KEYS[e.key]) {
      this.nudge.keys.delete(e.key)
      if (this.nudge.keys.size === 0) this.endNudge()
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
    this.modifierShift = false
    this.spaceDown = false
    if (this.gizmoDrag) this.finishGizmoDrag(false)
    if (this.flatMove) this.finishFlatMove(false)
    if (this.pathDrag) this.finishPathDrag(false)
    this.endNudge()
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

  // --- drag and drop from the Assets panel ----------------------------------------

  private onDragOver = (e: DragEvent) => {
    if (isFileManagerDrag(e.dataTransfer) && sceneStore.getState().doc) {
      // Files from the file manager: imported and placed on drop (no preview: they are not in the project yet).
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      return
    }
    if (!hasAssetDrag(e.dataTransfer) || !sceneStore.getState().doc) return
    const payload = withConvertedModel(peekAssetDrag())
    if (payload && isConvertibleModelPath(payload.path)) {
      // Not converted yet: accepted, placed once it is (onDrop).
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      return
    }
    if (payload && isObjectPath(payload.path)) {
      // A reusable object (or a starter kit piece): shown standing where it would land.
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      const [x, y] = this.localPoint(e)
      this.world.dragOver(payload.path, x, y)
      return
    }
    if (payload && isModelPath(payload.path)) {
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      const [x, y] = this.localPoint(e)
      this.pointerX = x
      this.pointerY = y
      this.pointerInside = true
      this.updateModelDrop(payload.path, x, y, e.altKey)
      return
    }
    if (payload && isSoundDropPath(payload.path)) {
      // A sound: onto an object it plays from that object (highlighted); on the ground, a sound object there.
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      const [x, y] = this.localPoint(e)
      this.setHovered(soundDropTarget(this.pickEntity(x, y)?.id ?? null))
      this.requestRender()
      return
    }
    if (payload && isMaterialPath(payload.path)) {
      const [x, y] = this.localPoint(e)
      const target = this.flat ? null : this.meshUnder(x, y)
      this.setHovered(target)
      this.requestRender()
      if (!target) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      return
    }
    // Not an image, sprite sheet or model: not droppable here, quietly.
    if (payload && !isSpriteAssetPath(payload.path)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    const [x, y] = this.localPoint(e)
    this.pointerX = x
    this.pointerY = y
    this.pointerInside = true
    this.updateDropPreview(payload?.path ?? null, x, y, e.altKey)
  }

  private onDragLeave = (e: DragEvent) => {
    const next = e.relatedTarget
    if (next instanceof Node && this.container.contains(next)) return
    this.clearDropPreview()
    this.clearModelDrop()
    this.world.clearPreview()
  }

  private onDrop = (e: DragEvent) => {
    if (isFileManagerDrag(e.dataTransfer) && !hasAssetDrag(e.dataTransfer)) {
      e.preventDefault()
      if (!sceneStore.getState().doc) return
      const [x, y] = this.localPoint(e)
      const paths = droppedPaths(e.dataTransfer)
      void importPaths(paths, DEFAULT_IMPORT_FOLDER, { offerNextStep: false }).then((imported) => {
        const placeable = imported.filter((p) => isSpriteAssetPath(p) || isModelPath(p) || isConvertibleModelPath(p))
        if (placeable.length && !this.disposed) void this.placeAssets(placeable, { x, y })
      })
      return
    }
    if (!hasAssetDrag(e.dataTransfer)) return
    e.preventDefault()
    const payload = getAssetDrag(e.dataTransfer) ?? peekAssetDrag()
    clearAssetDrag()
    const [x, y] = this.localPoint(e)
    const path = withConvertedModel(payload)?.path ?? null
    if (path && isConvertibleModelPath(path)) {
      // Not converted yet: placed once it is (or the user hears why not).
      void this.placeAssets([path], { x, y })
      return
    }
    if (path && isObjectPath(path)) {
      this.world.clearPreview()
      void placeObject(path, { x, y })
      this.backend.canvas.focus({ preventScroll: true })
      return
    }
    if (path && e.shiftKey && !this.flat && isTextureImagePath(path)) {
      // Shift-drop an image on a surface: a decal there, lying on it.
      this.clearDropPreview()
      addDecal({ image: path, at: { x, y } })
      this.backend.canvas.focus({ preventScroll: true })
      return
    }
    if (path && isModelPath(path)) {
      this.dropModel(path, x, y, e.altKey)
      return
    }
    if (path && isSoundDropPath(path)) {
      const hit = this.pickEntity(x, y)
      const target = soundDropTarget(hit?.id ?? null)
      this.setHovered(null)
      if (target) {
        attachSound([target], path)
        sceneStore.getState().select(target, 'replace')
      } else {
        let at: [number, number, number]
        if (this.flat) {
          const p = this.flatPoint(x, y)
          at = [p.x, p.y, 0]
        } else if (hit?.point) at = [hit.point.x, hit.point.y + 0.5, hit.point.z]
        else if (_ray.copy(this.picker.ray(x, y)).intersectPlane(_ground, _v)) at = [_v.x, _v.y + 0.5, _v.z]
        else at = sceneStore.getState().doc ? this.groundAtViewCenter() : [0, 0, 0]
        addSoundObject(path, at)
      }
      this.backend.canvas.focus({ preventScroll: true })
      return
    }
    if (path && isMaterialPath(path)) {
      const id = this.flat ? null : this.meshUnder(x, y)
      const store = sceneStore.getState()
      const target = id && store.doc ? findEntity(store.doc, id) : undefined
      // Shared with drops on the paused game (world/drop-actions.ts).
      if (target?.components.mesh) paintWithMaterial(target, path)
      this.setHovered(null)
      this.clearDropPreview()
      return
    }
    if (!path || !isSpriteAssetPath(path)) {
      this.clearDropPreview()
      return
    }
    this.updateDropPreview(path, x, y, e.altKey)
    const preview = this.dropPreview
    const store = sceneStore.getState()
    if (preview?.replaceId) {
      const target = store.doc && findEntity(store.doc, preview.replaceId)
      if (target && !target.components.sprite && target.components.mesh) paintWithMaterial(target, path)
      else if (target?.components.sprite) replaceImageOf(target, path)
    } else if (preview) {
      // Placed as "Add to the world" and the paused game place it: its sprite sheet or the scene's pixel scale, its layer, collision.
      void this.placeAssets([path], { x, y })
    }
    this.clearDropPreview()
    this.backend.canvas.focus({ preventScroll: true })
  }

  /** Entity with a mesh under a viewport point, if any. */
  private meshUnder(x: number, y: number): string | null {
    const hit = this.pickEntity(x, y)
    const doc = sceneStore.getState().doc
    const entity = hit && doc ? findEntity(doc, hit.id) : undefined
    return entity?.components.mesh ? entity.id : null
  }

  /**
   * Small pictures of the scene from the current view with each mood applied
   * (scene settings' mood row). `ids` are mood ids or "none" (the plain look).
   * JPEG data URLs; null where it could not be drawn (2D, no view yet).
   */
  async renderMoodPreviews(ids: string[], width: number, height: number): Promise<(string | null)[]> {
    const doc = this.sync.doc
    if (this.disposed || this.backend.contextLost || this.flat || !doc || doc.mode === '2d') return ids.map(() => null)
    const renderer = this.backend.renderer
    // A fixed, pleasant framing (not the current view): the scene from a 3/4 angle with the sky behind it,
    // so every mood reads in a small picture whatever the editor camera looks at.
    const camera = new PerspectiveCamera(42, width / height, 0.1, 4000)
    const target = new Vector3(0, 0.4, 0)
    let distance = 10
    if (this.sync.contentBounds(_box, { ignoreFlat: true })) {
      _box.getBoundingSphere(_sphere)
      target.copy(_sphere.center)
      distance = Math.max(4, (_sphere.radius / Math.sin((21 * Math.PI) / 180)) * 1.05)
    }
    const yaw = this.defaultYaw()
    const pitch = -0.2
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance).add(target)
    camera.lookAt(target)
    camera.layers.set(LAYER_SCENE)
    camera.updateMatrixWorld()
    const linear = new WebGLRenderTarget(width, height, { samples: 4 })
    const srgb = new WebGLRenderTarget(width, height, { samples: 4 })
    srgb.texture.colorSpace = SRGBColorSpace
    const sun = findSunLight(this.sync.root, doc.environment.sky?.sun)
    const holder = sun?.parent ?? null
    const saved = sun && holder ? { quaternion: holder.quaternion.clone(), color: sun.color.clone(), intensity: sun.intensity } : null
    const pixels = new Uint8Array(width * height * 4)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    const image = ctx.createImageData(width, height)
    const out: (string | null)[] = []
    try {
      for (const id of ids) {
        const mood = findMood(id)
        const env = mood ? moodEnvironment(mood, doc.environment) : clearMood(doc).environment
        const applyMood = () => {
          if (holder && sun && saved) {
            if (mood) {
              const r = sunRotationForTime(env.sky!.timeOfDay, env.sky!.heading)
              holder.rotation.set(MathUtils.degToRad(r[0]), MathUtils.degToRad(r[1]), MathUtils.degToRad(r[2]), 'XYZ')
              sun.color.set(mood.sunColor)
              sun.intensity = mood.sunIntensity
            } else {
              holder.quaternion.copy(saved.quaternion)
              sun.color.copy(saved.color)
              sun.intensity = saved.intensity
            }
            holder.updateMatrixWorld(true)
          }
          this.look.setEnvironment(env, '3d')
        }
        // Each mood draws with shaders of its own (fog, sky light, output): compile them in the background
        // first, with the editor's own look back in place while waiting (runtime/render/warmup.ts).
        while (this.compiling) await this.compiling
        applyMood()
        // Alike objects are drawn instanced, as in the view (the same programs, far fewer draws).
        this.scan.update(this.sync.root)
        const gate = ProgramGate.of(renderer)
        this.askForPrograms(gate, camera, () => this.look.drawPreview(camera, _previewClear.set(env.background), linear, srgb))
        const compiled = gate.whenReady(120_000, () => this.disposed || this.backend.contextLost)
        if (holder && sun && saved) {
          holder.quaternion.copy(saved.quaternion)
          holder.updateMatrixWorld(true)
          sun.color.copy(saved.color)
          sun.intensity = saved.intensity
        }
        const own = this.sync.doc ?? doc
        this.look.setEnvironment(own.environment, own.mode)
        await compiled
        // The scene may have changed meanwhile: its own look stays.
        if (this.disposed || this.backend.contextLost || this.sync.doc !== doc) break
        applyMood()
        renderer.shadowMap.needsUpdate = true
        this.scan.update(this.sync.root)
        this.look.beginFrame(camera, sun, this.sync.casterRadius)
        this.crowd.begin(camera, this.scan)
        let target: WebGLRenderTarget
        try {
          target = this.look.drawPreview(camera, _previewClear.set(env.background), linear, srgb)
        } finally {
          this.crowd.end()
          this.look.endFrame()
        }
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
        // Rows come bottom-up.
        for (let row = 0; row < height; row++) image.data.set(pixels.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4)
        ctx.putImageData(image, 0, 0)
        out.push(canvas.toDataURL('image/jpeg', 0.85))
      }
    } finally {
      if (holder && sun && saved) {
        holder.quaternion.copy(saved.quaternion)
        holder.updateMatrixWorld(true)
        sun.color.copy(saved.color)
        sun.intensity = saved.intensity
      }
      linear.dispose()
      srgb.dispose()
      renderer.setRenderTarget(null)
      const current = this.sync.doc ?? doc
      this.look.setEnvironment(current.environment, current.mode)
      this.shadowsDirty = true
      this.requestRender()
    }
    while (out.length < ids.length) out.push(null)
    return out
  }

  /** 2D grid cell in world units (the paused game's flat handles snap to it too). */
  gridCell2d(): number {
    return this.gridCell()
  }

  async placeAssets(paths: string[], at?: PlaceAt): Promise<string[]> {
    // FBX / OBJ / Collada: their converted .glb (lib/model-conversions.ts).
    if (paths.some(isConvertibleModelPath)) paths = await modelPathsForPlacing(paths)
    const placedObjects: string[] = []
    for (const path of paths.filter(isObjectPath)) {
      const id = await placeObject(path, at && 'world' in at ? { world: at.world } : at)
      if (id) placedObjects.push(id)
    }
    if (placedObjects.length && paths.every(isObjectPath)) return placedObjects
    const models = paths.filter(isModelPath)
    const placedModels = models.length ? await this.placeModels(models, at) : []
    const placing = paths.filter(isSpriteAssetPath)
    if (!placing.length || !sceneStore.getState().doc) return placedModels
    // An image with a sprite sheet beside it is placed as the sheet; in a scene with a pixel scale, as a pixel sheet at it (world/placed-art.ts).
    const sprites = await Promise.all(placing.map((path) => spriteForPlacing(path, sceneStore.getState().doc)))
    // Load each image first, so it lands like a drop from Assets (resting on the surface, edges on the grid).
    const views = sprites.map((path) => {
      const view = new SpriteView(this.sync.spriteAssets, { onChange: () => this.requestRender() })
      view.apply(previewComponent(path))
      return { path, view }
    })
    const started = performance.now()
    while (views.some(({ view }) => view.state === 'loading') && performance.now() - started < 3000 && !this.disposed) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    if (this.disposed) {
      for (const { view } of views) view.dispose()
      return []
    }
    const entities: Entity[] = []
    const art = new Map<string, Omit<PlacedSprite, 'layer'>>()
    // Several: side by side to the right of the first, a quarter unit apart (edge to edge).
    let rightEdge: number | null = null
    for (const { path, view } of views) {
      const position = this.placePosition(at, view)
      const width = view.sheet ? view.layout.width : 1
      const center = view.sheet ? view.layout.centerX : 0
      if (rightEdge !== null) position[0] = rightEdge + 0.25 + width / 2 - center
      rightEdge = position[0] + center + width / 2
      const entity = createEntity('empty', {
        name: spriteNameFromPath(path),
        transform: { position: position.map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number], rotation: [0, 0, 0], scale: [1, 1, 1] },
        components: { sprite: SpriteComponentSchema.parse({ image: path }) },
      })
      entities.push(entity)
      const sheet = view.sheet?.sheet
      art.set(entity.id, { name: entity.name, width: view.sheet ? view.layout.width : 0, height: view.sheet ? view.layout.height : 0, animated: !!sheet && Object.keys(sheet.animations).length > 0 })
      view.dispose()
    }
    // How much of each image is drawn: solid-looking art is what you stand on. And what the person chose for these files before.
    await Promise.all([
      loadArtChoices(),
      ...entities.map(async (e) => {
        const info = art.get(e.id)
        if (info) info.coverage = await spriteCoverage((e.components.sprite as SpriteComponent).image)
      }),
    ])
    const store = sceneStore.getState()
    if (!store.doc) return []
    const guesses = new Map<string, ArtGuess>()
    store.commit(entities.length === 1 ? `Add ${entities[0]!.name}` : `Add ${entities.length} sprites`, (doc) => {
      const placed = intoActiveLayer(
        entities.reduce((next, entity) => addEntity(next, entity), doc),
        entities.map((e) => e.id),
      )
      // Solid-looking art in a platformer scene stands to be stood on, like Shapes from the Add menu; the guess is shown with a way to change it.
      const enabled = placingStore.getState().solidDrops
      return withPlacedColliders(placed, (e, layer) => {
        const info = art.get(e.id)
        if (!info) return null
        const guess = guessSpriteSolid(placed, { ...info, layer, remembered: rememberedSolid((e.components.sprite as SpriteComponent).image) }, { enabled })
        guesses.set(e.id, guess)
        return guess.solid ? solidSpriteCollider() : null
      })
    })
    noteArtGuess(entities.filter((e) => guesses.has(e.id)).map((e) => ({ id: e.id, name: e.name, file: (e.components.sprite as SpriteComponent).image, kind: 'sprite' as const, guess: guesses.get(e.id)! })))
    store.select([...placedModels, ...entities.map((e) => e.id)], 'replace')
    this.requestRender()
    return [...placedModels, ...entities.map((e) => e.id)]
  }

  // --- models dropped into the world --------------------------------------------------

  /** Places models like a drop at (x, y): loaded first, standing on the surface, side by side, solid (world/placed-art.ts). One undo step. */
  private async placeModels(paths: string[], at?: PlaceAt): Promise<string[]> {
    if (!sceneStore.getState().doc) return []
    const views = paths.map((path) => {
      const view = new ModelView(this.sync.modelAssets)
      view.apply(ModelComponentSchema.parse({ file: path }))
      return { path, view }
    })
    const started = performance.now()
    while (views.some(({ view }) => view.state === 'loading') && performance.now() - started < 5000 && !this.disposed) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    const entities: Entity[] = []
    const shapes = new Map<string, PlacedModel>()
    let rightEdge: number | null = null
    for (const { path, view } of views) {
      if (this.disposed) break
      const position = this.modelPlacePosition(at, view)
      const box = view.localBounds(_box)
      if (rightEdge !== null) position[0] = rightEdge + 0.25 - box.min.x
      rightEdge = position[0] + box.max.x
      const entity = createEntity('empty', {
        name: modelNameFromPath(path),
        transform: { position: position.map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number], rotation: [0, 0, 0], scale: [1, 1, 1] },
        components: { model: ModelComponentSchema.parse({ file: path }) },
      })
      entities.push(entity)
      shapes.set(entity.id, placedModelOf(entity.name, view))
    }
    for (const { view } of views) view.dispose()
    await loadArtChoices()
    const store = sceneStore.getState()
    if (!store.doc || !entities.length) return []
    const guesses = new Map<string, ArtGuess>()
    store.commit(entities.length === 1 ? `Add ${entities[0]!.name}` : `Add ${entities.length} models`, (doc) => {
      const placed = intoActiveLayer(
        entities.reduce((next, entity) => addEntity(next, entity), doc),
        entities.map((e) => e.id),
      )
      // Solid, like Shapes from the Add menu (world/placed-art.ts); the guess is shown with a way to change it.
      return withPlacedColliders(placed, (e) => {
        const shape = shapes.get(e.id)
        if (!shape) return null
        const guess = guessModelSolid(placed, { ...shape, remembered: rememberedSolid(modelFileOf(e)) }, { enabled: placingStore.getState().solidDrops })
        guesses.set(e.id, guess)
        return guess.solid ? solidModelCollider(placed, shape.skinned) : null
      })
    })
    noteArtGuess(entities.filter((e) => guesses.has(e.id)).map((e) => ({ id: e.id, name: e.name, file: modelFileOf(e), kind: 'model' as const, skinned: shapes.get(e.id)!.skinned, guess: guesses.get(e.id)! })))
    store.select(entities.map((e) => e.id), 'replace')
    this.requestRender()
    return entities.map((e) => e.id)
  }

  /** Where a placed model stands: at a view point like a drop (default the middle), or on a world point (the paused game's drops). */
  private modelPlacePosition(at: PlaceAt | undefined, view: ModelView): [number, number, number] {
    if (!at || !('world' in at)) return this.modelDropPosition(at?.x ?? this.backend.width / 2, at?.y ?? this.backend.height / 2, view)
    const bottom = view.model ? view.localBounds(_box2).min.y : 0
    const [wx, wy, wz] = at.world
    if (this.flat) {
      const snap = this.snap2dActive() && editorStore.getState().snap2dGrid ? this.gridCell() : 0
      const p = flatDropPosition(wx, wy, null, snap)
      return [p[0], p[1] - bottom, 0]
    }
    return [wx, wy - bottom, wz]
  }

  /** Where a placed sprite goes: at a view point like a drop (default the middle), or on a world point (the paused game's drops). */
  private placePosition(at: PlaceAt | undefined, view: SpriteView): [number, number, number] {
    if (!at || !('world' in at)) return this.dropPosition(at?.x ?? this.backend.width / 2, at?.y ?? this.backend.height / 2, view)
    const layout: DropLayout | null = view.sheet ? view.layout : null
    const [wx, wy, wz] = at.world
    if (this.flat) {
      const snap = this.snap2dActive() && editorStore.getState().snap2dGrid ? this.gridCell() : 0
      return flatDropPosition(wx, wy, layout, snap)
    }
    return surfaceDropPosition({ x: wx, y: wy, z: wz }, layout)
  }

  /** Where a model dropped at (x, y) stands: its lowest point on the surface (3D) or at the point (2D). */
  private modelDropPosition(x: number, y: number, view: ModelView): [number, number, number] {
    const bottom = view.model ? view.localBounds(_box2).min.y : 0
    if (this.flat) {
      const point = this.flatPoint(x, y)
      const snap = this.snap2dActive() && editorStore.getState().snap2dGrid ? this.gridCell() : 0
      const p = flatDropPosition(point.x, point.y, null, snap)
      return [p[0], p[1] - bottom, 0]
    }
    const hit = this.pickEntity(x, y)
    if (hit?.point) return [hit.point.x, hit.point.y - bottom, hit.point.z]
    const ray = _ray.copy(this.picker.ray(x, y))
    if (ray.intersectPlane(_ground, _v)) return [_v.x, _v.y - bottom, _v.z]
    const point = this.controller.focalPointAt(this.ndc(x, y).x, this.ndc(x, y).y, _v)
    return [point.x, point.y - bottom, point.z]
  }

  /** The live preview of a model drop: the model where it would stand, or (Alt) the model whose file it replaces. */
  private updateModelDrop(path: string, x: number, y: number, replace: boolean): void {
    let drop = this.modelDrop
    if (!drop || drop.path !== path) {
      this.clearModelDrop()
      // The person's earlier choices for dropped art (solid or scenery) are known by the time it lands.
      void loadArtChoices()
      const view = new ModelView(this.sync.modelAssets, {
        onChange: () => {
          if (this.modelDrop?.view === view) this.updateModelDrop(path, this.pointerX, this.pointerY, this.modelDrop.replaceId !== null)
        },
      })
      view.apply(ModelComponentSchema.parse({ file: path }))
      const holder = new Group()
      holder.add(view.object)
      this.previewGroup.add(holder)
      drop = { view, holder, path, replaceId: null }
      this.modelDrop = drop
    }
    const hit = replace ? this.pickEntity(x, y) : null
    const doc = sceneStore.getState().doc
    const target = hit && doc ? findEntity(doc, hit.id) : undefined
    drop.replaceId = target?.components.model ? target.id : null
    drop.holder.visible = drop.replaceId === null
    this.setHovered(drop.replaceId)
    if (drop.holder.visible) {
      drop.holder.position.set(...this.modelDropPosition(x, y, drop.view))
      drop.holder.updateMatrixWorld(true)
    }
    this.requestRender()
  }

  private dropModel(path: string, x: number, y: number, replace: boolean): void {
    this.updateModelDrop(path, x, y, replace)
    const drop = this.modelDrop
    const store = sceneStore.getState()
    if (drop?.replaceId) {
      const target = store.doc && findEntity(store.doc, drop.replaceId)
      if (target?.components.model) replaceModelOf(target, path)
    } else if (drop) {
      const p = drop.holder.position
      const entity = createEntity('empty', {
        name: modelNameFromPath(path),
        transform: { position: [p.x, p.y, p.z].map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number], rotation: [0, 0, 0], scale: [1, 1, 1] },
        components: { model: ModelComponentSchema.parse({ file: path }) },
      })
      const shape = placedModelOf(entity.name, drop.view)
      // Solid, like Shapes from the Add menu (world/placed-art.ts); the guess is shown with a way to change it.
      const guess = guessModelSolid(store.doc ?? { mode: '3d', gravity: [0, -9.81, 0] }, { ...shape, remembered: rememberedSolid(path) }, { enabled: placingStore.getState().solidDrops })
      store.commit(`Add ${entity.name}`, (doc) => withPlacedColliders(addEntity(doc, entity), (e) => (e.id === entity.id && guess.solid ? solidModelCollider(doc, shape.skinned) : null)))
      noteArtGuess([{ id: entity.id, name: entity.name, file: path, kind: 'model', skinned: shape.skinned, guess }])
      store.select(entity.id, 'replace')
    }
    this.clearModelDrop()
    this.backend.canvas.focus({ preventScroll: true })
  }

  private clearModelDrop(): void {
    const drop = this.modelDrop
    if (!drop) return
    this.modelDrop = null
    drop.view.dispose()
    drop.holder.removeFromParent()
    if (drop.replaceId) this.setHovered(null)
    this.requestRender()
  }

  /** The live preview of a drop: a translucent sprite under the cursor, or the sprite whose image Alt replaces. */
  private updateDropPreview(path: string | null, x: number, y: number, replace: boolean): void {
    let preview = this.dropPreview
    if (!preview || preview.path !== path) {
      this.clearDropPreview()
      const view = new SpriteView(this.sync.spriteAssets, { onChange: () => this.requestRender() })
      const holder = new Group()
      holder.add(view.object)
      this.previewGroup.add(holder)
      preview = { view, path, replaceId: null }
      this.dropPreview = preview
      // Shown as it will be placed: its sprite sheet, or (a plain image in a scene with a pixel scale) at that scale.
      view.apply(previewComponent(path ? previewSpritePath(path) : ''))
    }
    this.scalePreviewToPixels(preview)
    const holder = preview.view.object.parent!
    // Alt over a sprite: replace its image (highlighted) instead of adding one.
    const hit = replace ? this.pickEntity(x, y) : null
    const target = hit && sceneStore.getState().doc ? findEntity(sceneStore.getState().doc!, hit.id) : undefined
    // In 3D, Alt over a mesh uses the image as its material.
    preview.replaceId = target && (target.components.sprite || (!this.flat && target.components.mesh)) ? target.id : null
    holder.visible = preview.replaceId === null
    this.setHovered(preview.replaceId)
    if (holder.visible) {
      const position = this.dropPosition(x, y, preview.view, holder.scale.x)
      holder.position.set(position[0], position[1], position[2])
      holder.updateMatrixWorld(true)
    }
    this.requestRender()
  }

  /** A plain image previewed in a scene with a pixel scale shows at that scale (it is placed through a pixel sheet). */
  private scalePreviewToPixels(preview: DropPreview): void {
    const holder = preview.view.object.parent
    if (!holder) return
    const doc = sceneStore.getState().doc
    const ppu = scenePixelsPerUnit(doc)
    const data = preview.view.sheet
    const plain = !!preview.path && previewSpritePath(preview.path) === preview.path && isImagePath(preview.path) && !preview.path.startsWith('builtin:')
    const scale = plain && doc && ppu && data && fitsPixelScale(data.imageHeight, doc, ppu) ? DEFAULT_PIXELS_PER_UNIT / ppu : 1
    holder.scale.setScalar(scale)
  }

  private dropPosition(x: number, y: number, view: SpriteView, scale = 1): [number, number, number] {
    const base: DropLayout | null = view.sheet ? view.layout : null
    const layout: DropLayout | null = base && scale !== 1 ? { width: base.width * scale, height: base.height * scale, centerX: base.centerX * scale, centerY: base.centerY * scale } : base
    if (this.flat) {
      const point = this.flatPoint(x, y)
      const snap = this.snap2dActive() && editorStore.getState().snap2dGrid ? this.gridCell() : 0
      return flatDropPosition(point.x, point.y, layout, snap)
    }
    const hit = this.pickEntity(x, y)
    if (hit?.point) return surfaceDropPosition(hit.point, layout)
    const ray = _ray.copy(this.picker.ray(x, y))
    if (ray.intersectPlane(_ground, _v)) return surfaceDropPosition(_v, layout)
    const at = this.controller.focalPointAt(this.ndc(x, y).x, this.ndc(x, y).y, _v)
    return [at.x, at.y, at.z]
  }

  private clearDropPreview(): void {
    const preview = this.dropPreview
    if (!preview) return
    this.dropPreview = null
    const holder = preview.view.object.parent
    preview.view.dispose()
    holder?.removeFromParent()
    if (preview.replaceId) this.setHovered(null)
    this.requestRender()
  }

  // --- view commands --------------------------------------------------------

  private snapView(dir: AxisDirection): void {
    if (this.flat) return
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
    this.autoFit = false
    _box.makeEmpty()
    if (this.flat) {
      for (const id of ids) {
        const b = this.flatBounds(id)
        if (b) _box.union(_box2.set(_v.set(b.minX, b.minY, 0), _v2.set(b.maxX, b.maxY, 0)))
      }
      if (_box.isEmpty()) return
      this.frameFlatBox(_box, true)
      return
    }
    for (const id of ids) this.sync.expandByEntity(id, _box)
    if (_box.isEmpty()) return
    _box.getBoundingSphere(_sphere)
    this.controller.frame(_sphere, true)
    this.requestRender()
  }

  private frameFlatBox(box: Box3, animate: boolean): void {
    const width = box.max.x - box.min.x
    const height = box.max.y - box.min.y
    this.controller.frameFlat((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, Math.max(width, 0.5), Math.max(height, 0.5), animate)
    this.requestRender()
  }

  /** Everything visible: content plus icons. */
  private allBounds(box: Box3): Box3 {
    box.makeEmpty()
    this.sync.contentBounds(box)
    this.helpers.forEachIcon((_id, position) => box.expandByPoint(position))
    return box
  }

  /** Visible area of the scene's first enabled camera on the XY plane (what Play shows), if any. */
  private mainCameraArea(): { x: number; y: number; width: number; height: number } | null {
    for (const view of this.sync.views.values()) {
      const camera = view.entity.components.camera
      if (!camera || !this.sync.isEffectivelyVisible(view.id)) continue
      view.group.getWorldPosition(_v)
      const area = cameraViewArea(camera, _v.z, this.viewAspect())
      if (area) return { x: _v.x, y: _v.y, width: area.halfWidth * 2, height: area.halfHeight * 2 }
    }
    return null
  }

  private resetCamera(animate: boolean): void {
    if (this.flat) {
      // Frame what the player will see; without a camera, everything (again once images have loaded).
      const area = this.mainCameraArea()
      this.autoFit = false
      if (area) {
        this.controller.frameFlat(area.x, area.y, area.width, area.height, animate, 0.08)
        this.requestRender()
        return
      }
      this.allBounds(_box)
      this.autoFit = this.sync.spritesLoading()
      if (_box.isEmpty()) _box.setFromCenterAndSize(_v.set(0, 0, 0), _v2.set(10, 10, 0))
      this.frameFlatBox(_box, animate)
      return
    }
    const target = new Vector3()
    let radius = 2
    const content = this.sync.contentBounds(_box, { ignoreFlat: true })
    if (content) {
      _box.getBoundingSphere(_sphere)
      target.copy(_sphere.center)
      radius = _sphere.radius
    }
    if (!content) {
      // Nothing to frame yet: a calm eye-level view with the horizon in the upper third, sky above and the ground grid below.
      this.controller.setPose({ target: target.set(0, 0.4, 0), yaw: this.defaultYaw(), pitch: EMPTY_PITCH, distance: 10 }, animate)
      return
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
    this.allBounds(_box)
    if (this.flat) {
      if (_box.isEmpty()) _box.setFromCenterAndSize(_v.set(0, 0, 0), _v2.set(10, 10, 0))
      this.frameFlatBox(_box, true)
      return
    }
    if (_box.isEmpty()) _box.setFromCenterAndSize(_v.set(0, 0, 0), _v2.set(10, 10, 10))
    _box.getBoundingSphere(_sphere)
    this.controller.frame(_sphere, true)
    this.requestRender()
  }

  /** The surface under the middle of the view (effects and other things placed "at the view centre"). */
  groundAtViewCenter(): [number, number, number] {
    const target = this.controller.current.target
    if (this.flat) return [Math.round(target.x * 100) / 100, Math.round(target.y * 100) / 100, 0]
    // Else the point the view turns around.
    return this.groundAt(this.backend.width / 2, this.backend.height / 2) ?? [target.x, Math.max(0, target.y), target.z]
  }

  /** 3D: the surface under a point of the view, or the ground plane (y = 0) where the view looks down at it; null: neither. */
  private groundAt(x: number, y: number): [number, number, number] | null {
    const ray = this.picker.ray(x, y)
    const raycaster = new Raycaster(ray.origin, ray.direction, 0, 5000)
    const hit = raycaster.intersectObjects(this.sync.visibleMeshes(), false).find((h) => !h.object.userData.effectPart)
    if (hit) return [hit.point.x, hit.point.y, hit.point.z]
    if (ray.direction.y < -1e-3) {
      const t = -ray.origin.y / ray.direction.y
      if (t > 0 && t < 2000) return [ray.origin.x + ray.direction.x * t, 0, ray.origin.z + ray.direction.z * t]
    }
    return null
  }

  /** An object's world bounds as drawn (with its children), or null when it is not in the view. */
  objectBounds(id: string): { min: [number, number, number]; max: [number, number, number] } | null {
    const box = new Box3()
    if (!this.sync.expandByEntity(id, box) || box.isEmpty()) return null
    return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] }
  }

  /** What a point of the view shows, for pointing at things (tags/point): nothing is selected. */
  pointAt(x: number, y: number): { id: string | null; at: [number, number, number] | null } {
    const id = this.pickEntity(x, y)?.id ?? null
    const target = id ? this.world.selectTarget(id) : null
    if (this.flat) {
      const p = this.flatPoint(x, y)
      return { id: target, at: [p.x, p.y, 0] }
    }
    return { id: target, at: this.groundAt(x, y) }
  }

  screenPoint(at: readonly [number, number, number]): { x: number; y: number } | null {
    const p = new Vector3(...at).applyMatrix4(this.controller.camera.matrixWorldInverse)
    if (!this.flat && p.z > 0) return null
    const [x, y] = this.worldToScreen(...at)
    return { x, y }
  }

  screenBox(id: string): { x: number; y: number; width: number; height: number } | null {
    const bounds = this.objectBounds(id)
    const at = this.sync.views.get(id)?.group.getWorldPosition(new Vector3()).toArray()
    const box = bounds ?? (at ? { min: at, max: at } : null)
    return box ? boxOnView(box, (p) => this.screenPoint(p), this.backend.width, this.backend.height) : null
  }

  /** The scene's collision for the editor's way-out check (viewport/way-out). */
  wayOutScene(): WayScene | 'loading' | null {
    const doc = this.sync.doc
    return doc ? wayOutScene(this.sync, doc, (shape) => this.sync.primitives.get(shape)) : null
  }

  /** The document the view shows now. */
  shownDoc(): import('@shared/scene').SceneDoc | null {
    return this.sync.doc
  }

  /** Shows the scene changed by `preview` (a sequence's moment, sequences/preview.ts) instead of the document, which is never touched; null shows the document again. */
  private docPreview: ((doc: SceneDoc) => SceneDoc) | null = null
  /** Mesh and model opacity a preview set, with what they had (put back exactly). */
  private previewOpacity = new Map<string, { target: { opacity: number; transparent?: boolean; needsUpdate?: boolean }; opacity: number; transparent?: boolean }>()

  private withPreview(doc: SceneDoc | null): SceneDoc | null {
    return doc && this.docPreview ? this.docPreview(doc) : doc
  }

  setDocPreview(preview: ((doc: SceneDoc) => SceneDoc) | null): void {
    if (this.disposed) return
    this.docPreview = preview
    const state = sceneStore.getState()
    this.applyDoc(this.withPreview(state.doc), state.path, this.sync.doc)
    this.requestRender()
  }

  /** Opacity of drawn meshes and models for a preview (no scene field holds it); objects left out get theirs back. */
  setPreviewOpacity(values: readonly { id: string; opacity: number }[]): void {
    const wanted = new Map(values.map((v) => [v.id, v.opacity]))
    for (const [id, saved] of this.previewOpacity) {
      if (wanted.has(id)) continue
      saved.target.opacity = saved.opacity
      if (saved.transparent !== undefined && saved.target.transparent !== saved.transparent) {
        saved.target.transparent = saved.transparent
        saved.target.needsUpdate = true
      }
      this.previewOpacity.delete(id)
    }
    for (const [id, opacity] of wanted) {
      const view = this.sync.views.get(id)
      const target = (view?.model ?? (view?.mesh && !isSharedMaterial(view.mesh.material) ? view.mesh.material : null)) as { opacity: number; transparent?: boolean; needsUpdate?: boolean } | null
      if (!target) continue
      if (!this.previewOpacity.has(id)) this.previewOpacity.set(id, { target, opacity: target.opacity, ...(view?.model ? {} : { transparent: target.transparent }) })
      target.opacity = opacity
      if (!view?.model && target.transparent !== opacity < 1) {
        target.transparent = opacity < 1
        target.needsUpdate = true
      }
    }
    this.requestRender()
  }

  private spot: { group: Group; raf: number } | null = null

  /** Looks at a place and marks it for a moment: a ring on the ground and a soft column that fade (nothing in the scene changes). */
  showSpot(at: [number, number, number], radius = 1.2): void {
    if (this.flat) this.viewFrom(at)
    else this.frameAround([at[0], at[1] + 1, at[2]], 6)
    this.clearSpot()
    const group = new Group()
    group.name = 'way-out-spot'
    const color = new Color('#ffb347')
    const ringMaterial = new MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthTest: false, side: DoubleSide })
    const ring = new ThreeMesh(new RingGeometry(radius * 0.75, radius, 48), ringMaterial)
    if (this.flat) {
      ring.position.set(...at)
      ring.scale.setScalar(0.5)
    } else {
      ring.rotation.x = -Math.PI / 2
      ring.position.set(at[0], at[1] + 0.05, at[2])
    }
    const columnMaterial = new MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthTest: false, depthWrite: false, side: DoubleSide })
    const column = new ThreeMesh(new CylinderGeometry(radius * 0.75, radius * 0.75, 3, 32, 1, true), columnMaterial)
    column.visible = !this.flat
    column.position.set(at[0], at[1] + 1.5, at[2])
    ring.renderOrder = column.renderOrder = 999
    group.add(ring, column)
    this.scene.add(group)
    const started = performance.now()
    const tick = () => {
      if (this.disposed || !this.spot) return
      const t = (performance.now() - started) / 1000
      if (t > 2.8) {
        this.clearSpot()
        return
      }
      // Two soft pulses, then a fade.
      const pulse = 0.65 + 0.35 * Math.cos(t * Math.PI * 2)
      const fade = t < 2 ? 1 : 1 - (t - 2) / 0.8
      ringMaterial.opacity = 0.9 * pulse * fade
      columnMaterial.opacity = 0.25 * pulse * fade
      this.requestRender()
      this.spot.raf = requestAnimationFrame(tick)
    }
    this.spot = { group, raf: requestAnimationFrame(tick) }
    this.requestRender()
  }

  private clearSpot(): void {
    const spot = this.spot
    if (!spot) return
    this.spot = null
    cancelAnimationFrame(spot.raf)
    this.scene.remove(spot.group)
    spot.group.traverse((o) => {
      const mesh = o as ThreeMesh
      if (mesh.isMesh) {
        mesh.geometry.dispose()
        ;(mesh.material as MeshBasicMaterial).dispose()
      }
    })
    this.requestRender()
  }

  frameAround(center: [number, number, number], radius: number): void {
    if (this.flat) return
    this.autoFit = false
    _sphere.center.set(center[0], center[1], center[2])
    _sphere.radius = radius
    this.controller.frame(_sphere, true)
    this.requestRender()
  }

  /** For the loading box (store/opening.ts). */
  loading(): { done: number; total: number } {
    return this.sync.loadProgress()
  }

  resetView(): void {
    this.resetCamera(true)
    this.requestRender()
  }

  /** The agent's capture_viewport "view": put the camera where it asks, without animating (handle.ts). */
  viewFrom(at: [number, number, number], from?: [number, number, number], distance?: number): void {
    this.autoFit = false
    if (this.flat) {
      const half = Math.max(0.5, distance ?? 5)
      this.controller.frameFlat(at[0], at[1], half * 2 * Math.max(0.1, this.backend.width / Math.max(1, this.backend.height)), half * 2, false, 0)
    } else {
      const pose = this.controller.getPose()
      pose.target.set(at[0], at[1], at[2])
      if (from) {
        const dir = new Vector3(at[0] - from[0], at[1] - from[1], at[2] - from[2])
        pose.distance = Math.max(0.1, dir.length())
        dir.normalize()
        pose.pitch = Math.asin(MathUtils.clamp(dir.y, -1, 1))
        pose.yaw = Math.atan2(-dir.x, -dir.z)
      } else if (distance) pose.distance = Math.max(0.1, distance)
      this.controller.setPose(pose, false)
    }
    this.requestRender()
  }

  saveCamera(): unknown {
    return { pose: this.controller.getPose(), autoFit: this.autoFit }
  }

  restoreCamera(saved: unknown): void {
    const s = saved as { pose?: CameraPose; autoFit?: boolean } | null
    if (!s?.pose) return
    this.controller.setPose(s.pose, false)
    this.autoFit = !!s.autoFit
    this.requestRender()
  }

  zoomToActualSize(): void {
    if (!this.flat) return
    // 100%: one image pixel per CSS pixel. distance is proportional to world units per pixel.
    const wppNow = this.controller.worldPerPixelAtTarget(this.controller.goal, this.backend.height)
    const wppGoal = 1 / this.scenePixelsPerUnit()
    this.controller.zoom(wppGoal / wppNow, null)
    this.requestRender()
  }

  arrange(direction: ArrangeDirection): void {
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc) return
    const items: ArrangeItem[] = []
    doc.entities.forEach((entity, index) => {
      const view = this.sync.views.get(entity.id)
      if (!view?.sprite || !entity.components.sprite || !this.sync.isEffectivelyVisible(entity.id)) return
      const b = this.flatBounds(entity.id)
      if (!b) return
      view.group.getWorldPosition(_v)
      items.push({ id: entity.id, z: _v.z, order: entity.components.sprite.order, index, ...b })
    })
    const selected = new Set(store.selection.filter((id) => findEntity(doc, id)?.components.sprite))
    if (selected.size === 0) {
      toast.info('Select a sprite to change its draw order')
      return
    }
    const result = arrange(items, selected, direction)
    if (result.orders.size === 0) {
      if (result.blockedBy.length) {
        const name = findEntity(doc, result.blockedBy[0]!)?.name ?? 'another sprite'
        toast.info(`“${name}” is on a nearer layer`, { description: 'It has a higher Z. Lower its Z, or raise this sprite’s Z, to change which one is in front.' })
      }
      return
    }
    const labels: Record<ArrangeDirection, string> = {
      forward: 'Bring Forward',
      backward: 'Send Backward',
      front: 'Bring to Front',
      back: 'Send to Back',
    }
    store.commit(labels[direction], (current) => {
      let next = current
      for (const [id, order] of result.orders) {
        const entity = findEntity(next, id)
        const sprite = entity?.components.sprite
        if (sprite) next = updateEntity(next, id, { components: { sprite: { ...sprite, order } } })
      }
      return next
    })
  }

  /** Collider outlines for "colliders" pictures (made on first use). */
  private outlineOverlay: OutlineOverlay | null = null

  /** Draws what is physical (colliders, and tile collision unless `tiles` is false) over the frame just rendered. */
  private drawColliderOutlines(tiles: boolean): void {
    const doc = this.sync.doc
    if (!doc) return
    const camera = this.controller.camera
    const lines = editorColliderLines(this.sync, doc, { tiles, view: orthoView(camera), geometry: (shape) => this.sync.primitives.get(shape) })
    const overlay = (this.outlineOverlay ??= new OutlineOverlay())
    for (const kind of ['solid', 'trigger', 'oneWay'] as const) overlay.set(kind, lines[kind])
    overlay.render(this.backend.renderer, camera)
  }

  /** The view reflects the latest document, even if no frame ran yet. */
  private showLatest(): void {
    if (this.disposed || this.backend.contextLost) throw new Error('The viewport is not available.')
    const state = sceneStore.getState()
    this.applyDoc(this.withPreview(state.doc), state.path, this.sync.doc)
    this.controller.apply()
  }

  /**
   * Waits until a picture (from `view`, at `size`) can be drawn at once: its materials are read and its shaders
   * made in the background (runtime/render/warmup.ts). A picture is drawn in one go, so asking for one of a scene
   * that has just opened would otherwise freeze the window until every shader is made. The person's camera is
   * only borrowed between two frames.
   */
  async prepareCapture({ view, size }: { view?: CaptureFrom; size?: ViewSize } = {}): Promise<void> {
    const gate = ProgramGate.of(this.backend.renderer)
    const stopped = () => this.disposed || this.backend.contextLost
    const began = performance.now()
    while (performance.now() - began < CAPTURE_WAIT_MS) {
      this.showLatest()
      const saved = view ? this.saveCamera() : null
      try {
        if (view) this.viewFrom(view.at, view.from, view.distance)
        if (size) this.controller.setAspect(size.width, size.height)
        this.controller.apply()
        this.shadowsDirty = true
        gate.dryRun(() => this.renderView(true))
      } catch {
        // A frame that fails here fails (and is reported) when it is drawn.
        return
      } finally {
        if (saved) this.restoreCamera(saved)
        if (size) this.controller.setAspect(this.backend.width, this.backend.height)
        this.controller.apply()
        this.shadowsDirty = true
        this.look.forgetCaptures()
      }
      const reading = performance.now() - began < CAPTURE_READ_MS && this.scan.meshes.some((mesh) => materialLoading(mesh.material))
      if (!reading && !gate.pending) return
      await gate.whenReady(CAPTURE_WAIT_MS, stopped)
      if (reading) await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  async capture(maxSize = 1280, options: { colliders?: CaptureColliders; size?: ViewSize } = {}): Promise<ViewportCapture> {
    this.showLatest()
    const { size } = options
    await this.prepareCapture({ size })
    this.showLatest()
    return captureView(this.backend, maxSize, {
      render: (pixelRatio) => {
        if (size) this.controller.setAspect(size.width, size.height)
        this.controller.setBufferSize(this.backend.renderer.domElement.width, this.backend.renderer.domElement.height)
        if (size) this.controller.apply()
        this.renderView(true, pixelRatio)
        if (options.colliders) this.drawColliderOutlines(options.colliders !== 'objects')
      },
      restore: () => {
        if (size) this.controller.setAspect(this.backend.width, this.backend.height)
        this.controller.setBufferSize(this.backend.bufferWidth, this.backend.bufferHeight)
        if (size) this.controller.apply()
        this.renderNow()
      },
    }, size)
  }
}

/** World rectangle an orthographic camera shows (2D), or null for a perspective view. */
function orthoView(camera: Camera): { minX: number; maxX: number; minY: number; maxY: number } | null {
  const ortho = camera as OrthographicCamera
  if (!ortho.isOrthographicCamera) return null
  const zoom = ortho.zoom || 1
  const x = ortho.position.x
  const y = ortho.position.y
  return { minX: x + ortho.left / zoom, maxX: x + ortho.right / zoom, minY: y + ortho.bottom / zoom, maxY: y + ortho.top / zoom }
}

// --- helpers ------------------------------------------------------------------

/** What the placing rules need to know of a loaded model (world/placed-art.ts). */
const modelFileOf = (e: Entity): string => (e.components.model as { file?: string } | undefined)?.file ?? ''

function placedModelOf(name: string, view: ModelView): PlacedModel {
  const size = view.model ? view.localBounds(new Box3()).getSize(new Vector3()) : null
  return { name, size: size ? [size.x, size.y, size.z] : [1, 1, 1], skinned: !!view.model?.skinned }
}

function previewComponent(path: string): SpriteComponent {
  return SpriteComponentSchema.parse({ image: path, opacity: 0.75 })
}

function formatSpeed(speed: number): string {
  return `${speed < 1 ? speed.toFixed(2) : speed < 10 ? speed.toFixed(1) : Math.round(speed)} m/s`
}

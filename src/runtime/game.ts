/**
 * The running game: owns the renderer, physics, input, the scene world and
 * the game loop, and implements the `Game` object handed to game code.
 *
 * Frame order:
 *   1. input for this frame (keyboard/mouse/gamepad/synthetic)
 *   2. 0..5 fixed steps: fixedUpdate hooks -> physics step -> collision hooks
 *   3. timers (after/every)
 *   4. update hooks
 *   5. lateUpdate hooks (cameras)
 *   6. render
 */
import { applyPaletteFile, PALETTE_FILE } from '@shared/kit2d/palette'
import { Box3, OrthographicCamera, PerspectiveCamera, Sphere, Vector2, Vector3, type Mesh, type MeshStandardMaterial } from 'three'
import { PARTICLE_ATLAS_FILE, type ErrorOrigin, type HostMessage } from '@shared/play'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import { SONG_ROUTE } from '@shared/music/rendered'
import { parseScene, type CameraComponent, type Components, type Environment, type SceneDoc, type SceneMode } from '@shared/scene'
import type { Behavior, Entity, EntitySpec, Game, GameSettings, GameSetup, SaveData, SceneLoadOptions, ScreenTransition, SpawnOptions } from './api'
import type { Registry } from './behaviors'
import { GameClock } from './clock'
import { runFrame } from './frame'
import { ReplayClock } from './replay-clock'
import { errorParts, type Host } from './host'
import type { LoadedControls } from './controls'
import { bindDomInput, InputState, pollGamepads } from './input'
import { PhysicsWorld, warmPhysics } from './physics/world'
import { PrimitiveLibrary } from './render/primitives'
import { GameRenderer } from './render/renderer'
import { SkyControlImpl } from './sky-control'
import { layerSceneInfo } from '@shared/layers2d/ops'
import { LayersImpl } from './layers-control'
import { MaterialLibrary } from './render/materials/library'
import { SurfaceSystem } from './render/surfaces/system'
import { setSurfaceQuality } from './render/surfaces/settings'
import { setSpritePixelSnap, SpriteAssets } from './render/sprites'
import { ArtMotion } from './render/sprites/art-motion'
import { createModelDecoders, ModelAssets, type DisposableModelDecoders } from './render/models'
import { sceneSpec } from './scene-add'
import { currentOwner, EventBus, Scope, setFallbackOwner, Timers, withOwner } from './scope'
import { Tweens } from './tween'
import { Sequences } from './sequence'
import type { SequencePlayer } from './sequence-api'
import type { Tween, TweenGroupOptions, TweenOptions, TweenStep, TweenTo } from './tween-api'
import { SlidersImpl } from './sliders'
import { FilterRegistry } from './filters'
import { BehaviorInstance, EntityImpl, fitCameraToView, SceneWorld } from './world'
import { collectHudBoxes, HudBoxReporter, type HudElement, type HudStyle } from './hud-boxes'
import { PictureLayout } from './picture'
import { ReachWatch } from './reach'
import type { ReachFacts } from '@shared/reach'
import { projectSubjects } from './capture-subjects'
import type { HandsContext, PlayHands } from './edit/hands'
import { isEditMessage, type CreateEditHost, type EditContext, type EditHostApi } from './edit-link'
import { applyUiPlace, placeCodeUi, tagCodeUi } from './gameplay/ui-place'
import { uiPlaceKey, uiPlaceOf } from '@shared/gameplay/ui-place'
import { normalizeObjectPath } from '@shared/objects/format'
import { TerrainAssets } from './terrain/runtime'
import type { AtlasMaker } from './tilemap/atlas-cache'
import { TilemapAssets } from './tilemap/runtime'
import type { Tilemap } from './tilemap/api'
import { prepareParticleAtlas } from './effects/shapes'
import { EffectAssets } from './effects/assets'
import { EffectsHost } from './effects/host'
import { ImpactDriver } from './effects/impact'
import { shakingScale, SHAKING_SETTING } from '@shared/effects/impact'
import { swayWindOf } from '@shared/sway'
import { effectRef, EffectsManager } from './effects/runtime'
import { WaterSystem } from './water/system'
import { waterMovers } from './water/movers'
import { preloadPlan, type PreloadPlan } from './preload'
import { sceneWarmList, type WarmList } from './warm'
import type { Terrain } from './terrain/api'
import { RuntimeObjects } from './objects'
import { followOriginal } from './follow-original'
import { isObjectPath } from '@shared/objects/format'
import { SoundSystem } from './sound/system'
import type { Music, Sounds } from './sound/api'
import { findPlayer, healthOf, inventoryOf, sceneEntered } from './gameplay/kit'
import { attachGameData, type GameDataImpl } from './data'
import { dressEntity, refreshWorn } from './gear'
import type { Inventories } from './data/types'
import { attachSaves, createSaveApi, DEFAULT_FADE, enterScene, saveOnQuit, sceneBuilt, sceneTransition, type FadeSpec } from './gameplay/progress'
import { GameTransitions, specOf } from './transition/screen'
import { DEFAULT_TRANSITION, fadeTransition, type TransitionSpec } from '@shared/transition/format'
import { focusLost } from './gameplay/pause'
import { localBackend, saveKey, SaveStore, type SaveBackend } from './save'
import { attachSettings, browserFullscreen, settingsApi, settingsKey, SettingsStore } from './settings'
import type { Inventory } from './gameplay/types'
import type { Navigation } from './api'
import { navigationApi } from './nav'
import { NavOverlay } from './nav/overlay'
import { frameProfile, toBreakdown, type FrameSummary } from './perf/profile'
import { stalls } from './perf/stalls'
import type { FrameBreakdown } from '@shared/play'
import type { QualityComparison } from '@shared/performance-help'
import { measureQuality } from './perf/quality-comparison'
import { placementReport } from './placement'
import { tilePits, tileReachability } from './placement-reach'
import { OutlineOverlay } from './render/outline-overlay'
import { OwnDrawing, type DrawFunction } from './own-draw'
import { colliderLines } from './physics/debug-lines'
import { startTrace, traceOf } from './trace'
import type { LiveTable } from './live'
import { swapShownColors, swapShownWords } from './live-words'
// UI documents (game.screens).
import { attachScreens, type ScreensImpl } from './ui-doc/screens'

const STATS_INTERVAL_MS = 500
/** What a scene's first update made is waited for at most this long before it opens anyway. */
const OPENING_MS = 20_000
/**
 * The browser stops (or slows to about one a second) animation frames in
 * the game's frame while the editor window is minimized, even with the
 * editor kept at full speed. A game that is playing must not stall then (the
 * agent may be play-testing it): when no animation frame came for this
 * long, frames come from a timer instead, until animation frames return.
 */
const FRAME_FALLBACK_MS = 50
/** Frame interval while frames come from the timer (about 60 per second; Windows rounds timers to ~15.6 ms). */
const TIMER_FRAME_MS = 15

/** Project-relative path -> URL of the file served next to the game page. */
export function projectUrl(path: string): string {
  if (typeof path !== 'string' || !path) throw new TypeError('game.url(path) needs a project-relative path like "assets/hero.glb".')
  const clean = path.replace(/\\/g, '/').replace(/^\.?\//, '')
  if (clean.startsWith('/') || clean.split('/').includes('..')) {
    throw new Error(`game.url("${path}"): use a path inside the project, relative to its folder (e.g. "assets/hero.glb").`)
  }
  return new URL(`project/${clean.split('/').map(encodeURIComponent).join('/')}`, document.baseURI).href
}

/** A file of a bundled motion pack on the game origin (the built-in hero's clips). */
function motionPackUrl(id: string, file: string): string {
  return new URL(`engine/motion-packs/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`, document.baseURI).href
}

/** The engine's decoder folder on the game origin (meshopt needs none; without a page URL only meshopt works). */
function decoderBaseUrl(): string | null {
  try {
    return new URL('engine/decoders/', document.baseURI).href
  } catch {
    return null
  }
}

/**
 * A `loadScene` call's transition: `transition` (a kind, true, options: over the scene's own) wins over
 * `fade` (as before). Null: none, a cut.
 */
export function loadTransitionOf(options: { fade?: SceneLoadOptions['fade']; transition?: unknown } | undefined, scene: TransitionSpec | null, warn?: (message: string) => void): TransitionSpec | null {
  if (options?.transition !== undefined && options.transition !== false) return specOf(options.transition, scene ?? DEFAULT_TRANSITION, warn)
  const fade = fadeOf(options?.fade)
  return fade ? fadeTransition(fade) : null
}

/** A `loadScene` fade option as seconds and color, or null (no fade). */
export function fadeOf(option: SceneLoadOptions['fade'] | null): FadeSpec | null {
  if (option === undefined || option === false || option === null) return null
  if (option === true) return { ...DEFAULT_FADE }
  if (typeof option === 'number') return Number.isFinite(option) && option > 0 ? { seconds: Math.min(10, option), color: DEFAULT_FADE.color } : null
  if (typeof option === 'object') {
    const seconds = typeof option.seconds === 'number' && Number.isFinite(option.seconds) ? Math.min(10, Math.max(0, option.seconds)) : DEFAULT_FADE.seconds
    const color = typeof option.color === 'string' && option.color.trim() ? option.color.trim() : DEFAULT_FADE.color
    return seconds > 0 ? { seconds, color } : null
  }
  return null
}

export interface GameRuntimeOptions {
  projectName: string
  registry: Registry
  host: Host
  container: HTMLElement
  /** Prints to the real console without forwarding (errors are already sent as `error` messages). */
  printError: (...args: unknown[]) => void
  /** The project's main scene (where an exported game starts). */
  mainScene?: string
  /** Play in the editor: the editor keeps the save (`saves`), and losing focus doesn't pause. */
  editor?: boolean
  /** Isolated replay run, driven only by recorded keyboard input. */
  replay?: boolean
  fixedReplay?: boolean
  hasOptionalFile?: (path: string) => boolean
  markStartup?(phase: string): void
  /** How many of the shaders the scene needs are ready, while they are made. */
  onProgress?(ready: number, asked: number): void
  /** The game's first picture is on the screen. */
  onShown?(): void
  /** The editor's already drawn tiles for the opening scene, if available. */
  openingAtlas?: AtlasMaker
  /** Where the save lives (default: the page's storage, one key per game). */
  saves?: SaveBackend
  /** Where the player's settings live (default: the page's storage, one key per game, apart from the save). */
  settings?: SaveBackend
  /** Exported games: the game's own id (the key of its save in the page's storage). */
  gameId?: string
  /** Play in the editor: loads the code that edits the paused game (runtime/edit/host.ts) when the editor first asks. */
  loadEditHost?: () => Promise<Record<string, unknown>>
}

export class GameRuntime implements Game {
  readonly projectName: string
  readonly clock = new GameClock()
  private checkSpeed = 1
  private readonly replayClock?: ReplayClock
  readonly input = new InputState()
  readonly events = new EventBus()
  readonly timers = new Timers()
  /** `game.tween`, `chain`, `parallel` (runtime/tween.ts): advanced by the frame loop. */
  readonly tweens: Tweens = new Tweens({ entities: () => this.world.entities.values(), warn: (message) => this.warn(message) })
  /** `game.sequence` (runtime/sequence.ts): Sequence objects' timelines, advanced by the frame loop. */
  readonly sequences: Sequences = new Sequences({ game: this, tweens: this.tweens, warn: (message) => this.warn(message), setFade: (amount, color, style) => this.setSequenceFade(amount, color, style) })
  readonly ui: HTMLDivElement
  /** `game.screens`: UI documents (runtime/ui-doc); the frame loop moves them on (frame.ts). */
  readonly screens: ScreensImpl
  readonly physics: PhysicsWorld
  readonly world: SceneWorld
  /** The project's reusable objects (`.object.json`): copies in scenes and `game.spawn(path)`. */
  readonly objects = new RuntimeObjects(projectUrl, (message) => this.warn(message))
  readonly view: GameRenderer
  /** Time of day and quality for game code (`game.sky`). */
  readonly sky: SkyControlImpl
  /** Layers of a 2D scene for game code (`game.layers`). */
  readonly layers: LayersImpl
  /** The project's sliders (sliders.json): values, change events, live targets. */
  readonly sliders: SlidersImpl
  /** `game.data`: the project's tables (data/*.data.json), read before game code runs (runtime/data). */
  readonly data: GameDataImpl
  /** Screen filters for game code (`game.look`): the project's filter files and game code's own. */
  readonly look: FilterRegistry
  private environment: Environment | null = null
  /** The scene as its file has it (copies expanded): the placement lint measures from it. */
  private sceneDoc: SceneDoc | null = null
  /** Saved progress (`game.save`; runtime/save.ts). */
  readonly saves: SaveStore
  private saveApi: SaveData | null = null
  /** Covers the view while scenes change (a transition): above everything the game draws (runtime/transition). */
  readonly transitions: GameTransitions
  /** The pointer was locked when the game paused itself: it locks again on resume. */
  private lockedBeforePause = false
  /** Collider outlines over every frame, while the editor asks for them (a "colliders" picture). */
  private outlines: { overlay: OutlineOverlay; tiles: boolean } | null = null
  /** The navmesh over every frame (Play menu › Show walkable area, a "navmesh" picture). */
  private navOverlay: NavOverlay | null = null
  scenePath = ''
  sceneMode: SceneMode = '3d'
  /** Images and sprite sheets of sprites, shared by every scene of the game. */
  readonly sprites: SpriteAssets
  /** glTF models of model components, shared by every scene of the game. */
  readonly models: ModelAssets
  /** Terrain files of the game's terrains, kept in step with the project while playing in the editor. */
  readonly terrains: TerrainAssets
  /** Map files of the game's tilemaps, kept in step with the project while playing in the editor. */
  readonly tilemaps: TilemapAssets
  /** Effect files (built-ins and the project's `*.effect.json`). */
  readonly effectAssets: EffectAssets
  /** Effects and weather of the running scene. */
  readonly effectsHost: EffectsHost
  /** Effects' shake, flash and hit-stop (runtime/effects/impact.ts). */
  readonly impact: ImpactDriver
  /** `game.effects`: one-shots, wind. */
  readonly effects: EffectsManager
  /** `game.water`: 2D water's waves, splashes and surface (runtime/water). */
  readonly water: WaterSystem
  /** Sound: the audio engine, ambience, music, what plays by itself (runtime/sound). */
  readonly soundSystem: SoundSystem
  private effectsEnvironment: Environment | null = null
  /** Materials named by mesh components (built-ins, material files, images). */
  readonly materials: MaterialLibrary
  /** Decals, model material overrides, paint masks and objects sitting in the ground. */
  readonly surfaces: SurfaceSystem
  /** meshopt, Draco and KTX2 decoders (from the engine's files on the game origin). */
  private readonly decoders: DisposableModelDecoders
  private readonly host: Host
  private readonly persistent: Scope
  private readonly primitives = new PrimitiveLibrary()
  private readonly defaultCamera = new PerspectiveCamera(50, 1, 0.1, 2000)
  /** 2D scenes without a camera are framed from the front by this one. */
  private readonly defaultCamera2d = new OrthographicCamera(-5, 5, 5, -5, 0.1, 2000)
  private readonly _pointerRay = { origin: new Vector3(), direction: new Vector3() }
  private active: PerspectiveCamera | OrthographicCamera = this.defaultCamera
  private activeComponent: CameraComponent | undefined
  private activeEntity: EntityImpl | null = null
  /** Editing the paused game: the editor's "Look around" camera, drawn from instead of the game's (no pixel snapping). */
  private editCamera: PerspectiveCamera | OrthographicCamera | null = null
  /** Editing the paused game (Play in the editor): loaded on the first edit message. */
  private editHost: EditHostApi | null = null
  private editLoading: Promise<void> | null = null
  /** Play in the editor: tells the editor where the game's own UI draws (the Tuning panel keeps clear of it). */
  private hudBoxes: HudBoxReporter | null = null
  /** Play in the editor: laid out at another size for a picture (picture.ts). */
  private picture: PictureLayout | null = null
  private drawnFrames = 0
  /** What a person can't reach by hand (Play in the editor only; runtime/reach.ts). */
  private reach: ReachWatch | null = null
  /** Edit messages that came while the edit host was loading, in order. */
  private editQueue: HostMessage[] = []
  /** How many elements each behavior (or the game's own code) added with game.addUI: their numbers in `uiPlace`. */
  private readonly uiCounts = new WeakMap<object, number>()
  private rafId = 0
  /** Set by `freeze` (Stop in the editor): the loop never runs again. */
  private frozen = false
  private timerId: ReturnType<typeof setTimeout> | undefined
  /** Frames come from the fallback timer (animation frames stopped). */
  private timerFrames = false
  private running = false
  private loading = false
  private readonly loadingCaptures: Extract<HostMessage, { type: 'capture' }>[] = []
  private stepRequested = false
  private needsRender = true
  private loadChain: Promise<void> = Promise.resolve()
  private readonly reported = new Set<string>()
  private statsStart = 0
  private statsFrames = 0
  private totalFrames = 0
  private statsWork = 0
  private disposers: (() => void)[] = []

  constructor(private readonly options: GameRuntimeOptions) {
    this.projectName = options.projectName
    this.host = options.host
    this.persistent = new Scope((error, origin) => this.report(error, origin))
    setFallbackOwner(this.persistent)

    const container = options.container
    this.view = new GameRenderer(container, (width, height) => this.onResize(width, height), {
      mark: options.markStartup,
      url: projectUrl,
      onChange: () => (this.needsRender = true),
      onError: (message) => this.warn(message),
    })
    this.sky = new SkyControlImpl(this.view, () => this.environment)
    this.layers = new LayersImpl(this.view.look?.flat2d, () => this.clock.elapsed)
    this.ui = document.createElement('div')
    this.ui.dataset.engineUi = ''
    Object.assign(this.ui.style, {
      position: 'absolute',
      inset: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
      userSelect: 'none',
      fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      color: '#fff',
    })
    container.appendChild(this.ui)
    this.transitions = new GameTransitions({
      game: this,
      ui: this.ui,
      canvas: this.view.canvas,
      camera: () => this.editCamera ?? this.active,
      pixelCamera: () => {
        const c = this.activeComponent
        return this.sceneMode === '2d' && c && c.projection === 'orthographic' && c.pixelPerfect ? { orthoSize: c.orthoSize, pixelsPerUnit: c.pixelsPerUnit } : null
      },
      renderNow: () => this.render(),
      sceneTransition: () => sceneTransition(this),
      url: projectUrl,
      warn: (message) => this.warn(message),
      loading: () => this.loading,
    })
    if (options.editor && typeof getComputedStyle === 'function') this.hudBoxes = new HudBoxReporter(this.ui, (boxes, size) => this.host.post({ type: 'ui-boxes', boxes, size }))

    if (options.editor) this.picture = this.pictureLayout()

    this.physics = new PhysicsWorld({
      warn: (entity, message) => this.warn(`Entity "${entity.name}": ${message}`),
      geometry: (shape) => this.primitives.get(shape),
    })
    this.sprites = new SpriteAssets({
      url: projectUrl,
      onError: (asset) => this.report(new Error(asset.error ?? `Sprite image "${asset.path}" could not be loaded.`), { hook: 'sprite' }),
      onProblems: (asset, problems) => this.warn(`Sprite sheet "${asset.path}": ${problems.join('; ')}.`),
      onChange: () => (this.needsRender = true),
    })
    this.decoders = createModelDecoders({ baseUrl: decoderBaseUrl(), renderer: this.view.renderer })
    this.models = new ModelAssets({
      url: projectUrl,
      hasSidecar: options.hasOptionalFile,
      decoders: this.decoders,
      packUrl: motionPackUrl,
      onError: (asset) => this.report(new Error(asset.error ?? `Model "${asset.path}" could not be loaded.`), { hook: 'model' }),
      onProblems: (asset, problems) => this.warn(`Model "${asset.path}": ${problems.join('; ')}.`),
      onChange: () => (this.needsRender = true),
    })
    this.materials = new MaterialLibrary({
      url: projectUrl,
      anisotropy: Math.min(8, this.view.renderer.capabilities?.getMaxAnisotropy?.() ?? 8),
      onChange: () => (this.needsRender = true),
      onError: (message) => this.warn(message),
    })
    this.surfaces = new SurfaceSystem({
      materials: this.materials,
      url: projectUrl,
      onChange: () => (this.needsRender = true),
      onError: (message) => this.warn(message),
      terrains: () => (this.world ? [...this.world.terrainEntities].filter((e) => e.active && e.terrain).map((e) => ({ uniforms: e.terrain!.view.uniforms, object: e.terrain!.view.object })) : []),
    })
    this.terrains = new TerrainAssets({ url: projectUrl, hasPack: options.hasOptionalFile, onChange: () => (this.needsRender = true), warn: (message) => this.warn(message) })
    this.tilemaps = new TilemapAssets({ url: projectUrl, hasPack: options.hasOptionalFile, onChange: () => (this.needsRender = true), warn: (message) => this.warn(message) })
    this.effectAssets = new EffectAssets({ url: projectUrl, warn: (message) => this.warn(message), onChange: () => (this.needsRender = true) })
    const effectContext = {
      assets: this.effectAssets,
      host: null as unknown as EffectsHost,
      pixelsPerUnit: (style: 'auto' | 'smooth' | 'pixel') => (style === 'pixel' || (style === 'auto' && this.sceneMode === '2d') ? (this.activeComponent?.pixelsPerUnit ?? 16) : 0),
      warn: (message: string) => this.warn(message),
      // Beam targets: an object by id, else by name.
      findObject: (ref: string) => {
        const entity = this.world.getEntity(ref) ?? this.world.findByName(ref)
        return entity && !entity.destroyed ? entity.object3D : null
      },
    }
    this.soundSystem = new SoundSystem({
      url: projectUrl,
      songUrl: (file) => new URL(`${SONG_ROUTE}/${encodeURIComponent(file)}`, document.baseURI).href,
      hasSoundBook: options.hasOptionalFile?.(SOUND_BOOK_FILE),
      warn: (message) => this.warn(message),
      camera: () => this.active,
      mode: () => this.sceneMode,
      environment: () => this.environment,
      quality: () => this.view.look?.quality ?? 'medium',
      player: () => this.world.findByBehavior('ThirdPersonCharacter').find((e) => e.active) ?? this.world.findByBehavior('FirstPersonCharacter').find((e) => e.active) ?? this.world.findByTag('player').find((e) => e.active) ?? null,
      terrain: () => this.world.firstTerrain(),
      tileSurface: (x, y) => {
        const map = this.world.firstTilemap()
        if (!map?.ready) return ''
        // Top-down: the cell under the feet; side view: the cell just below them.
        return map.kind === 'side' ? map.infoAt(x, y - 0.5).surface : map.infoAt(x, y).surface
      },
      raycast: (origin, direction, max, ignore) => {
        const exclude = ignore.map((o) => this.world.getEntity(o.userData.entityId as string)).filter((e): e is EntityImpl => !!e)
        const hit = this.physics.raycast(origin, direction, max, { exclude })
        return hit ? { distance: hit.distance, entity: hit.entity as unknown as EntityImpl } : null
      },
      effectCarriers: () => this.world.effectEntities,
      effectSound: (ref) => {
        const doc = this.effectAssets.get(ref)
        return doc === undefined ? undefined : (doc?.sound ?? null)
      },
      on: (event, fn) => this.events.on(event, fn),
      flash: (level) => {
        if (this.view.look) this.view.look.flash = level
        this.needsRender = true
      },
    })
    this.world = new SceneWorld({
      sound: this.soundSystem,
      effects: effectContext,
      terrains: this.terrains,
      tilemaps: this.tilemaps,
      url: projectUrl,
      physics: this.physics,
      registry: options.registry,
      primitives: this.primitives,
      sprites: this.sprites,
      models: this.models,
      materials: this.materials,
      surfaces: this.surfaces,
      game: this,
      report: (error, origin) => this.report(error, origin),
      warn: (message) => this.warn(message),
      edits: {
        cameraChanged: (entity) => {
          if (entity === this.activeEntity) this.fitActiveCamera()
          this.needsRender = true
        },
        sequenceChanged: (entity) => this.sequences.changed(entity),
        uiPlaced: (entity) => placeCodeUi(this.ui, entity, this.view),
      },
    })
    // Play in the editor: what the game makes keeps the code line that made it (the paused game's "Made while playing").
    this.world.recordSpawnStacks = options.editor === true
    if (options.editor && !options.replay && typeof getComputedStyle === 'function') {
      this.reach = new ReachWatch(this.view.scene, () => this.world ?? null, this.ui)
      this.world.onSpawned = (entity) => this.reach?.spawned(entity)
    }
    this.world.recordContacts = options.replay === true
    if (options.editor && options.replay && options.fixedReplay) this.replayClock = new ReplayClock()
    this.view.scene.add(this.world.root)
    effectContext.host = this.effectsHost = new EffectsHost(this.world.root, this.effectAssets.pictures)
    // 2D particles land on what physics knows is solid (tiles and fixed objects).
    this.effectsHost.solidSpans = this.physics.solidSpans
    // Effects light up after the frame's sun is final, and draw after the scene (soft, half resolution).
    if (this.view.look) this.view.look.effects = { lights: (look) => this.effectsHost.lights(look), pass: this.effectsHost.pass }
    // Lit particles take the lights the frame's walk found (no walk of their own).
    this.view.effectLights = () => (this.effects.givesLight ? this.effectsHost.lightsToCome : 0)
    this.effectsHost.lightList = () => this.view.scan?.lights ?? null
    // An effect with an impact started or burst: shake, flash, hit-stop.
    this.impact = new ImpactDriver({ time: this.clock, events: this.events, settings: { get: (key, fallback) => this.settings.get(key, fallback) } }, () => this.ui)
    this.impact.camera = () => this.active
    this.effectsHost.onImpact = (view, impacts) => {
      if (view.doc.impact) this.impact.play(view.doc.impact, impacts, view.object)
    }
    this.effects = new EffectsManager(effectContext, () => this.world.root)
    this.effects.onSpawn = (effect, anchor, alive) => this.soundSystem.effectSpawned(effect, anchor, alive)
    this.effects.originOf = (effect) => this.world.effectOrigin(effect)
    // Something pushed through a plant with a rustle effect (sprite `sway.rustle`).
    this.world.sway.onRustle = (effect, x, y, z) => {
      try {
        // A short puff: a looping effect (falling leaves) emits for a moment only.
        this.effects.spawn(effect, [x, y, z], { duration: 0.35 })
      } catch (error) {
        this.report(error, { hook: 'sway rustle' })
      }
    }
    this.water = new WaterSystem({
      root: () => this.world.root,
      movers: () => waterMovers(this.world.list),
      spawnEffect: (ref, x, y, z) => void this.effects.spawn(ref, [x, y, z]),
    })
    this.sliders = new SlidersImpl({
      world: this.world,
      terrains: this.terrains,
      scenePath: () => this.scenePath,
      environment: () => this.environment,
      setEnvironment: (environment) => {
        this.environment = environment
        this.view.setEnvironment(environment, this.sceneMode)
      },
      setTimeOfDay: (hours) => {
        this.sky.timeOfDay = hours
      },
      own: (dispose) => (currentOwner() ?? this.persistent).own(dispose),
      warn: (message) => this.warn(message),
      changed: () => (this.needsRender = true),
      layers: () => this.view.look?.flat2d?.layers ?? null,
      filters: { doc: (id) => this.look.doc(id), setEnabled: (id, on) => this.look.setEnabled(id, on), setUniform: (id, name, value) => this.look.setUniform(id, name, value) },
      cameraChanged: (entity) => {
        if (entity !== this.activeEntity || !this.activeComponent) return
        this.activeComponent = { ...this.activeComponent, ...(entity.components.camera as Partial<CameraComponent>) }
        this.fitActiveCamera()
        this.needsRender = true
      },
      gameSet: (id, value) => this.host.post({ type: 'slider-set', id, value }),
      fought: (id, target, note) => this.host.post({ type: 'slider-fought', id, target, note }),
    })
    this.ownDrawing = new OwnDrawing({
      renderer: () => this.view.renderer,
      scene: () => this.scene,
      camera: () => this.active,
      size: () => ({ width: this.view.width, height: this.view.height }),
      draw: (camera, first) => {
        this.extraView = !first
        try {
          this.view.render(camera, this.prepareRender)
        } finally {
          this.artMotion.restore()
          this.extraView = false
        }
      },
      persistent: this.persistent,
      changed: () => (this.needsRender = true),
    })
    // Screen filters: a filter that does not compile is skipped and said once (in the editor, the editor says it for the project's files).
    this.look = new FilterRegistry({
      renderer: () => this.view.look?.filters ?? null,
      warn: (message) => this.warn(message),
      own: (dispose) => (currentOwner() ?? this.persistent).own(dispose),
      changed: () => (this.needsRender = true),
      url: projectUrl,
    })
    if (this.view.look) this.view.look.filters.onError = (id, message) => {
      if (!options.editor || !this.look.filters().some((f) => f.id === id && !f.fromCode)) this.warn(message)
    }

    // By the game's id; a save an export from before game ids kept (by the project's name) is still found.
    const local = () => localBackend(saveKey(options.projectName, options.gameId), undefined, saveKey(options.projectName))
    this.saves = new SaveStore(options.saves ?? local(), (message) => this.warn(message))
    attachSaves(this, this.saves, { editor: options.editor === true, mainScene: options.mainScene ?? null })
    // The player's settings (volumes, keys), apart from the save; full screen where an exported game can switch it.
    attachSettings(this, new SettingsStore(options.settings ?? localBackend(settingsKey(options.projectName, options.gameId)), (message) => this.warn(message)), { fullscreen: options.editor ? undefined : browserFullscreen() })
    // UI documents; Claude's writes (files-changed) and hand edits (set-ui-doc) reach what shows.
    this.screens = attachScreens(this, { warn: (message) => this.warn(message), listen: (handler) => this.host.listen(handler as (message: HostMessage) => void) })
    // Game data: tables and inventories (runtime/data); stats of equipped things change the owner's behavior settings.
    this.data = attachGameData(this, {
      warn: (message) => this.warn(message),
      owner: (name) => (name === 'player' ? findPlayer(this) : this.world.findByName(name)),
      params: (entity, behavior) => this.world.resolvedParams(entity.id, behavior),
      setParams: (entity, behavior, params) => {
        const ok = this.world.setParams(entity.id, behavior, params)
        this.needsRender = true
        return ok
      },
      storedParams: (entity, behavior) => ({ ...((this.world.entities.get(entity.id)?.components as { behaviors?: Record<string, Record<string, unknown>> } | undefined)?.behaviors?.[behavior] ?? {}) }),
      // Gear on characters (runtime/gear.ts): what owners have in slots that show.
      dress: (entity, worn) => dressEntity(this, entity, worn),
    })
    // A row's look or colors changed (the Data screen, Claude, game code): worn things look again.
    this.data.on('*', () => refreshWorn(this.world.entities.values()))

    this.input.warn = (message) => this.warn(message)
    if (!options.replay) this.disposers.push(bindDomInput(this.input, this.view.canvas, (locked) => this.host.post({ type: 'pointer-lock', locked })))
    this.disposers.push(this.host.listen((message) => this.onHostMessage(message)))
    // Play in the editor records what happens between objects (the event trace); exported games don't.
    if (options.editor) startTrace(this, () => this.clock.elapsed, { bus: this.events })
    stalls.reset()
    stalls.loading = () => this.loading
    const onVisibility = () => {
      stalls.skip()
      if (!this.replayClock) this.clock.resetFrameTime()
      if (document.hidden) {
        this.input.releaseReal()
        this.lostFocus()
        // Hidden is often the last moment a page gets (a closed tab): progress is kept now.
        this.quitSave()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility))
    if (typeof window !== 'undefined') {
      const onBlur = () => this.lostFocus()
      window.addEventListener('blur', onBlur)
      this.disposers.push(() => window.removeEventListener('blur', onBlur))
      // Closing the game (its window, the tab, Stop in the editor) saves where the player is.
      const onHide = () => this.quitSave()
      window.addEventListener('pagehide', onHide)
      this.disposers.push(() => window.removeEventListener('pagehide', onHide))
    }
  }

  /** The game's window lost focus: the game rules may pause (an exported game only; in the editor, Play has its own pause). */
  private lostFocus(): void {
    if (this.options.editor || !this.running || this.loading) return
    try {
      focusLost(this)
    } catch (error) {
      this.report(error, { hook: 'pause' })
    }
  }

  private quitSaved = Number.NEGATIVE_INFINITY
  /** The game closes or is hidden: saves where the player is (when the game saves). Never throws. */
  private quitSave(): void {
    // pagehide and visibilitychange often come together: one save.
    const now = performance.now()
    if (now - this.quitSaved < 200 || this.loading) return
    this.quitSaved = now
    try {
      saveOnQuit(this)
    } catch (error) {
      try {
        this.options.printError(`[game] The game could not be saved as it closed: ${errorParts(error).message}`)
      } catch {
        // Never let a save break closing the game.
      }
    }
  }

  // --- errors ---------------------------------------------------------------------------

  /** Reports an error to the host (and the real console). Identical errors outside behaviors are reported once. */
  report(error: unknown, origin?: ErrorOrigin, fatal = false): void {
    const { message, stack } = errorParts(error)
    if (!origin?.behavior || !origin.entityId) {
      const key = `${message}\n${origin?.hook ?? ''}`
      if (this.reported.has(key) && !fatal) return
      if (this.reported.size < 500) this.reported.add(key)
    }
    const where = origin?.behavior
      ? ` (behavior "${origin.behavior}"${origin.hook ? `, ${origin.hook}` : ''}${origin.entityName ? `, entity "${origin.entityName}"` : ''})`
      : ''
    this.options.printError(`[game] ${message}${where}`, error)
    this.host.error(message, stack, origin, fatal)
    if (fatal) this.showFatal(message)
  }

  warn(message: string): void {
    console.warn(message)
  }

  private showFatal(message: string): void {
    const box = document.createElement('div')
    Object.assign(box.style, {
      position: 'absolute',
      left: '16px',
      right: '16px',
      bottom: '16px',
      padding: '12px 14px',
      borderRadius: '8px',
      background: 'rgba(120, 20, 30, 0.85)',
      font: '13px/1.45 ui-monospace, Consolas, monospace',
      whiteSpace: 'pre-wrap',
    })
    box.textContent = `The game could not continue:\n${message}`
    this.ui.appendChild(box)
  }

  // --- Game API -----------------------------------------------------------------------------

  get scene() {
    // Custom code can inspect the studio map or render directly, before a frame runs.
    // A scene with a sky, fog or look has light of its own.
    if (!this.view.look?.active3d) this.view.ensureStudioEnvironment()
    return this.view.scene
  }
  get renderer() {
    return this.view.renderer
  }
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.active
  }
  get time() {
    return this.clock
  }
  /** `game.save`: saved progress and kept values. */
  /** `game.settings`: the player's volumes, full screen and keys (runtime/settings.ts). */
  get settings(): GameSettings {
    return settingsApi(this)
  }
  get save(): SaveData {
    return (this.saveApi ??= createSaveApi(this))
  }

  // --- pause (the game's own; the editor's Play pause is `clock.paused`) -----------------------

  get paused(): boolean {
    return this.clock.held
  }

  pause(): void {
    if (this.clock.held) return
    this.clock.held = true
    this.soundSystem.setGamePaused(true)
    // The mouse is let go so a menu can be clicked; it is caught again on resume.
    this.lockedBeforePause = this.input.pointerLocked
    if (this.lockedBeforePause) this.input.unlockPointer()
    this.input.forgetEdges()
    this.needsRender = true
    // The editor offers "Press F6 to change something" while the game's own pause menu is up.
    this.host.post({ type: 'game-paused', paused: true })
  }

  resume(): void {
    if (!this.clock.held) return
    this.clock.held = false
    this.soundSystem.setGamePaused(false)
    this.input.forgetEdges()
    if (this.lockedBeforePause) this.input.lockPointer()
    this.lockedBeforePause = false
    this.host.post({ type: 'game-paused', paused: false })
  }
  /** The scene's terrain (the first one), or null. */
  /** Effects and weather step by the game time that passed and get ready for `camera` (world matrices are current here). */
  private prepareEffects(camera: PerspectiveCamera | OrthographicCamera, still = false): void {
    // The environment may change from anywhere (scene load, sliders, the editor): weather and wind follow it.
    if (this.environment && this.environment !== this.effectsEnvironment) {
      this.effectsEnvironment = this.environment
      this.effectsHost.setEnvironment(this.environment, this.sceneMode)
    }
    if (!still) {
      const dt = this.world.stepEffects()
      this.effects.update(dt)
      // 2D water: waves step with game time; things moving through it make them.
      this.water.update(dt)
    }
    if (this.view.look) this.view.look.water.time = this.water.time
    const component = this.activeComponent
    const pixel = this.sceneMode === '2d' && !!component && component.projection === 'orthographic' && component.pixelPerfect ? component.pixelsPerUnit : 0
    this.effectsHost.prepare(camera, { scene: this.view.scene, renderer: this.view.renderer, quality: this.view.look?.quality ?? 'medium', pixelsPerUnit: pixel, weatherTime: this.clock.elapsed, surfaceInterval: 1 })
    // Strong bends of the whole picture (shockwaves) follow the player's "Shaking and flashing".
    if (this.view.look) this.view.look.distortion.calm = shakingScale(this.settings.get(SHAKING_SETTING, 'full'))
  }

  material(ref: string): MeshStandardMaterial {
    if (typeof ref !== 'string' || !ref) throw new TypeError('game.material(ref) needs a material reference like "builtin:mossy-stone" or "assets/materials/wall.material.json".')
    return this.materials.get(ref)
  }
  /** `game.sound`. */
  get sound(): Sounds {
    return this.soundSystem
  }
  /** `game.music`. */
  get music(): Music {
    return this.soundSystem.music
  }
  /** `game.inventory`: the gameplay kit's counters and items, kept for the whole run (gameplay/kit.ts). */
  get inventory(): Inventory {
    return inventoryOf(this)
  }
  /** `game.inventories`: the project's inventory kinds as the player and others hold them (runtime/data). */
  get inventories(): Inventories {
    return this.data.inventories
  }
  /** `game.nav`: the navmesh of a 3D scene (runtime/nav). */
  readonly nav: Navigation = navigationApi(this)
  get terrain(): Terrain | null {
    return this.world.firstTerrain()
  }
  /** The scene's tilemap (the first one), or null. */
  get tilemap(): Tilemap | null {
    return this.world.firstTilemap()
  }
  get entities(): readonly Entity[] {
    return [...this.world.list]
  }

  setCamera(camera: Entity | PerspectiveCamera | OrthographicCamera): void {
    if (camera instanceof EntityImpl) {
      if (!camera.camera) throw new Error(`game.setCamera: entity "${camera.name}" has no camera component.`)
      this.useCamera(camera.camera, (camera.components as Components).camera, camera)
    } else if (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera) {
      this.useCamera(camera, undefined, null)
    } else {
      throw new TypeError('game.setCamera(camera) needs an entity with a camera component or a THREE.PerspectiveCamera / OrthographicCamera.')
    }
  }

  onDraw(draw: DrawFunction): () => void {
    return this.ownDrawing.add(draw)
  }

  private useCamera(camera: PerspectiveCamera | OrthographicCamera, component: CameraComponent | undefined, entity: EntityImpl | null): void {
    this.active = camera
    this.activeComponent = component
    this.activeEntity = entity
    this.fitActiveCamera()
    this.needsRender = true
  }

  /** Fits the active camera to the view (pixel-perfect cameras work in device pixels). */
  private fitActiveCamera(size: { width: number; height: number } = this.view): void {
    const ratio = this.view.renderer.getPixelRatio()
    fitCameraToView(this.active, Math.floor(size.width * ratio), Math.floor(size.height * ratio), this.activeComponent)
  }

  pointerToWorld(target = new Vector3(), planeZ = 0): Vector3 {
    const camera = this.active
    const ndc = this.input.pointerNdc
    const { origin, direction } = this._pointerRay
    camera.updateMatrixWorld()
    if (camera instanceof OrthographicCamera) {
      origin.set(ndc.x, ndc.y, -1).unproject(camera)
      direction.set(0, 0, -1).transformDirection(camera.matrixWorld)
    } else {
      origin.setFromMatrixPosition(camera.matrixWorld)
      direction.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(origin).normalize()
    }
    // Where the pointer's ray crosses the plane z = planeZ (or the point on the near plane when parallel).
    if (Math.abs(direction.z) < 1e-9) return target.copy(origin)
    const t = (planeZ - origin.z) / direction.z
    return target.copy(origin).addScaledVector(direction, t)
  }

  getEntity(id: string): Entity | null {
    return this.world.getEntity(id)
  }
  findByName(name: string): Entity | null {
    return this.world.findByName(name)
  }
  findByTag(tag: string): Entity[] {
    return this.world.findByTag(tag)
  }
  findByBehavior(behavior: Behavior<any, any> | string): Entity[] {
    return this.world.findByBehavior(behavior)
  }
  spawn(source: EntitySpec | Entity | string, options?: SpawnOptions): Entity {
    // A string is a reusable object: "assets/objects/crate" (the .object.json may be left out).
    if (typeof source === 'string') return this.world.spawn(this.objects.spec(source), options, { template: normalizeObjectPath(source) })
    return this.world.spawn(source, options)
  }
  after(seconds: number, fn: () => void): () => void {
    return this.timers.after(seconds, fn)
  }
  every(seconds: number, fn: () => void): () => void {
    return this.timers.every(seconds, fn)
  }
  tween<T extends object>(target: T, to: TweenTo<T>, options?: TweenOptions<T>): Tween {
    return this.tweens.tween(target, to, options)
  }
  chain(steps: readonly TweenStep[], options?: TweenGroupOptions): Tween {
    return this.tweens.chain(steps, options)
  }
  parallel(steps: readonly TweenStep[], options?: TweenGroupOptions): Tween {
    return this.tweens.parallel(steps, options)
  }
  sequence(target: Entity | string): SequencePlayer | null {
    return this.sequences.of(target)
  }
  /** A sequence's screen cover (under the scene-change cover): the fade box as before, or a transition's moment (`style`). */
  private setSequenceFade(amount: number, color: string, style?: string): void {
    this.transitions.sequenceCover(amount, color, style)
  }
  /** `game.transition`: covering and uncovering the view from game code. */
  get transition(): ScreenTransition {
    return this.transitions.gameApi
  }
  url(path: string): string {
    return projectUrl(path)
  }

  addUI(content: string | HTMLElement): HTMLElement {
    let element: HTMLElement
    if (typeof content === 'string') {
      const template = document.createElement('template')
      template.innerHTML = content.trim()
      const first = template.content.firstElementChild
      if (template.content.childElementCount === 1 && first instanceof HTMLElement) element = first
      else {
        element = document.createElement('div')
        element.append(template.content)
      }
    } else if (content instanceof HTMLElement) {
      element = content
    } else {
      throw new TypeError('game.addUI(content) needs an HTML string or an HTMLElement.')
    }
    // Tagged with what made it (its object, behavior and number), so it can be clicked and placed by hand in the paused game.
    const owner = currentOwner() ?? this.persistent
    const index = this.uiCounts.get(owner) ?? 0
    this.uiCounts.set(owner, index + 1)
    const maker = owner instanceof BehaviorInstance ? owner : null
    tagCodeUi(element, maker ? maker.entity.id : '', maker ? maker.name : '', index)
    this.ui.appendChild(element)
    // Placed by hand (the object's `uiPlace`): it shows there from the start.
    const place = maker ? uiPlaceOf(maker.entity.components)?.[uiPlaceKey(maker.name, index)] : undefined
    if (place) applyUiPlace(element, place, this.view)
    owner.own(() => element.remove())
    return element
  }

  // --- scenes -------------------------------------------------------------------------------

  /**
   * `options.fade`: fade out, load, fade in. Kit-internal: `covered` runs once the view is covered,
   * before the old scene goes (the run's state for the new one); `instant`: covered at once.
   */
  loadScene(path: string, options?: SceneLoadOptions & { covered?: () => void; instant?: boolean }): Promise<void> {
    if (typeof path !== 'string' || !path.endsWith('.scene.json')) {
      return Promise.reject(new Error(`game.loadScene(path) needs a scene file path like "scenes/level2.scene.json" (got ${JSON.stringify(path)}).`))
    }
    const fade = loadTransitionOf(options, sceneTransition(this), (message) => this.warn(`game.loadScene: ${message}`))
    const covered = typeof options?.covered === 'function' ? options.covered : null
    this.loading = true
    this.loads++
    const run = this.loadChain.then(async () => {
      // The world stands still (`loading`) while the view fades out; the new scene shows once it is built.
      if (fade) await this.coverScreen(fade, options?.instant === true)
      if (covered) {
        try {
          covered()
        } catch (error) {
          this.report(error, { hook: 'loadScene' })
        }
      }
      try {
        await this.doLoad(path)
      } finally {
        if (fade) this.uncoverScreen(fade)
      }
    })
    this.loadChain = run.catch(() => {})
    return run
  }

  /** Covers the view with a transition (a legacy fade: half its time; at once with `instant`). Resolves when covered. */
  coverScreen(transition: TransitionSpec | FadeSpec, instant = false): Promise<void> {
    const spec = 'kind' in transition ? transition : fadeTransition(transition)
    return this.transitions.cover(spec, instant)
  }

  /** Uncovers the view once the new scene's first frames are drawn. */
  private uncoverScreen(transition: TransitionSpec): void {
    this.transitions.uncoverAfterFrames(transition)
  }

  private async sceneText(path: string): Promise<string> {
    try {
      const response = await fetch(projectUrl(path))
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`HTTP ${response.status}`)
      }
      return await response.text()
    } catch (error) {
      throw new Error(`Could not read scene "${path}": ${errorParts(error).message}. Check that the file exists.`)
    }
  }

  /** Another scene's objects beside what is running, under one new object (scene-add.ts). */
  async addScene(path: string, options?: SpawnOptions): Promise<Entity> {
    if (typeof path !== 'string' || !path.endsWith('.scene.json')) throw new Error(`game.addScene(path) needs a scene file path like "scenes/room.scene.json" (got ${JSON.stringify(path)}).`)
    const running = this.sceneDoc
    const owner = currentOwner()
    const parsed = parseScene(await this.sceneText(path))
    if (!parsed.ok) throw new Error(`Scene "${path}" is not valid:\n${parsed.error}`)
    const doc = await this.objects.expandScene(parsed.doc)
    await this.world.preload(doc)
    if (this.sceneDoc !== running) throw new Error(`game.addScene("${path}"): the game went on to another scene while it was read, so it was not added.`)
    const make = () => this.world.spawn(sceneSpec(doc, (id) => !!this.world.getEntity(id), (name) => this.options.registry.byName.get(name)?.info.params), options, { template: path })
    return owner ? withOwner(owner, make) : make()
  }

  /** What game code will make later, ready before it is first seen (preload.ts). */
  async preload(names: string | readonly string[]): Promise<void> {
    const plan = preloadPlan(typeof names === 'string' ? [names] : names, (path) => this.objects.parts(path))
    if (this.loading) {
      // Asked for while the scene is built: made ready with what the scene names itself, before the first frame.
      return new Promise((done) => this.asked.push({ plan, done }))
    }
    await this.makeReady([plan])
    this.effects.endWarm()
  }

  private asked: { plan: PreloadPlan; done: () => void }[] = []

  private async makeReady(plans: readonly PreloadPlan[], more: WarmList = { effects: [], sounds: [] }): Promise<number> {
    const entities = plans.flatMap((p) => p.entities)
    const used = sceneWarmList({ entities }, (name) => this.options.registry.byName.get(name)?.info, { effects: 1000, sounds: 1000 })
    const effects = [...new Set([...more.effects, ...plans.flatMap((p) => p.effects), ...used.effects])]
    if (entities.length) await this.world.preload({ entities } as SceneDoc)
    await this.effects.warm(effects).catch(() => undefined)
    const carried = effects.map((e) => this.soundSystem.effectSoundRef(effectRef(e))).filter((s): s is string => !!s)
    const sounds = [...new Set([...more.sounds, ...plans.flatMap((p) => p.sounds), ...used.sounds, ...carried])]
    const heard = this.soundSystem.preload(sounds).catch(() => undefined)
    if (!this.loading) {
      if (this.effects.warmedCount) this.view.compileSoon(this.effects.warming)
      await heard
    }
    return sounds.length
  }

  private async doLoad(path: string): Promise<void> {
    // Let the current frame finish before tearing the scene down.
    await Promise.resolve()
    this.loading = true
    try {
      this.effects.clear()
      this.water.reset()
      this.impact.reset()
      this.sequences.clear()
      this.world.destroyAll()
      this.effectsHost.invalidate()
      this.activeEntity = null
      const text = await this.sceneText(path)
      const t0 = performance.now()
      const parsed = parseScene(text)
      if (!parsed.ok) throw new Error(`Scene "${path}" is not valid:\n${parsed.error}`)
      // Copies of reusable objects become their root and parts (shared/objects/link.ts).
      const doc = await this.objects.expandScene(parsed.doc)
      const t1 = performance.now()
      // Sprites show (and `auto` colliders fit them) from the first frame.
      const preview = !this.firstFrameAt ? this.options.openingAtlas : undefined
      const warm = sceneWarmList(doc, (name) => this.options.registry.byName.get(name)?.info)
      const loading = this.world.preload(doc, preview)
      warmPhysics()
      if (this.options.editor && warm.effects.length) {
        // Overlap a small, local read with the level's other images. The
        // generated pixels are optional and never part of a shipped game.
        const mark = this.options.markStartup
        const atlas = prepareParticleAtlas(async () => {
          mark?.('particlesRequested')
          const response = await fetch('engine/' + PARTICLE_ATLAS_FILE, { signal: AbortSignal.timeout(100) })
          if (!response.ok) {
            await response.body?.cancel()
            throw new Error('No particle atlas')
          }
          return new Uint8Array(await response.arrayBuffer())
        }).then(ready => mark?.(ready ? 'particlesReady' : 'particlesMiss'))
        await Promise.all([loading, atlas])
      } else await loading
      const t2 = performance.now()
      await this.view.prepareStudio?.(doc.environment, doc.mode)
      this.startScene(path, doc)
      this.world.prepareModels()
      const t3 = performance.now()
      // What the scene will spawn and play the first time something happens (a coin's sparkle and chime):
      // built and decoded now, so that moment doesn't freeze (runtime/warm.ts).
      // So is what game code asked for (`game.preload`).
      const sounds = await this.makeReady(this.asked.map((a) => a.plan), warm)
      const t4 = performance.now()
      // Shaders compile in the background, several at once, before the first frame (not one by one inside it).
      const compiled = await this.view.precompile?.(this.active, this.prepareRender, (ms) => this.materials.whenSettled(ms), { onProgress: this.options.onProgress }).catch(() => undefined)
      this.effects.endWarm()
      this.opening = true
      this.lastLoad = { parseMs: t1 - t0, preloadMs: t2 - t1, buildMs: t3 - t2, warmMs: t4 - t3, warmed: { effects: this.effects.warmedCount, sounds }, compileMs: performance.now() - t4, programs: compiled?.programs ?? 0 }
    } catch (error) {
      this.report(error, undefined, true)
      throw error
    } finally {
      this.loading = false
      for (const { done } of this.asked.splice(0)) done()
    }
  }

  /** A scene was built and its first update has not run yet. */
  private opening = false
  private loads = 0

  /**
   * The first update of a scene is where game code builds a good part of it (levels, crowds, effects). The
   * shaders of that are made before anything is shown, like the scene's own: the game stands still at that very
   * first moment instead of opening with things missing. Then its first frame is drawn, and a graphics driver
   * that is slow with new shaders gets the time to really do so. Whether there was anything to wait for.
   */
  private finishOpening(): boolean {
    this.opening = false
    if (this.options.replay) return false
    const { view } = this
    const more = view.changedSince?.() === true
    const draw = () => {
      if (view.drawFirst) return view.drawFirst(() => this.render(), OPENING_MS)
      this.render()
      return null
    }
    const behind = more ? null : draw()
    if (!more && !behind) return true
    this.loading = true
    const load = this.loads
    const opened = async () => {
      try {
        // (Another scene was asked for in that first update: that one instead.)
        if (load !== this.loads) return
        if (more) {
          await view.precompile(this.active, this.prepareRender, (ms) => this.materials.whenSettled(ms), { again: true, timeoutMs: OPENING_MS, onProgress: this.options.onProgress })
          await draw()
        } else await behind
      } catch {
        // What fails here fails (and is reported) when it is drawn.
      } finally {
        if (load === this.loads) this.loading = false
        this.clock.resetFrameTime()
      }
    }
    this.loadChain = this.loadChain.then(opened)
    return true
  }

  /** Builds a parsed scene and starts it. */
  startScene(path: string, doc: SceneDoc): void {
    this.scenePath = path
    this.sceneDoc = doc
    this.sceneMode = doc.mode
    this.physics.planar = doc.mode === '2d'
    this.physics.gravity.set(doc.gravity[0], doc.gravity[1], doc.gravity[2])
    // A 2D scene without gravity is seen from above: particles that land use a fake height there.
    this.effectsHost.topDown = doc.mode === '2d' && Math.hypot(doc.gravity[0], doc.gravity[1], doc.gravity[2]) < 1e-6
    // "Sort by where things stand" (render/sprites/stand-sort.ts): draw order only.
    this.view.scene.userData.sort2d = doc.mode === '2d' && doc.sort2d === 'feet' ? 'feet' : 'depth'
    this.environment = doc.environment
    this.effectsHost.setLayers(doc.mode === '2d' ? doc.layers : undefined)
    this.sky.reset()
    this.view.setEnvironment(doc.environment, doc.mode)
    // 2D layers (parallax, light, mixing): see render/layers2d.
    this.layers.reset()
    this.view.look?.setLayers(layerSceneInfo(doc))
    // A new scene starts unpaused.
    if (this.clock.held) this.resume()
    this.clock.reset()
    this.timers.rebase(0)
    // The run as this scene starts (its inventory): starting the level over puts it back (gameplay/loop.ts).
    sceneEntered(this)
    // A saved game being continued puts the run back now (gameplay/progress.ts).
    enterScene(this)
    this.world.load(doc)
    sceneBuilt(this)
    this.sliders.sceneStarted()
    this.soundSystem.sceneStarted(doc.environment, doc.mode, this.world.findByBehavior('ThirdPersonCharacter').length + this.world.findByBehavior('FirstPersonCharacter').length > 0)
    this.pickCamera()
    this.needsRender = true
    this.editHost?.sceneStarted()
    this.hudBoxes?.refresh()
    this.host.post({ type: 'started', scene: path })
  }

  /** First enabled camera entity in document order, else a default camera framing the scene. */
  private pickCamera(): void {
    const entity = this.world.cameraEntities.find((e) => e.active && e.camera)
    if (entity?.camera) {
      this.useCamera(entity.camera, (entity.components as Components).camera, entity)
      return
    }
    if (this.sceneMode === '2d') {
      this.frameDefaultCamera2d()
      this.useCamera(this.defaultCamera2d, undefined, null)
      return
    }
    this.frameDefaultCamera()
    this.useCamera(this.defaultCamera, undefined, null)
  }

  private frameDefaultCamera(): void {
    const box = new Box3()
    const all = new Box3()
    this.world.root.updateMatrixWorld(true)
    this.world.root.traverseVisible((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const b = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld)
      all.union(b)
      const entity = this.world.getEntity(mesh.userData.entityId as string)
      if ((entity?.components as Components | undefined)?.mesh?.shape !== 'plane') box.union(b)
    })
    const bounds = box.isEmpty() ? all : box
    const sphere = bounds.isEmpty() ? new Sphere(new Vector3(), 5) : bounds.getBoundingSphere(new Sphere())
    const radius = Math.max(1, sphere.radius)
    const distance = radius / Math.sin((this.defaultCamera.fov * Math.PI) / 360) + 1
    const direction = new Vector3(0.6, 0.5, 1).normalize()
    this.defaultCamera.position.copy(sphere.center).addScaledVector(direction, distance)
    this.defaultCamera.lookAt(sphere.center)
    this.defaultCamera.far = Math.max(2000, distance * 4)
  }

  /** 2D without a camera entity: look along -Z at everything, from the front. */
  private frameDefaultCamera2d(): void {
    const bounds = new Box3().setFromObject(this.world.root)
    const center = bounds.isEmpty() ? new Vector3() : bounds.getCenter(new Vector3())
    const size = bounds.isEmpty() ? new Vector3(10, 10, 0) : bounds.getSize(new Vector3())
    const camera = this.defaultCamera2d
    camera.position.set(center.x, center.y, Math.max(bounds.isEmpty() ? 0 : bounds.max.z, 0) + 100)
    camera.quaternion.identity()
    const half = Math.max(1, size.y / 2 + 0.5, (size.x / 2 + 0.5) / Math.max(0.1, this.view.aspect))
    camera.top = half
    camera.bottom = -half
    camera.zoom = 1
    camera.updateProjectionMatrix()
  }

  private onResize(_width: number, _height: number): void {
    // GameRenderer reports its first size from inside its constructor, before `this.view` is set;
    // cameras are fitted when they become active anyway.
    if (!this.view) return
    this.fitActiveCamera()
    this.needsRender = true
    // Code-made UI placed by hand shifts by % of the view.
    for (const element of this.ui.querySelectorAll<HTMLElement>('[data-ui-placed]')) {
      const owner = this.world.getEntity(element.dataset.uiOwner ?? '')
      if (owner) placeCodeUi(this.ui, owner, this.view)
    }
    this.picture?.resized()
    this.editHost?.resized()
    this.hudBoxes?.refresh()
    if (this.running && !this.loading) this.render()
  }

  private pictureLayout(): PictureLayout {
    return new PictureLayout({
      size: () => ({ width: this.view.width, height: this.view.height }),
      camera: () => this.active,
      cameraObject: () => {
        const entity = this.activeEntity
        if (!entity || entity.destroyed) return null
        return { position: entity.position, quaternion: entity.quaternion, behaviors: entity.instances.filter((i) => i.live).map((i) => i.hooks) }
      },
      fit: (size) => this.fitActiveCamera(size),
      still: () => this.clock.paused || this.clock.held || this.clock.scale === 0,
      loading: () => this.loading,
      frames: () => this.drawnFrames,
      draw: () => (this.needsRender = true),
      boxes: () => {
        try {
          return collectHudBoxes(this.ui as unknown as HudElement, (e) => getComputedStyle(e as unknown as Element) as unknown as HudStyle)
        } catch {
          return []
        }
      },
      answer: (requestId, size, boxes) => this.host.post({ type: 'picture', requestId, size, boxes }),
      ended: () => {
        this.hudBoxes?.refresh()
        this.needsRender = true
      },
    })
  }

  // --- host -------------------------------------------------------------------------------

  private onHostMessage(message: HostMessage): void {
    if (isEditMessage(message)) {
      this.routeEdit(message)
      return
    }
    switch (message.type) {
      case 'pause':
        this.clock.paused = true
        this.soundSystem.setPaused(true)
        break
      case 'resume':
        this.clock.paused = false
        this.clock.resetFrameTime()
        this.soundSystem.setPaused(false)
        break
      case 'set-audio':
        this.soundSystem.setHost(message.muted === true, typeof message.volume === 'number' ? message.volume : 1)
        break
      case 'set-setting':
        // The person changed one of the player's settings from the editor (Play menu): kept like the player's own.
        if (typeof message.key === 'string' && message.key) this.settings.set(message.key, message.value)
        break
      case 'set-save':
        // The editor cleared (or replaced) the saved progress: Play menu › Clear saved progress.
        this.saves.replace(typeof message.data === 'string' ? message.data : null)
        break
      case 'replay-advance':
        this.replayClock?.request(message.requestId, message.ticks)
        break
      case 'check-speed':
        if (this.options.editor && [1, 1.5, 2].includes(message.speed)) this.checkSpeed = message.speed
        break
      case 'closing':
        // Stop in the editor: the game's quit. It saves, then freezes at once (no more frames, timers
        // or sound) while its hidden frame waits a moment to be removed.
        this.quitSave()
        this.flushTrace()
        this.freeze()
        break
      case 'step':
        if (this.clock.paused) this.stepRequested = true
        break
      case 'set-params':
        if (typeof message.entityId === 'string' && typeof message.behavior === 'string') {
          // Changed by hand in the paused game: the behavior hears `edited` (a style shows at once), and a frame is drawn.
          if (this.clock.paused) this.world.editParams(message.entityId, message.behavior, message.params ?? {})
          else this.world.setParams(message.entityId, message.behavior, message.params ?? {})
          this.needsRender = true
        }
        break
      case 'set-data':
        // A table or inventory changed in the editor: game code reads the new values from now on.
        if (typeof message.path === 'string') {
          this.data.fromHost(message.path, message.doc ?? null)
          this.needsRender = true
        }
        break
      case 'set-path':
        if (typeof message.entityId === 'string') this.world.setPath(message.entityId, message.path)
        break
      case 'set-joint':
        if (typeof message.entityId === 'string') this.world.setJoint(message.entityId, message.joint)
        break
      case 'set-sequence': {
        const entity = typeof message.entityId === 'string' ? this.world.setSequence(message.entityId, message.sequence) : null
        if (entity) this.sequences.changed(entity)
        break
      }
      case 'set-sliders': {
        const error = this.sliders.fromHost(message.sliders, message.live === true)
        if (error) this.warn(`The editor sent sliders that are not valid: ${error}`)
        break
      }
      case 'set-controls':
        this.applyHostControls(message.controls)
        break
      // The Tuning panel: a button pressed (runs at once, also while paused), the screen filter files.
      case 'slider-press':
        if (typeof message.id === 'string' && this.running) {
          const { handlers, failed } = this.sliders.press(message.id)
          this.needsRender = true
          this.host.post({ type: 'slider-pressed', id: message.id, handlers, failed: failed.slice(0, 3).map((f) => f.slice(0, 300)) })
        }
        break
      case 'set-filters':
        this.look.fromHost(message.filters)
        break
      // Live numbers (Play in the editor): a value written in the code changed by hand; behaviors started again.
      case 'set-live-value': {
        const table = (globalThis as { __foliageLive?: LiveTable }).__foliageLive
        const { id, value } = message
        if (!table || typeof id !== 'string' || id.length > 400) break
        if (typeof value !== 'boolean' && typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) break
        let reads = table.set(id, value)
        const shown = message.shown
        if (shown?.css && typeof shown.css.property === 'string') {
          // The style sheet on the page has the new color now: nothing needs to start again.
          if (swapShownColors(this.ui.ownerDocument.querySelectorAll('style'), shown.css, String(shown.from), String(shown.to))) reads = 'live'
        } else if (shown && typeof shown.from === 'string' && typeof shown.to === 'string') {
          if (swapShownWords(this.ui, shown.from, shown.to)) reads = 'live'
          this.screens.swapWords(shown.from, shown.to)
        }
        this.needsRender = true
        if (message.report === true) {
          const file = id.slice(0, Math.max(0, id.indexOf('#')))
          const behaviors = [...this.options.registry.byName.values()].filter((b) => b.info.source === file).map((b) => b.info.name).slice(0, 40)
          this.host.post({ type: 'live-value-applied', id, reads, behaviors })
        }
        break
      }
      case 'swap-words':
        if (typeof message.from !== 'string' || typeof message.to !== 'string') break
        swapShownWords(this.ui, message.from, message.to)
        this.screens.swapWords(message.from, message.to)
        this.needsRender = true
        break
      case 'restart-behaviors': {
        if (!Array.isArray(message.names) || !this.running) break
        const names = message.names.filter((n): n is string => typeof n === 'string').slice(0, 40)
        const { restarted, failed } = this.world.restartBehaviors(names)
        this.needsRender = true
        this.host.post({ type: 'behaviors-restarted', names, restarted, failed })
        break
      }
      case 'input':
        if (Array.isArray(message.events)) {
          this.input.applySynthetic(message.events)
          if (message.events.some((event) => event?.kind === 'release-all')) this.hands?.letGo()
        }
        break
      case 'hands':
        void this.playHands().then((hands) => hands.ask(message.requestId, message.ask)).catch((error) => {
          this.host.post({ type: 'hands', requestId: message.requestId, ok: false, said: errorParts(error).message })
        })
        break
      case 'compare-quality':
        this.host.post({ type: 'quality-comparison', requestId: message.requestId, result: this.compareQuality() })
        break
      case 'profile':
        frameProfile.gpu = message.gpu === true
        break
      case 'files-changed':
        if (Array.isArray(message.paths)) {
          for (const path of message.paths.slice(0, 200)) {
            if (typeof path !== 'string') continue
            // The game palette: built-in tiles and 2D kit sprites are drawn again in its colors (they listen for it).
            if (path === PALETTE_FILE) {
              void applyPaletteFile(async (file) => {
                const response = await fetch(projectUrl(file), { cache: 'no-store' })
                if (response.ok) return response.text()
                await response.body?.cancel()
                return null
              }).then((problem) => {
                if (problem) this.warn(problem)
                this.needsRender = true
              })
              continue
            }
            this.sprites.invalidate(path)
            this.view.look.invalidateFile(path)
            if (this.tilemaps.concerns(path)) void this.tilemaps.invalidate(path)
            if (this.terrains.concerns(path)) void this.terrains.invalidate(path).then(() => this.world.flushTerrainPhysics())
            else this.world.terrainFileChanged(path)
            this.materials.invalidate(path)
            this.effectAssets.invalidate(path)
            this.soundSystem.assets.invalidate(path)
            if (isObjectPath(path)) {
              // Copies already made take the change too; the next ones are made from the new version.
              const were = this.objects.spawnedFrom(path)
              void this.objects.invalidate(path).then(() => {
                for (const [file, before] of were) {
                  const after = this.objects.partsOf(file)
                  if (after) followOriginal(this.world, file, before, after)
                }
                this.needsRender = true
              })
            }
          }
        }
        break
      case 'set-tilemap':
        // A tile map changed in the editor (settings, painting, undo, Claude): the running or paused game shows it at once.
        if (typeof message.path === 'string') {
          this.tilemaps.applyLive(message.path, message)
          this.needsRender = true
        }
        break
      case 'capture':
        // Continue and other scene changes suspend drawing. Reading the WebGL buffer
        // now gives a cleared frame. Wait for the new scene's first animated frame.
        if (this.running && this.loading) this.loadingCaptures.push(message)
        else this.host.post({ type: 'capture', requestId: message.requestId, image: this.captureAt(message.size ?? null, message.maxSize) })
        break
      case 'picture':
        if (this.picture) this.picture.request(message.requestId, message.size, message.home)
        else this.host.post({ type: 'picture', requestId: message.requestId, size: { width: this.view.width, height: this.view.height }, boxes: [] })
        break
      case 'reach': {
        const requestId = message.requestId
        const none: ReachFacts = { things: [], ui: [], places: [] }
        const look = this.reach && !this.loading ? this.reach.look(this.paused) : Promise.resolve(none)
        void look.catch(() => none).then((facts) => this.host.post({ type: 'reach', requestId, facts }))
        break
      }
      case 'placement': {
        const requestId = message.requestId
        const report = () => {
          let lines: string[] = []
          try {
            // Colliders made since the last physics step (a tileset that arrived while a title card holds the game at
            // time scale 0, or the paused game) are not in the queries yet: everything on them "fell out of the world".
            if (this.paused || this.time.scale === 0) {
              this.world.flushTilemapPhysics()
              this.physics.refreshQueries()
            }
            if (this.sceneDoc && !this.loading) lines = placementReport({ doc: this.sceneDoc, world: this.world, physics: this.physics, reachability: tileReachability, pits: tilePits })
          } catch (error) {
            lines = [`(the placement check failed: ${errorParts(error).message})`]
          }
          this.host.post({ type: 'placement', requestId, lines })
        }
        // A map's own tilesets decide what is ground: checked before they arrive, everything on them
        // "falls out of the world". Wait for them (a few seconds at most), and for their colliders.
        if (!this.world.tilemapsLoading) report()
        else {
          const started = performance.now()
          const wait = () => {
            if (this.world.tilemapsLoading && performance.now() - started < 4000) return void setTimeout(wait, 50)
            this.world.flushTilemapPhysics()
            setTimeout(report, 120)
          }
          wait()
        }
        break
      }
      case 'try-transition':
        // The editor's "Try it" and Claude's play_game transition: plays on the scene as it is.
        void this.transitions.tryIt(message.transition)
        break
      case 'outlines':
        if (message.on) {
          this.outlines ??= { overlay: new OutlineOverlay(), tiles: true }
          this.outlines.tiles = message.tiles !== false
        } else if (this.outlines) {
          this.outlines.overlay.dispose()
          this.outlines = null
        }
        this.needsRender = true
        if (this.running && !this.loading) this.render()
        break
      case 'navmesh':
        if (message.on) this.navOverlay ??= new NavOverlay(this)
        else {
          this.navOverlay?.dispose()
          this.navOverlay = null
        }
        this.needsRender = true
        if (this.running && !this.loading) this.render()
        break
      case 'snapshot': {
        if (message.subjectsOnly) {
          const clock = this.clock
          const subjects = this.loading || clock.held || this.editCamera || this.outlines || this.navOverlay
            ? [] : projectSubjects(this.world.entities.values(), this.active)
          this.host.post({ type: 'snapshot', requestId: message.requestId, snapshot: {
            scene: this.scenePath, time: clock.elapsed, frame: clock.frame, paused: clock.paused,
            entities: [], truncated: true, subjects,
          } })
          break
        }
        const query = message.reading
        const value = query?.kind === 'score' ? this.screens.data.get('score')
          : query?.kind === 'health' ? healthOf(this.world.getEntity(query.id))?.amount
          : query?.kind === 'counter' ? this.inventory.count(query.name)
          : query?.kind === 'item' ? this.data.inventories.inspectCount(query.inventory, query.item, query.owner)
          : undefined
        // What happened so far arrives first (messages keep their order).
        this.flushTrace()
        this.host.post({
          type: 'snapshot',
          requestId: message.requestId,
          snapshot: {
            ...this.world.snapshot(this.scenePath, this.clock.elapsed, this.clock.frame, this.clock.paused, message.watch),
            gamePaused: this.clock.held,
            ...(typeof value === 'number' && Number.isFinite(value) ? { reading: value } : {}),
          },
        })
        break
      }
    }
  }

  // --- editing the paused game (Play in the editor) ------------------------------------------------

  /** An edit message: to the edit host, loaded on the first one (Play in the editor only; exported games ignore them). */
  private routeEdit(message: HostMessage): void {
    if (this.editHost) {
      this.editHost.handle(message)
      return
    }
    const load = this.options.loadEditHost
    if (!this.options.editor || typeof load !== 'function' || this.frozen) return
    // Nothing to end before editing ever began.
    if (message.type === 'edit' && !message.on && !this.editLoading) return
    this.editQueue.push(message)
    this.editLoading ??= load()
      .then((module) => {
        const create = module.createEditHost as CreateEditHost | undefined
        if (typeof create !== 'function') throw new Error('the edit host module has no createEditHost')
        if (this.frozen) return
        const host = create(this.editContext())
        this.editHost = host
        const queued = this.editQueue
        this.editQueue = []
        for (const m of queued) host.handle(m)
      })
      .catch((error) => {
        this.editQueue = []
        this.report(new Error(`Changing the paused game could not start: ${errorParts(error).message}`), { hook: 'edit' })
      })
  }

  private hands: PlayHands | null = null
  private handsLoading: Promise<PlayHands> | null = null

  /** What agents test the game with (runtime/edit/hands.ts): loaded in the editor on the first call. */
  private playHands(): Promise<PlayHands> {
    this.handsLoading ??= (async () => {
      const load = this.options.loadEditHost
      if (!this.options.editor || typeof load !== 'function') throw new Error('Only in the editor.')
      const create = (await load()).createPlayHands as (context: HandsContext) => PlayHands
      this.hands = create({ game: this, input: this.input, canvas: this.view.canvas, ui: this.ui, camera: () => this.active, post: (message) => this.host.post(message) })
      return this.hands
    })()
    return this.handsLoading
  }

  private editContext(): EditContext {
    return {
      world: this.world,
      physics: this.physics,
      view: this.view,
      ui: this.ui,
      objects: this.objects,
      post: (message) => this.host.post(message),
      gameCamera: () => this.active,
      setEditCamera: (camera) => {
        this.editCamera = camera
        this.needsRender = true
      },
      requestRender: () => {
        this.needsRender = true
      },
      sceneMode: () => this.sceneMode,
      scenePath: () => this.scenePath,
      sceneDoc: () => this.sceneDoc,
      paused: () => this.clock.paused,
      picturing: () => this.picture?.active === true,
      placeUi: (entity) => placeCodeUi(this.ui, entity, this.view),
      warn: (message) => this.warn(message),
    }
  }

  // --- loop -------------------------------------------------------------------------------

  /** Runs the project's game.ts default export under the persistent owner. */
  /** True once the editor sent the controls; they win over the copy of controls.json read at boot. */
  private controlsFromHost = false

  /** Controls sent by the editor (the Controls screen changed, or the game just started). */
  applyHostControls(controls: unknown): void {
    const error = this.input.setControlsFrom(controls)
    if (error) {
      this.warn(`The editor sent controls that are not valid; the previous controls stay in effect:
${error}`)
      return
    }
    this.controlsFromHost = true
  }

  /** Controls read from controls.json at boot, unless the editor already sent newer ones. */
  useControlsFile(loaded: LoadedControls): void {
    if (loaded.error) this.report(new Error(loaded.error), { hook: 'controls.json' })
    if (!this.controlsFromHost) this.input.setControls(loaded.doc)
  }

  async runEntry(entry: Record<string, unknown> | null): Promise<void> {
    const setup = entry?.default
    if (setup === undefined) return
    if (typeof setup !== 'function') {
      this.report(new TypeError('game.ts must export a default function: export default defineGame((game) => { ... }).'), { hook: 'game.ts' })
      return
    }
    try {
      const cleanup = await withOwner(this.persistent, () => (setup as GameSetup)(this))
      if (typeof cleanup === 'function') this.persistent.own(cleanup as () => void)
    } catch (error) {
      this.report(error, { hook: 'game.ts' })
    }
  }

  start(): void {
    if (this.running || this.frozen) return
    this.running = true
    this.statsStart = performance.now()
    this.schedule()
  }

  /** Asks for the next frame: an animation frame, or the timer when those stop coming. */
  private schedule(): void {
    this.rafId = requestAnimationFrame(this.frame)
    clearTimeout(this.timerId)
    this.timerId = setTimeout(this.timerFrame, this.timerFrames ? TIMER_FRAME_MS : FRAME_FALLBACK_MS)
  }

  private readonly frame = (now: number): void => {
    if (!this.running) return
    this.timerFrames = false
    this.runFrame(now)
  }

  private readonly timerFrame = (): void => {
    if (!this.running) return
    cancelAnimationFrame(this.rafId)
    this.timerFrames = true
    this.runFrame(performance.now())
  }

  private runFrame(now: number): void {
    this.schedule()
    if (this.replayClock) {
      const requestId = this.replayClock.pump(this.driveFrame, this.isLoading)
      if (requestId !== undefined) this.host.post({ type: 'replay-advanced', requestId })
    } else this.driveFrame(now)
  }

  private readonly driveFrame = (now: number): void => {
    const started = performance.now()
    frameProfile.beginFrame(started)
    stalls.begin(started, frameProfile.totals)
    try {
      this.tick(now)
    } catch (error) {
      // Engine bug or an error outside any behavior: report once, keep going.
      this.report(error, { hook: 'frame' })
    }
    this.picture?.frame()
    const ended = performance.now()
    frameProfile.endFrame(ended)
    stalls.end(ended, frameProfile.totals)
    if (!this.firstFrameAt && !this.loading) {
      this.firstFrameAt = performance.timeOrigin + ended
      this.options.onShown?.()
    }
    this.statsWork += ended - started
    this.statsFrames++
    this.totalFrames++
    if (started - this.statsStart >= STATS_INTERVAL_MS) this.sendStats(started)
  }

  /** New event trace entries to the editor (runtime/trace.ts), when any. */
  private flushTrace(): void {
    const batch = traceOf(this)?.takeUnsent()
    if (batch) this.host.post({ type: 'trace', entries: batch.entries, lost: batch.lost })
  }

  private sendStats(now: number): void {
    this.flushTrace()
    const seconds = (now - this.statsStart) / 1000
    this.host.post({
      type: 'stats',
      stats: {
        fps: Math.round((this.statsFrames / seconds) * 10) / 10,
        frameMs: Math.round((this.statsWork / Math.max(1, this.statsFrames)) * 100) / 100,
        entities: this.world.entities.size,
        bodies: this.physics.bodies.size,
        frames: this.totalFrames,
        breakdown: this.breakdown(seconds),
        audio: this.soundSystem.stats() ?? undefined,
      },
    })
    this.statsStart = now
    this.statsFrames = 0
    this.statsWork = 0
  }

  /** The latest full frame summary (perf/profile.ts), for tools and benchmarks. */
  lastProfile: FrameSummary | null = null
  /** Where the last scene load spent its time (milliseconds), for benchmarks and the devtools console. */
  lastLoad: { parseMs: number; preloadMs: number; buildMs: number; warmMs: number; warmed: { effects: number; sounds: number }; compileMs: number; programs: number } | null = null
  /** When the first frame was drawn (epoch milliseconds; 0 before), for benchmarks. */
  firstFrameAt = 0

  private breakdown(seconds: number): FrameBreakdown {
    const summary = (this.lastProfile = frameProfile.summary(seconds))
    const size = this.view.renderer.getDrawingBufferSize(this._drawingBuffer)
    const stop = stalls.longest()
    return { ...toBreakdown(summary, this.view.look.quality, [size.x, size.y]), ...(stop && { stop }) }
  }

  private readonly isLoading = () => this.loading

  /** One frame of the game loop. Public for tests and tools. */
  tick(now: number): void {
    if (this.loading) return
    const clock = this.clock
    let plan = clock.advance(now, this.checkSpeed)
    this.editHost?.frame()
    if (!this.picture?.active) this.hudBoxes?.frame(now)
    this.reach?.frame()
    let stepped = false
    if (clock.paused) {
      this.opening = false
      if (!this.stepRequested) {
        this.input.endFrame()
        if (this.needsRender) this.render()
        return
      }
      this.stepRequested = false
      stepped = true
      plan = clock.singleStep()
    }
    if (!this.options.replay) this.input.updateGamepads(pollGamepads())
    this.hands?.frame()
    if (!runFrame(this, plan, this.isLoading)) return
    if (this.opening && this.finishOpening()) return
    // Hit-stops end and flashes fade on real time.
    this.impact.frame(clock.unscaledDelta)
    // A slider's value that something changed right back is told to the editor (once).
    this.sliders.afterFrame()
    // Paused by the game: the world doesn't change, so it is drawn only when something asks.
    if (clock.held && !this.needsRender) return
    this.render()
    // A step while editing: the editor's handles follow what moved.
    if (stepped) this.editHost?.stepped()
  }

  private readonly _drawingBuffer = new Vector2()
  private readonly artMotion = new ArtMotion()
  /** Art pixels per unit pixel-art sprites step by this frame (0: screen pixels). */
  private artMotionPpu = 0
  /** Runs after world matrices are updated, right before drawing. */
  private readonly prepareRender = (camera: PerspectiveCamera | OrthographicCamera) => {
    this.world.faceCamera(camera)
    if (this.artMotionPpu > 0) this.artMotion.snap(this.world.activeSpriteViews(), this.artMotionPpu)
    this.world.prepareTerrains(camera, this.view.renderer, this.clock.elapsed)
    // Plants and banners lean with the wind (game.effects.wind) and bend where things pass (before tile maps draw theirs).
    const at = camera.matrixWorld.elements
    this.world.prepareSway(swayWindOf(this.effectsHost.wind), this.effectsHost.topDown, { x: at[12]!, y: at[13]! })
    this.world.prepareTilemaps(camera, this.clock.elapsed)
    setSurfaceQuality(this.view.look.quality)
    this.surfaces.prepare()
    this.prepareEffects(camera, this.comparing)
    // Sound is placed with the final camera of this frame.
    if (!this.comparing && !this.extraView) this.soundSystem.update(Math.min(0.1, this.clock.unscaledDelta))
  }

  private comparing = false
  /** A second view of the same frame (`game.onDraw`): sound stays with the first. */
  private extraView = false
  private readonly ownDrawing: OwnDrawing

  /** The game thread cannot advance between the two pictures. Never run game
   * code, transition callbacks, edit overlays or audio updates for redraws. */
  private compareQuality(): QualityComparison | null {
    if (!this.options.editor || !this.running || this.loading || this.frozen || this.comparing) return null
    const { renderer, look } = this.view
    const camera = this.editCamera ?? this.active
    const started = performance.now()
    this.comparing = true
    try {
      const gl = renderer.getContext()
      const pixel = new Uint8Array(4)
      const projection = camera.projectionMatrix.clone()
      const world = camera.matrixWorld.clone()
      return frameProfile.outsideFrames(() => measureQuality({
        scene: this.scenePath,
        quality: look.quality,
        override: look.explicitQuality,
        setQuality: (value) => {
          look.setQuality(value)
          this.view.applyQuality()
        },
        now: () => performance.now(),
        draw: () => {
          try {
            this.view.render(camera, this.prepareRender, started)
          } finally {
            this.artMotion.restore()
          }
        },
        finish: () => {
          if (gl.isContextLost() || renderer.getRenderTarget() || !camera.projectionMatrix.equals(projection) || !camera.matrixWorld.equals(world)) {
            throw new Error('This view changed during the comparison.')
          }
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
          return [gl.drawingBufferWidth, gl.drawingBufferHeight]
        },
        picture: () => this.captureCanvas(640, false)?.base64 ?? null,
      }))
    } catch {
      return null
    } finally {
      this.comparing = false
      stalls.skip()
      this.statsStart += performance.now() - started
      this.clock.resetFrameTime()
      this.needsRender = true
    }
  }

  private render(): void {
    this.needsRender = false
    this.drawnFrames++
    // The active camera's entity may be gone or disabled: fall back to another camera.
    if (this.activeEntity && (this.activeEntity.destroyed || !this.activeEntity.active)) this.pickCamera()
    try {
      // Look around (editing the paused game) draws from the editor's camera, never pixel-snapped.
      const camera = this.editCamera ?? this.active
      const component = this.activeComponent
      const snap = !this.editCamera && !!component && component.projection === 'orthographic' && component.pixelPerfect && this.active instanceof OrthographicCamera
      const size = this.view.renderer.getDrawingBufferSize(this._drawingBuffer)
      setSpritePixelSnap(snap, size.x, size.y)
      // The camera's "Pixel-art motion": pixel-art sprites drawn in whole art pixels (prepareRender).
      this.artMotionPpu = snap && component?.pixelArtMotion ? component.pixelsPerUnit : 0
      if (this.view.look) this.view.look.filters.time = this.clock.elapsed
      // An effect's shake when no follow camera shakes by itself (not while looking around).
      if (!this.editCamera) this.impact.beforeDraw(camera)
      try {
        // The project may draw the frame itself (own-draw.ts); looking around in the paused game always shows the scene.
        if (this.editCamera || !this.ownDrawing.run()) this.view.render(camera, this.prepareRender)
      } finally {
        this.artMotion.restore()
        this.impact.afterDraw()
      }
      // Pixelate coming in makes its blocks from this frame (read now, while the drawing is intact).
      this.transitions.afterRender()
      if (this.outlines) {
        const lines = colliderLines(this.physics, { tiles: this.outlines.tiles })
        for (const kind of ['solid', 'trigger', 'oneWay'] as const) this.outlines.overlay.set(kind, lines[kind])
        this.outlines.overlay.render(this.view.renderer, camera)
      }
      this.navOverlay?.render(this.view.renderer, camera)
      this.editHost?.afterRender(camera)
      if (this.loadingCaptures.length && this.loadedFrameReady()) {
        for (const { requestId, maxSize } of this.loadingCaptures) {
          this.host.post({ type: 'capture', requestId, image: this.captureCanvas(maxSize, false) })
        }
        this.loadingCaptures.length = 0
      }
    } catch (error) {
      this.report(error, { hook: 'render' })
    }
  }

  /** Only for requests that arrived during a load. The first tick has zero delta,
   * then characters blend out of their bind pose under the scene-change cover.
   * Allow up to a quarter second of that blend, never wait on a paused clock. */
  private loadedFrameReady(): boolean {
    if (this.loading) return false
    const clock = this.clock
    return !!this.replayClock || clock.paused || clock.held || !clock.scale ||
      (clock.elapsed > 0 && (!this.transitions.player.covering || clock.elapsed >= 0.25))
  }

  /** The canvas drawn at a size of its own (a window that is not shown keeps its panel's size), or as it is. */
  private captureAt(size: { width: number; height: number } | null, maxSize: number) {
    if (!size || !this.picture || !this.running) return this.captureCanvas(maxSize)
    return this.picture.instant(size, { width: this.view.width, height: this.view.height }, (s) => this.view.forceSize(s), () => this.captureCanvas(maxSize))
  }

  /** Renders a frame and reads the canvas in the same task (the drawing buffer is intact until it is shown), scaled to maxSize, as JPEG. */
  private captureCanvas(maxSize: number, redraw = true): { mimeType: 'image/jpeg'; base64: string; width: number; height: number } | null {
    try {
      if (!this.running || this.loading) return null
      if (redraw) this.render()
      const source = this.view.canvas
      if (!source.width || !source.height) return null
      const scale = Math.min(1, Math.max(16, Math.min(4096, Math.floor(maxSize) || 1280)) / Math.max(source.width, source.height))
      const out = document.createElement('canvas')
      out.width = Math.max(1, Math.round(source.width * scale))
      out.height = Math.max(1, Math.round(source.height * scale))
      const context = out.getContext('2d')
      if (!context) return null
      context.drawImage(source, 0, 0, out.width, out.height)
      const url = out.toDataURL('image/jpeg', 0.88)
      return { mimeType: 'image/jpeg', base64: url.slice(url.indexOf(',') + 1), width: out.width, height: out.height }
    } catch {
      return null
    }
  }

  /** Stops the game for good, keeping everything as it is: no frames, timers or sound from now on. */
  freeze(): void {
    this.frozen = true
    this.loadingCaptures.length = 0
    this.editHost?.dispose()
    this.editHost = null
    this.editCamera = null
    this.running = false
    cancelAnimationFrame(this.rafId)
    clearTimeout(this.timerId)
    this.clock.paused = true
    try {
      this.soundSystem.setPaused(true)
    } catch {
      // Sound must never keep the game from stopping.
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId)
    clearTimeout(this.timerId)
    this.running = false
    this.sequences.clear()
    this.world.destroyAll()
    this.tweens.clear()
    this.persistent.disposeAll()
    setFallbackOwner(null)
    this.reach?.dispose()
    for (const dispose of this.disposers) dispose()
    this.disposers = []
    this.physics.dispose()
    this.primitives.dispose()
    this.sprites.dispose()
    this.models.dispose()
    this.surfaces.dispose()
    this.materials.dispose()
    this.decoders.dispose()
    this.soundSystem.dispose()
    this.outlines?.overlay.dispose()
    this.navOverlay?.dispose()
    this.editHost?.dispose()
    this.transitions.dispose()
    this.editHost = null
    this.view.dispose()
    this.ui.remove()
  }
}


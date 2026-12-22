/**
 * Test helpers: a scene world with real physics and no DOM or WebGL.
 * Used by the runtime's unit tests (Vitest, Node).
 */
import { PerspectiveCamera } from 'three'
import { validateScene, type SceneDoc } from '@shared/scene'
import type { Entity, Game } from './api'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'
import { GameClock } from './clock'
import { runFrame } from './frame'
import { InputState } from './input'
import { initPhysics, PhysicsWorld } from './physics/world'
import { PrimitiveLibrary } from './render/primitives'
import { SpriteAssets, type SpriteAssetIO } from './render/sprites'
import { ModelAssets, type ModelAssetIO } from './render/models'
import { currentOwner, EventBus, Scope, setFallbackOwner, Timers } from './scope'
import { Tweens } from './tween'
import { Sequences } from './sequence'
import { SceneWorld } from './world'
import { TerrainAssets } from './terrain/runtime'
import { TilemapAssets } from './tilemap/runtime'
import type { ErrorOrigin } from '@shared/play'
import { silentMusic, silentSounds } from './sound/silent'
import { memoryBackend, SaveStore } from './save'
import { attachSettings, settingsApi, SettingsStore, type FullscreenControl } from './settings'
import { attachSaves, createSaveApi, enterScene, sceneBuilt } from './gameplay/progress'
import { findPlayer, sceneEntered } from './gameplay/kit'
import { attachGameData } from './data'
import { dressEntity, refreshWorn } from './gear'
import { isGameDataPath } from '@shared/game-data/format'
import { OWN_TRANSITIONS, type OwnTransitionDraw } from '@shared/transition/format'
import { navigationApi } from './nav'
import { sceneSpec } from './scene-add'
import { setNavBakeBudget } from './nav/navmesh'
import { loadRecast } from './nav/recast'
import { attachScreens } from './ui-doc/screens'

export interface TestGame {
  world: SceneWorld
  physics: PhysicsWorld
  game: Game
  input: InputState
  events: EventBus
  timers: Timers
  tweens: Tweens
  /** `game.sequence` players (runtime/sequence.ts); `fadeAmount` is the screen fade they show. */
  sequences: Sequences
  clock: GameClock
  errors: { message: string; origin?: ErrorOrigin }[]
  /** Elements added with game.addUI. */
  ui: { textContent: string; style: Record<string, string>; removed: boolean }[]
  /** Where the game's save lives (its text after the last write; null: none). */
  saved: { text: string | null }
  /** Where the player's settings live (their text after the last write; null: none). */
  settingsSaved: { text: string | null }
  warnings: string[]
  /** Runs frames of exactly one fixed step each (alpha 1: shown poses equal simulation poses). */
  step(count?: number): void
  /** Runs frames at a refresh rate in Hz through the real clock (0..5 fixed steps per frame, interpolation). */
  frames(hz: number, count: number): void
  dispose(): void
}

export async function createTestGame(
  scene: unknown,
  modules: { path: string; exports: Record<string, unknown> }[] = [],
  options: {
    /** How sprite images and sheets are read (paths are project-relative). Default: every file is missing. */
    spriteIO?: SpriteAssetIO
    /** How model files are read (paths are project-relative). Default: every file is missing. */
    modelIO?: ModelAssetIO
    /** Project files for terrains (terrain descriptions and tiles) by path. */
    files?: ReadonlyMap<string, Uint8Array>
    /** Load tilemaps (descriptions and chunks read from `files`), with their colliders. */
    tilemaps?: boolean
    /** The saved progress the game starts with (JSON text, runtime/save.ts); writes land in `saved`. */
    save?: string | null
    /** The running scene's path (default "scenes/main.scene.json"). */
    scenePath?: string
    /** Other scenes `game.loadScene` can load, by path (the running one reloads from `scene`). */
    scenes?: Record<string, unknown>
    /** The player's settings the game starts with (JSON text, runtime/settings.ts); writes land in `settingsSaved`. */
    settings?: string | null
    /** Full screen as the game sees it (default: none, as in the editor). */
    fullscreen?: FullscreenControl
    /** Play in the editor (saves don't continue by themselves unless at the main scene). */
    editor?: boolean
    /** Game data files by path (`data/items.data.json`, `data/bag.inventory.json`); data files in `files` are read too. */
    data?: Record<string, unknown>
  } = {},
): Promise<TestGame> {
  await initPhysics()
  const parsed = validateScene(scene)
  if (!parsed.ok) throw new Error(parsed.error)
  // Navigation the same on every run, however busy the machine: Recast ready before the
  // first step and each navmesh baked in one go (see setNavBakeBudget).
  setNavBakeBudget(Infinity)
  if (parsed.doc.mode !== '2d') await loadRecast()
  const doc: SceneDoc = parsed.doc
  const errors: TestGame['errors'] = []
  const warnings: string[] = []
  const report = (error: unknown, origin?: ErrorOrigin) => {
    errors.push({ message: error instanceof Error ? error.message : String(error), origin })
  }
  const primitives = new PrimitiveLibrary()
  const missing = () => Promise.reject(new Error('file not found'))
  const sprites = new SpriteAssets({
    url: (path) => path,
    io: options.spriteIO ?? { fetchText: missing, loadImage: missing },
    onError: (asset) => warnings.push(asset.error ?? asset.path),
    onProblems: (asset, problems) => warnings.push(`${asset.path}: ${problems.join('; ')}`),
  })
  const models = new ModelAssets({
    url: (path) => path,
    io: options.modelIO ?? { fetchBinary: missing },
    onError: (asset) => warnings.push(asset.error ?? asset.path),
    onProblems: (asset, problems) => warnings.push(`${asset.path}: ${problems.join('; ')}`),
  })
  const physics = new PhysicsWorld({ warn: (_e, message) => warnings.push(message), geometry: (shape) => primitives.get(shape) })
  const registry = buildRegistry([...modules, ...BUILTIN_MODULES])
  for (const problem of registry.problems) errors.push({ message: problem.message })
  const input = new InputState()
  const events = new EventBus()
  const timers = new Timers()
  const tweens = new Tweens({ entities: () => world.entities.values(), warn: (message) => warnings.push(message) })
  const clock = new GameClock()
  const persistent = new Scope(report)
  setFallbackOwner(persistent)
  const fallbackCamera = new PerspectiveCamera()
  /** The camera `game.setCamera` chose (null: the scene's first active camera). */
  let chosenCamera: { camera: unknown; entity: Entity | null } | null = null
  const saved = memoryBackend(options.save ?? null)
  const settingsSaved = memoryBackend(options.settings ?? null)
  /** Stand-ins for HUD elements (there is no DOM in tests). */
  const ui: { textContent: string; style: Record<string, string>; removed: boolean }[] = []
  let current = { path: options.scenePath ?? 'scenes/main.scene.json', raw: scene, doc }
  /** Builds a scene as the running game does: the kit hears it start, the save is put back, the world is built. */
  const build = (d: SceneDoc) => {
    physics.planar = d.mode === '2d'
    physics.gravity.set(d.gravity[0], d.gravity[1], d.gravity[2])
    sceneEntered(game)
    enterScene(game)
    world.load(d)
    sceneBuilt(game)
  }
  const game = {
    get sceneMode() {
      return current.doc.mode
    },
    get scenePath() {
      return current.path
    },
    /** Loads a scene from `options.scenes` (or the running one again), at once (headless games don't fade). */
    async loadScene(path: string) {
      const raw = options.scenes?.[path] ?? (path === current.path ? current.raw : undefined)
      if (raw === undefined) throw new Error(`Scene "${path}" is not one of the test's scenes.`)
      const next = validateScene(raw)
      if (!next.ok) throw new Error(next.error)
      // As the running game: the current frame finishes before the scene is torn down.
      await Promise.resolve()
      sequences.clear()
      world.destroyAll()
      clock.held = false
      clock.scale = 1
      current = { path, raw, doc: next.doc }
      await world.preload(next.doc)
      build(next.doc)
    },
    /** Adds a scene from `options.scenes` beside the running one. */
    async addScene(path: string, o?: Parameters<SceneWorld['spawn']>[1]) {
      const next = validateScene(options.scenes?.[path])
      if (!next.ok) throw new Error(next.error)
      await world.preload(next.doc)
      return world.spawn(sceneSpec(next.doc, (id) => !!world.getEntity(id), (name) => registry.byName.get(name)?.info.params), o, { template: path })
    },
    preload: async () => undefined,
    get camera() {
      if (chosenCamera && !chosenCamera.entity?.destroyed) return chosenCamera.camera
      return world.cameraEntities.find((e) => e.active)?.camera ?? fallbackCamera
    },
    setCamera(camera: Entity | PerspectiveCamera) {
      const entity = (camera as Entity).object3D ? (camera as Entity) : null
      if (entity && !entity.camera) throw new Error(`game.setCamera: entity "${entity.name}" has no camera component.`)
      chosenCamera = { camera: entity ? entity.camera : camera, entity }
    },
    get terrain() {
      return world.firstTerrain()
    },
    get tilemap() {
      return world.firstTilemap()
    },
    addUI() {
      const element = { textContent: '', style: {} as Record<string, string>, removed: false }
      ui.push(element)
      currentOwner()?.own(() => (element.removed = true))
      return element
    },
    input,
    events,
    time: clock,
    physics,
    sound: silentSounds(),
    music: silentMusic(),
    // The game's own pause (game.pause()): the frame runs only pausedUpdate hooks (frame.ts).
    get paused() {
      return clock.held
    },
    pause() {
      clock.held = true
      input.forgetEdges()
    },
    resume() {
      clock.held = false
      input.forgetEdges()
    },
    get settings() {
      return settingsApi(game)
    },
    get save() {
      return saveApi
    },
    after: (s: number, fn: () => void) => timers.after(s, fn),
    every: (s: number, fn: () => void) => timers.every(s, fn),
    tween: (target: object, to: unknown, o?: object) => tweens.tween(target, to, o),
    chain: (steps: unknown[], o?: object) => tweens.chain(steps as never, o),
    parallel: (steps: unknown[], o?: object) => tweens.parallel(steps as never, o),
    sequence: (target: Entity | string) => sequences.of(target),
    // Headless games have no view to cover: covering and uncovering happen at once.
    transition: headlessTransition(),
    spawn: (...args: Parameters<SceneWorld['spawn']>) => world.spawn(...args),
    getEntity: (id: string) => world.getEntity(id),
    findByName: (name: string) => world.findByName(name),
    findByTag: (tag: string) => world.findByTag(tag),
    findByBehavior: (b: Parameters<SceneWorld['findByBehavior']>[0]) => world.findByBehavior(b),
    get entities() {
      return [...world.list]
    },
  } as unknown as Game
  Object.defineProperty(game, 'nav', { value: navigationApi(game) })
  const sequences = new Sequences({ game, tweens, warn: (message) => warnings.push(message) })
  attachSaves(game, new SaveStore(saved, (message) => warnings.push(message)), { editor: options.editor === true, mainScene: 'scenes/main.scene.json' })
  const saveApi = createSaveApi(game)
  attachSettings(game, new SettingsStore(settingsSaved, (message) => warnings.push(message)), { fullscreen: options.fullscreen })
  // UI documents from options.files (no page: what shows is kept, not drawn).
  const screens = attachScreens(game, { dom: false, warn: (message) => warnings.push(message), read: async (path) => { const bytes = options.files?.get(path); return bytes ? new TextDecoder().decode(bytes) : null } })
  Object.defineProperty(game, 'screens', { value: screens })
  // Game data (runtime/data): tables and inventories, read before the scene is built.
  const data = attachGameData(game, {
    warn: (message) => warnings.push(message),
    owner: (name) => (name === 'player' ? findPlayer(game) : world.findByName(name)),
    params: (entity, behavior) => world.resolvedParams(entity.id, behavior),
    setParams: (entity, behavior, params) => world.setParams(entity.id, behavior, params),
    storedParams: (entity, behavior) => ({ ...((world.entities.get(entity.id)?.components as { behaviors?: Record<string, Record<string, unknown>> } | undefined)?.behaviors?.[behavior] ?? {}) }),
    dress: (entity, worn) => dressEntity(game, entity, worn),
  })
  for (const [path, bytes] of options.files ?? []) if (isGameDataPath(path)) data.useText(path, new TextDecoder().decode(bytes))
  for (const [path, doc] of Object.entries(options.data ?? {})) data.useText(path, typeof doc === 'string' ? doc : JSON.stringify(doc))
  Object.defineProperty(game, 'data', { value: data })
  Object.defineProperty(game, 'inventories', { value: data.inventories })
  const world: SceneWorld = new SceneWorld({
    physics,
    registry,
    primitives,
    sprites,
    models,
    terrains: new TerrainAssets({ url: (path) => path, read: async (path) => options.files?.get(path) ?? null, warn: (message) => warnings.push(message) }),
    ...(options.tilemaps ? { tilemaps: new TilemapAssets({ url: (path) => path, read: async (path) => { const bytes = options.files?.get(path); return bytes ? new TextDecoder().decode(bytes) : null }, warn: (message) => warnings.push(message) }) } : {}),
    game,
    report,
    warn: (message) => warnings.push(message),
  })
  // Gear: a row's look or colors changed, worn things look again (as runtime/game.ts does).
  data.on('*', () => refreshWorn(world.entities.values()))
  await world.preload(doc)
  build(doc)
  const parts = { clock, input, world, physics, timers, tweens, sequences, screens }
  let now: number | null = null
  return {
    world,
    physics,
    game,
    input,
    events,
    timers,
    tweens,
    sequences,
    clock,
    errors,
    warnings,
    ui,
    saved,
    settingsSaved,
    step(count = 1) {
      for (let i = 0; i < count; i++) {
        // As the game does before drawing each frame: tilemap colliders catch up with loaded or edited chunks.
        world.flushTilemapPhysics()
        runFrame(parts, clock.singleStep())
      }
    },
    frames(hz, count) {
      const ms = 1000 / hz
      if (now === null) {
        now = 0
        clock.advance(now)
      }
      for (let i = 0; i < count; i++) {
        now += ms
        world.flushTilemapPhysics()
        runFrame(parts, clock.advance(now))
      }
    },
    dispose() {
      sequences.clear()
      world.destroyAll()
      tweens.clear()
      persistent.disposeAll()
      setFallbackOwner(null)
      physics.dispose()
      primitives.dispose()
      sprites.dispose()
      models.dispose()
    },
  }
}

/** `game.transition` without a view: says it is covered between `out()` and `in()`, at once. */
function headlessTransition() {
  let covered = false
  return {
    out() {
      covered = true
      return Promise.resolve()
    },
    in() {
      covered = false
      return Promise.resolve()
    },
    get covered() {
      return covered
    },
    add(name: string, draw: OwnTransitionDraw) {
      OWN_TRANSITIONS.set(name, draw)
    },
  }
}

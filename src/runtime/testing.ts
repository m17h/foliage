/**
 * Test helpers: a scene world with real physics and no DOM or WebGL.
 * Used by the runtime's unit tests (Vitest, Node).
 */
import { PerspectiveCamera } from 'three'
import { validateScene, type SceneDoc } from '@shared/scene'
import type { Game } from './api'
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
import { SceneWorld } from './world'
import { TerrainAssets } from './terrain/runtime'
import { TilemapAssets } from './tilemap/runtime'
import { SplatCollisionAssets } from './splats/assets'
import { SplatSystem } from './render/splats/system'
import type { ErrorOrigin } from '@shared/play'
import { silentMusic, silentSounds } from './sound/silent'

export interface TestGame {
  world: SceneWorld
  physics: PhysicsWorld
  game: Game
  input: InputState
  events: EventBus
  timers: Timers
  clock: GameClock
  errors: { message: string; origin?: ErrorOrigin }[]
  /** Elements added with game.addUI. */
  ui: { textContent: string; style: Record<string, string>; removed: boolean }[]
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
  } = {},
): Promise<TestGame> {
  await initPhysics()
  const parsed = validateScene(scene)
  if (!parsed.ok) throw new Error(parsed.error)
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
  const clock = new GameClock()
  const persistent = new Scope(report)
  setFallbackOwner(persistent)
  const fallbackCamera = new PerspectiveCamera()
  /** Stand-ins for HUD elements (there is no DOM in tests). */
  const ui: { textContent: string; style: Record<string, string>; removed: boolean }[] = []
  const game = {
    sceneMode: doc.mode,
    get camera() {
      return world.cameraEntities.find((e) => e.active)?.camera ?? fallbackCamera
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
    after: (s: number, fn: () => void) => timers.after(s, fn),
    every: (s: number, fn: () => void) => timers.every(s, fn),
    spawn: (...args: Parameters<SceneWorld['spawn']>) => world.spawn(...args),
    getEntity: (id: string) => world.getEntity(id),
    findByName: (name: string) => world.findByName(name),
    findByTag: (tag: string) => world.findByTag(tag),
    findByBehavior: (b: Parameters<SceneWorld['findByBehavior']>[0]) => world.findByBehavior(b),
    get entities() {
      return [...world.list]
    },
  } as unknown as Game
  const world: SceneWorld = new SceneWorld({
    physics,
    registry,
    primitives,
    sprites,
    models,
    terrains: new TerrainAssets({ url: (path) => path, read: async (path) => options.files?.get(path) ?? null, warn: (message) => warnings.push(message) }),
    splats: new SplatCollisionAssets(async (path) => options.files?.get(path) ?? null, (message) => warnings.push(message)),
    ...(options.tilemaps ? { tilemaps: new TilemapAssets({ url: (path) => path, read: async (path) => { const bytes = options.files?.get(path); return bytes ? new TextDecoder().decode(bytes) : null }, warn: (message) => warnings.push(message) }) } : {}),
    splatRender: new SplatSystem({ read: async (path) => options.files?.get(path) ?? null, warn: (message) => warnings.push(message) }),
    game,
    report,
    warn: (message) => warnings.push(message),
  })
  physics.planar = doc.mode === '2d'
  physics.gravity.set(doc.gravity[0], doc.gravity[1], doc.gravity[2])
  await world.preload(doc)
  world.load(doc)
  const parts = { clock, input, world, physics, timers }
  let now: number | null = null
  return {
    world,
    physics,
    game,
    input,
    events,
    timers,
    clock,
    errors,
    warnings,
    ui,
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
      world.destroyAll()
      persistent.disposeAll()
      setFallbackOwner(null)
      physics.dispose()
      primitives.dispose()
      sprites.dispose()
      models.dispose()
    },
  }
}

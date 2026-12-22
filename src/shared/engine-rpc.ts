/**
 * Engine RPC: calls from the main process into the live editor (renderer).
 *
 * This is how agent tools act on what the user is looking at. Calls go
 * through the same command path as the user's own edits, so everything an
 * agent does to the scene appears instantly and can be undone.
 */
import type { FrameAdvice, QualityComparison } from './performance-help'
import type { CheckResult } from './play-checks'
import type { ArtGuide, GuidePatch } from './art-guide'
import type { PaletteInputValue } from './kit2d/palette'
import type { BehaviorInfo } from './behavior'
import type { EnvironmentPatch } from './look/patch'
import type { BoardRpcMethods } from './board-rpc'
import type { PixelCraftRpcMethods, PixelRpcMethods } from './pixel/rpc'
import type { RigRpcMethods } from './rig/rpc'
import type { BlenderRpcMethods } from './blender'
import type { ModelRpcMethods } from './model-rpc'
import type { BakeRpcMethods } from './bake/rpc'
import type { TerrainRpcMethods } from './terrain/rpc'
import type { TilemapRpcMethods } from './tilemap/rpc'
import type { EffectRpcMethods } from './effects/rpc'
import type { SoundRpcMethods } from './sound/rpc'
import type { SlidersRpcMethods } from './sliders/rpc'
import type { CharacterRpcMethods } from './animator/rpc'
import type { WorldRpcMethods } from './objects/rpc'
import type { SurfaceRpcMethods } from './surface/rpc'
import type { EditorRpcMethods } from './editor-rpc'
import type { ExportRpcMethods } from './export'
import type { UiRpcMethods } from './ui-doc/rpc'
import type { PictureSize, ViewSize } from './player-view'
import type { BuildMessage, CaptureSubject, ErrorOrigin, GameSnapshot, GameStats, LogLevel, PlayStatus, UiHit } from './play'
import type { EntityPatch, EntityPreset } from './scene-ops'
import type { Entity, Environment, Transform } from './scene'

/** Compact view of an entity for listings. */
export interface EntitySummary {
  id: string
  name: string
  parent: string | null
  enabled: boolean
  /** Component keys present on the entity. */
  components: string[]
  position: [number, number, number]
  /** Behavior names attached (components.behaviors), when any. */
  behaviors?: string[]
}

// --- play mode ----------------------------------------------------------------

/** A console line as reported to agents: compact, newest last. */
export interface GameConsoleLine {
  /** Increases with every entry; pass the last one seen as `sinceConsoleId` to get only newer lines. */
  id: number
  level: LogLevel
  source: 'game' | 'build' | 'engine'
  text: string
  /** Project file and position, e.g. "behaviors/Player.ts:12:5". */
  at?: string
  origin?: ErrorOrigin
  /** How many times this line repeated in a row. */
  count: number
  /** First frames of the stack, mapped to project files. Errors only. */
  stack?: string
}

export interface GameBuildSummary {
  status: 'idle' | 'building' | 'ok' | 'failed'
  buildId: number | null
  errors: BuildMessage[]
  warnings: BuildMessage[]
}

export interface GameStateReport {
  status: PlayStatus
  /** Paused by an agent's own call, not by the person. */
  pausedByAgent?: true
  /** Scene being played; null when stopped. */
  scene: string | null
  build: GameBuildSummary
  /** Errors and warnings currently in the console. */
  errorCount: number
  warningCount: number
  stats: GameStats | null
  performance?: FrameAdvice
  qualityComparison?: QualityComparison | null
  sharedMoment?: { photo: string; description: string } | null
  pointerLocked: boolean
  console: GameConsoleLine[]
  /** Matching console lines left out because of the limit (the oldest ones). */
  consoleOmitted: number
  /** Live state of the running game; null when not playing or it did not answer. */
  snapshot: GameSnapshot | null
  /** What happened between objects (the event trace, shared/event-trace.ts): a header line, then failures first, capped. Absent when nothing happened. */
  events?: string[]
}

export interface GamePlayReport extends GameStateReport {
  ok: boolean
  /** Why the game did not start. */
  error?: string
  /** The placement lint (things floating, stuck in walls or off the map), when it found something (runtime/placement.ts). */
  placement?: string[]
  /** Links of the scene that can't work as written (target, event or action missing), when there are any (shared/event-trace.ts). */
  links?: string[]
}

/** Collider outlines over a picture: true = everything physical, "objects" = without the tilemaps' collision. */
export type CaptureColliders = boolean | 'objects'

/** Value held for an input action during a step: a button, an amount (-1..1) or a direction [x, y] (each -1..1). */
export type GameInputActionValue = boolean | number | [number, number]

/** One step of synthetic input: hold `actions` and `keys` and move the mouse by `look` over `ms` milliseconds. */
export interface GameInputStep {
  /** The project's input actions (controls.json) by id, whatever they are bound to: `{ "move": [0, 1], "jump": true }`. */
  actions?: Record<string, GameInputActionValue>
  /** `KeyboardEvent.code` values ("KeyW", "Space", "ShiftLeft", "ArrowUp") or "Mouse0".."Mouse2". */
  keys?: string[]
  /** Relative mouse movement in pixels, spread over the step; or `at`: keeps turning the view so this is in its middle. */
  look?: { dx: number; dy: number } | { at: GamePointAt }
  /** The pointer: goes to `at`, glides to `to` over the step; `button` is held for the step (released at its end: a click); `wheel` in pixels. */
  mouse?: { at?: GamePointAt; to?: GamePointAt; button?: 'left' | 'right' | 'middle'; wheel?: number }
  /** JavaScript run inside the game before the step's input: `{game, THREE, engine, entity, input}`; what it returns is reported. */
  run?: string
  /** The step ends early once this JavaScript is true (checked every frame, at most `ms`). */
  until?: string
  /** A picture at the end of the step, with everything still held. Taken by the main process. */
  picture?: boolean
  ms: number
}

/** A UI text or piece, an object's id or name; [x, y, z] in the world; [x, y] as shares (0..1) of the picture. */
export type GamePointAt = string | [number, number] | [number, number, number]

export interface EngineCapture {
  mimeType: 'image/png' | 'image/jpeg'
  base64: string
  width: number
  height: number
  /** Said to the agent next to the picture (e.g. what it leaves out). */
  note?: string
}

/** What made an object that appeared while the game ran, as told to the agent (play_game pick). */
export interface GamePickMaker {
  /** "Bow on “Player” (player)", "the game's own code" or "the tile map …". */
  by: string
  /** Where in the project's code it was made ("behaviors/Bow.ts:42"), when known. */
  code?: string
  /** The reusable object it is a copy of, and the maker's parameter that names it. */
  template?: string
  param?: string
  /** The object it is a clone of. */
  clonedFrom?: string
}

/** One object at the picked point, front to back. */
export interface GamePickObject {
  id: string
  name: string
  /** "Shape", "Sprite", "Model"... */
  kind: string
  /** false: the game made it while running (not in the scene file; see `madeBy`). */
  inScene: boolean
  /** World position in the game now. */
  at: [number, number, number]
  madeBy?: GamePickMaker
  /** Its particles were hit: the effect (an object's own, or one game code spawned: kind "Effect", inScene false). */
  effect?: string
}

/** What is at a point of the game view (play_game pick). */
export interface GamePickReport {
  paused: boolean
  /** The piece of the game's own UI on top there (a built-in part, a UI document's node or code-made UI). */
  ui: Omit<UiHit, 'rect'> | null
  objects: GamePickObject[]
  note?: string
}

/** Board methods are declared in `board-rpc.ts`. */
export interface EngineRpcMethods extends BoardRpcMethods, PixelRpcMethods, PixelCraftRpcMethods, RigRpcMethods, BlenderRpcMethods, ModelRpcMethods, BakeRpcMethods, CharacterRpcMethods, TerrainRpcMethods, TilemapRpcMethods, SlidersRpcMethods, EffectRpcMethods, SoundRpcMethods, WorldRpcMethods, SurfaceRpcMethods, EditorRpcMethods, ExportRpcMethods, UiRpcMethods {
  /** Overview of the open scene. */
  'scene.describe': {
    /** find: only entities whose name, id, tag or behavior contains these words. */
    params: { find?: string; since?: string }
    result: {
      revision?: string
      since?: string
      removed?: string[]
      refreshed?: boolean
      path: string | null
      name: string
      environment: Environment
      entityCount: number
      /** 2D scenes with layers: one line per layer, back to front (`layerSummary`). Absent otherwise. */
      layers?: string[]
      /** At most `DESCRIBE_LIMIT`; `more` says how many were left out. */
      entities: EntitySummary[]
      selection: string[]
      /** Entities matched but not listed (over the limit). */
      more?: number
      /** Entities that matched `find`. */
      matched?: number
    }
  }
  'scene.getEntities': {
    params: { ids: string[] }
    result: { entities: Entity[]; missing: string[] }
  }
  'scene.createEntity': {
    params: {
      preset: EntityPreset
      /** A readable id chosen by the caller (unique in the scene); default generated. */
      id?: string
      name?: string
      parent?: string | null
      transform?: Partial<Transform>
      /** Merged over the preset's components; null removes a key. */
      components?: Record<string, unknown | null>
      /** Select the new entity (default false: the user's selection stays). */
      select?: boolean
      /** 2D layer id (2D scenes with layers). */
      layer?: string
    }
    result: { entity: Entity }
  }
  'scene.updateEntity': {
    /**
     * patch.layer: a 2D layer id, or null to inherit the parent's (or the default) layer.
     * patch.components merge field by field, settings objects such as sprite.sway too (behaviors per
     * name and parameter, see `mergeComponentPatch`);
     * replace: true replaces each supplied component whole instead.
     */
    params: { id: string; patch: EntityPatch & { layer?: string | null }; parent?: string | null; replace?: boolean
      /** Paused game: the transform becomes where the object is in the game now (patch.transform fields win). */
      fromGame?: boolean }
    result: { entity: Entity }
  }
  /** Many creations and edits in ONE undo step (create_entity entities, update_entity updates). */
  'scene.batch': {
    params: { create?: EngineRpcMethods['scene.createEntity']['params'][]; update?: EngineRpcMethods['scene.updateEntity']['params'][] }
    result: { created: { id: string; name: string }[]; updated: string[] }
  }
  'scene.deleteEntities': {
    params: { ids: string[] }
    result: { deleted: string[] }
  }
  'scene.setEnvironment': {
    /** Mood, environment fields, sky / fog / look parts (merged; null removes) and time of day: see look/patch.ts. */
    /** `palette`: the game palette (kit2d/palette.ts), a preset id or fields merged over art/palette.json; null = the kit's colors. */
    params: { environment: EnvironmentPatch & { palette?: PaletteInputValue; artDirection?: GuidePatch } }
    result: { environment: Environment; timeOfDay: number; palette?: string; artDirection?: { guide: ArtGuide; changed: string[]; saved: boolean; before?: ArtGuide } }
  }
  'editor.select': {
    /** `ui`: in the paused game, a piece of its UI instead ("ui/shop.ui.json#buy", "hud", "card:title", "card:title#startText"). */
    params: { ids: string[]; focus?: boolean; ui?: string }
    result: { selection: string[]; ui?: string }
  }
  /** Picture of the scene from the user's current camera, in the player's view shape (`size`: another one, or "panel", as the user sees it). */
  'viewport.capture': {
    /** view: picture from here (the user's camera is put back after): look at \`at\` from \`from\`, or at \`distance\`. */
    params: { maxSize?: number; view?: { at: ViewPoint; from?: ViewPoint; distance?: number }; colliders?: CaptureColliders; size?: PictureSize }
    result: EngineCapture
  }

  /** Builds the project's game code now. Runs in the main process. */
  'game.check': {
    params: Record<string, never>
    result: {
      ok: boolean; buildId: number | null; durationMs: number; errors: BuildMessage[]; warnings: BuildMessage[]; behaviorFiles: string[]
      /** The type check against the engine's API (main/game/type-check.ts); errors do not make `ok` false. */
      types?: { checked: boolean; count: number; errors: BuildMessage[]; note?: string }
      /** Advice on code that builds but misbehaves in the editor (a behavior that keeps its start without `edited`). */
      notes?: string[]
    }
  }
  'game.listBehaviors': {
    params: Record<string, never>
    result: { build: GameBuildSummary; behaviorsLoaded: boolean; behaviors: BehaviorInfo[] }
  }
  /** Starts the game (restarting it when already running); resolves once it runs or failed. */
  'game.play': {
    params: { scene?: string; restart?: boolean; waitMs?: number; watch?: string[] }
    result: GamePlayReport
  }
  /** What a person can't change by hand yet, in the scene and the running game (shared/reach.ts): only findings not told lately. */
  'game.reach': { params: Record<string, never>; result: { findings: { title: string; why: string; where: string | null; fix: string }[] } }
  /** A saved, data-only check on the open scene with disposable progress. */
  'game.runCheck': { params: { path: string }; result: CheckResult }
  'game.stop': {
    params: Record<string, never>
    result: { status: PlayStatus; wasRunning: boolean }
  }
  'game.state': {
    params: { consoleLimit?: number; sinceConsoleId?: number; entities?: boolean; compareQuality?: boolean; replayFrame?: string }
    result: GameStateReport
  }
  /** Plays the steps, releases everything, then reports the state. */
  'game.input': {
    params: {
      steps: GameInputStep[]; consoleLimit?: number; watch?: string[]
      /** Keep what the last step holds (a picture follows); the next call, also one without steps, lets go. */
      hold?: boolean
      /** Width over height of the picture [x, y] points are read in (default: the player's view). */
      aspect?: number
    }
    /** `said`: what `run` returned, where the mouse went, how long `until` took; one line each. */
    result: GameStateReport & { inputMs: number; said?: string[] }
  }
  /** Where the game is shown, in CSS pixels of the editor page. Used by `game.capture`. */
  'game.viewRect': {
    params: Record<string, never>
    result: { x: number; y: number; width: number; height: number; subjects?: (CaptureSubject & { underUi: boolean })[] }
  }
  /** The running game's canvas, rendered on demand (no HTML over it): what game.capture falls back to when the window shows nothing. */
  'game.canvasCapture': {
    params: { maxSize?: number; size?: ViewSize }
    result: EngineCapture | null
  }
  /** Lays the running game out at `size` past the page's edge for a picture (renderer play/picture.ts); `page`: the page size that shows it. Used by `game.capture` and `game.pick`. */
  'game.pictureBegin': {
    params: { size?: ViewSize; still?: string }
    result: { x: number; y: number; width: number; height: number; page: ViewSize }
  }
  /** Resolves once the game is drawn like that; `again`: another picture of the same layout. */
  'game.pictureReady': {
    params: { again?: boolean }
    result: { ok: boolean; subjects: (CaptureSubject & { underUi: boolean })[] }
  }
  'game.pictureEnd': { params: { drawn?: boolean }; result: { ok: true } }
  /** Collider outlines over the running game's frames (for a "colliders" picture), or off again. */
  'game.outlines': {
    params: { on: boolean; tiles?: boolean }
    result: { ok: boolean }
  }
  /** The navmesh (where 3D walkers can go) over the running game's frames (for a "navmesh" picture), or off again. */
  'game.navmesh': {
    params: { on: boolean }
    result: { ok: boolean }
  }
  /**
   * Picture of the running game as a player sees it, HTML overlays included: laid out at `size` (default the
   * player's window, shared/player-view.ts; "panel": the editor's game panel as it is). `more`: another picture
   * follows soon, so the layout is kept for it. Runs in the main process.
   */
  'game.capture': {
    params: { maxSize?: number; colliders?: CaptureColliders; navmesh?: boolean; size?: PictureSize; more?: boolean }
    result: EngineCapture
  }
  /** Pauses the running game (the user can then click and change things in it) or continues it. */
  'game.pause': {
    params: { pause: boolean }
    result: { status: PlayStatus; note?: string }
  }
  /**
   * Plays a scene transition on the running game as it is (out, a moment covered, back in) without changing
   * scene: `true` the scene's own (GameRules' "Scene change"), or a kind over its color and times.
   */
  'game.transition': {
    params: { transition: boolean | string }
    result: { kind: string; out: number; in: number; color: string; note: string }
  }
  /**
   * What is at a point of the game: `x`, `y` are fractions (0..1) from the top-left corner of a picture of
   * `size` (default: the last picture taken, else the player's window). Runs in the main process.
   */
  'game.pick': {
    params: { x: number; y: number; size?: PictureSize }
    result: GamePickReport
  }
  /** The same on the view as it is laid out now. Used by `game.pick`. */
  'game.pickHere': {
    params: { x: number; y: number }
    result: GamePickReport
  }
  /**
   * Paused game: Look around to this view (the game draws from it; for a picture with game.capture),
   * or `off` (the game's own camera again). Answers whether Look around was on before.
   */
  'game.view': {
    params: { at: ViewPoint; from?: ViewPoint } | { off: true }
    result: { wasLookingAround: boolean }
  }
}

/** A place to look at or from: a point, or an object by id or name (its middle). */
export type ViewPoint = [number, number, number] | string

/** Methods implemented by the main process itself instead of the editor renderer. */
export const MAIN_ENGINE_METHODS = ['game.check', 'game.capture', 'game.pick', 'blender.run', 'blender.status', 'editor.capture', 'game.export'] as const
export type MainEngineRpcMethod = (typeof MAIN_ENGINE_METHODS)[number]
export type RendererEngineRpcMethod = Exclude<EngineRpcMethod, MainEngineRpcMethod>

export type EngineRpcMethod = keyof EngineRpcMethods

export const KEY_CODE_PATTERN = /^(?:Mouse[0-4]|(?!Mouse)[A-Z][A-Za-z0-9]{0,31})$/
/** Input action ids are camelCase starting with a lowercase letter (see controls.ts). */
export const ACTION_ID_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/
/** Limits of `game.input`. */
export const GAME_INPUT_LIMITS = { maxSteps: 500, maxStepMs: 60_000, maxTotalMs: 300_000, maxKeys: 32, maxLook: 100_000 } as const
/** Watch targets can be either the id or the name, each capped at 200 in a play snapshot. */
export const WATCH_LIMITS = { count: 100, length: 200 } as const
export type EngineRpcParams<M extends EngineRpcMethod> = EngineRpcMethods[M]['params']
export type EngineRpcResult<M extends EngineRpcMethod> = EngineRpcMethods[M]['result']

/**
 * Who a call is for: one operation of one agent turn. The editor applies an
 * operation at most once, and not at all after main cancelled it (Stop, a
 * timeout) or when the scene or project it reached changed while it waited.
 */
export interface EngineOp {
  /** Unique per call; a repeat of the same id is never applied twice. */
  id: string
  /** The agent turn that made the call. */
  turn: string
}

export interface EngineRpcRequest {
  id: number
  method: EngineRpcMethod
  params: unknown
  /** Present for calls from an agent turn. */
  op?: EngineOp
}

/** Main no longer waits for request `id`: the editor refuses it if it has not started changing things. */
export interface EngineRpcCancel {
  id: number
}

/** What an agent is told when a call timed out: it may or may not have happened. */
export const ENGINE_TIMEOUT_HINT = 'The outcome is unknown: check with describe_scene (or the matching view tool) before retrying.'

export type EngineRpcResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }

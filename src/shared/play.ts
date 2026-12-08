/**
 * Play mode contracts: how the project's game code is built, how the running
 * game (an isolated page) talks to the editor that hosts it, and what the
 * editor records about a play session.
 *
 * The game page is served from its own origin and has no access to the
 * editor or to engine IPC. Everything it sends is untrusted project output.
 *
 *   age-game://game/index.html?mode=play&scene=<path>   the game page
 *   age-game://game/game.js                             bundle: engine runtime + project code
 *   age-game://game/project/<relative path>             files of the open project (read only)
 */
import type { BehaviorInfo } from './behavior'
import type { ControlsDoc } from './controls'
import type { TraceEntry } from './event-trace'
import type { Vec3 } from './scene'

export const GAME_SCHEME = 'age-game'
export const GAME_ORIGIN = `${GAME_SCHEME}://game`
/** Folder (project-relative) whose modules define the project's behaviors. */
export const BEHAVIORS_DIR = 'behaviors'
/** Optional project entry module, run once before the first scene loads. */
export const GAME_ENTRY_FILES = ['game.ts', 'game.js'] as const

export type GameMode =
  /** Run the game. */
  | 'play'
  /** Only evaluate the project's code and report its behaviors; used by the editor to list them. */
  | 'inspect'

// --- build ------------------------------------------------------------------

export interface BuildMessage {
  text: string
  /** Project-relative file, when the problem is in project code. */
  file?: string
  /** 1-based. */
  line?: number
  /** 1-based. */
  column?: number
  /** The offending source line. */
  lineText?: string
}

export interface BuildResult {
  /** Increases with every build; used to tell builds apart and bust caches. */
  id: number
  ok: boolean
  errors: BuildMessage[]
  warnings: BuildMessage[]
  durationMs: number
  /** Project-relative behavior modules included in the bundle. */
  behaviorFiles: string[]
}

// --- boot -------------------------------------------------------------------

/**
 * Passed by the generated bundle entry to the runtime's `boot()`. The mode
 * and start scene come from the page URL (`mode`, `scene` query parameters);
 * `scene` falls back to `mainScene`.
 */
export interface GameBootOptions {
  projectName: string
  /** Project-relative path of the project's main scene. */
  mainScene: string
  /** Every module under `behaviors/`, already evaluated. */
  modules: { path: string; exports: Record<string, unknown> }[]
  /** Exports of the optional project entry module (`game.ts`). */
  entry: Record<string, unknown> | null
  /** Every reusable object file (`*.object.json`) of the project, read before the game starts. */
  objectFiles?: string[]
  /** Every screen filter file (`filters/*.filter.json`), read before the game starts (shared/filters). */
  filterFiles?: string[]
  /** Exported games: the game's own id; its saved progress is kept under it (runtime/save.ts `saveKey`). */
  gameId?: string
}

// --- game -> editor ---------------------------------------------------------

export type LogLevel = 'debug' | 'log' | 'info' | 'warn' | 'error'

/** Where in the game an error happened, when the runtime knows. */
export interface ErrorOrigin {
  behavior?: string
  /** Lifecycle hook that threw, e.g. "update". */
  hook?: string
  entityId?: string
  entityName?: string
}

export interface GameStats {
  fps: number
  /** Average time spent per frame in game code and rendering, in milliseconds. */
  frameMs: number
  entities: number
  bodies: number
  /** Frames drawn since the game started (keeps rising while the game runs). */
  frames?: number
  /** Where the frame time goes (averages per frame since the last stats; runtime/perf/profile.ts). */
  breakdown?: FrameBreakdown
  /** Sound (runtime/sound): voices playing, what reaches the speakers (dBFS), the audio clock's state. */
  audio?: AudioStats
}

export interface AudioStats {
  voices: number
  /** Loops too far to hear (or that gave way), waiting silently. */
  virtual: number
  rms: number
  peak: number
  /** "running", "suspended" (paused, or waiting for the first input) or "closed". */
  state: string
  music: string | null
  ambience: string | null
}

/** A frame's cost, for people (the readout behind the fps) and the AI (game state). Milliseconds per frame. */
export interface FrameBreakdown {
  /** CPU time of the game's frame (game code, physics, preparing and submitting the drawing). */
  cpuMs: number
  /** GPU time (null: not measured; it is while the breakdown is open, where the browser can time it). */
  gpuMs: number | null
  /** CPU time by stage: physics, scripts (game code), animation, prepare, matrices, shadowFit, instancing, look, draw, shadows, effects, post. */
  stages: Record<string, number>
  /** GPU time by pass: shadows, scene, effects, post (null: not measured). */
  gpuPasses: Record<string, number> | null
  /** The most expensive CPU stage, in plain words. */
  slowest: string
  drawCalls: number
  triangles: number
  /** Time between frames: 95th percentile and slowest; hitches are frames over 50 ms. */
  p95Ms: number
  worstMs: number
  hitches: number
  /** JavaScript memory in use, MB (null where unknown). */
  heapMb: number | null
  /** Quality level in effect and the drawing size in pixels. */
  quality: string
  pixels: [number, number]
}

export interface SnapshotEntity {
  id: string
  name: string
  enabled: boolean
  /** World position. */
  position: Vec3
  /** World rotation as XYZ Euler angles in degrees. */
  rotation: Vec3
  /** Linear velocity, for entities with a physics body. */
  velocity?: Vec3
  behaviors: string[]
  /** Character animator (entities that use one): what it shows, the action playing, the clips with weight. */
  animator?: { state: string; action: string; clips: string[] }
  /** Sprites that animate, face a direction or are flipped: what shows now (2D characters). */
  sprite?: { animation: string; direction?: string; flipX?: boolean }
}

/** State of the running game, for checking what actually happened without looking at pixels. */
export interface GameSnapshot {
  scene: string
  /** Seconds of game time since the scene started. */
  time: number
  frame: number
  /** The editor paused Play. */
  paused: boolean
  /** The game paused itself (`game.pause()`, its pause menu). */
  gamePaused?: boolean
  /** At most `SNAPSHOT_ENTITY_LIMIT` entities; `truncated` says whether more exist. */
  entities: SnapshotEntity[]
  truncated: boolean
}
export const SNAPSHOT_ENTITY_LIMIT = 200

export type GameMessage =
  /** Project code was evaluated. Sent once in every mode; in inspect mode nothing follows. */
  | { type: 'ready'; mode: GameMode; behaviors: BehaviorInfo[] }
  /** A scene finished loading and the game loop is running. Sent again after every scene change. */
  | { type: 'started'; scene: string }
  /** `console.*` output from game code. */
  | { type: 'log'; level: LogLevel; text: string; stack?: string }
  /**
   * An uncaught error. When it came from a behavior hook the runtime stops
   * calling that behavior on that entity and reports the error once.
   * `fatal` means the game could not start or cannot continue.
   */
  | { type: 'error'; message: string; stack?: string; origin?: ErrorOrigin; fatal?: boolean }
  /** About twice a second while playing. */
  | { type: 'stats'; stats: GameStats }
  | { type: 'snapshot'; requestId: number; snapshot: GameSnapshot }
  | { type: 'pointer-lock'; locked: boolean }
  /** Answer to `capture`: the game's canvas (no HTML over it), or null when it could not be read. */
  | { type: 'capture'; requestId: number; image: { mimeType: 'image/jpeg'; base64: string; width: number; height: number } | null }
  /** Answer to `placement`: the placement lint's lines (empty when everything stands where it should). */
  | { type: 'placement'; requestId: number; lines: string[] }
  /** Play in the editor: the game saved its progress (JSON text, runtime/save.ts), or cleared it (null). The editor keeps it per project. */
  | { type: 'save'; data: string | null }
  /** Play in the editor: the player's settings changed (JSON text, runtime/settings.ts: volumes, keys). The editor keeps them per project, apart from the save. */
  | { type: 'settings'; data: string | null }
  /** Play in the editor: new event trace entries (shared/event-trace.ts), with the stats, before a snapshot and at Stop; `lost`: entries that never got sent. */
  | { type: 'trace'; entries: TraceEntry[]; lost: number }
  | TuningGameMessage

// --- editor -> game ---------------------------------------------------------

/** Input injected by the editor (used by agents to play-test). Codes are `KeyboardEvent.code` or "Mouse0".."Mouse2". */
export type SyntheticInput =
  | { kind: 'key'; code: string; down: boolean }
  /** Relative look/mouse movement in pixels. */
  | { kind: 'look'; dx: number; dy: number }
  /**
   * Drives one of the project's input actions directly, whatever it is bound
   * to: `true`/`false` for a button, a number for an amount, `[x, y]` for a
   * direction. Stays in effect until changed or released.
   */
  | { kind: 'action'; id: string; value: boolean | number | [number, number] }
  /** Releases every key, button and action held through synthetic input. */
  | { kind: 'release-all' }

export type HostMessage =
  | { type: 'pause' }
  | { type: 'resume' }
  /** While paused: advance the game by one fixed step. */
  | { type: 'step' }
  /**
   * The user changed a behavior's parameters in the editor while playing.
   * `params` is the full stored override map for that behavior on that
   * entity; the running behavior's `params` object updates in place.
   */
  | { type: 'set-params'; entityId: string; behavior: string; params: Record<string, unknown> }
  /** A Path's points or settings changed while playing (shared/path): followers use the new route. */
  | { type: 'set-path'; entityId: string; path: unknown }
  /** A joint's settings changed (or it was removed: null) while playing (shared/joint): it is remade where both sides are now. */
  | { type: 'set-joint'; entityId: string; joint: unknown }
  /** A Sequence object's timeline changed (or was removed: null) while playing (shared/sequence): a playing one goes on with it at the same time. */
  | { type: 'set-sequence'; entityId: string; sequence: unknown }
  /** The project's sliders (sliders.json, as the editor has them): sent when the game starts and whenever one moves; what moved is applied live. `live`: a drag is still going on (colliders follow when it ends). */
  | { type: 'set-sliders'; sliders: unknown; live?: boolean }
  /** The project's controls changed in the editor while playing; replaces the bindings in effect. */
  | { type: 'set-controls'; controls: ControlsDoc }
  | { type: 'input'; events: SyntheticInput[] }
  | { type: 'snapshot'; requestId: number }
  /** Render a frame now and send the canvas back (a picture when the editor window is covered and the compositor shows nothing). */
  | { type: 'capture'; requestId: number; maxSize: number }
  /** The placement lint on the scene as its file places things (runtime/placement.ts). */
  | { type: 'placement'; requestId: number }
  /** Collider outlines drawn over every frame (on), or not; `tiles`: false leaves the tilemaps' collision out. */
  | { type: 'outlines'; on: boolean; tiles?: boolean }
  /** The navmesh (where 3D walkers can go) drawn over every frame, or not (runtime/nav/overlay.ts). */
  | { type: 'navmesh'; on: boolean }
  /** Project images or sprite sheets changed on disk (e.g. pixel art re-exported): sprites using them reload. */
  | { type: 'files-changed'; paths: string[] }
  /** Time GPU passes too (the frame breakdown is open); costs a little, so only while someone looks. */
  | { type: 'profile'; gpu: boolean }
  /** The editor's sound: muted (the speaker in the status bar) and its volume, on top of the game's own volumes. */
  | { type: 'set-audio'; muted: boolean; volume?: number }
  /**
   * Play in the editor (`editor=1` on the page URL): the project's saved progress, sent right after
   * "ready" (the game waits for it before it starts), and again (null) when the user clears it.
   */
  | { type: 'set-save'; data: string | null }
  /** Play in the editor: the player's settings from earlier Play of the project, sent right before `set-save`. */
  | { type: 'set-settings'; data: string | null }
  /** Play is stopping (the user pressed Stop): the game saves as when it quits and goes quiet; the frame goes a moment later. */
  | { type: 'closing' }
  | TuningHostMessage

// --- Tuning panel (the project's sliders, buttons and screen filters) --------

/** Editor -> game, for the Tuning panel. */
export type TuningHostMessage =
  /** A button in the Tuning panel was pressed: `game.sliders.onPress(id, fn)` handlers run (also while paused; the frame is drawn again). */
  | { type: 'slider-press'; id: string }
  /** The project's screen filter files as the editor has them ({ id, doc }[]): sent when the game starts and whenever one changes. */
  | { type: 'set-filters'; filters: unknown }

/** Game -> editor, for the Tuning panel. */
export type TuningGameMessage =
  /** Game code moved a slider (`game.sliders.set`): the panel shows the value as set by the game, for this run. */
  | { type: 'slider-set'; id: string; value: number | boolean | string }
  /** Something in the game keeps changing a value a slider sets (physics, code writing it every frame); reported once per slider and target. */
  | { type: 'slider-fought'; id: string; target: string; note: string }

/** Envelope for `postMessage` in both directions, so unrelated messages are ignored. */
export interface GameEnvelope<M> {
  channel: 'age-game'
  message: M
}
export const GAME_CHANNEL = 'age-game'

// --- editor-side session state -----------------------------------------------

export type PlayStatus = 'stopped' | 'starting' | 'playing' | 'paused'

export interface ConsoleEntry {
  id: number
  /** Epoch milliseconds. */
  time: number
  level: LogLevel
  /** `game`: output of game code. `build`: compile errors. `engine`: messages from the editor itself. */
  source: 'game' | 'build' | 'engine'
  text: string
  stack?: string
  /** Position in project code, when known. */
  location?: { file: string; line?: number; column?: number }
  origin?: ErrorOrigin
  /** How many times this identical entry repeated in a row. */
  count: number
  /** `types`: a build entry from the type check (a possible mistake; the game still runs). */
  check?: 'types'
}

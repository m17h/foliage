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
import type { ReachFacts } from './reach'
import type { GamePointAt } from './engine-rpc'
import type { QualityComparison } from './performance-help'
import type { BehaviorInfo } from './behavior'
import type { ControlsDoc } from './controls'
import type { TraceEntry } from './event-trace'
import type { Entity as SceneEntity, Vec3 } from './scene'

/** Generated alongside the editor. Bump if particle shapes or packing change. */
export const PARTICLE_ATLAS_FILE = 'particles-v1.rgba'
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
  /** Optional startup files included in this export. Missing on editable Play builds. */
  optionalFiles?: string[]
  /** Every screen filter file (`filters/*.filter.json`), read before the game starts (shared/filters). */
  filterFiles?: string[]
  /** Every game data file (`data/*.data.json` tables and `data/*.inventory.json` inventories), read before game code runs (shared/game-data). */
  dataFiles?: string[]
  /** Exported games: the game's own id; its saved progress is kept under it (runtime/save.ts `saveKey`). */
  gameId?: string
  /** Play builds only: loads the code that edits the paused game (runtime/edit/host.ts) on first use; exported games never carry it. */
  loadEditHost?: () => Promise<Record<string, unknown>>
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
  /** The longest stop since the game started (none over 100 ms: absent), and what it waited for. */
  stop?: LongStop
  /** JavaScript memory in use, MB (null where unknown). */
  heapMb: number | null
  /** Quality level in effect and the drawing size in pixels. */
  quality: string
  pixels: [number, number]
}

/** The game stood still for a moment (runtime/perf/stalls.ts). */
export interface LongStop {
  ms: number
  /** Seconds into the game. */
  at: number
  /** Stops over 100 ms so far. */
  count: number
  /** Longest first: what it was (a StallKind, or a frame stage), how long, and for which objects or files. */
  causes: { kind: string; ms: number; stage?: string; what: string[] }[]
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
  /** Objects the game made while running: what made them (absent for objects of the scene file). */
  madeBy?: SpawnOrigin
}

// --- pause and change: editing the paused game (BUILD-PLAN 4g) ----------------------------------
//
// The editor pauses the game and sends `edit {on: true}`; the game page then answers picks, outlines
// what is hovered and selected, draws from the editor's camera when asked and applies edits live.
// The game side lives in src/runtime/edit (loaded only in Play in the editor); docs/design/2026-12-08-pause-edit.md.

/** A 4×4 matrix as 16 numbers, column by column (three.js `Matrix4.elements`). */
export type Mat4 = number[]
/** A rotation as a quaternion `[x, y, z, w]`. */
export type Quat = [number, number, number, number]

/** Most objects a `pick` answers with (front to back). */
export const PICK_MAX = 8
/** Most ids an `edit-poses` asks about. */
export const EDIT_POSES_MAX = 500
/** Most nodes an `edit-ui-boxes` asks about. */
export const UI_NODE_BOXES_MAX = 64

/** Where an object is in the running game, for the editor's handles and "Start here". */
export interface EntityPose {
  /** Its position, rotation (degrees, XYZ order) and scale relative to what it hangs from in the game. */
  local: { position: Vec3; rotation: Vec3; scale: Vec3 }
  /** Where it is in the world. */
  world: { position: Vec3; quaternion: Quat; scale: Vec3 }
  /** The object it hangs from in the game (null: nothing, the top level). */
  parent: string | null
  /** That object's world matrix (the identity at the top level). */
  parentWorld: Mat4
  /** Only when the game hung it from something else than the scene file does: the scene file's parent (null: the top level). */
  sceneParent?: string | null
  /** With `sceneParent`: that parent's world matrix in the game now (absent when it is not in the game; then use the scene file's). */
  sceneParentWorld?: Mat4
  /** World bounds of what it shows (null: nothing to see, such as an empty or a light). */
  bounds: { min: Vec3; max: Vec3 } | null
}

/** What made an object that appeared while the game ran. */
export interface SpawnOrigin {
  /** The behavior whose code made it and the object that behavior is on; null: the game's own code (game.ts) or the engine. */
  by: { entityId: string; entityName: string; behavior: string; source?: string } | null
  /** The reusable object (`.object.json` path) it is a copy of. */
  template?: string
  /** Which part of that reusable object it is: the id in its file (what was picked, in the paused game). */
  part?: string
  /** The maker's parameter whose value is that reusable object ("arrow"). */
  param?: string
  /** The object it is a clone of (`entity.clone()`, `game.spawn(entity)`). */
  clonedFrom?: string
  /** The tile map that placed it (an object painted as a tile). */
  tilemap?: string
  /** The call stack where it was made (Play in the editor only; the editor maps it to file and line). */
  stack?: string
}

/** One object under the pointer in the paused game. */
export interface PickHit {
  id: string
  name: string
  /** Its id, then the ids of what it hangs from up to the top level. */
  chain: string[]
  behaviors: string[]
  /** What it is in plain words: "Shape", "Sprite", "Model", "Light", "Camera", "Terrain", "Tile map", "Effect", "Sound" or "Object". */
  kind: string
  /** An object of the scene (false: the game made it while running; see `madeBy`). */
  inScene: boolean
  /** Where the pointer's ray met it (world). */
  point: Vec3
  /** The surface's direction there (world), or null when unknown. */
  normal: Vec3 | null
  pose: EntityPose
  madeBy?: SpawnOrigin
  /**
   * Particles were hit: the effect they belong to (`builtin:<id>` or a project path). On an object it is
   * its own effect; with `kind` "Effect" and `inScene` false, an effect game code spawned (`madeBy` says
   * who), whose `id` ("effect-3") lasts only while it plays.
   */
  effect?: string
  /**
   * A backdrop: the sky, the ground, a background layer (its `backdrop` component, a terrain or tile
   * map, a 2D scenery layer or another layer than the player's, or it covers most of the view). A plain
   * click in the paused game goes through it; Alt+click still selects it.
   */
  backdrop?: boolean
  /** Why it is a backdrop (the editor's note says it): see `BACKDROP_WHY`. */
  backdropWhy?: BackdropWhy
}

/** Why the game calls something a backdrop (runtime/edit/pick.ts `backdropWhy`). */
export const BACKDROP_WHY = ['marked', 'ground', 'layer', 'behind', 'cover'] as const
export type BackdropWhy = (typeof BACKDROP_WHY)[number]

/** What the pointer is over in the paused game (the hover pill: "Crate · Shape"). */
export interface EditHover {
  id: string
  name: string
  kind: string
  inScene: boolean
  /** A backdrop (see `PickHit.backdrop`): the game draws no hover outline for it. */
  backdrop?: boolean
  backdropWhy?: BackdropWhy
}

/** A box on the game view in CSS pixels, from its top-left corner. */
export interface UiRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * A piece of the game's own UI, as the game tags its elements (`data-ui-*`): a built-in part
 * (HUD, cards and their buttons), a node of a UI document, or an element game code added.
 */
export interface UiRef {
  /** A built-in part: "hud", "status", "prompt", "message", "dialog", "boss", "help" or "card" (runtime/gameplay/ui-style.ts). */
  part?: string
  /** The card's screen: "title", "pause", "win", "lose", "help", "confirm", "settings" or "controls". */
  screen?: string
  /** A button's place on its card (0 first). */
  choice?: number
  /** The setting whose value is its words (GameRules "startText", "titleText"...). */
  param?: string
  /** The object a dialog box speaks for (Talk, Sign). */
  source?: string
  /** A UI document (`ui/<name>.ui.json`). */
  doc?: string
  /** A node of that document. */
  node?: string
  /** Code-made UI (`game.addUI`): the object whose behavior made it ("": the game's own code). */
  owner?: string
  /** The behavior that made it. */
  behavior?: string
  /** Which of that behavior's `game.addUI` elements (0 first). */
  index?: number
}

/** A piece of the game's UI under the pointer. */
export interface UiHit extends UiRef {
  /** `part`: a built-in screen or HUD part; `node`: a UI document's node; `code`: made by game code. */
  kind: 'part' | 'node' | 'code'
  /** What it is in plain words ("“Start” button on the title screen"). */
  label: string
  /** Its box on the game view. */
  rect: UiRect
  /** Its words, when it shows some (a button's label). */
  text?: string
  /**
   * The words right under the pointer as the game shows them, nearest first (the line itself, then
   * what it is in): the editor finds them in the game's code when code wrote them.
   */
  said?: string[]
  /** The CSS classes of what was clicked, nearest first, up to this piece: the editor finds their colors in the game's code. */
  classes?: string[][]
  /**
   * What was clicked in a layer that covers the view (all of a game's speech bubbles in one element):
   * the box of that thing. The layer as a whole is still what `rect` and the handles mean.
   */
  spot?: UiRect
  /** Only a soft shade or a see-through screen is drawn here: an object of the world behind it is what was meant. */
  veil?: boolean
  /**
   * The whole piece it is part of, when that is not itself: a UI document's top-level node (placed in
   * the view), or the built-in card a button or title is on. A first click selects this; a second goes inside.
   */
  outer?: UiOuter
}

/** The whole piece a UI hit is part of (`UiHit.outer`). */
export interface UiOuter {
  /** The top-level node of the same document (none: the built-in card, `part: "card"`). */
  node?: string
  /** "card" for a built-in card. */
  part?: string
  label: string
  rect: UiRect
}

/** A camera as the editor needs it to draw handles over the game view exactly where the game draws things. */
export interface EditCamera {
  projection: 'perspective' | 'orthographic'
  position: Vec3
  quaternion: Quat
  /** Vertical field of view in degrees (perspective). */
  fov: number
  zoom: number
  near: number
  far: number
  /** World units shown from the view's top to its bottom at zoom 1 (orthographic). */
  orthoHeight: number
}

/** State of the running game, for checking what actually happened without looking at pixels. */
/** One number explicitly requested by a Play check, never an arbitrary expression. */
export type SnapshotReading =
  | { kind: 'health'; id: string }
  | { kind: 'counter'; name: string }
  | { kind: 'item'; inventory: string; item: string; owner?: string }
  | { kind: 'score' }

/** Where to check the Play picture. Coordinates and height are fractions of the view. */
export interface CaptureSubject {
  kind: 'player' | 'enemy' | 'hazard'
  x: number
  y: number
  height: number
}
export const CAPTURE_SUBJECT_LIMIT = 12

export interface GameSnapshot {
  /** Only requested for a Play picture. No entity list is transferred with it. */
  subjects?: CaptureSubject[]
  /** Optional numeric reading requested with this snapshot. Missing if the game has no such value. */
  reading?: number
  scene: string
  /** Seconds of game time since the scene started. */
  time: number
  frame: number
  /** The editor paused Play. */
  paused: boolean
  /** The game paused itself (`game.pause()`, its pause menu). */
  gamePaused?: boolean
  /** At most `SNAPSHOT_ENTITY_LIMIT` entities. With a watch list, only matches count towards truncation. */
  entities: SnapshotEntity[]
  truncated: boolean
}
export const SNAPSHOT_ENTITY_LIMIT = 200

export type GameMessage =
  /** Project code was evaluated. Sent once in every mode; in inspect mode nothing follows. */
  | { type: 'ready'; mode: GameMode; behaviors: BehaviorInfo[] }
  /** Opening map only, after a miss in Play's own atlas cache. */
  | { type: 'need-atlas'; key: string }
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
  | { type: 'replay-advanced'; requestId: number }
  | { type: 'pointer-lock'; locked: boolean }
  | { type: 'quality-comparison'; requestId: number; result: QualityComparison | null }
  /** Answer to `capture`: the game's canvas (no HTML over it), or null when it could not be read. */
  | { type: 'capture'; requestId: number; image: { mimeType: 'image/jpeg'; base64: string; width: number; height: number } | null }
  /** Answer to `picture`: the size the game is laid out at now, and where its HUD draws in it. */
  | { type: 'picture'; requestId: number; size: { width: number; height: number }; boxes: UiBox[] }
  /** Answer to `placement`: the placement lint's lines (empty when everything stands where it should). */
  | { type: 'placement'; requestId: number; lines: string[] }
  /** Answer to `reach`: what in the running game a person can't reach by hand (runtime/reach.ts). */
  | { type: 'reach'; requestId: number; facts: ReachFacts }
  /** Answer to `hands`: what happened, in words (or what the code returned); `ok` false: why it could not be done. */
  | { type: 'hands'; requestId: number; ok: boolean; said: string }
  /** Play in the editor: the game saved its progress (JSON text, runtime/save.ts), or cleared it (null). The editor keeps it per project. */
  | { type: 'save'; data: string | null }
  /** Play in the editor: the player's settings changed (JSON text, runtime/settings.ts: volumes, keys). The editor keeps them per project, apart from the save. */
  | { type: 'settings'; data: string | null }
  /** Play in the editor: new event trace entries (shared/event-trace.ts), with the stats, before a snapshot and at Stop; `lost`: entries that never got sent. */
  | { type: 'trace'; entries: TraceEntry[]; lost: number }
  /** Answer to `pick`: the game UI piece on top there (or null) and the objects under the point, front to back (at most `PICK_MAX`). */
  | { type: 'pick'; requestId: number; ui: UiHit | null; hits: PickHit[] }
  /** Answer to `edit-hover` (the latest one): what is under the pointer now, outlined by the game; `at` echoes the point. */
  | { type: 'edit-hovered'; at: { x: number; y: number } | null; hit: EditHover | null; ui: UiHit | null }
  /** While editing: the camera the game draws with and the view's size (CSS pixels); sent on start, resize, step and camera change. `free`: the editor's Look around camera. */
  | { type: 'edit-view'; camera: EditCamera; size: { width: number; height: number }; flat: boolean; free: boolean }
  /** Where objects are now: the answer to `edit-poses` (`requestId`), or null after a step, and once added objects are made, for the selected ones. `pose` null: not in the game. */
  | { type: 'poses'; requestId: number | null; poses: { id: string; pose: EntityPose | null }[] }
  /** The game paused or resumed itself (`game.pause()` / `game.resume()`, e.g. its own pause menu). */
  | { type: 'game-paused'; paused: boolean }
  /** A live edit was applied, but these parts of it show only the next time the game starts (inspector "Next play" badge). */
  | { type: 'edit-applied'; entityId: string; later: string[] }
  /**
   * After a hand move, a behavior of the object pulled it back to where it was (it kept its start
   * without `edited`): the game put it back where it was put and started that behavior again there
   * (`restarted` false: it could not start; it stays stopped until the next play). `source`: its file.
   */
  | { type: 'snapped-back'; entityId: string; entityName: string; behavior: string; source?: string; restarted: boolean }
  /** The selected UI piece's box on the game view changed (null: it is not shown now). */
  | { type: 'edit-ui-rect'; ui: UiRef; rect: UiRect | null }
  /** Answer to `edit-ui-boxes`: each node's box on the game view (null: not shown). */
  | { type: 'ui-node-boxes'; requestId: number; boxes: { node: string; rect: UiRect | null }[] }
  | TuningGameMessage
  | LiveGameMessage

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

/** What an agent's hands do in the running game (runtime/edit/hands.ts). */
export type HandsAsk =
  /** `code` is the body of a function of `{game, THREE, engine, entity, input}`. */
  | { do: 'run'; code: string }
  /** Answers once the code returns something true, or after `ms`. */
  | { do: 'until'; code: string; ms: number }
  /** Answers once the game has run for `ms`: time it stood still in one long frame does not count. */
  | { do: 'pass'; ms: number }
  | { do: 'mouse'; at?: GamePointAt; to?: GamePointAt; button?: 'left' | 'right' | 'middle'; wheel?: number; ms: number; aspect?: number }
  /** Keeps turning the view onto something until `let-go`. */
  | { do: 'aim'; at: GamePointAt }
  | { do: 'let-go' }

export type HostMessage =
  | { type: 'hands'; requestId: number; ask: HandsAsk }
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
  /** Private fixed-clock recording only. Zero waits for the initial frame. */
  | { type: 'replay-advance'; requestId: number; ticks: number }
  /** A nonempty watch list restricts the snapshot to matching ids or names, before the entity cap. */
  | { type: 'snapshot'; requestId: number; watch?: string[]; reading?: SnapshotReading; subjectsOnly?: boolean }
  /** Render a frame now and send the canvas back (a picture when the editor window is covered and the compositor shows nothing), at `size` if given. */
  | { type: 'capture'; requestId: number; maxSize: number; size?: { width: number; height: number } }
  /**
   * The editor is about to give the game's page another size for a picture (null: the panel's again, `home`).
   * Answered once the game is drawn at it (runtime/picture.ts); nothing about the view is reported meanwhile.
   */
  | { type: 'picture'; requestId: number; size: { width: number; height: number } | null; home: { width: number; height: number } }
  /** The placement lint on the scene as its file places things (runtime/placement.ts). */
  | { type: 'placement'; requestId: number }
  /** What in the running game a person can't reach by hand (shared/reach.ts). */
  | { type: 'reach'; requestId: number }
  /** Collider outlines drawn over every frame (on), or not; `tiles`: false leaves the tilemaps' collision out. */
  | { type: 'outlines'; on: boolean; tiles?: boolean }
  /** The navmesh (where 3D walkers can go) drawn over every frame, or not (runtime/nav/overlay.ts). */
  | { type: 'navmesh'; on: boolean }
  /** Plays a scene transition on the scene as it is (out, a moment covered, back in): the editor's "Try it", play_game's `transition`. A kind, true (the scene's own) or options. */
  | { type: 'try-transition'; transition: unknown }
  /** Project images or sprite sheets changed on disk (e.g. pixel art re-exported): sprites using them reload. */
  | { type: 'files-changed'; paths: string[] }
  /** Time GPU passes too (the frame breakdown is open); costs a little, so only while someone looks. */
  | { type: 'profile'; gpu: boolean }
  /** Draw this view at current and lower quality, then restore it before the next tick. */
  | { type: 'compare-quality'; requestId: number }
  /** The editor's sound: muted (the speaker in the status bar) and its volume, on top of the game's own volumes. */
  | { type: 'set-audio'; muted: boolean; volume?: number }
  /**
   * Play in the editor (`editor=1` on the page URL): the project's saved progress, sent right after
   * "ready" (the game waits for it before it starts), and again (null) when the user clears it.
   */
  | { type: 'set-save'; data: string | null }
  /** Cached built-in sprites for the opening scene, before the save arrives. */
  | { type: 'kit-preview'; preview: import('./kit2d/catalog').KitPreview }
  | { type: 'atlas-hint'; key: string; look: import('./tilemap/format').TilemapLook; view: import('./tilemap/format').TilemapView }
  | { type: 'atlas-preview'; data: import('./tilemap/art/atlas-data').AtlasData<Blob> | null }
  /** Play in the editor: the player's settings from earlier Play of the project, sent right before `set-save`. */
  | { type: 'set-settings'; data: string | null }
  /** Play in the editor: one of the player's settings changed by the person in the editor (Play menu › Less shaking and flashing); kept as `game.settings.set` keeps it. */
  | { type: 'set-setting'; key: string; value: unknown }
  /** Play is stopping (the user pressed Stop): the game saves as when it quits and goes quiet; the frame goes a moment later. */
  | { type: 'closing' }
  /** Temporary editor check speed. Does not change the game's own time.scale. */
  | { type: 'check-speed'; speed: 1 | 1.5 | 2 }
  // Pause and change (Play in the editor only; see "pause and change" above).
  /** Editing the paused game starts (on) or ends (off: outlines, hover and the Look around camera go). Sent again while on to update `locked`: objects never picked or hovered. */
  | { type: 'edit'; on: boolean; locked?: string[] }
  /** What is under a point of the game view (CSS pixels): answered by `pick`. `max`: most objects (default and at most `PICK_MAX`); `ui: false` looks past the game's UI. */
  | { type: 'pick'; requestId: number; x: number; y: number; max?: number; ui?: boolean }
  /** The pointer is over a point of the paused game (null: it left): the game outlines what is there and answers `edit-hovered`. */
  | { type: 'edit-hover'; at: { x: number; y: number } | null }
  /** What the editor has selected, outlined in the game; `ui`: a piece of the game's UI whose box the game reports (`edit-ui-rect`). */
  | { type: 'edit-highlight'; selected: string[]; ui?: UiRef | null }
  /** Look around: the game draws from this camera instead of its own (null: its own again). */
  | { type: 'edit-camera'; camera: EditCamera | null }
  /** Where these objects are now (at most `EDIT_POSES_MAX`): answered by `poses`. */
  | { type: 'edit-poses'; requestId: number; ids: string[] }
  /** Where these nodes of a UI document are drawn now (at most `UI_NODE_BOXES_MAX`; dragging a part to reorder it in its panel): answered by `ui-node-boxes`. */
  | { type: 'edit-ui-boxes'; requestId: number; doc: string; nodes: string[] }
  /**
   * An object was moved, turned or sized in the editor: these local channels (degrees for rotation) as the scene file has
   * them now, relative to `parent` (the scene file's parent, when given). `final` is false while a drag goes on.
   */
  | { type: 'set-transform'; entityId: string; parent?: string | null; position?: Vec3; rotation?: Vec3; scale?: Vec3; final: boolean }
  /** An object's components changed in the editor (a value per changed key; null: removed), and its name, enabled or 2D layer (null: none). */
  | { type: 'set-components'; entityId: string; components: Record<string, unknown>; name?: string; enabled?: boolean; layer?: string | null }
  /** Objects were added to the scene in the editor (duplicate, paste, undo of a delete, Claude): made in the game with these ids. */
  | { type: 'add-entities'; entities: SceneEntity[] }
  /** Objects were removed from the scene in the editor (with their children). */
  | { type: 'remove-entities'; ids: string[] }
  /** Many objects changed at once (a scene reloaded from disk): each as the scene file has it now (made when missing), and `removed` ones go. */
  | { type: 'set-entities'; entities: SceneEntity[]; removed?: string[] }
  /** A UI document changed by hand in the editor (`doc`: the whole document as its file has it now): what shows of it is drawn again. Also while playing. */
  | { type: 'set-ui-doc'; path: string; doc: unknown }
  /** A table or inventory of game data changed in the editor (`doc`: as its file has it now; null: it is gone): `game.data` and inventories follow at once. */
  | { type: 'set-data'; path: string; doc: unknown }
  /**
   * A tile map changed in the editor while playing (settings, painting, undo, Claude's edits, the file changed on disk):
   * the game's copy follows at once. `doc`: its description now (when it changed); `cells`: changed cells, four numbers
   * each (layer, x, y, value); `chunks`: whole chunks of cells replaced (big changes), every layer's cells or null.
   * `whole`: `chunks` are the whole map (it was resized or its layers changed): the game's copy starts again from them.
   */
  | { type: 'set-tilemap'; path: string; doc?: unknown; cells?: Int32Array; chunks?: TilemapChunkCells[]; whole?: boolean }
  | TuningHostMessage
  | LiveHostMessage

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
  /** A button was pressed (`slider-press`): how many `onPress` handlers ran (0: nothing listens) and the errors of those that failed. */
  | { type: 'slider-pressed'; id: string; handlers: number; failed: string[] }
  /**
   * Play in the editor: the boxes of what the game's own UI draws now (CSS pixels from the view's top-left, at most
   * `UI_BOXES_MAX`, backdrops left out), and the view's size. Sent a few times a second at most, only when they changed:
   * the Tuning panel and its pill sit where they cover the least of it.
   */
  | { type: 'ui-boxes'; boxes: UiBox[]; size: { width: number; height: number } }

/** One chunk of a tile map's cells (`set-tilemap`): its key (shared/tilemap/data) and each layer's 32 x 32 cells (null: empty). */
export interface TilemapChunkCells {
  key: number
  layers: (Uint16Array | null)[]
}

/** A box on the game view (CSS pixels from its top-left corner). */
export interface UiBox {
  x: number
  y: number
  width: number
  height: number
}
export const UI_BOXES_MAX = 40

// --- Live numbers (values written in the game's code, changed by hand) ---------------------

/** How the running game reads a live number: a module-level name (changed in place), as it plays, only when things start, or not yet. */
export type LiveReadsKind = 'binding' | 'live' | 'start' | 'unread'

/** Editor -> game (Play builds in the editor; exported games ignore them). */
export type LiveHostMessage =
  /** A live number changed (shared/live-numbers): reads of `id` give `value` from now on. `report`: answer with `live-value-applied`. */
  /** `shown`: for words, what the screen says now and what it says instead (patterns, shared/live-numbers/words.ts); with `css`, a color of the game's CSS and where it stands. */
  | { type: 'set-live-value'; id: string; value: number | string | boolean; report?: boolean; shown?: { from: string; to: string; css?: { property: string; selector?: string } } }
  /** Words set on an object changed: the texts of the game's UI that say `from` say `to`. */
  | { type: 'swap-words'; from: string; to: string }
  /** Start these behaviors again on every object that uses them (a value their setup read was changed). */
  | { type: 'restart-behaviors'; names: string[] }

/** Game -> editor. */
export type LiveGameMessage =
  /** How the game reads a value it was just given; `behaviors`: the ones its file defines (what a restart would start again). */
  | { type: 'live-value-applied'; id: string; reads: LiveReadsKind; behaviors: string[] }
  /** `restart-behaviors` done: how many objects' behaviors started again, and how many could not. */
  | { type: 'behaviors-restarted'; names: string[]; restarted: number; failed: number }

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

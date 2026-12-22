/**
 * The seam between the running game (game.ts) and the code that edits the
 * paused game from the editor (edit/host.ts). The game knows only these
 * types; the edit host is loaded on first use, in Play in the editor only
 * (the generated bundle entry passes `loadEditHost`; exported games have none).
 */
import type { OrthographicCamera, PerspectiveCamera } from 'three'
import type { GameMessage, HostMessage } from '@shared/play'
import type { SceneDoc, SceneMode } from '@shared/scene'
import type { PhysicsWorld } from './physics/world'
import type { GameRenderer } from './render/renderer'
import type { RuntimeObjects } from './objects'
import type { EntityImpl, SceneWorld } from './world'

export type AnyCamera = PerspectiveCamera | OrthographicCamera

/** What the running game offers the edit host. */
export interface EditContext {
  readonly world: SceneWorld
  readonly physics: PhysicsWorld
  readonly view: GameRenderer
  /** The game's UI layer (`game.ui`). */
  readonly ui: HTMLElement
  readonly objects: RuntimeObjects
  post(message: GameMessage): void
  /** The camera the game itself draws with now. */
  gameCamera(): AnyCamera
  /** Draws from this camera instead of the game's (null: the game's again). */
  setEditCamera(camera: AnyCamera | null): void
  /** Draws a new frame soon, also while paused. */
  requestRender(): void
  sceneMode(): SceneMode
  scenePath(): string
  /** The running scene as its file has it (copies of reusable objects expanded), or null while none runs. */
  sceneDoc(): SceneDoc | null
  /** The editor paused Play. */
  paused(): boolean
  /** The game is laid out at another size for a picture for a moment (picture.ts): what is said about the view would not fit the panel. */
  picturing?(): boolean
  /** Places an object's code-made UI again (its `uiPlace` changed). */
  placeUi(entity: EntityImpl): void
  warn(message: string): void
}

/** What the edit host offers the running game. */
export interface EditHostApi {
  /** A message from the editor about editing (see `isEditMessage`). */
  handle(message: HostMessage): void
  /** Right after the game drew a frame with `camera`: outlines go over it. */
  afterRender(camera: AnyCamera): void
  /** Once per animation frame (cheap when nothing is being edited). */
  frame(): void
  /** A new scene started (everything known about the old one goes). */
  sceneStarted(): void
  /** The view changed size. */
  resized(): void
  /** The paused game advanced one step (F7). */
  stepped(): void
  dispose(): void
}

export type CreateEditHost = (context: EditContext) => EditHostApi

/** Messages the edit host handles. */
export const EDIT_MESSAGES = new Set<HostMessage['type']>([
  'edit',
  'pick',
  'edit-hover',
  'edit-highlight',
  'edit-camera',
  'edit-poses',
  'edit-ui-boxes',
  'set-transform',
  'set-components',
  'add-entities',
  'remove-entities',
  'set-entities',
])

export function isEditMessage(message: HostMessage): boolean {
  return EDIT_MESSAGES.has(message.type)
}

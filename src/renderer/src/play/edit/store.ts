/**
 * State of changing the paused game (BUILD-PLAN 4g; docs/design/2026-12-08-pause-edit.md).
 * The session (session.ts) fills it from the game's messages; the overlay,
 * the edit bar, the inspector and the agent read it.
 *
 * What is selected stays in `sceneStore.selection` for objects of the scene;
 * an object the game made while running is not in the scene, so it is held
 * here (`spawned`), as is a piece of the game's own UI (`ui`).
 */
import { create } from 'zustand'
import type { EditCamera, EditHover, EntityPose, PickHit, UiHit, UiRect } from '@shared/play'
import type { Transform } from '@shared/scene'
import type { BackdropNote } from './backdrop-note'
import type { InsertLine } from '@/ui-docs/reorder'

export interface EditView {
  camera: EditCamera
  size: { width: number; height: number }
  /** A 2D scene (flat handles, pan and zoom). */
  flat: boolean
  /** The game draws from the editor's Look around camera. */
  free: boolean
}

/** A short line that confirms a change was kept ("Saved: Crate's color"); merged when they repeat. */
export interface SavedNote {
  id: number
  text: string
  /** Undo the step it confirms. */
  undo?: boolean
  at: number
}

export interface PauseEditState {
  /** The game is paused in the editor and answers picks (edit {on: true} was sent). */
  editing: boolean
  /** What the game draws with now (from `edit-view`). */
  view: EditView | null
  /** Where selected objects are in the game, by id (null: not in the game right now). */
  poses: Record<string, EntityPose | null>
  /**
   * Where the game put objects right after their start changed (`startKey` of that start, and the place
   * in the file's terms): the game may stand a thing a little apart from its start (a character just
   * above the ground), which is not "moved during play".
   */
  settled: Record<string, { start: string; live: Transform }>
  /** The game paused itself (its own pause menu): the editor offers F6. */
  gamePaused: boolean
  /** Objects the game called backdrops when picked (they cover most of the view), by id. */
  backdrops: Record<string, boolean>
  /** The first-pause tip shows in the toolbar (the bar's own words get shorter). */
  firstTip: boolean
  /** A guess note (a drop's solid or scenery, a click through a backdrop) shows in the toolbar: the bar's own words step aside. */
  guessShown: boolean
  /** What the pointer is over (from `edit-hovered`), and where. */
  hover: { at: { x: number; y: number }; hit: EditHover | null; ui: UiHit | null } | null
  /** A selected object the game made while running (not in the scene). */
  spawned: PickHit | null
  /** A selected piece of the game's own UI, and its box now. */
  ui: UiHit | null
  uiRect: UiRect | null
  /** Look around: the editor's free camera draws the game. */
  lookAround: boolean
  /** Parts of an object's change that show only the next time the game starts ("Next play"), by object id. */
  later: Record<string, string[]>
  /** The game code changed while paused: it keeps running the code it started with until a restart. */
  pendingRestart: boolean
  /** The scene the game is in (it may have moved on from the one opened in the editor). */
  gameScene: string | null
  /** The game did not answer a pick in time (hung, or an error stopped it). */
  unresponsive: boolean
  /** The last "Saved" note (bottom center). */
  saved: SavedNote | null
  /** The selection's handle is off screen: where its arrow points from (view px) and its name. */
  offscreen: { x: number; y: number; angle: number; name: string } | null
  /** A file from Assets is dragged over the game: what dropping it there does (view px). */
  dropHint: { x: number; y: number; text: string } | null
  /** A drag of the handles goes on (the hover pill and hints step aside). */
  dragging: boolean
  /** A UI piece being dragged or sized: where its box is drawn now (ahead of the game; null: where the game draws it) and the snapping guides shown. */
  uiDrag: { rect: UiRect | null; guides: UiGuide[]; reorder?: { line: InsertLine; ghost: UiRect } | null } | null
  /** A piece that can't move or size on its own was tried: the offer to make its screen one's own (or why not). */
  uiOffer: UiOffer | null
  /** Its words are being retyped in place (double-click). */
  uiTyping: boolean
  /** The words being retyped are written in the game's code: which (a live value's id). */
  uiWords: string | null
  /** A quiet note while the game runs on: a behavior ignored a hand move and was started again (snap-backs.ts). */
  runNote: SavedNote | null
  /** A plain click went through a backdrop: why, with "Make it clickable" (backdrop-note.ts). */
  backdropNote: BackdropNote | null
}

/** A line the box snapped to while dragging (view px): a vertical one at `x`, or a horizontal one at `y`. */
export interface UiGuide {
  axis: 'x' | 'y'
  at: number
}

/** "This button is part of the built-in Title screen. Make this screen my own…" next to the piece. */
export interface UiOffer {
  /** What the person tried ("move", "size"). */
  tried: 'move' | 'size'
  /** Plain words: why it doesn't move on its own. */
  text: string
  /** The screen to make one's own (null: none can be; the text says what to do instead). */
  own: 'title' | 'pause' | 'win' | 'lose' | 'hud' | null
}

const initial = (): Omit<PauseEditState, never> => ({
  editing: false,
  view: null,
  poses: {},
  settled: {},
  gamePaused: false,
  backdrops: {},
  firstTip: false,
  guessShown: false,
  hover: null,
  spawned: null,
  ui: null,
  uiRect: null,
  lookAround: false,
  later: {},
  pendingRestart: false,
  gameScene: null,
  unresponsive: false,
  saved: null,
  offscreen: null,
  dropHint: null,
  dragging: false,
  uiDrag: null,
  uiOffer: null,
  uiTyping: false,
  uiWords: null,
  runNote: null,
  backdropNote: null,
})

export const usePauseEdit = create<PauseEditState>(() => initial())
export const pauseEditStore = usePauseEdit

/** Back to nothing (Play stopped). */
export function resetPauseEdit(): void {
  pauseEditStore.setState(initial())
}

/** What editing state ends with Continue (the rest, like "Next play" notes, stays for the run). */
export function endEditState(): void {
  pauseEditStore.setState({ editing: false, view: null, hover: null, lookAround: false, offscreen: null, unresponsive: false, dropHint: null, dragging: false, uiDrag: null, uiOffer: null, uiTyping: false, backdropNote: null })
}

let savedId = 0

/** Shows "Saved: …" (bottom center, a moment); the same text again only refreshes it. */
export function noteSaved(text: string, options: { undo?: boolean } = {}): void {
  const current = pauseEditStore.getState().saved
  const at = Date.now()
  if (current && current.text === text) pauseEditStore.setState({ saved: { ...current, at, undo: options.undo ?? current.undo } })
  else pauseEditStore.setState({ saved: { id: ++savedId, text, at, ...(options.undo ? { undo: true } : {}) } })
}

/** A start as a short key (whether it changed since). */
export const startKey = (t: Transform): string => `${t.position.join(',')}|${t.rotation.join(',')}|${t.scale.join(',')}`

/** Whether the paused game is being changed right now (keys and commands that act on it). */
export function pausedEditing(): boolean {
  return pauseEditStore.getState().editing
}

/** "scenes/level-2.scene.json" -> "level-2". */
export const sceneName = (path: string | null): string => (path ?? '').replaceAll('\\', '/').split('/').pop()?.replace(/\.scene\.json$/i, '') ?? ''

/**
 * Saved progress and going between scenes, for the gameplay kit.
 *
 * What a save holds (runtime/save.ts keeps it):
 *   - the scene the player is in, and the checkpoint there (or the object
 *     they arrived at through a Teleport): Continue puts them back there;
 *   - lives left, the inventory (counters and items) and the inventory as the
 *     level began (so "Restart level" after Continue is still fair);
 *   - the one-time things already done, by scene and object: coins and other
 *     pickups taken, chests opened, doors opened or unlocked, crates broken,
 *     the checkpoint reached. They stay done on Continue, and (while the game
 *     saves) when the player comes back to a scene. Enemies come back, as in
 *     most games;
 *   - values game code keeps with `game.save.set(key, value)`.
 *
 * When: GameRules saves when play starts in a level, at every checkpoint,
 * when a level is won (pointing at the next level) and when the game closes
 * or quits to the title. `game.save.write()` saves any time.
 *
 * Scene changes the kit makes (restart, next level, a Teleport to another
 * scene, Continue, Quit to title) play the scene's transition out and in
 * (GameRules' "Scene change": a fade, dissolve, iris, wipe, pixelate or
 * shutter; a short black fade without them; shared/transition), so the old
 * scene never blinks away and the new one never shows half-built. A change
 * can ask for another kind (a Teleport's own "Scene change").
 */
import { Vector3 } from 'three'
import type { Entity, Game, SaveData, SceneLoadOptions } from '../api'
import { MAX_SAVE_CHARS, memoryBackend, SaveStore, type ProgressRecord, type SavedItem } from '../save'
import { carryLives, checkpointOf, findPlayer, inventoryOf, kitHooks, levelEntry, levelEntryData, loopRules, resetRun, restoreRun, setCheckpoint } from './kit'
import { gameDataOf } from '../data'
import { arriveAt, peekArrival } from './travel'
import { gameplayUI } from './ui'
import { DEFAULT_TRANSITION, fadeTransition, isTransitionSpec, transitionOf, type TransitionSpec } from '@shared/transition/format'

/** A scene change's fade: total seconds (half out, half in) and the color between; null: none. */
export interface FadeSpec {
  seconds: number
  color: string
}

/** The kit's scene changes fade like this unless the scene's GameRules say otherwise. */
export const DEFAULT_FADE: FadeSpec = { seconds: 0.5, color: '#000000' }

type Live<T> = T | (() => T)
const read = <T,>(v: Live<T>): T => (typeof v === 'function' ? (v as () => T)() : v)

interface ProgressState {
  store: SaveStore
  /** The game saves progress (GameRules "Save progress", read when needed): done things stay done between scenes too. */
  saving: Live<boolean>
  /** One-time things done in this run, by scene path and object id. */
  done: Map<string, Map<string, unknown>>
  /** The run came from a save (Continue): what it says was done applies even when the game doesn't save. */
  continued: boolean
  /** A save to put back when its scene starts (Continue). */
  restore: ProgressRecord | null
  /** The running scene was just continued from a save (GameRules says "welcome back" once). */
  welcome: boolean
  /** Where the player goes once the restored scene is built. */
  place: Vector3 | null
  /** The first scene the game started, and the one a title card showed in: "Quit to title" goes there. */
  first: string | null
  title: string | null
  /** The object the player arrived at in this scene (a Teleport from another scene). */
  arrived: string
  /** Objects the running scene was built with (only these are remembered: spawned ones get new ids every time). */
  built: Set<string>
  /** This scene's transition for the kit's scene changes (read when a change starts; a legacy fade from older GameRules copies). */
  fade: Live<TransitionSpec | FadeSpec | null>
  /** Play in the editor (not an exported game), and the project's main scene. */
  editor: boolean
  mainScene: string | null
}

const states = new WeakMap<object, ProgressState>()

function stateOf(game: Game): ProgressState {
  let s = states.get(game)
  if (!s) {
    s = { store: new SaveStore(memoryBackend()), saving: false, done: new Map(), continued: false, restore: null, welcome: false, place: null, first: null, title: null, arrived: '', built: new Set(), fade: { ...DEFAULT_TRANSITION }, editor: false, mainScene: null }
    states.set(game, s)
  }
  return s
}

/** Gives the game its save (the runtime does this as it starts). */
export function attachSaves(game: Game, store: SaveStore, info: { editor?: boolean; mainScene?: string | null } = {}): void {
  const s = stateOf(game)
  s.store = store
  s.editor = info.editor === true
  s.mainScene = info.mainScene ?? null
}

/** The game's save. */
export function savesOf(game: Game): SaveStore {
  return stateOf(game).store
}

/** Whether this is Play in the editor (saves kept by the editor, no pause on focus loss). */
export function inEditor(game: Game): boolean {
  return stateOf(game).editor
}

// --- what's on ------------------------------------------------------------------------------

/** The scene's GameRules turn saving on or off (their "Save progress"; a function is read each time). */
export function setSaving(game: Game, on: boolean | (() => boolean)): void {
  stateOf(game).saving = on
}

/** Whether the game saves progress now. */
export function savingOn(game: Game): boolean {
  return read(stateOf(game).saving) === true
}

/**
 * The scene's transition for the kit's scene changes (GameRules sets it; null: none, a cut; a function is
 * read each time). A `{ seconds, color }` fade (GameRules copied into a project before transitions) still works.
 */
export function setSceneFade(game: Game, fade: TransitionSpec | FadeSpec | null | (() => TransitionSpec | FadeSpec | null)): void {
  stateOf(game).fade = fade
}
export const setSceneTransition = setSceneFade

/** The scene's transition, as a full spec (null: a cut). */
export function sceneTransition(game: Game): TransitionSpec | null {
  const v = read(stateOf(game).fade)
  if (!v) return null
  return isTransitionSpec(v) ? v : fadeTransition(v as FadeSpec)
}

/** The scene's fade as seconds and color (older code reads this; null: none). */
export function sceneFade(game: Game): FadeSpec | null {
  const t = sceneTransition(game)
  return t ? { seconds: t.out + t.in, color: t.color } : null
}

/** True once, when the running scene was just continued from a save. */
export function takeContinued(game: Game): boolean {
  const s = stateOf(game)
  const was = s.welcome
  s.welcome = false
  return was
}

/** The game shows a title card in this scene ("Quit to title" comes back here). */
export function titleShown(game: Game): void {
  stateOf(game).title = game.scenePath
}

/**
 * Whether a saved game continues by itself as the game starts (no title card
 * to offer it): in an exported game, yes; in the editor's Play only when it
 * starts at the project's main scene, as the exported game would.
 */
export function continuesByItself(game: Game): boolean {
  const s = stateOf(game)
  return !s.editor || !s.mainScene || s.mainScene === game.scenePath
}

// --- one-time things ------------------------------------------------------------------------

/**
 * Remembers that a one-time thing happened to an object of the scene (a
 * coin taken, a chest opened, a door's state): saved with the progress and,
 * while the game saves, kept when the player comes back to the scene.
 * `value` says what (any plain data; default true).
 */
export function remember(game: Game, entity: Entity, value: unknown = true): void {
  const s = stateOf(game)
  if (!s.built.has(entity.id)) return
  let map = s.done.get(game.scenePath)
  if (!map) s.done.set(game.scenePath, (map = new Map()))
  map.set(entity.id, value)
}

/** Forgets what was remembered about an object (a door closed again by hand). */
export function forget(game: Game, entity: Entity): void {
  stateOf(game).done.get(game.scenePath)?.delete(entity.id)
}

/**
 * What was remembered about an object when its scene started again (from a
 * save, or a scene the player came back to while the game saves), or
 * undefined. Behaviors read it in `start` to come back as they were (a taken
 * coin removes itself, an opened chest shows open) without their sound or events.
 */
export function remembered(game: Game, entity: Entity): unknown {
  const s = stateOf(game)
  if (!s.continued && !savingOn(game)) return undefined
  return s.done.get(game.scenePath)?.get(entity.id)
}

/** Starting the level over: nothing in it was done yet. */
export function forgetLevel(game: Game, scene = game.scenePath): void {
  stateOf(game).done.delete(scene)
}

// --- the scene's start ------------------------------------------------------------------------

/** A scene is about to be built (the runtime calls this before its objects are made). */
export function enterScene(game: Game): void {
  const s = stateOf(game)
  s.first ??= game.scenePath
  s.fade = { ...DEFAULT_TRANSITION }
  s.built = new Set()
  s.place = null
  s.arrived = peekArrival(game)
  s.welcome = false
  const r = s.restore
  s.restore = null
  if (!r || r.scene !== game.scenePath) return
  s.welcome = true
  restoreRun(game, r.inventory, r.entry, r.data ?? null, r.dataEntry ?? null)
  s.done = new Map(Object.entries(r.done).map(([scene, map]) => [scene, new Map(Object.entries(map))]))
  s.continued = true
  if (r.checkpoint) {
    const at = new Vector3(...r.checkpoint)
    setCheckpointQuietly(game, at)
    s.place = at
  } else if (r.arrive) {
    arriveAt(game, r.arrive)
    s.arrived = r.arrive
  }
}

/** The scene's objects exist (the runtime calls this after building it): the player goes where the save says. */
export function sceneBuilt(game: Game): void {
  const s = stateOf(game)
  for (const e of game.entities) s.built.add(e.id)
  // What equipped things add (stats that change behavior settings) goes onto the new objects.
  gameDataOf(game)?.sceneBuilt()
  const at = s.place
  s.place = null
  if (!at) return
  const player = findPlayer(game)
  if (!player) return
  if (game.sceneMode === '2d') at.z = player.position.z
  if (player.body) player.body.teleport(at)
  else player.position.copy(at)
  ;(game.findByBehavior('FollowCamera2D')[0]?.get('FollowCamera2D') as { snap?: () => void } | null)?.snap?.()
}

let quietCheckpoint = false
/** Puts the checkpoint back from a save without saving again. */
function setCheckpointQuietly(game: Game, at: Vector3): void {
  quietCheckpoint = true
  try {
    setCheckpoint(game, at)
  } finally {
    quietCheckpoint = false
  }
}

// --- saving ---------------------------------------------------------------------------------

const items = (list: readonly { name: string; count: number; icon?: string }[]): SavedItem[] => list.filter((i) => i.count > 0 || i.icon).map((i) => ({ name: i.name, count: i.count, ...(i.icon ? { icon: i.icon } : {}) }))

/** The run as it is now, as a save holds it. */
export function captureProgress(game: Game): ProgressRecord {
  const s = stateOf(game)
  const at = checkpointOf(game)
  const done: ProgressRecord['done'] = {}
  for (const [scene, map] of s.done) if (map.size) done[scene] = Object.fromEntries(map)
  return {
    scene: game.scenePath,
    checkpoint: at ? [round(at.x), round(at.y), round(at.z)] : null,
    ...(!at && s.arrived ? { arrive: s.arrived } : {}),
    lives: loopRules(game)?.livesLeft() ?? null,
    inventory: items(inventoryOf(game).items),
    entry: items(levelEntry(game)),
    done,
    ...dataParts(game),
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000

/** Game data for a save: only when the game has any (older saves and games without data stay as they were). */
function dataParts(game: Game): Pick<ProgressRecord, 'data' | 'dataEntry'> {
  const data = gameDataOf(game)
  if (!data) return {}
  const now = data.snapshot()
  const entry = levelEntryData(game)
  const empty = (d: typeof now | null) => !d || (!d.inventories.length && !Object.keys(d.values).length)
  if (empty(now) && empty(entry)) return {}
  return { data: now, ...(entry ? { dataEntry: entry } : {}) }
}

let warnedWrite = false
/** Writes the save now (progress as it is, or `progress`). Says once when it can't be kept. */
export function saveProgress(game: Game, progress: ProgressRecord = captureProgress(game)): boolean {
  const store = stateOf(game).store
  const ok = store.write(progress)
  if (!ok && !warnedWrite) {
    warnedWrite = true
    gameplayUI(game).message('Your progress can’t be saved here.', 3)
  }
  return ok
}

/** The game closes or quits (the runtime calls this): saves where the player is, when the game saves and play is on. */
export function saveOnQuit(game: Game): void {
  if (!savingOn(game)) return
  const rules = loopRules(game)
  if (rules?.canSave && !rules.canSave()) return
  saveProgress(game)
}

kitHooks.checkpoint = (game) => {
  if (quietCheckpoint || !savingOn(game)) return
  const rules = loopRules(game)
  if (rules?.canSave && !rules.canSave()) return
  saveProgress(game)
}

// --- scene changes --------------------------------------------------------------------------

/** Whether the game can fade a scene change (the running game can; headless tests load at once). */
function canFade(game: Game): boolean {
  return typeof (game as { coverScreen?: unknown }).coverScreen === 'function'
}

export interface ChangeSceneOptions {
  /** Covered at once (the game is just starting). */
  instant?: boolean
  /** Another transition than the scene's own: a kind ("iris", over the scene's color and times), "none" (a cut), options. Empty or "auto": the scene's. */
  transition?: unknown
}

/** The transition a scene change plays: the scene's own, or the one asked for over it. */
export function transitionFor(game: Game, asked?: unknown): TransitionSpec | null {
  const own = sceneTransition(game)
  if (asked === undefined || asked === null || asked === '' || asked === 'auto') return own
  return transitionOf(asked, own ?? DEFAULT_TRANSITION, (message) => console.warn(message))
}

/**
 * Changes scene the kit's way: the transition out, then `whenCovered` (the
 * run's state for the new scene), then the new scene, then the transition in.
 */
export function changeScene(game: Game, path: string, whenCovered: () => void = () => {}, options: ChangeSceneOptions = {}): Promise<void> {
  if (game.paused) game.resume?.()
  const transition = transitionFor(game, options.transition)
  const file = typeof path === 'string' && path && !path.endsWith('.scene.json') ? `${path}.scene.json` : path
  if (!transition || !canFade(game)) {
    whenCovered()
    return game.loadScene(file)
  }
  const load: SceneLoadOptions & { covered?: () => void; instant?: boolean } = { transition, covered: whenCovered, instant: options.instant }
  return game.loadScene(file, load)
}

/** Whether a project scene file exists (Continue checks before it leaves the running scene). */
async function sceneExists(game: Game, path: string): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof (game as { url?: unknown }).url !== 'function') return true
  try {
    const r = await fetch(game.url(path), { method: 'HEAD', cache: 'no-store' })
    return r.ok
  } catch {
    return false
  }
}

/**
 * Continue: loads the saved scene and puts the run back (the checkpoint,
 * lives, inventory, what was done). False when there is nothing to continue,
 * or the saved scene is no longer in the game (then a new game starts, and a
 * short message says so).
 */
export async function continueGame(game: Game, options: { instant?: boolean } = {}): Promise<boolean> {
  const s = stateOf(game)
  const p = s.store.progress
  if (!p) return false
  if (!(await sceneExists(game, p.scene))) {
    s.store.write(null)
    gameplayUI(game).message('Your saved level isn’t in this game anymore, so a new game starts.', 4)
    return false
  }
  await changeScene(
    game,
    p.scene,
    () => {
      carryLives(game, p.lives)
      s.restore = p
      gameplayUI(game).newTry()
    },
    options,
  )
  return true
}

/** New game: forgets the saved progress and every kept value. */
export function newGame(game: Game): void {
  const s = stateOf(game)
  s.store.clear()
  s.done.clear()
  s.continued = false
}

/** Quit to title: saves, then the game starts over at its title card, with Continue offered. */
export function quitToTitle(game: Game): Promise<void> {
  saveOnQuit(game)
  const s = stateOf(game)
  const target = s.title ?? s.first ?? game.scenePath
  return changeScene(game, target, () => {
    resetRun(game)
    s.done.clear()
    s.continued = false
    gameplayUI(game).newTry()
  })
}

// --- game.save ------------------------------------------------------------------------------

/** `game.save` for a game (the runtime and the test game hand it out). */
export function createSaveApi(game: Game): SaveData {
  const store = () => stateOf(game).store
  const plain = (key: unknown): string => {
    if (typeof key !== 'string' || !key) throw new TypeError('game.save needs a name for the value, like game.save.set("bestTime", 42).')
    return key
  }
  return {
    get exists() {
      return !!store().record
    },
    get hasProgress() {
      return !!store().progress
    },
    get savedAt() {
      return store().record?.savedAt ?? null
    },
    get<T = unknown>(key: string, fallback?: T): T {
      const v = store().values[plain(key)]
      return (v === undefined ? fallback : v) as T
    },
    set(key: string, value: unknown) {
      if (value === undefined) {
        delete store().values[plain(key)]
        return
      }
      let text: string
      try {
        text = JSON.stringify(value)
      } catch {
        throw new TypeError(`game.save.set("${key}", ...): only plain data can be saved (numbers, text, true/false, lists and objects of those).`)
      }
      if (text === undefined || text.length > MAX_SAVE_CHARS) throw new TypeError(`game.save.set("${key}", ...): only plain data up to ${MAX_SAVE_CHARS / 1000} kB can be saved.`)
      store().values[plain(key)] = JSON.parse(text)
    },
    remove(key: string) {
      delete store().values[plain(key)]
    },
    write() {
      return saveProgress(game)
    },
    continue() {
      return continueGame(game)
    },
    clear() {
      newGame(game)
    },
  }
}

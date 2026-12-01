/**
 * The player's settings: sound volumes, the player's own keys and buttons,
 * and values a game keeps with them (`game.settings`). Kept between plays,
 * apart from saved progress: clearing progress or starting a new game never
 * touches them. They live in the same places as saves (runtime/save.ts):
 *
 *   exported game (.exe)   the browser storage of the game's own window (the
 *                          player's app data folder), its own key
 *   web export             the page's localStorage, one key per game
 *   the editor's Play      kept by the editor, per project, apart from exports
 *   tests, no page         in memory
 *
 * Full screen is not stored here: the exported game's window remembers it
 * (its shell), and a web page can only enter it on a key press or click.
 *
 * Rebinding changes one "slot" of an action: its keyboard-and-mouse key, its
 * controller button, or one way of a direction's keys ("move" up). A choice
 * remembers the default it replaced and applies only while the game's
 * controls still have that default, so a game whose maker changes a key
 * later doesn't keep a stale choice. Pressing a key another slot uses swaps
 * them, so no action is left without one.
 */
import { DEFAULT_CONTROLS, isGamepadCode, type Action, type ControlsDoc } from '@shared/controls'
import { SOUND_GROUPS, type SoundGroup } from '@shared/sound/format'
import { inputDisplayName } from '@shared/key-names'
import type { Game, GameSettings, SettingsControl, SettingsRebind, VolumeGroup } from './api'
import type { SaveBackend } from './save'
import { memoryBackend } from './save'
import { playerAbilities, shortName } from './gameplay/help'

export const SETTINGS_FORMAT = 'foliage.settings'
export const SETTINGS_VERSION = 1
/** Longest settings text kept (characters of JSON). */
export const MAX_SETTINGS_CHARS = 200_000

export const VOLUME_GROUPS: readonly VolumeGroup[] = ['master', ...SOUND_GROUPS]
/** The groups the built-in Settings screen's "Effects" row sets together (everything but the music). */
export const EFFECT_GROUPS: readonly SoundGroup[] = ['effects', 'ambience', 'voices', 'interface']

export type Way = 'up' | 'down' | 'left' | 'right'
export const WAYS: readonly Way[] = ['up', 'down', 'left', 'right']

/** A key the player chose: the codes it replaced (the game's default then) and the codes now. */
export interface BindingChoice {
  from: string[]
  to: string[]
}

export interface SettingsRecord {
  format: typeof SETTINGS_FORMAT
  version: number
  /** Volumes the player set (0..1), by group; a group not here plays at the game's own level. */
  volumes: Partial<Record<VolumeGroup, number>>
  /** The player's keys, by slot ("jump:keyboard", "jump:gamepad", "move:up"). */
  bindings: Record<string, BindingChoice>
  /** Values a game keeps with the settings (`game.settings.set`). */
  values: Record<string, unknown>
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const SLOT_ID = /^[a-z][A-Za-z0-9]{0,39}:(keyboard|gamepad|up|down|left|right)$/

function codes(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 16) return null
  const out: string[] = []
  for (const c of v) {
    if (typeof c !== 'string' || !c || c.length > 40 || /[\u0000-\u001f]/.test(c)) return null
    out.push(c)
  }
  return out
}

export function emptySettings(): SettingsRecord {
  return { format: SETTINGS_FORMAT, version: SETTINGS_VERSION, volumes: {}, bindings: {}, values: {} }
}

/** Reads settings text. Never throws: anything unusable reads as no settings (with why). */
export function parseSettings(text: string): { ok: true; record: SettingsRecord } | { ok: false; problem: 'broken' | 'newer' } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, problem: 'broken' }
  }
  if (!isRecord(raw) || raw.format !== SETTINGS_FORMAT) return { ok: false, problem: 'broken' }
  const version = Number(raw.version)
  if (!Number.isInteger(version) || version < 1) return { ok: false, problem: 'broken' }
  if (version > SETTINGS_VERSION) return { ok: false, problem: 'newer' }
  const record = emptySettings()
  if (isRecord(raw.volumes)) {
    for (const group of VOLUME_GROUPS) {
      const v = raw.volumes[group]
      if (typeof v === 'number' && Number.isFinite(v)) record.volumes[group] = Math.min(1, Math.max(0, v))
    }
  }
  if (isRecord(raw.bindings)) {
    for (const [slot, choice] of Object.entries(raw.bindings).slice(0, 400)) {
      if (!SLOT_ID.test(slot) || !isRecord(choice)) continue
      const from = codes(choice.from)
      const to = codes(choice.to)
      if (from && to) record.bindings[slot] = { from, to }
    }
  }
  if (isRecord(raw.values)) record.values = { ...raw.values }
  return { ok: true, record }
}

/** The localStorage key of a game's settings (beside its save's key, runtime/save.ts `saveKey`). */
export function settingsKey(projectName: string, gameId?: string): string {
  return gameId ? `foliage.settings:id:${gameId}` : `foliage.settings:${projectName.trim() || 'game'}`
}

/** The player's settings as read and written. */
export class SettingsStore {
  record: SettingsRecord = emptySettings()
  /** Why the settings found couldn't be used (null: fine, or none). */
  problem: 'broken' | 'newer' | 'unavailable' | null = null
  private writeFailed = false

  constructor(
    private readonly backend: SaveBackend,
    private readonly warn: (message: string) => void = (m) => console.warn(m),
  ) {
    let text: string | null = null
    try {
      text = backend.read()
    } catch {
      this.problem = 'unavailable'
      return
    }
    if (!text) return
    const parsed = parseSettings(text)
    if (!parsed.ok) {
      this.problem = parsed.problem
      this.warn(parsed.problem === 'newer' ? 'The settings were made by a newer version of this game; the defaults are used.' : 'The settings could not be read; the defaults are used.')
      return
    }
    this.record = parsed.record
  }

  /** Writes the settings now. False when they could not be kept. */
  write(): boolean {
    let text: string
    try {
      text = JSON.stringify(this.record)
    } catch (error) {
      this.warn(`The settings could not be kept: a value kept with game.settings.set is not plain data (${error instanceof Error ? error.message : String(error)}).`)
      return false
    }
    if (text.length > MAX_SETTINGS_CHARS) {
      this.warn(`The settings could not be kept: they are ${Math.round(text.length / 1000)} kB, more than ${MAX_SETTINGS_CHARS / 1000} kB. Keep less with game.settings.set.`)
      return false
    }
    const ok = this.backend.write(text)
    if (!ok && !this.writeFailed) this.warn('The settings could not be kept here (the browser refused to keep them).')
    this.writeFailed = !ok
    return ok
  }
}

// --- the player's keys --------------------------------------------------------------------

/** One rebindable part of an action. */
export interface Slot {
  /** "jump:keyboard", "jump:gamepad", "move:up". */
  id: string
  action: string
  device: 'keyboard' | 'gamepad'
  way?: Way
}

const isPad = (code: string) => isGamepadCode(code)
/** Keys the menus keep: Esc and a controller's Start open and close them; F11 switches full screen. */
export const RESERVED_CODES = new Set(['Escape', 'GamepadStart', 'F11'])
/** Actions the player doesn't rebind (the menu's own button stays where the menus expect it). */
const FIXED_ACTIONS = new Set(['pause'])

/** The first keys binding of a direction that is a keyboard's (four keys, not all controller buttons). */
function keyboardKeysIndex(action: Action): number {
  if (action.kind !== 'direction') return -1
  return action.bindings.findIndex((b) => b.type === 'keys' && ![b.up, b.down, b.left, b.right].every(isPad))
}

/** The codes a slot has in `doc` (null: the doc has no such slot). */
export function slotCodes(doc: ControlsDoc, slot: Slot): string[] | null {
  const action = doc.actions.find((a) => a.id === slot.action)
  if (!action) return null
  if (action.kind === 'button' && !slot.way) return action.bindings.filter((c) => isPad(c) === (slot.device === 'gamepad'))
  if (action.kind === 'direction' && slot.way) {
    const i = keyboardKeysIndex(action)
    if (i < 0) return null
    const b = action.bindings[i] as { up: string; down: string; left: string; right: string }
    return [b[slot.way]]
  }
  return null
}

export function parseSlot(id: string): Slot | null {
  const m = /^([a-z][A-Za-z0-9]*):(keyboard|gamepad|up|down|left|right)$/.exec(id)
  if (!m) return null
  const part = m[2]!
  if (part === 'keyboard' || part === 'gamepad') return { id, action: m[1]!, device: part }
  return { id, action: m[1]!, device: 'keyboard', way: part as Way }
}

/** Every slot of the controls a player could change (button actions on both devices, directions' keyboard keys). */
export function slotsOf(doc: ControlsDoc): Slot[] {
  const out: Slot[] = []
  for (const action of doc.actions) {
    if (action.kind === 'button') {
      out.push({ id: `${action.id}:keyboard`, action: action.id, device: 'keyboard' }, { id: `${action.id}:gamepad`, action: action.id, device: 'gamepad' })
    } else if (action.kind === 'direction' && keyboardKeysIndex(action) >= 0) {
      for (const way of WAYS) out.push({ id: `${action.id}:${way}`, action: action.id, device: 'keyboard', way })
    }
  }
  return out
}

function sameCodes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((c, i) => c === b[i])
}

/** `doc` with a slot's codes replaced. */
function setSlot(doc: ControlsDoc, slot: Slot, to: readonly string[]): ControlsDoc {
  return {
    ...doc,
    actions: doc.actions.map((action) => {
      if (action.id !== slot.action) return action
      if (action.kind === 'button' && !slot.way) {
        const keep = action.bindings.filter((c) => isPad(c) !== (slot.device === 'gamepad'))
        return { ...action, bindings: slot.device === 'gamepad' ? [...keep, ...to] : [...to, ...keep] }
      }
      if (action.kind === 'direction' && slot.way && to[0]) {
        const i = keyboardKeysIndex(action)
        if (i < 0) return action
        return { ...action, bindings: action.bindings.map((b, j) => (j === i ? { ...b, [slot.way!]: to[0] } : b)) }
      }
      return action
    }),
  }
}

/** The game's controls with the player's keys on top. Choices made against a default the game no longer has are left out. */
export function withPlayerBindings(doc: ControlsDoc, bindings: Readonly<Record<string, BindingChoice>>): ControlsDoc {
  let out = doc
  for (const [id, choice] of Object.entries(bindings)) {
    const slot = parseSlot(id)
    if (!slot) continue
    const now = slotCodes(doc, slot)
    if (!now || !sameCodes(now, choice.from)) continue
    out = setSlot(out, slot, choice.to)
  }
  return out
}

const deviceOf = (code: string): 'keyboard' | 'gamepad' => (isPad(code) ? 'gamepad' : 'keyboard')

function actionLabel(doc: ControlsDoc, slot: Slot): string {
  const action = doc.actions.find((a) => a.id === slot.action)
  const name = action?.label || slot.action
  return slot.way ? `${name} ${slot.way}` : name
}

export interface RebindOutcome extends SettingsRebind {
  /** The player's choices after it (unchanged when it didn't happen). */
  bindings: Record<string, BindingChoice>
}

/**
 * Gives `action` (one way of it, for a direction) the key or button `code`, on the device the code is
 * for. Another slot that has the code swaps: it takes what this one had. Never throws.
 */
export function rebind(base: ControlsDoc, bindings: Readonly<Record<string, BindingChoice>>, action: string, code: string, way?: Way, names: (code: string) => string = (c) => inputDisplayName(c)): RebindOutcome {
  const keep = { ...bindings }
  const fail = (message: string): RebindOutcome => ({ ok: false, message, bindings: keep })
  const target = base.actions.find((a) => a.id === action)
  if (!target) return fail(`There is no action "${action}".`)
  if (typeof code !== 'string' || !code || code.length > 40) return fail('That is not a key or button.')
  if (RESERVED_CODES.has(code)) return fail(code === 'F11' ? `${names(code)} switches full screen.` : `${names(code)} is kept for the menu.`)
  if (FIXED_ACTIONS.has(action)) return fail(`${target.label || action} can’t be changed here.`)
  const device = deviceOf(code)
  let slot: Slot
  if (target.kind === 'direction') {
    if (!way) return fail(`${target.label || action} needs a way (up, down, left or right).`)
    if (device === 'gamepad') return fail(`${target.label || action} uses the stick on a controller.`)
    slot = { id: `${action}:${way}`, action, device: 'keyboard', way }
  } else if (target.kind === 'button') {
    slot = { id: `${action}:${device}`, action, device }
  } else return fail(`${target.label || action} can’t be changed here.`)
  const baseCodes = slotCodes(base, slot)
  if (!baseCodes) return fail(`${target.label || action} has no ${way ? 'keys' : device === 'gamepad' ? 'controller buttons' : 'keys'} to change.`)
  const now = withPlayerBindings(base, bindings)
  const old = slotCodes(now, slot) ?? []
  if (sameCodes(old, [code])) return { ok: true, message: `${actionLabel(base, slot)} is ${names(code)}.`, bindings: keep }
  // Who else has the code (on the same device): it swaps, or (an action the player can't change) it is refused.
  let other: Slot | null = null
  for (const s of slotsOf(now)) {
    if (s.id === slot.id || s.device !== slot.device) continue
    if ((slotCodes(now, s) ?? []).includes(code)) {
      other = s
      break
    }
  }
  if (!other) {
    const fixed = now.actions.find((a) => FIXED_ACTIONS.has(a.id) && a.kind === 'button' && a.bindings.includes(code))
    if (fixed) return fail(`${names(code)} is ${fixed.label || fixed.id}’s; it stays.`)
  }
  if (other && FIXED_ACTIONS.has(other.action)) return fail(`${names(code)} is ${actionLabel(now, other)}’s; it stays.`)
  const next: Record<string, BindingChoice> = { ...bindings }
  const choose = (s: Slot, to: string[]) => {
    const from = slotCodes(base, s) ?? []
    if (sameCodes(from, to)) delete next[s.id]
    else next[s.id] = { from, to }
  }
  let message = `${actionLabel(base, slot)} is now ${names(code)}.`
  if (other) {
    const theirs = (slotCodes(now, other) ?? []).filter((c) => c !== code)
    // A direction's way needs one key: it takes this slot's old one.
    const given = other.way ? old.slice(0, 1) : [...theirs, ...old.filter((c) => !theirs.includes(c))]
    if (other.way && !given.length) return fail(`${names(code)} is ${actionLabel(now, other)}’s.`)
    choose(other, given)
    const label = actionLabel(now, other)
    message = given.length ? `${label} had it, so ${label} is now ${given.map(names).join(" / ")}.` : `${label} had it, and now has none.`
    message = `${actionLabel(base, slot)} is now ${names(code)}. ${message}`
  }
  choose(slot, [code])
  return { ok: true, message, swapped: other ? { action: other.action, ...(other.way ? { way: other.way } : {}) } : undefined, bindings: next }
}

// --- full screen --------------------------------------------------------------------------

/** Switching full screen where the game runs (see `browserFullscreen`; none in the editor and in tests). */
export interface FullscreenControl {
  readonly available: boolean
  readonly on: boolean
  set(on: boolean): Promise<boolean>
}

export const NO_FULLSCREEN: FullscreenControl = { available: false, on: false, set: async () => false }

/** Where the exported desktop game's shell answers about its window (src/main/export/shell/main.ts). */
export const SHELL_FULLSCREEN_PATH = '/__foliage/fullscreen'

/**
 * Full screen for an exported game: the desktop shell's window (it remembers it between plays, and F11
 * works too), else the page's Fullscreen API (a web export; the browser allows it on a key press or click).
 */
export function browserFullscreen(): FullscreenControl {
  if (typeof document === 'undefined' || typeof location === 'undefined') return NO_FULLSCREEN
  const desktop = location.protocol === 'age-game:'
  if (desktop) {
    let on = false
    const ask = async (query = '') => {
      try {
        const res = await fetch(`${SHELL_FULLSCREEN_PATH}${query}`, { cache: 'no-store' })
        if (!res.ok) return false
        const body = (await res.json()) as { fullscreen?: unknown }
        on = body.fullscreen === true
        return true
      } catch {
        return false
      }
    }
    void ask()
    // F11 and the window's own button change it too.
    window.addEventListener('resize', () => void ask())
    return {
      available: true,
      get on() {
        return on
      },
      async set(next: boolean) {
        return (await ask(`?set=${next ? 1 : 0}`)) && on === next
      },
    }
  }
  const doc = document as Document & { webkitFullscreenEnabled?: boolean }
  return {
    get available() {
      return !!(doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled)
    },
    get on() {
      return !!document.fullscreenElement
    },
    async set(next: boolean) {
      try {
        if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
        else if (!next && document.fullscreenElement) await document.exitFullscreen()
        return !!document.fullscreenElement === next
      } catch {
        return false
      }
    },
  }
}

// --- the game's settings ------------------------------------------------------------------

interface ControlsLayer {
  baseControlsDoc?: ControlsDoc
  controlsDoc?: ControlsDoc
  setControlsLayer?(layer: ((doc: ControlsDoc) => ControlsDoc) | null): void
  hint(name: string, device?: 'keyboard' | 'gamepad'): string
  gamepadLayout?: string | null
}

interface SettingsState {
  store: SettingsStore
  fullscreen: FullscreenControl
  shown: string[] | null
  api: GameSettings | null
}

const states = new WeakMap<object, SettingsState>()

function stateOf(game: Game): SettingsState {
  let s = states.get(game)
  if (!s) states.set(game, (s = { store: new SettingsStore(memoryBackend()), fullscreen: NO_FULLSCREEN, shown: null, api: null }))
  return s
}

/** The game's settings store. */
export function settingsOf(game: Game): SettingsStore {
  return stateOf(game).store
}

const inputOf = (game: Game) => game.input as unknown as ControlsLayer
const baseDoc = (game: Game): ControlsDoc => inputOf(game).baseControlsDoc ?? inputOf(game).controlsDoc ?? DEFAULT_CONTROLS

/** Puts the player's keys into effect (again, after they changed). */
function applyBindings(game: Game): void {
  const store = stateOf(game).store
  inputOf(game).setControlsLayer?.((doc) => withPlayerBindings(doc, store.record.bindings))
}

/**
 * Gives the game its settings (the runtime does this as it starts): the volumes and keys the player
 * chose take effect at once, and the game's controls (from the file or the editor) get the keys on top.
 */
export function attachSettings(game: Game, store: SettingsStore, options: { fullscreen?: FullscreenControl } = {}): void {
  const s = stateOf(game)
  s.store = store
  s.fullscreen = options.fullscreen ?? NO_FULLSCREEN
  for (const group of VOLUME_GROUPS) {
    const v = store.record.volumes[group]
    if (v !== undefined) game.sound.setVolume(group, v)
  }
  applyBindings(game)
}

/** Which actions a Settings screen offers to change, in the controls' order (see `GameSettings.controls`). */
export function shownActions(game: Game): string[] {
  const doc = baseDoc(game)
  const s = stateOf(game)
  const changeable = new Set(slotsOf(doc).map((slot) => slot.action).filter((id) => !FIXED_ACTIONS.has(id)))
  if (s.shown) return s.shown.filter((id) => changeable.has(id))
  // What the player's character can do, and every action the game's code has read since it started.
  const wanted = new Set<string>()
  const can = playerAbilities(game)
  if (can.character) wanted.add('move')
  for (const id of [can.jump ? 'jump' : '', can.attack?.action, can.shoot, can.dodge?.action, can.sprint, can.use]) if (id) wanted.add(id)
  const read = (game.input as { actionsRead?: ReadonlySet<string> }).actionsRead
  if (read) for (const id of read) wanted.add(id)
  const list = doc.actions.map((a) => a.id).filter((id) => changeable.has(id) && wanted.has(id))
  return list.length ? list : doc.actions.map((a) => a.id).filter((id) => changeable.has(id))
}

const clampVolume = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))

/** `game.settings`. */
export function settingsApi(game: Game): GameSettings {
  const s = stateOf(game)
  if (s.api) return s.api
  const store = () => stateOf(game).store
  const names = (code: string) => game.input.hint(code)
  // The rows' key columns are narrow: "Click", "Shift", "LS" rather than "Left mouse button"...
  const short = (code: string) => shortName(names(code)).replace(/^(Left|Right) stick click$/, (_all, side: string) => (side === 'Left' ? 'LS' : 'RS'))
  const keysText = (doc: ControlsDoc, slot: Slot): string => (slotCodes(doc, slot) ?? []).map(short).join(' / ')
  const api: GameSettings = {
    volume(group) {
      if (!VOLUME_GROUPS.includes(group)) return 1
      return store().record.volumes[group] ?? game.sound.volumes[group] ?? 1
    },
    setVolume(group, volume) {
      if (!VOLUME_GROUPS.includes(group)) throw new TypeError(`game.settings.setVolume(group, volume): the group is ${VOLUME_GROUPS.join(', ')}.`)
      const v = clampVolume(Number(volume))
      store().record.volumes[group] = v
      game.sound.setVolume(group, v)
      store().write()
    },
    get fullscreenAvailable() {
      return stateOf(game).fullscreen.available
    },
    get fullscreen() {
      return stateOf(game).fullscreen.on
    },
    setFullscreen(on) {
      const f = stateOf(game).fullscreen
      return f.available ? f.set(!!on) : Promise.resolve(false)
    },
    controls() {
      const doc = baseDoc(game)
      const now = withPlayerBindings(doc, store().record.bindings)
      const out: SettingsControl[] = []
      for (const id of shownActions(game)) {
        const action = now.actions.find((a) => a.id === id)!
        const label = action.label || id
        if (action.kind === 'button') {
          out.push({
            action: id,
            label,
            keyboard: keysText(now, { id: `${id}:keyboard`, action: id, device: 'keyboard' }) || '—',
            gamepad: keysText(now, { id: `${id}:gamepad`, action: id, device: 'gamepad' }) || '—',
            gamepadFixed: false,
          })
        } else {
          for (const way of WAYS) {
            const pad = game.input.hint(id, 'gamepad')
            out.push({ action: id, way, label: `${label} ${way}`, keyboard: keysText(now, { id: `${id}:${way}`, action: id, device: 'keyboard', way }), gamepad: pad, gamepadFixed: true })
          }
        }
      }
      return out
    },
    rebind(action, code, way) {
      const result = rebind(baseDoc(game), store().record.bindings, action, code, way, names)
      if (result.ok && result.bindings !== store().record.bindings) {
        store().record.bindings = result.bindings
        applyBindings(game)
        store().write()
      }
      return { ok: result.ok, message: result.message, ...(result.swapped ? { swapped: result.swapped } : {}) }
    },
    resetControls() {
      store().record.bindings = {}
      applyBindings(game)
      store().write()
    },
    showControls(actions) {
      stateOf(game).shown = Array.isArray(actions) ? actions.filter((a) => typeof a === 'string') : null
    },
    get<T = unknown>(key: string, fallback?: T): T {
      const v = store().record.values[key]
      return (v === undefined ? fallback : v) as T
    },
    set(key, value) {
      if (value === undefined) delete store().record.values[key]
      else store().record.values[key] = value
      store().write()
    },
    reset() {
      const r = store().record
      for (const group of VOLUME_GROUPS) if (r.volumes[group] !== undefined) game.sound.setVolume(group, 1)
      store().record = emptySettings()
      applyBindings(game)
      store().write()
    },
  }
  s.api = api
  return api
}

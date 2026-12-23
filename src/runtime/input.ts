/**
 * Input: keyboard, mouse, wheel, pointer lock, gamepads, and synthetic input
 * from the editor (agents play-testing), all merged into one state so game
 * code cannot tell them apart. Game code reads the project's named actions
 * (`controls.json`, see `@shared/controls` and `./bindings`); raw codes still
 * work for the rare case that needs them.
 *
 * `pressed` / `released` are edges. Frame code (update) sees the edges since
 * the previous frame; fixed-step code (fixedUpdate) sees the edges since the
 * previous fixed step, so a jump press is never missed or doubled when a
 * frame runs zero or several fixed steps. Edges of actions are latched the
 * moment one of their bindings changes, exactly like the edges of codes, so
 * a tap that starts and ends between two frames is still seen once.
 * Pixel-valued directions (with a `mouse` binding) and the wheel accumulate
 * until a fixed step consumes them.
 */
import { Vector2 } from 'three'
import {
  DEFAULT_CONTROLS,
  GAMEPAD_BUTTONS,
  gamepadLayoutFromId,
  validateControls,
  type Action,
  type ControlSettings,
  type ControlsDoc,
  type GamepadLayout,
} from '@shared/controls'
import type { KeyPlatform } from '@shared/key-names'
import { inputDisplayName } from '@shared/key-names'
import type { SyntheticInput } from '@shared/play'
import type { Input, InputDevice } from './api'
import {
  actionHint,
  amountBase,
  applyDeadzone,
  compileControls,
  directionBase,
  KIND_READERS,
  syntheticAsBoolean,
  WHEEL_NOTCH,
  type CompiledControls,
  type HintDevice,
  type InputSource,
  type SyntheticActionValue,
} from './bindings'

export { applyDeadzone } from './bindings'
export { GAMEPAD_BUTTONS } from '@shared/controls'

/** Analog triggers count as pressed from this value, and as released again below `TRIGGER_RELEASE`. */
export const TRIGGER_PRESS = 0.5
export const TRIGGER_RELEASE = 0.4
/** A stick pushed this far (after the dead zone) means the player picked up that controller. */
const STICK_ACTIVITY = 0.5
/** Mouse movement (pixels per event, pointer locked) that means the player is back on the mouse. */
const MOUSE_ACTIVITY = 6
/**
 * Pointer-lock jolts: Chromium's first moves after the pointer locks (and, on some systems, a
 * stray one later) carry the cursor's jump to the lock point, hundreds of pixels at once, which
 * would swing a camera to its limit. Moves this soon after locking, or this large in one event
 * (far beyond a fast flick, which arrives spread over many events), are dropped.
 */
const LOCK_SETTLE_MS = 80
const MOUSE_SPIKE = 300
const TRIGGER_INDICES = new Set([6, 7])

/** What the runtime reads from a browser `Gamepad`; tests pass plain objects. */
export interface GamepadLike {
  readonly id: string
  readonly index: number
  readonly connected: boolean
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[]
  readonly axes: readonly number[]
  readonly vibrationActuator?: {
    playEffect?(type: 'dual-rumble', params: { duration: number; startDelay?: number; strongMagnitude: number; weakMagnitude: number }): unknown
  } | null
}

interface PadTrack {
  id: string
  buttons: boolean[]
  sticks: boolean
}

const isActionName = (name: string) => /^[a-z]/.test(name)

/** Names people write for a key or button, as its code. */
const CODE_NAMES: Record<string, string> = {
  MouseLeft: 'Mouse0', LeftMouse: 'Mouse0', MouseMiddle: 'Mouse1', MiddleMouse: 'Mouse1', MouseRight: 'Mouse2', RightMouse: 'Mouse2',
  Shift: 'ShiftLeft', Control: 'ControlLeft', Ctrl: 'ControlLeft', Alt: 'AltLeft', Meta: 'MetaLeft', Esc: 'Escape', Return: 'Enter', Spacebar: 'Space', ' ': 'Space',
}
const CODE = /^(?:Key[A-Z]|Digit\d|F\d{1,2}|Arrow(?:Up|Down|Left|Right)|Mouse[0-4]|(?:Gamepad|Numpad|Bracket|Browser|Audio|Media|Intl|Launch|Lang)\w+|(?:Shift|Control|Alt|Meta)(?:Left|Right)|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|CapsLock|NumLock|ScrollLock|PrintScreen|Pause|ContextMenu|Minus|Equal|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|Fn|Power|Sleep|WakeUp|Convert|NonConvert|KanaMode)$/

/** The code for `name`: a code itself, "MouseLeft", "Shift", or a letter or digit as typed ("e", "1"). Null: none. */
export function rawCode(name: string): string | null {
  let code = codes.get(name)
  if (code === undefined && codes.size < 500) codes.set(name, (code = findCode(name)))
  return code ?? null
}

const codes = new Map<string, string | null>()
function findCode(name: string): string | null {
  if (CODE.test(name)) return name
  if (Object.hasOwn(CODE_NAMES, name)) return CODE_NAMES[name]!
  if (/^[a-z]$/i.test(name)) return `Key${name.toUpperCase()}`
  if (/^\d$/.test(name)) return `Digit${name}`
  return null
}

/** Platform-independent input state. The DOM binding feeds it; tests drive it directly. */
export class InputState implements Input, InputSource {
  /** Codes held by real devices. */
  private readonly real = new Set<string>()
  /** Codes held through synthetic input. */
  private readonly synthetic = new Set<string>()
  /** Codes held by the active gamepad. */
  private readonly pad = new Set<string>()
  /** Analog values of the active gamepad's buttons, by code. */
  private readonly padValues = new Map<string, number>()
  /** Button actions currently held. */
  private readonly actionsHeld = new Set<string>()
  /** Values set by synthetic `action` input, by action id. */
  private readonly syntheticActions = new Map<string, SyntheticActionValue>()
  /** Edges of codes and of button actions (one namespace: action ids start lowercase, codes uppercase). */
  private readonly frameDown = new Set<string>()
  private readonly frameUp = new Set<string>()
  private readonly fixedDown = new Set<string>()
  private readonly fixedUp = new Set<string>()
  /** True while fixed-step code runs: edges then come from the fixed sets. */
  inFixedStep = false

  private controls: CompiledControls = compileControls(DEFAULT_CONTROLS)
  private settings: ControlSettings = DEFAULT_CONTROLS.settings
  /** Direction values: frame values, and for pixel directions separate fixed-step values. */
  private readonly frameDirections = new Map<string, Vector2>()
  private readonly fixedDirections = new Map<string, Vector2>()
  /** Stick pixels of pixel directions not yet seen by a fixed step. */
  private readonly pendingDirections = new Map<string, Vector2>()
  private readonly amounts = new Map<string, number>()
  private readonly zero = new Vector2()
  private readonly scratch = new Vector2()

  /** Raw mouse movement (pixels, y down) of this frame / of the fixed step. */
  private readonly frameMouse = new Vector2()
  private readonly fixedMouse = new Vector2()
  private readonly fixedMousePending = new Vector2()
  private frameWheel = 0
  private fixedWheel = 0
  private fixedWheelPending = 0
  readonly pointer = new Vector2()
  readonly pointerNdc = new Vector2()
  pointerLocked = false
  /** When the pointer last locked (performance.now() ms), for the jolt filter. */
  lockedAt = Number.NEGATIVE_INFINITY

  /** Accumulated since the last frame. */
  private readonly mouseAccum = new Vector2()
  private wheelAccum = 0
  /** Raw stick axes of the active gamepad (browser convention: y down). */
  private readonly rawLeft = new Vector2()
  private readonly rawRight = new Vector2()
  private readonly stickLeft = new Vector2()
  private readonly stickRight = new Vector2()

  private readonly pads = new Map<number, PadTrack>()
  private activePad: GamepadLike | null = null
  private activeIndex: number | null = null
  device: InputDevice = 'keyboard'
  gamepadLayout: GamepadLayout | null = null
  /** Key names follow the platform ("Option" on a Mac). */
  platform: KeyPlatform = 'other'

  /** Set by the DOM binding. */
  requestLock: () => void = () => {}
  requestUnlock: () => void = () => {}
  /**
   * The game's own code asked about the pause action or the keys of a pause
   * (Escape, a controller's Start): it pauses its own way, so the engine's pause
   * menu (GameRules, "Automatic") stays out of its way. Reads made through
   * `menu()` (the engine's menus) don't count.
   */
  readsPauseKeys = false
  private menuReads = 0
  /** Where misuse of the input API is reported (once per distinct message). */
  warn: (message: string) => void = (message) => console.warn(message)
  private readonly warned = new Set<string>()

  // --- controls ------------------------------------------------------------------

  /** The controls in effect. */
  get controlsDoc(): ControlsDoc {
    return this.controls.doc
  }

  /**
   * Replaces the controls. Button actions whose bindings are no longer held
   * are released (with a `released` edge), so nothing stays stuck; actions
   * that are held under the new bindings are pressed.
   */
  setControls(doc: ControlsDoc): void {
    this.baseDoc = doc
    this.useControls(this.layer ? this.layer(doc) : doc)
  }

  /** The controls as the game has them (controls.json or the editor), before the player's own keys (`controlsDoc` has them). */
  get baseControlsDoc(): ControlsDoc {
    return this.baseDoc
  }

  /** The player's keys (runtime/settings.ts), put on top of whatever controls the game has, now and after every change. */
  setControlsLayer(layer: ((doc: ControlsDoc) => ControlsDoc) | null): void {
    this.layer = layer
    this.useControls(layer ? layer(this.baseDoc) : this.baseDoc)
  }

  private baseDoc: ControlsDoc = DEFAULT_CONTROLS
  private layer: ((doc: ControlsDoc) => ControlsDoc) | null = null

  /**
   * Actions the game's code (and its behaviors) have read since it started (not the engine's menus,
   * nor hints): a Settings screen offers these to change.
   */
  readonly actionsRead = new Set<string>()

  /** Key, mouse and controller codes pressed this frame (or fixed step): a Settings screen's "press a key". */
  pressedCodes(): string[] {
    return [...(this.inFixedStep ? this.fixedDown : this.frameDown)].filter((name) => !isActionName(name))
  }

  private useControls(doc: ControlsDoc): void {
    this.controls = compileControls(doc)
    this.settings = doc.settings
    // Vectors stay the same objects (code may hold on to `input.move`); values restart at zero.
    for (const map of [this.frameDirections, this.fixedDirections, this.pendingDirections]) for (const v of map.values()) v.set(0, 0)
    this.amounts.clear()
    for (const id of [...this.actionsHeld]) this.refreshButton(id)
    for (const action of doc.actions) if (action.kind === 'button') this.refreshButton(action.id)
    this.applyDeadzones()
    this.warned.clear()
  }

  /** Validates and applies controls from an untrusted source. Returns an error message, or null. */
  setControlsFrom(value: unknown): string | null {
    const result = validateControls(value)
    if (!result.ok) return result.error
    this.setControls(result.doc)
    return null
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    if (this.warned.size < 200) this.warned.add(message)
    this.warn(message)
  }

  private actionList(): string {
    const ids = this.controls.doc.actions.map((a) => a.id)
    return ids.length ? ids.join(', ') : '(none)'
  }

  /** The action `name` of `kind`, or undefined after warning once about what is wrong. */
  private lookup(name: unknown, kind: Action['kind'] | null, caller: string): Action | undefined {
    if (typeof name !== 'string' || !name) {
      this.warnOnce(`input.${caller}() needs the name of an input action, such as "jump" (got ${JSON.stringify(name) ?? String(name)}).`)
      return undefined
    }
    const action = this.controls.byId.get(name)
    if (!action) {
      this.warnOnce(
        `input.${caller}("${name}"): there is no input action named "${name}". The project's actions are: ${this.actionList()}. ` +
          `Add it in controls.json (or on the Controls screen), or fix the name. Raw key codes start with a capital letter, like "Space" or "KeyE".`,
      )
      return undefined
    }
    if (kind && action.kind !== kind) {
      this.warnOnce(`input.${caller}("${name}"): "${name}" is a ${action.kind} action; read it with ${KIND_READERS[action.kind]}("${name}").`)
      return undefined
    }
    return action
  }

  // --- queries -------------------------------------------------------------------

  private codeHeld(code: string): boolean {
    return this.real.has(code) || this.synthetic.has(code) || this.pad.has(code)
  }

  /** InputSource: 1 when held, else a controller button's analog value. */
  codeValue(code: string): number {
    if (this.real.has(code) || this.synthetic.has(code)) return 1
    return this.padValues.get(code) ?? 0
  }

  /** InputSource: dead-zoned stick, y up. */
  stick(which: 'left' | 'right'): Vector2 {
    return which === 'left' ? this.stickLeft : this.stickRight
  }

  /** Resolves a button query: an action id or a raw code. Null when invalid (already warned). */
  private buttonName(name: string, caller: string): string | null {
    if (typeof name === 'string' && name && !this.controls.byId.has(name)) {
      const code = rawCode(name)
      if (code) return code
      if (!isActionName(name)) {
        this.warnOnce(`input.${caller}("${name}"): no key or button is called that. Keys are "KeyE", "Digit1", "Space", "ArrowUp"; the mouse "Mouse0" (left), "Mouse1" (middle), "Mouse2" (right).`)
        return null
      }
    }
    return this.lookup(name, 'button', caller) ? name : null
  }

  /** Runs `read` as the engine's menus reading keys (it doesn't count as the game reading the pause keys). */
  menu<T>(read: () => T): T {
    this.menuReads++
    try {
      return read()
    } finally {
      this.menuReads--
    }
  }

  private notePause(name: string): void {
    if (this.menuReads === 0 && typeof name === 'string' && PAUSE_KEYS.has(name.length > 1 ? rawCode(name) ?? name : name)) this.readsPauseKeys = true
    this.noteRead(name)
  }

  private noteRead(name: string): void {
    if (this.menuReads === 0 && typeof name === 'string' && isActionName(name) && this.actionsRead.size < 200 && this.controls.byId.has(name)) this.actionsRead.add(name)
  }

  down(name: string): boolean {
    this.notePause(name)
    const key = this.buttonName(name, 'down')
    if (key === null) return false
    return isActionName(key) ? this.actionsHeld.has(key) : this.codeHeld(key)
  }

  pressed(name: string): boolean {
    this.notePause(name)
    const key = this.buttonName(name, 'pressed')
    return key !== null && (this.inFixedStep ? this.fixedDown : this.frameDown).has(key)
  }

  released(name: string): boolean {
    this.notePause(name)
    const key = this.buttonName(name, 'released')
    return key !== null && (this.inFixedStep ? this.fixedUp : this.frameUp).has(key)
  }

  direction(name: string): Vector2 {
    this.noteRead(name)
    if (typeof name === 'string' && name && !isActionName(name)) {
      this.warnOnce(`input.direction("${name}"): "${name}" is a key code; input.direction() reads a direction action such as "move". Use input.down("${name}") for a single key.`)
      return this.zero.set(0, 0)
    }
    if (!this.lookup(name, 'direction', 'direction')) return this.zero.set(0, 0)
    const map = this.inFixedStep && this.controls.pointerDirections.has(name) ? this.fixedDirections : this.frameDirections
    return map.get(name) ?? this.zero.set(0, 0)
  }

  amount(name: string): number {
    this.noteRead(name)
    if (typeof name === 'string' && name && !isActionName(name)) return this.codeValue(name)
    if (!this.lookup(name, 'amount', 'amount')) return 0
    const base = this.amounts.get(name) ?? 0
    if (!this.controls.wheelAmounts.has(name)) return base
    // Wheel notches since the last frame (step), scrolling up is positive.
    return base - (this.inFixedStep ? this.fixedWheel : this.frameWheel) / WHEEL_NOTCH
  }

  hint(name: string, device?: InputDevice): string {
    const layout = this.gamepadLayout ?? 'xbox'
    if (typeof name === 'string' && name && !isActionName(name)) return inputDisplayName(name, { layout, platform: this.platform })
    const action = this.lookup(name, null, 'hint')
    if (!action) return typeof name === 'string' ? name : ''
    const target: HintDevice = device === 'gamepad' || device === 'keyboard' ? device : this.device
    return actionHint(action, target, { layout, platform: this.platform })
  }

  keysOf(name: string): { up: string[]; down: string[]; left: string[]; right: string[] } {
    const out = { up: [] as string[], down: [] as string[], left: [] as string[], right: [] as string[] }
    const action = this.controls.doc.actions.find((a) => a.id === name)
    if (action?.kind !== 'direction') return out
    for (const b of action.bindings) {
      if (b.type !== 'keys') continue
      for (const way of ['up', 'down', 'left', 'right'] as const) if (!out[way].includes(b[way])) out[way].push(b[way])
    }
    return out
  }

  get move(): Vector2 {
    return this.direction('move')
  }

  get look(): Vector2 {
    return this.direction('look')
  }

  get wheel(): number {
    return this.inFixedStep ? this.fixedWheel : this.frameWheel
  }

  get gamepad(): Gamepad | null {
    return this.activePad as Gamepad | null
  }

  lockPointer(): void {
    if (this.freed) this.freed.lock = true
    else this.requestLock()
  }

  /** Set while a title, win or game-over card needs the mouse; `lock`: catch it again when the card goes. */
  private freed: { lock: boolean } | null = null

  /** Keeps the mouse free for a card's buttons: the game behind it still runs its code, and must not catch the mouse. */
  freePointer(on: boolean): void {
    if (on === !!this.freed) return
    if (on) {
      this.freed = { lock: this.pointerLocked }
      if (this.pointerLocked) this.unlockPointer()
      return
    }
    const { lock } = this.freed!
    this.freed = null
    if (lock) this.requestLock()
  }

  unlockPointer(): void {
    this.unlockAsked = performance.now()
    this.requestUnlock()
  }

  /** When code last let the pointer go (performance.now() ms): a lock lost otherwise was the player's Esc. */
  unlockAsked = Number.NEGATIVE_INFINITY

  vibrate(strength = 0.5, seconds = 0.2): void {
    const pad = this.activePad
    if (!this.settings.vibration || !pad || this.device !== 'gamepad') return
    const magnitude = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0.5
    const duration = Math.round((Number.isFinite(seconds) ? Math.min(5, Math.max(0, seconds)) : 0.2) * 1000)
    if (magnitude === 0 || duration === 0) return
    try {
      const result = pad.vibrationActuator?.playEffect?.('dual-rumble', { startDelay: 0, duration, strongMagnitude: magnitude, weakMagnitude: magnitude })
      if (result && typeof (result as Promise<unknown>).catch === 'function') (result as Promise<unknown>).catch(() => {})
    } catch {
      // Rumble is a nicety: unsupported controllers and browsers simply do not shake.
    }
  }

  // --- feeding ---------------------------------------------------------------------

  private latch(name: string, down: boolean): void {
    if (down) {
      this.frameDown.add(name)
      this.fixedDown.add(name)
    } else {
      this.frameUp.add(name)
      this.fixedUp.add(name)
    }
  }

  /** `edge` false: held or let go without a pressed/released edge (a held key coming back after a focus loss). */
  private setHeld(set: Set<string>, code: string, down: boolean, edge = true): void {
    const before = this.codeHeld(code)
    if (down) set.add(code)
    else set.delete(code)
    const after = this.codeHeld(code)
    if (before === after) return
    if (edge) this.latch(code, after)
    const ids = this.controls.buttonsByCode.get(code)
    if (ids) for (const id of ids) this.refreshButton(id, edge)
  }

  /** Recomputes whether a button action is held and latches the edge when that changed. */
  private refreshButton(id: string, edge = true): void {
    const action = this.controls.byId.get(id)
    const held =
      action?.kind === 'button' && (action.bindings.some((code) => this.codeHeld(code)) || syntheticAsBoolean(this.syntheticActions.get(id)))
    if (held === this.actionsHeld.has(id)) return
    if (held) this.actionsHeld.add(id)
    else this.actionsHeld.delete(id)
    if (edge) this.latch(id, held)
  }

  /** A real key or mouse button changed. */
  setReal(code: string, down: boolean): void {
    if (down) this.device = 'keyboard'
    this.setHeld(this.real, code, down)
  }

  /**
   * A key's auto-repeat arrived, so it is physically down. When the page lost
   * focus while it was held (another window opened, an alt-tab), `releaseReal`
   * let it go; this holds it again, without a "pressed" edge: holding right
   * moves again, a held jump doesn't jump. Nothing changes for a key already held.
   */
  resumeReal(code: string): void {
    if (this.real.has(code)) return
    this.device = 'keyboard'
    this.setHeld(this.real, code, true, false)
  }

  /** Mouse movement in CSS pixels. Counts as look only while the pointer is locked. */
  mouseMove(dx: number, dy: number): void {
    if (!this.pointerLocked) return
    if (Math.abs(dx) > MOUSE_SPIKE || Math.abs(dy) > MOUSE_SPIKE || performance.now() - this.lockedAt < LOCK_SETTLE_MS) return
    this.mouseAccum.x += dx
    this.mouseAccum.y += dy
    if (Math.abs(dx) + Math.abs(dy) >= MOUSE_ACTIVITY) this.device = 'keyboard'
  }

  pointerAt(x: number, y: number, width: number, height: number): void {
    this.pointer.set(x, y)
    this.pointerNdc.set((x / Math.max(1, width)) * 2 - 1, 1 - (y / Math.max(1, height)) * 2)
  }

  addWheel(delta: number): void {
    if (!Number.isFinite(delta)) return
    this.wheelAccum += delta
    if (delta !== 0) this.device = 'keyboard'
  }

  /** Editor-injected input. Look moves count as look whether or not the pointer is locked. */
  applySynthetic(events: readonly SyntheticInput[]): void {
    for (const event of events) {
      if (!event || typeof event !== 'object') continue
      if (event.kind === 'key') {
        if (typeof event.code === 'string' && event.code) this.setHeld(this.synthetic, event.code, event.down === true)
      } else if (event.kind === 'look') {
        if (Number.isFinite(event.dx)) this.mouseAccum.x += event.dx
        if (Number.isFinite(event.dy)) this.mouseAccum.y += event.dy
      } else if (event.kind === 'action') {
        this.setSyntheticAction(event.id, event.value)
      } else if (event.kind === 'release-all') {
        for (const code of [...this.synthetic]) this.setHeld(this.synthetic, code, false)
        const ids = [...this.syntheticActions.keys()]
        this.syntheticActions.clear()
        for (const id of ids) this.refreshButton(id)
      }
    }
  }

  private setSyntheticAction(id: unknown, value: unknown): void {
    if (typeof id !== 'string' || !isActionName(id)) {
      this.warnOnce(`Synthetic input names an action by its id, such as "jump" (got ${JSON.stringify(id) ?? String(id)}).`)
      return
    }
    let normalized: SyntheticActionValue | null = null
    if (typeof value === 'boolean') normalized = value
    else if (typeof value === 'number' && Number.isFinite(value)) normalized = value
    else if (Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      normalized = [value[0] as number, value[1] as number]
    }
    if (normalized === null) {
      this.warnOnce(`Synthetic input for action "${id}" needs true/false (button), a number (amount) or [x, y] (direction).`)
      return
    }
    if (!this.controls.byId.has(id)) {
      this.warnOnce(`Synthetic input: there is no input action named "${id}". The project's actions are: ${this.actionList()}.`)
    }
    if (syntheticAsBoolean(normalized)) this.syntheticActions.set(id, normalized)
    else this.syntheticActions.delete(id)
    this.refreshButton(id)
  }

  /** The page lost focus: real keys and buttons can no longer be tracked, so release them (a key still held comes back with its next auto-repeat, see `resumeReal`). */
  releaseReal(): void {
    for (const code of [...this.real]) this.setHeld(this.real, code, false)
  }

  /** Feeds one gamepad (or none). Kept for callers that only have one. */
  updateGamepad(gamepad: GamepadLike | null): void {
    this.updateGamepads(gamepad ? [gamepad] : [])
  }

  /**
   * Feeds the connected gamepads, once per frame (`navigator.getGamepads()`).
   * The most recently used one drives the game; connecting, disconnecting and
   * switching controllers while playing all work.
   */
  updateGamepads(list: ArrayLike<GamepadLike | null | undefined> | null | undefined): void {
    const connected: GamepadLike[] = []
    for (let i = 0; i < (list?.length ?? 0); i++) {
      const pad = list![i]
      if (pad && pad.connected !== false) connected.push(pad)
    }
    const seen = new Set<number>()
    for (const pad of connected) {
      seen.add(pad.index)
      let track = this.pads.get(pad.index)
      if (!track || track.id !== pad.id) {
        // A new controller (or another one in the same slot).
        track = { id: pad.id, buttons: [], sticks: false }
        this.pads.set(pad.index, track)
      }
      let used = false
      for (let i = 0; i < pad.buttons.length; i++) {
        const button = pad.buttons[i]
        const down = !!button && (button.pressed || button.value > TRIGGER_PRESS)
        if (down && !track.buttons[i]) used = true
        track.buttons[i] = down
      }
      const sticks = this.stickPushed(pad)
      if (sticks && !track.sticks) used = true
      track.sticks = sticks
      if (used) {
        this.activeIndex = pad.index
        this.device = 'gamepad'
      }
    }
    for (const index of [...this.pads.keys()]) if (!seen.has(index)) this.pads.delete(index)
    if (this.activeIndex === null || !seen.has(this.activeIndex)) {
      // The controller in use went away: fall back to another one, or to the keyboard.
      this.activeIndex = connected[0]?.index ?? null
      if (this.activeIndex === null && this.device === 'gamepad') this.device = 'keyboard'
    }
    const active = connected.find((pad) => pad.index === this.activeIndex) ?? null
    this.activePad = active
    this.gamepadLayout = active ? gamepadLayoutFromId(typeof active.id === 'string' ? active.id : '') : null
    this.feedPad(active)
  }

  private stickPushed(pad: GamepadLike): boolean {
    const v = this.scratch
    const dz = this.settings.stickDeadzone
    const left = applyDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, v, dz).length()
    const right = applyDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0, v, dz).length()
    return left > STICK_ACTIVITY || right > STICK_ACTIVITY
  }

  private feedPad(pad: GamepadLike | null): void {
    for (let i = 0; i < GAMEPAD_BUTTONS.length; i++) {
      const code = GAMEPAD_BUTTONS[i]!
      const button = pad?.buttons[i]
      const value = button ? Math.min(1, Math.max(0, Number.isFinite(button.value) ? button.value : 0)) : 0
      let held: boolean
      if (!button) held = false
      else if (TRIGGER_INDICES.has(i)) held = this.pad.has(code) ? value > TRIGGER_RELEASE : value >= TRIGGER_PRESS
      else held = button.pressed || value > 0.5
      // Digital buttons read 1 while held; triggers keep their partial value.
      this.padValues.set(code, held && !TRIGGER_INDICES.has(i) ? 1 : value)
      if (held !== this.pad.has(code)) this.setHeld(this.pad, code, held)
    }
    const axes = pad?.axes
    const axis = (i: number) => {
      const n = axes?.[i] ?? 0
      return Number.isFinite(n) ? n : 0
    }
    this.rawLeft.set(axis(0), axis(1))
    this.rawRight.set(axis(2), axis(3))
    this.applyDeadzones()
  }

  private applyDeadzones(): void {
    const dz = this.settings.stickDeadzone
    applyDeadzone(this.rawLeft.x, -this.rawLeft.y, this.stickLeft, dz)
    applyDeadzone(this.rawRight.x, -this.rawRight.y, this.stickRight, dz)
  }

  // --- frame boundaries ------------------------------------------------------------

  private vector(map: Map<string, Vector2>, id: string): Vector2 {
    let v = map.get(id)
    if (!v) {
      v = new Vector2()
      map.set(id, v)
    }
    return v
  }

  /** Adds mouse pixels with the sensitivity applied (pixel directions are screen space: y down). */
  private addMouse(out: Vector2, mouse: Vector2): Vector2 {
    const s = this.settings.mouseSensitivity
    out.x += mouse.x * s
    out.y += mouse.y * s
    return out
  }

  /** Computes the per-frame values. Call at the start of a frame, before any game code. */
  beginFrame(realDelta: number): void {
    this.frameMouse.copy(this.mouseAccum)
    this.mouseAccum.set(0, 0)
    this.frameWheel = this.wheelAccum
    this.wheelAccum = 0
    // Fixed steps see everything since the previous fixed step, however many frames that was.
    this.fixedMousePending.add(this.frameMouse)
    this.fixedWheelPending += this.frameWheel

    const dt = Number.isFinite(realDelta) && realDelta > 0 ? realDelta : 0
    for (const action of this.controls.doc.actions) {
      if (action.kind === 'direction') {
        const out = this.vector(this.frameDirections, action.id)
        directionBase(action.bindings, this, this.syntheticActions.get(action.id), out)
        if (!this.controls.pointerDirections.has(action.id)) continue
        // Next to the mouse, sticks and keys count as `stickLookSpeed` pixels per second, in screen
        // space like the mouse (y down): pushing up looks up.
        out.y = -out.y
        out.multiplyScalar(this.settings.stickLookSpeed * dt)
        this.vector(this.pendingDirections, action.id).add(out)
        this.addMouse(out, this.frameMouse)
        if (this.settings.invertLookY) out.y = -out.y
      } else if (action.kind === 'amount') {
        this.amounts.set(action.id, amountBase(action.bindings, this, this.syntheticActions.get(action.id)))
      }
    }
  }

  /**
   * Forgets every press, release and mouse or wheel movement not yet seen by
   * the game (after a frame while it was paused): the key that closes a pause
   * menu doesn't also jump, and the camera doesn't jump either.
   */
  forgetEdges(): void {
    this.frameDown.clear()
    this.frameUp.clear()
    this.fixedDown.clear()
    this.fixedUp.clear()
    this.fixedMousePending.set(0, 0)
    this.fixedWheelPending = 0
    for (const v of this.pendingDirections.values()) v.set(0, 0)
  }

  /** Clears frame edges. Call at the end of a frame. */
  endFrame(): void {
    this.frameDown.clear()
    this.frameUp.clear()
  }

  beginFixedStep(): void {
    this.inFixedStep = true
    this.fixedMouse.copy(this.fixedMousePending)
    this.fixedMousePending.set(0, 0)
    this.fixedWheel = this.fixedWheelPending
    this.fixedWheelPending = 0
    for (const id of this.controls.pointerDirections) {
      const out = this.vector(this.fixedDirections, id)
      const pending = this.vector(this.pendingDirections, id)
      out.copy(pending)
      pending.set(0, 0)
      this.addMouse(out, this.fixedMouse)
      if (this.settings.invertLookY) out.y = -out.y
    }
  }

  /** Clears fixed-step edges. Call after each fixed step. */
  endFixedStep(): void {
    this.inFixedStep = false
    this.fixedDown.clear()
    this.fixedUp.clear()
  }
}

/** The pause action and the keys games pause with: code reading them pauses its own way. */
const PAUSE_KEYS = new Set(['pause', 'Escape', 'GamepadStart'])

/** Maps a mouse button index to its code ("Mouse0".."Mouse4"). */
export function mouseCode(button: number): string {
  return `Mouse${button}`
}

/** Keys whose browser default (scrolling, focus moves) would get in the way of a game. */
const PREVENT_DEFAULT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Backspace'])

/** Connects an InputState to the page. Returns a function that disconnects it. */
export function bindDomInput(
  state: InputState,
  target: HTMLElement,
  onPointerLockChange: (locked: boolean) => void,
): () => void {
  const win = window
  const doc = document
  state.platform = /Macintosh|Mac OS X/.test(navigator.userAgent) ? 'mac' : 'other'
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code && PREVENT_DEFAULT.has(e.code) && !isEditable(e.target)) e.preventDefault()
    if (isEditable(e.target)) return
    // Repeats of a held key change nothing, unless a focus loss let it go: then it is held again.
    if (e.repeat) state.resumeReal(e.code || e.key)
    else state.setReal(e.code || e.key, true)
  }
  const onKeyUp = (e: KeyboardEvent) => state.setReal(e.code || e.key, false)
  const onMouseDown = (e: MouseEvent) => {
    state.setReal(mouseCode(e.button), true)
    if (e.target === target && doc.activeElement !== target) target.focus({ preventScroll: true })
  }
  const onMouseUp = (e: MouseEvent) => state.setReal(mouseCode(e.button), false)
  const onMouseMove = (e: MouseEvent) => {
    state.mouseMove(e.movementX || 0, e.movementY || 0)
    const rect = target.getBoundingClientRect()
    state.pointerAt(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height)
  }
  const onWheel = (e: WheelEvent) => {
    // Lines and pages are converted to roughly pixel units.
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    state.addWheel(e.deltaY * scale)
    if (e.target === target) e.preventDefault()
  }
  const onBlur = () => state.releaseReal()
  const onContextMenu = (e: Event) => {
    if (e.target === target) e.preventDefault()
  }
  const onLockChange = () => {
    const locked = doc.pointerLockElement === target
    if (locked === state.pointerLocked) return
    state.pointerLocked = locked
    if (locked) state.lockedAt = performance.now()
    onPointerLockChange(locked)
  }
  state.requestLock = () => {
    if (doc.pointerLockElement === target) return
    try {
      const result = target.requestPointerLock() as unknown
      // Newer browsers return a promise that rejects without a user gesture.
      if (result && typeof (result as Promise<void>).catch === 'function') (result as Promise<void>).catch(() => {})
    } catch {
      // Not allowed right now (no recent click); the next call after a click will work.
    }
  }
  state.requestUnlock = () => {
    if (doc.pointerLockElement === target) doc.exitPointerLock()
  }

  win.addEventListener('keydown', onKeyDown)
  win.addEventListener('keyup', onKeyUp)
  win.addEventListener('mousedown', onMouseDown)
  win.addEventListener('mouseup', onMouseUp)
  win.addEventListener('mousemove', onMouseMove)
  target.addEventListener('wheel', onWheel, { passive: false })
  win.addEventListener('blur', onBlur)
  target.addEventListener('contextmenu', onContextMenu)
  doc.addEventListener('pointerlockchange', onLockChange)
  return () => {
    win.removeEventListener('keydown', onKeyDown)
    win.removeEventListener('keyup', onKeyUp)
    win.removeEventListener('mousedown', onMouseDown)
    win.removeEventListener('mouseup', onMouseUp)
    win.removeEventListener('mousemove', onMouseMove)
    target.removeEventListener('wheel', onWheel)
    win.removeEventListener('blur', onBlur)
    target.removeEventListener('contextmenu', onContextMenu)
    doc.removeEventListener('pointerlockchange', onLockChange)
    state.requestLock = () => {}
    state.requestUnlock = () => {}
  }
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
}

/** Every connected gamepad (the browser keeps empty slots as null). */
export function pollGamepads(): readonly (Gamepad | null)[] {
  try {
    return typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []
  } catch {
    // Not allowed in this document (permissions policy).
    return []
  }
}

/** First connected gamepad, or null. */
export function pollGamepad(): Gamepad | null {
  for (const pad of pollGamepads()) if (pad && pad.connected) return pad
  return null
}


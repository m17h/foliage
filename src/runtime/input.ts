/**
 * Input: keyboard, mouse, wheel, pointer lock, gamepads, and synthetic input
 * from the editor (agents play-testing), all merged into one state so game
 * code cannot tell them apart.
 *
 * `pressed` / `released` are edges. Frame code (update) sees the edges since
 * the previous frame; fixed-step code (fixedUpdate) sees the edges since the
 * previous fixed step, so a jump press is never missed or doubled when a
 * frame runs zero or several fixed steps.
 */
import { Vector2 } from 'three'
import type { SyntheticInput } from '@shared/play'
import type { Input } from './api'

/** Gamepad standard-mapping button index -> code. */
export const GAMEPAD_BUTTONS = [
  'GamepadA',
  'GamepadB',
  'GamepadX',
  'GamepadY',
  'GamepadLB',
  'GamepadRB',
  'GamepadLT',
  'GamepadRT',
  'GamepadBack',
  'GamepadStart',
  'GamepadLS',
  'GamepadRS',
  'GamepadUp',
  'GamepadDown',
  'GamepadLeft',
  'GamepadRight',
] as const

const STICK_DEADZONE = 0.15
/** Right stick look speed at full tilt, in "pixels" per second. */
const STICK_LOOK_SPEED = 900

const MOVE_KEYS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
} as const

/** Applies a radial dead zone and rescales the rest to 0..1. */
export function applyDeadzone(x: number, y: number, out: Vector2, deadzone = STICK_DEADZONE): Vector2 {
  const length = Math.hypot(x, y)
  if (length <= deadzone) return out.set(0, 0)
  const scaled = Math.min(1, (length - deadzone) / (1 - deadzone))
  return out.set((x / length) * scaled, (y / length) * scaled)
}

/** Platform-independent input state. The DOM binding feeds it; tests drive it directly. */
export class InputState implements Input {
  /** Codes held by real devices. */
  private readonly real = new Set<string>()
  /** Codes held through synthetic input. */
  private readonly synthetic = new Set<string>()
  /** Codes held by the gamepad this frame. */
  private readonly pad = new Set<string>()
  private readonly frameDown = new Set<string>()
  private readonly frameUp = new Set<string>()
  private readonly fixedDown = new Set<string>()
  private readonly fixedUp = new Set<string>()
  /** True while fixed-step code runs: edges then come from the fixed sets. */
  inFixedStep = false

  readonly move = new Vector2()
  /** Look delta of this frame; `look` returns the fixed-step one inside fixedUpdate. */
  private readonly frameLook = new Vector2()
  private readonly fixedLook = new Vector2()
  /** Look not yet seen by a fixed step (frames can run without one). */
  private readonly fixedLookPending = new Vector2()
  private frameWheel = 0
  private fixedWheel = 0
  private fixedWheelPending = 0
  readonly pointer = new Vector2()
  readonly pointerNdc = new Vector2()
  pointerLocked = false
  gamepad: Gamepad | null = null

  /** Accumulated since the last frame. */
  private readonly lookAccum = new Vector2()
  private wheelAccum = 0
  private readonly stickLeft = new Vector2()
  private readonly stickRight = new Vector2()
  private readonly temp = new Vector2()

  /** Set by the DOM binding. */
  requestLock: () => void = () => {}
  requestUnlock: () => void = () => {}

  // --- queries ---------------------------------------------------------------

  get look(): Vector2 {
    return this.inFixedStep ? this.fixedLook : this.frameLook
  }

  get wheel(): number {
    return this.inFixedStep ? this.fixedWheel : this.frameWheel
  }

  down(code: string): boolean {
    return this.real.has(code) || this.synthetic.has(code) || this.pad.has(code)
  }

  pressed(code: string): boolean {
    return (this.inFixedStep ? this.fixedDown : this.frameDown).has(code)
  }

  released(code: string): boolean {
    return (this.inFixedStep ? this.fixedUp : this.frameUp).has(code)
  }

  lockPointer(): void {
    this.requestLock()
  }

  unlockPointer(): void {
    this.requestUnlock()
  }

  // --- feeding -----------------------------------------------------------------

  private setHeld(set: Set<string>, code: string, down: boolean): void {
    const before = this.down(code)
    if (down) set.add(code)
    else set.delete(code)
    const after = this.down(code)
    if (before === after) return
    if (after) {
      this.frameDown.add(code)
      this.fixedDown.add(code)
    } else {
      this.frameUp.add(code)
      this.fixedUp.add(code)
    }
  }

  /** A real key or mouse button changed. */
  setReal(code: string, down: boolean): void {
    this.setHeld(this.real, code, down)
  }

  /** Mouse movement in CSS pixels. Counts as look only while the pointer is locked. */
  mouseMove(dx: number, dy: number): void {
    if (this.pointerLocked) {
      this.lookAccum.x += dx
      this.lookAccum.y += dy
    }
  }

  pointerAt(x: number, y: number, width: number, height: number): void {
    this.pointer.set(x, y)
    this.pointerNdc.set((x / Math.max(1, width)) * 2 - 1, 1 - (y / Math.max(1, height)) * 2)
  }

  addWheel(delta: number): void {
    this.wheelAccum += delta
  }

  /** Editor-injected input. Look moves count as look whether or not the pointer is locked. */
  applySynthetic(events: readonly SyntheticInput[]): void {
    for (const event of events) {
      if (event.kind === 'key') {
        if (typeof event.code === 'string' && event.code) this.setHeld(this.synthetic, event.code, event.down === true)
      } else if (event.kind === 'look') {
        if (Number.isFinite(event.dx)) this.lookAccum.x += event.dx
        if (Number.isFinite(event.dy)) this.lookAccum.y += event.dy
      } else if (event.kind === 'release-all') {
        for (const code of [...this.synthetic]) this.setHeld(this.synthetic, code, false)
      }
    }
  }

  /** The page lost focus: real keys and buttons can no longer be tracked, so release them. */
  releaseReal(): void {
    for (const code of [...this.real]) this.setHeld(this.real, code, false)
  }

  /** Feeds the first gamepad's state (standard mapping), once per frame. */
  updateGamepad(gamepad: Gamepad | null): void {
    this.gamepad = gamepad
    for (let i = 0; i < GAMEPAD_BUTTONS.length; i++) {
      const code = GAMEPAD_BUTTONS[i]!
      const button = gamepad?.buttons[i]
      const pressed = button ? button.pressed || button.value > 0.5 : false
      if (pressed !== this.pad.has(code)) this.setHeld(this.pad, code, pressed)
    }
    const axes = gamepad?.axes
    applyDeadzone(axes?.[0] ?? 0, axes?.[1] ?? 0, this.stickLeft)
    applyDeadzone(axes?.[2] ?? 0, axes?.[3] ?? 0, this.stickRight)
  }

  // --- frame boundaries ------------------------------------------------------------

  /** Computes the per-frame values. Call at the start of a frame, before any game code. */
  beginFrame(realDelta: number): void {
    const x = this.anyHeld(MOVE_KEYS.right) - this.anyHeld(MOVE_KEYS.left) + this.stickLeft.x
    // Stick up is negative Y in the standard mapping; forward is positive here.
    const y = this.anyHeld(MOVE_KEYS.forward) - this.anyHeld(MOVE_KEYS.back) - this.stickLeft.y
    this.move.set(x, y)
    if (this.move.lengthSq() > 1) this.move.normalize()

    this.frameLook.copy(this.lookAccum).add(this.temp.copy(this.stickRight).multiplyScalar(STICK_LOOK_SPEED * realDelta))
    this.lookAccum.set(0, 0)
    this.frameWheel = this.wheelAccum
    this.wheelAccum = 0
    // Fixed steps see everything since the previous fixed step, however many frames that was.
    this.fixedLookPending.add(this.frameLook)
    this.fixedWheelPending += this.frameWheel
  }

  private anyHeld(codes: readonly string[]): number {
    for (const code of codes) if (this.real.has(code) || this.synthetic.has(code)) return 1
    return 0
  }

  /** Clears frame edges. Call at the end of a frame. */
  endFrame(): void {
    this.frameDown.clear()
    this.frameUp.clear()
  }

  beginFixedStep(): void {
    this.inFixedStep = true
    this.fixedLook.copy(this.fixedLookPending)
    this.fixedLookPending.set(0, 0)
    this.fixedWheel = this.fixedWheelPending
    this.fixedWheelPending = 0
  }

  /** Clears fixed-step edges. Call after each fixed step. */
  endFixedStep(): void {
    this.inFixedStep = false
    this.fixedDown.clear()
    this.fixedUp.clear()
  }
}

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
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code && PREVENT_DEFAULT.has(e.code) && !isEditable(e.target)) e.preventDefault()
    if (e.repeat || isEditable(e.target)) return
    state.setReal(e.code || e.key, true)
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

/** First connected standard gamepad, or null. */
export function pollGamepad(): Gamepad | null {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []
  for (const pad of pads) if (pad && pad.connected) return pad
  return null
}

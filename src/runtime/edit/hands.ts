/**
 * An agent's hands in the running game (play_game input): the mouse pointer, turning the view onto
 * something, and code run inside the game. Loaded with the edit side, in the editor only, so an exported
 * game has none of it.
 *
 * The pointer sends the page the same events a real mouse does (pointer and mouse events on what is under
 * it, then a click), so game code, UI documents and code-made UI all answer it like a person's. A target is
 * looked up again every frame: a pointer on an enemy stays on it while it walks.
 */
import { Matrix4, Vector3, type OrthographicCamera, type PerspectiveCamera } from 'three'
import * as THREE from 'three'
import type { GamePointAt } from '@shared/engine-rpc'
import { PLAYER_VIEW } from '@shared/player-view'
import type { HandsAsk, GameMessage } from '@shared/play'
import type { Entity, Game } from '../api'
import type { InputState } from '../input'
import { boundsOf } from './pose'
import { describeValue } from './describe-value'

type AnyCamera = PerspectiveCamera | OrthographicCamera

export interface HandsContext {
  game: Game
  input: InputState
  canvas: HTMLElement
  /** The game's UI layer. */
  ui: HTMLElement
  camera(): AnyCamera
  post(message: GameMessage): void
}

interface Spot {
  /** CSS pixels from the canvas's top-left corner. */
  x: number
  y: number
  what: string
  element?: Element
}

/** The pointer id of these events (a real mouse is 1): capturing it is answered here, since the browser does not know it. */
const POINTER = 4242
const BUTTONS = { left: 0, middle: 1, right: 2 } as const
const BUTTON_BITS = [1, 4, 2] as const

const text = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()
const CLICKABLE = 'button, a, input, select, textarea, label, [role="button"], [data-screen-choice]'

/** A frame longer than this stood still: only so much of it counts as time the game ran. */
const LONGEST_FRAME_MS = 100

export class PlayHands {
  private at: { x: number; y: number } | null = null
  private over: Element | null = null
  private down: { button: number; element: Element } | null = null
  private captured: Element | null = null
  private follow: { at: GamePointAt; to?: GamePointAt; from: { x: number; y: number } | null; started: number; ms: number; aspect: number } | null = null
  private aim: { at: GamePointAt; perX: number; perY: number; last: { yaw: number; pitch: number; dx: number; dy: number } | null; sent: number; turned: number; off: number } | null = null
  private polls: { test: () => unknown; until: number; busy: boolean; answer(value: unknown, timedOut: boolean): void }[] = []
  private passing: { left: number; last: number; answer(): void }[] = []
  private patched = false

  constructor(private readonly ctx: HandsContext) {}

  ask(requestId: number, ask: HandsAsk): void {
    const answer = (said: string, ok = true) => this.ctx.post({ type: 'hands', requestId, ok, said: said.slice(0, 40_000) })
    const fail = (error: unknown) => answer(error instanceof EvalError ? 'EvalError: games run no text as code (eval, new Function). Put the code in the step itself or in a file of the project.' : error instanceof Error ? `${error.name}: ${error.message}` : String(error), false)
    try {
      if (ask.do === 'let-go') {
        const turned = this.aim ? this.turned(this.aim) : ''
        this.letGo()
        answer(turned)
      } else if (ask.do === 'mouse') answer(this.mouse(ask))
      else if (ask.do === 'aim') answer(this.lookAt(ask.at))
      else if (ask.do === 'pass') this.passing.push({ left: ask.ms, last: performance.now(), answer: () => answer('') })
      else if (ask.do === 'run') void this.run(ask.code).then((fn) => fn()).then((value) => answer(describeValue(value)), fail)
      else void this.run(ask.code).then((test) => {
        const started = performance.now()
        const took = () => Math.round(performance.now() - started)
        let last: unknown
        // Frames can stop (a busy graphics card, a test that never ends): the answer comes in time all the same.
        const late = setTimeout(() => {
          this.polls = this.polls.filter((p) => p !== poll)
          answer(`until: still not true after ${took()} ms (last value: ${describeValue(last)}${frames ? '' : '; the game drew no frame in that time'})`)
        }, ask.ms + 1000)
        let frames = 0
        const poll = {
          test: () => { frames++; return Promise.resolve(test()).then((value) => (last = value)) },
          until: started + ask.ms,
          busy: false,
          answer: (value: unknown, timedOut: boolean) => {
            clearTimeout(late)
            answer(timedOut ? `until: still not true after ${took()} ms (last value: ${describeValue(value)})` : `until: true after ${took()} ms`)
          },
        }
        this.polls.push(poll)
      }, fail)
    } catch (error) {
      fail(error)
    }
  }

  /** Once per frame, before the game reads its input. */
  frame(): void {
    const now = performance.now()
    for (const pass of [...this.passing]) {
      pass.left -= Math.min(LONGEST_FRAME_MS, now - pass.last)
      pass.last = now
      if (pass.left > 0) continue
      this.passing = this.passing.filter((p) => p !== pass)
      pass.answer()
    }
    for (const poll of [...this.polls]) {
      if (poll.busy) continue
      poll.busy = true
      void Promise.resolve().then(poll.test).then(
        (value) => {
          poll.busy = false
          const over = performance.now() >= poll.until
          if (!value && !over) return
          this.polls = this.polls.filter((p) => p !== poll)
          poll.answer(value, !value)
        },
        (error: unknown) => {
          this.polls = this.polls.filter((p) => p !== poll)
          poll.answer(error, true)
        },
      )
    }
    if (this.follow) this.moveAlong(this.follow)
    if (this.aim) this.turn(this.aim)
  }

  /** The end of a step: the button goes up (a click, when it went down on the same thing) and nothing is followed any more. */
  letGo(): void {
    if (this.follow) {
      this.follow.ms = 0
      this.moveAlong(this.follow)
    }
    this.follow = null
    this.aim = null
    if (this.down) this.release()
  }

  // --- code in the game ----------------------------------------------------------------------------

  /** The code (a module with a default function, main/agent/snippet.ts, or just its body) as a function of the running game. From a blob: the game page allows no eval. */
  private async run(code: string): Promise<() => unknown> {
    const { game } = this.ctx
    const engine = await import('../index')
    const scope = { game, THREE, engine, input: game.input, entity: (name: string) => this.entity(name) ?? raise(`There is no object "${name}" in the running game.`) }
    let made = this.made.get(code)
    if (!made) {
      // A busy computer can fail or stall a load that works a moment later.
      for (let round = 1; !made; round++) {
        try {
          made = await loadCode(code, 5000 * round)
        } catch (error) {
          if (round >= 3 || error instanceof SyntaxError) throw error
        }
      }
      if (this.made.size >= 50) this.made.clear()
      this.made.set(code, made)
    }
    const run = made
    return () => run(scope)
  }

  private readonly made = new Map<string, OwnCode>()

  // --- finding things ------------------------------------------------------------------------------

  private entity(name: string): Entity | null {
    const { game } = this.ctx
    return game.getEntity(name) ?? game.findByName(name) ?? [...game.entities].find((e) => e.name.toLowerCase() === name.toLowerCase()) ?? null
  }

  private worldOf(at: GamePointAt): Vector3 | null {
    if (typeof at !== 'string') return at.length === 3 ? new Vector3(...at) : null
    const entity = this.entity(at)
    if (!entity) return null
    const bounds = boundsOf(entity.object3D)
    if (!bounds) return entity.getWorldPosition(new Vector3())
    return new Vector3(...bounds.min).add(new Vector3(...bounds.max)).multiplyScalar(0.5)
  }

  /** A shown element of the game's page by its words, its place in a UI document ("ui/shop.ui.json#buy", "#buy") or a selector. */
  private element(name: string): Element | null {
    const [doc, node] = name.includes('#') ? [name.slice(0, name.indexOf('#')), name.slice(name.indexOf('#') + 1)] : ['', name]
    const nodes = [...document.querySelectorAll<HTMLElement>('[data-ui-node]')].filter((e) => e.dataset.uiNode === node && (!doc || (e.closest('[data-ui-doc]') as HTMLElement | null)?.dataset.uiDoc === doc) && shown(e))
    if (nodes[0]) return nodes[0]
    if (name.includes('#') && doc) return null
    const wanted = name.toLowerCase()
    const all = [...document.body.querySelectorAll('*')].filter((e) => e !== this.ctx.canvas && !(e instanceof HTMLScriptElement) && !(e instanceof HTMLStyleElement))
    const said = (e: Element) => [text(e), e.getAttribute('aria-label') ?? '', e.getAttribute('title') ?? '', e.getAttribute('alt') ?? '', e.id].map((t) => t.toLowerCase())
    const exact = all.filter((e) => said(e).includes(wanted) && shown(e))
    // The innermost of those that say it, or the button around it.
    const best = (list: Element[]) => list.find((e) => e.matches(CLICKABLE)) ?? list.at(-1) ?? null
    if (exact.length) return best(exact)
    if (/^[.#[]/.test(name)) {
      try {
        const found = [...document.querySelectorAll(name)].find(shown)
        if (found) return found
      } catch { /* not a selector */ }
    }
    if (this.entity(name)) return null
    const part = all.filter((e) => e.matches(CLICKABLE) && said(e).some((t) => t.includes(wanted)) && shown(e))
    return part.sort((a, b) => text(a).length - text(b).length)[0] ?? null
  }

  /** What can be clicked right now, for a name that was not found. */
  private choices(): string {
    const words = [...new Set([...document.querySelectorAll(CLICKABLE)].filter((e) => e !== this.ctx.canvas && shown(e)).map((e) => (text(e) || e.getAttribute('aria-label') || e.id).slice(0, 40)).filter(Boolean))]
    return words.length ? `. Buttons there now: ${words.slice(0, 20).map((w) => `"${w}"`).join(', ')}` : '; no button is shown now'
  }

  private size(): { width: number; height: number; left: number; top: number } {
    const box = this.ctx.canvas.getBoundingClientRect()
    return { width: Math.max(1, box.width), height: Math.max(1, box.height), left: box.left, top: box.top }
  }

  private spot(at: GamePointAt, aspect: number): Spot | string {
    const size = this.size()
    if (typeof at !== 'string' && at.length === 2) {
      // A share of the picture: the view keeps its height, so a wider picture shows more at the sides.
      const shape = aspect / (size.width / size.height)
      return { x: (0.5 + (at[0] - 0.5) * shape) * size.width, y: at[1] * size.height, what: `[${at.join(', ')}] of the picture` }
    }
    if (typeof at === 'string') {
      const element = this.element(at)
      if (element) {
        const box = element.getBoundingClientRect()
        const words = text(element).slice(0, 40)
        return { x: box.left - size.left + box.width / 2, y: box.top - size.top + box.height / 2, what: `${element.tagName.toLowerCase()}${words ? ` "${words}"` : ''}`, element }
      }
    }
    const world = this.worldOf(at)
    if (!world) return `nothing on the screen says "${String(at)}", and no object has that id or name${this.choices()}`
    const camera = this.ctx.camera()
    camera.updateMatrixWorld()
    const local = world.clone().applyMatrix4(new Matrix4().copy(camera.matrixWorld).invert())
    if (local.z >= 0) return `${JSON.stringify(at)} is behind the camera`
    const ndc = world.clone().project(camera)
    return { x: ((ndc.x + 1) / 2) * size.width, y: ((1 - ndc.y) / 2) * size.height, what: typeof at === 'string' ? `object "${at}"` : `[${at.join(', ')}] in the world` }
  }

  // --- the pointer ---------------------------------------------------------------------------------

  private mouse(ask: Extract<HandsAsk, { do: 'mouse' }>): string {
    const aspect = ask.aspect ?? PLAYER_VIEW.width / PLAYER_VIEW.height
    const size = this.size()
    this.at ??= { x: size.width / 2, y: size.height / 2 }
    const said: string[] = []
    if (ask.at !== undefined) {
      const spot = this.spot(ask.at, aspect)
      if (typeof spot === 'string') throw new Error(`mouse: ${spot}.`)
      this.move(spot.x, spot.y)
      const off = spot.x < 0 || spot.y < 0 || spot.x > size.width || spot.y > size.height
      const top = this.over && this.over !== this.ctx.canvas && spot.element && !(spot.element.contains(this.over) || this.over.contains(spot.element)) ? `, but ${this.over.tagName.toLowerCase()} "${text(this.over).slice(0, 40)}" is on top of it` : ''
      said.push(`mouse on ${spot.what} at ${Math.round(spot.x)}, ${Math.round(spot.y)}${off ? ' (outside the view)' : ''}${top}`)
    }
    if (ask.to !== undefined) {
      const spot = this.spot(ask.to, aspect)
      if (typeof spot === 'string') throw new Error(`mouse to: ${spot}.`)
      said.push(`${ask.button ? 'drags' : 'glides'} to ${spot.what}`)
    }
    if (ask.button) this.press(BUTTONS[ask.button])
    if (ask.wheel) this.send('wheel', { deltaY: ask.wheel })
    const at = ask.at ?? (ask.to !== undefined ? ([0, 0] as [number, number]) : undefined)
    if (at !== undefined) this.follow = { at, ...(ask.to !== undefined ? { to: ask.to } : {}), from: ask.to !== undefined ? { ...this.at } : null, started: performance.now(), ms: Math.max(1, ask.ms), aspect }
    return said.join(', ')
  }

  private moveAlong(f: NonNullable<PlayHands['follow']>): void {
    if (f.to !== undefined && f.from) {
      const spot = this.spot(f.to, f.aspect)
      if (typeof spot === 'string') return
      const k = f.ms ? Math.min(1, (performance.now() - f.started) / f.ms) : 1
      this.move(f.from.x + (spot.x - f.from.x) * k, f.from.y + (spot.y - f.from.y) * k)
      return
    }
    // Something that moves is followed; a button pressed stays where it went down.
    const spot = this.spot(f.at, f.aspect)
    if (typeof spot !== 'string' && !(this.down && spot.element)) this.move(spot.x, spot.y)
  }

  private move(x: number, y: number): void {
    const was = this.at ?? { x, y }
    this.at = { x, y }
    const size = this.size()
    const over = document.elementFromPoint(size.left + x, size.top + y) ?? this.ctx.canvas
    if (over !== this.over) {
      const old = this.over
      this.over = over
      if (old?.isConnected) this.send('out', { related: over }, old)
      this.send('over', { related: old }, over)
    } else if (Math.abs(was.x - x) < 0.01 && Math.abs(was.y - y) < 0.01) return
    this.send('move', { dx: x - was.x, dy: y - was.y })
    if (this.down) slide(this.down.element, size.left + x)
  }

  private press(button: number): void {
    if (this.down) this.release()
    this.patchCapture()
    const element = this.over ?? this.ctx.canvas
    this.down = { button, element }
    this.send('down', {})
    ;(element.closest('button, a, input, select, textarea, [tabindex]') as HTMLElement | null)?.focus?.({ preventScroll: true })
    slide(element, this.size().left + (this.at?.x ?? 0))
  }

  private release(): void {
    const down = this.down
    if (!down) return
    this.send('up', {})
    this.down = null
    this.captured = null
    const over = this.over ?? this.ctx.canvas
    if (!down.element.isConnected) return
    const both = down.element.contains(over) ? down.element : over.contains(down.element) ? over : null
    if (down.button === 0 && both) this.send('click', {}, both === over ? over : down.element)
    if (down.button === 2) this.send('contextmenu', {}, over)
  }

  private send(kind: 'move' | 'down' | 'up' | 'click' | 'contextmenu' | 'over' | 'out' | 'wheel', more: { dx?: number; dy?: number; related?: Element | null; deltaY?: number }, on?: Element): void {
    const size = this.size()
    const target = on ?? this.captured ?? this.over ?? this.ctx.canvas
    const button = this.down?.button ?? 0
    const held = this.down && kind !== 'up' ? BUTTON_BITS[this.down.button as 0 | 1 | 2] : 0
    const init: PointerEventInit = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: size.left + (this.at?.x ?? 0), clientY: size.top + (this.at?.y ?? 0), screenX: size.left + (this.at?.x ?? 0), screenY: size.top + (this.at?.y ?? 0),
      movementX: Math.round(more.dx ?? 0), movementY: Math.round(more.dy ?? 0), relatedTarget: more.related ?? null,
      button: kind === 'move' || kind === 'over' || kind === 'out' ? -1 : button, buttons: held, detail: kind === 'click' ? 1 : 0,
      pointerId: POINTER, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: held ? 0.5 : 0,
    }
    const mouse = { ...init, button: Math.max(0, init.button ?? 0) }
    if (kind === 'wheel') return void target.dispatchEvent(new WheelEvent('wheel', { ...mouse, deltaY: more.deltaY ?? 0 }))
    if (kind === 'click' || kind === 'contextmenu') return void target.dispatchEvent(new PointerEvent(kind, { ...init, button }))
    target.dispatchEvent(new PointerEvent(`pointer${kind}`, init))
    target.dispatchEvent(new MouseEvent(`mouse${kind}`, mouse))
    // Enter and leave do not bubble: they go to every element that is newly under (or no longer under) the pointer.
    if (kind === 'over' || kind === 'out') {
      const name = kind === 'over' ? 'enter' : 'leave'
      for (let e: Element | null = target; e && !(more.related && e.contains(more.related)); e = e.parentElement) {
        e.dispatchEvent(new PointerEvent(`pointer${name}`, { ...init, bubbles: false }))
        e.dispatchEvent(new MouseEvent(`mouse${name}`, { ...mouse, bubbles: false }))
      }
    }
  }

  private patchCapture(): void {
    if (this.patched) return
    this.patched = true
    const proto = Element.prototype
    const { setPointerCapture, releasePointerCapture, hasPointerCapture } = proto
    const hands = this
    proto.setPointerCapture = function (id) {
      if (id === POINTER) hands.captured = this
      else setPointerCapture.call(this, id)
    }
    proto.releasePointerCapture = function (id) {
      if (id !== POINTER) releasePointerCapture.call(this, id)
      else if (hands.captured === this) hands.captured = null
    }
    proto.hasPointerCapture = function (id) {
      return id === POINTER ? hands.captured === this : hasPointerCapture.call(this, id)
    }
  }

  // --- turning the view ----------------------------------------------------------------------------

  private lookAt(at: GamePointAt): string {
    if (typeof at !== 'string' && at.length === 2) throw new Error('look at: give an object or a place in the world [x, y, z].')
    if (!this.worldOf(at)) throw new Error(`look at: no object has the id or name "${String(at)}".`)
    this.aim = { at, perX: 0.0025, perY: 0.0025, last: null, sent: 0, turned: 0, off: Math.PI }
    return ''
  }

  /** How the turning went, said when the step ends. */
  private turned({ at, sent, turned, off }: NonNullable<PlayHands['aim']>): string {
    const what = typeof at === 'string' ? `"${at}"` : `[${at.join(', ')}]`
    const degrees = Math.round((off * 180) / Math.PI)
    if (degrees <= 2) return `the view is on ${what}`
    if (sent > 100 && turned < 0.01) return `the view did not turn to ${what} (${degrees}° off): look input turns nothing here. view: {at, from} takes a picture from anywhere.`
    return `the view is still ${degrees}° off ${what} (a longer ms turns further; a camera with limits may not reach it)`
  }

  /** Mouse movement that brings the target to the middle. How far one pixel turns the view differs per game: it is measured on the way. */
  private turn(aim: NonNullable<PlayHands['aim']>): void {
    const world = this.worldOf(aim.at)
    if (!world) return
    const camera = this.ctx.camera()
    camera.updateMatrixWorld()
    const forward = new Vector3(0, 0, -1).transformDirection(camera.matrixWorld)
    const yaw = Math.atan2(-forward.x, -forward.z)
    const pitch = Math.asin(Math.max(-1, Math.min(1, forward.y)))
    const to = world.sub(new Vector3().setFromMatrixPosition(camera.matrixWorld))
    if (to.lengthSq() < 1e-6) return
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
    aim.off = forward.angleTo(to)
    if (aim.last) {
      const learn = (per: number, turned: number, sent: number) => {
        if (Math.abs(sent) < 2 || Math.abs(turned) < 1e-5) return per
        const seen = -turned / sent
        return Math.abs(seen) > 1e-5 && Math.abs(seen) < 0.1 ? per + (seen - per) * 0.5 : per
      }
      aim.turned += Math.abs(wrap(yaw - aim.last.yaw)) + Math.abs(pitch - aim.last.pitch)
      aim.perX = learn(aim.perX, wrap(yaw - aim.last.yaw), aim.last.dx)
      aim.perY = learn(aim.perY, pitch - aim.last.pitch, aim.last.dy)
    }
    const step = (error: number, per: number) => {
      const px = (-error / (Math.abs(per) < 1e-4 ? 1e-4 * (Math.sign(per) || 1) : per)) * 0.35
      return Math.abs(error) < 0.002 ? 0 : Math.max(-400, Math.min(400, px))
    }
    const dx = step(wrap(Math.atan2(-to.x, -to.z) - yaw), aim.perX)
    const dy = step(Math.atan2(to.y, Math.hypot(to.x, to.z)) - pitch, aim.perY)
    aim.last = { yaw, pitch, dx, dy }
    aim.sent += Math.abs(dx) + Math.abs(dy)
    if (dx || dy) this.ctx.input.applySynthetic([{ kind: 'look', dx, dy }])
  }
}

function raise(message: string): never {
  throw new Error(message)
}

/** A range slider does not answer made events by itself: its value follows the pointer. */
function slide(element: Element, clientX: number): void {
  if (!(element instanceof HTMLInputElement) || element.type !== 'range' || element.disabled) return
  const box = element.getBoundingClientRect()
  const [min, max] = [Number(element.min || 0), Number(element.max || 100)]
  element.value = String(min + Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width))) * (max - min))
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Made by the running game on the first call that needs hands. */
export function createPlayHands(context: HandsContext): PlayHands {
  return new PlayHands(context)
}

const shown = (e: Element): boolean => {
  const box = e.getBoundingClientRect()
  const visible = (e as Element & { checkVisibility?(o: object): boolean }).checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true
  return visible && box.width > 0 && box.height > 0
}

type OwnCode = (scope: object) => unknown

/** Code as a module's default function; gives up after `ms`. */
async function loadCode(code: string, ms: number): Promise<OwnCode> {
  const source = /^\s*(?:var|export)\b[\s\S]*\bdefault\b/.test(code) ? code : `export default async ({ game, THREE, engine, entity, input }) => {\n${code}\n}`
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The game was too busy to load the code.')), ms) })
    const module = await Promise.race([import(/* @vite-ignore */ url) as Promise<{ default: OwnCode }>, late])
    return module.default
  } finally {
    clearTimeout(timer)
    URL.revokeObjectURL(url)
  }
}

/**
 * Tweens: `game.tween(target, to, options)`, `game.chain(steps)` and
 * `game.parallel(steps)` (types and docs in tween-api.ts).
 *
 * A tween is a tree of nodes: leaves change values, groups run their
 * children one after another (chain) or together (parallel), waits and calls
 * fill chains. Every node has the pure timing of shared/tween/timing.ts
 * (delay, repeats, yoyo); rendering a node "from time a to time b" renders
 * the children whose time ranges that move crossed, in the direction of the
 * move, so values always end up as at time b, calls fire once going forward,
 * and repeats rewind cleanly.
 *
 * Time: tweens follow game time (they stand still while the game is paused
 * and follow `time.scale`) unless `unscaled`. Tweens that move or turn an
 * object with a physics body advance in the fixed steps, before `fixedUpdate`,
 * the way MovingPlatform moves: kinematic bodies go through their next
 * kinematic pose, so riders are carried and bodies are drawn smoothly between
 * steps. A dynamic (or static) body is held kinematic while a tween moves it
 * (it pushes what it meets and is not knocked off its path) and gets its kind
 * back when the tween ends, a dynamic one moving on with the speed it had.
 *
 * Lifetime: a tween is dropped, without touching its values again, when an
 * object it animates is destroyed (scene changes too); when the code that
 * made it goes away (its behavior's object is destroyed) the values go to
 * their end. A new tween of the same value takes it over from where it is.
 */
import { Color, Euler, Quaternion, type Object3D } from 'three'
import { EASE_NAMES, easeFunction, type EaseFunction } from '@shared/tween/ease'
import { playheadAt, totalTime, type Playhead, type PlaySpec } from '@shared/tween/timing'
import { currentOwner, runAs, type Owner } from './scope'
import type { Tween, TweenGroupOptions, TweenOptions, TweenStep, TweenStopAt } from './tween-api'
import type { BodyKind } from '@shared/scene'

// --- what tweens need from the runtime ------------------------------------------------------

interface XYZ {
  x: number
  y: number
  z: number
  set(x: number, y: number, z: number): unknown
}

/** A physics body (the runtime's BodyImpl). */
export interface TweenBody {
  kind: BodyKind
  readonly velocity: XYZ
  readonly angularVelocity: XYZ
  readonly character?: unknown
  readonly raw: {
    linvel(): { x: number; y: number; z: number }
    angvel(): { x: number; y: number; z: number }
    setLinvel(v: { x: number; y: number; z: number }, wake: boolean): void
    setAngvel(v: { x: number; y: number; z: number }, wake: boolean): void
  }
}

/** An entity (the runtime's EntityImpl). */
export interface TweenEntity {
  readonly name: string
  readonly destroyed: boolean
  readonly object3D: Object3D
  readonly body: TweenBody | null
  readonly sprite?: unknown
  readonly light?: { color?: unknown } | null
  readonly mesh?: { material?: unknown } | null
  readonly model?: unknown
  readonly effect?: unknown
  readonly splat?: unknown
  readonly camera?: unknown
}

export interface TweenHost {
  /** Every entity of the scene (to find which one a tweened value belongs to). */
  entities(): Iterable<TweenEntity>
  warn(message: string): void
}

// --- tracks: one value each ---------------------------------------------------------------

const enum Kind {
  Number,
  /** A number in a string with a unit ("12px", "0.5"): CSS styles. */
  Unit,
  /** A three.js Color. */
  Color,
  /** A color kept as text ("#ff8800"): sprite tints, CSS colors. */
  ColorText,
  /** A quaternion: slerp. */
  Quaternion,
}

interface Track {
  kind: Kind
  /** The object written (a vector, a material, a style...). */
  obj: any
  /** The property written; '' for a whole value (Color, Quaternion). */
  key: string
  from: number
  to: number
  /** Relative target: '+', '-', '*', or '' for an absolute one. */
  rel: string
  unit: string
  fromC: Color | null
  toC: Color | null
  fromQ: Quaternion | null
  toQ: Quaternion | null
  /** The start value was given (`from`): not read when the tween starts. */
  fixedFrom: boolean
  /** Another tween took this value over. */
  dead: boolean
  leaf: Leaf
}

const _color = new Color()
const _euler = new Euler()
const RELATIVE = /^\s*([+\-*])=\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*$/i
const NUMBER_TEXT = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i
/** CSS properties whose starting value (when unset) is not 0. */
const CSS_INITIAL: Record<string, number> = { opacity: 1 }

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}
const isColor = (v: any): v is Color => !!v && v.isColor === true
const isQuat = (v: any): v is Quaternion => !!v && v.isQuaternion === true
const isEuler = (v: any): v is Euler => !!v && v.isEuler === true
const isVectorLike = (v: any): boolean => !!v && (v.isVector2 === true || v.isVector3 === true || v.isVector4 === true || v.isEuler === true)
const axesOf = (v: any): readonly string[] => (v.isVector4 ? ['x', 'y', 'z', 'w'] : v.isVector2 ? ['x', 'y'] : ['x', 'y', 'z'])
const isElement = (v: any): v is HTMLElement => !!v && v.nodeType === 1 && typeof v.style === 'object'
const isColorText = (text: string): boolean => /^\s*(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i.test(text) || Object.prototype.hasOwnProperty.call(Color.NAMES, text.trim().toLowerCase())

function describe(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (value === null || value === undefined || typeof value !== 'object') return String(value)
  const v = value as any
  if (v.isVector3) return 'a Vector3'
  if (v.isColor) return 'a Color'
  if (v.isQuaternion) return 'a Quaternion'
  if (v.isEuler) return 'an Euler'
  if (Array.isArray(value)) return `[${value.join(', ')}]`
  return 'an object'
}

class TweenError extends TypeError {}

function fail(message: string): never {
  throw new TweenError(`game.tween: ${message}`)
}

/** Reads a target number: a number, or text like "+=1" (relative). */
function numberTo(track: Track, value: unknown, where: string): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    track.to = value
    track.rel = ''
    return
  }
  if (typeof value === 'string') {
    const m = RELATIVE.exec(value)
    if (m) {
      track.rel = m[1]!
      track.to = Number(m[2])
      return
    }
    const n = NUMBER_TEXT.exec(value)
    if (n) {
      track.to = Number(n[1])
      track.rel = ''
      if (n[2]) track.unit = n[2]
      return
    }
  }
  fail(`${where} needs a number (or "+=1", "-=1", "*=2"), got ${describe(value)}.`)
}

function newTrack(leaf: Leaf, kind: Kind, obj: any, key: string): Track {
  return { kind, obj, key, from: 0, to: 0, rel: '', unit: '', fromC: null, toC: null, fromQ: null, toQ: null, fixedFrom: false, dead: false, leaf }
}

function colorOf(value: unknown, where: string): Color {
  if (isColor(value)) return value.clone()
  if (Array.isArray(value) && value.length >= 3) return new Color().setRGB(Number(value[0]), Number(value[1]), Number(value[2]))
  if (typeof value === 'number') return new Color(value)
  if (typeof value === 'string' && isColorText(value)) return new Color().setStyle(value.trim())
  fail(`${where} needs a color ("#ff8800", 0xff8800, a Color or [r, g, b]), got ${describe(value)}.`)
}

function quaternionOf(value: unknown, where: string): Quaternion {
  const v = value as any
  if (isQuat(v)) return v.clone()
  if (isEuler(v)) return new Quaternion().setFromEuler(v)
  if (Array.isArray(v) && v.length === 4) return new Quaternion(v[0], v[1], v[2], v[3]).normalize()
  if (Array.isArray(v) && v.length === 3) return new Quaternion().setFromEuler(_euler.set(v[0], v[1], v[2]))
  if (isPlainObject(v) && ['x', 'y', 'z', 'w'].every((k) => typeof v[k] === 'number')) return new Quaternion(Number(v.x), Number(v.y), Number(v.z), Number(v.w)).normalize()
  fail(`${where} needs a Quaternion, an Euler or [x, y, z] in radians, got ${describe(value)}.`)
}

/**
 * Turns `to` (or `from`) into tracks on `target`. `path` names the place for
 * error messages ("position.y").
 */
function parseTracks(leaf: Leaf, out: Track[], target: any, to: unknown, path: string): void {
  if (isColor(target)) {
    const track = newTrack(leaf, Kind.Color, target, '')
    track.toC = colorOf(to, path || 'a color')
    track.fromC = new Color()
    out.push(track)
    return
  }
  if (isQuat(target)) {
    const track = newTrack(leaf, Kind.Quaternion, target, '')
    track.toQ = quaternionOf(to, path || 'a quaternion')
    track.fromQ = new Quaternion()
    out.push(track)
    return
  }
  // A rotation to a quaternion: the same turn as angles.
  if (isEuler(target) && isQuat(to)) to = new Euler().setFromQuaternion(to, target.order)
  if (isVectorLike(target)) {
    const axes = axesOf(target)
    const name = path || (isEuler(target) ? 'a rotation' : 'a vector')
    if (typeof to === 'number' || typeof to === 'string') {
      for (const axis of axes) {
        const track = newTrack(leaf, Kind.Number, target, axis)
        numberTo(track, to, `${name}`)
        out.push(track)
      }
      return
    }
    if (Array.isArray(to)) {
      if (to.length < axes.length) fail(`${name} needs ${axes.length} numbers [${axes.join(', ')}], got ${describe(to)}.`)
      axes.forEach((axis, i) => {
        const track = newTrack(leaf, Kind.Number, target, axis)
        numberTo(track, to[i], `${name}[${i}]`)
        out.push(track)
      })
      return
    }
    if (to && typeof to === 'object') {
      const v = to as Record<string, unknown>
      if (isPlainObject(v)) {
        for (const key of Object.keys(v)) if (!axes.includes(key)) fail(`${name} has no "${key}" (it has ${axes.join(', ')}).`)
      }
      let any = false
      for (const axis of axes) {
        if (v[axis] === undefined) continue
        const track = newTrack(leaf, Kind.Number, target, axis)
        numberTo(track, v[axis], `${name ? name + '.' : ''}${axis}`)
        out.push(track)
        any = true
      }
      if (!any && !isPlainObject(v)) fail(`${name} needs a vector, [${axes.join(', ')}] or a number, got ${describe(to)}.`)
      return
    }
    fail(`${name} needs a vector, [${axes.join(', ')}] or a number, got ${describe(to)}.`)
  }
  if (!isPlainObject(to)) {
    fail(`${path ? `"${path}"` : 'the target'} takes its properties to change, e.g. { opacity: 0 } (got ${describe(to)}).`)
  }
  for (const key of Object.keys(to)) parseProp(leaf, out, target, key, to[key], path ? `${path}.${key}` : key)
}

function parseProp(leaf: Leaf, out: Track[], target: any, key: string, value: unknown, path: string): void {
  if (value === undefined) return
  let host = target
  // An HTML element: its style ("opacity", "left").
  if (isElement(target) && !(key in target) && key in target.style) host = target.style
  const current = host[key]
  if (typeof current === 'number') {
    const track = newTrack(leaf, Kind.Number, host, key)
    numberTo(track, value, `"${path}"`)
    out.push(track)
    return
  }
  if (typeof current === 'string') {
    if (isColorText(current) || (typeof value === 'string' && isColorText(value) && current === '')) {
      const track = newTrack(leaf, Kind.ColorText, host, key)
      track.toC = colorOf(value, `"${path}"`)
      track.fromC = new Color()
      out.push(track)
      return
    }
    if (current === '' || NUMBER_TEXT.test(current)) {
      const track = newTrack(leaf, Kind.Unit, host, key)
      track.unit = NUMBER_TEXT.exec(current)?.[2] ?? ''
      numberTo(track, value, `"${path}"`)
      track.obj = host
      ;(track as Track & { element?: HTMLElement }).element = host === target ? undefined : target
      out.push(track)
      return
    }
    fail(`"${path}" is text (${describe(current)}) that is not a number or a color, so it cannot be tweened. Use onUpdate to set it.`)
  }
  if (current && typeof current === 'object') {
    if (isColor(current) || isQuat(current) || isVectorLike(current) || isPlainObject(value)) {
      parseTracks(leaf, out, current, value, path)
      return
    }
    fail(`"${path}" takes its properties to change, e.g. { ${path}: { x: 1 } } (got ${describe(value)}).`)
  }
  if (current === undefined) fail(`the target has no "${key}"${path !== key ? ` (at "${path}")` : ''}. Tween a number, vector, rotation or color the object already has.`)
  fail(`"${path}" is ${typeof current}, which cannot be tweened (numbers, vectors, rotations and colors can).`)
}

/** Reads a track's current value as its start. */
function readFrom(track: Track): void {
  const obj = track.obj
  switch (track.kind) {
    case Kind.Number:
      track.from = obj[track.key]
      break
    case Kind.Unit: {
      const text: string = obj[track.key]
      let m = NUMBER_TEXT.exec(text)
      if (!m && text === '') {
        const element = (track as Track & { element?: HTMLElement }).element
        const computed = element && typeof getComputedStyle === 'function' ? getComputedStyle(element).getPropertyValue(track.key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())) : ''
        m = NUMBER_TEXT.exec(computed)
      }
      track.from = m ? Number(m[1]) : (CSS_INITIAL[track.key] ?? 0)
      if (m?.[2] && !track.unit) track.unit = m[2]
      break
    }
    case Kind.Color:
      track.fromC!.copy(obj)
      break
    case Kind.ColorText: {
      const text: string = obj[track.key]
      if (text && isColorText(text)) track.fromC!.setStyle(text.trim())
      else track.fromC!.copy(track.toC!)
      break
    }
    case Kind.Quaternion:
      track.fromQ!.copy(obj)
      break
  }
}

/** Resolves a relative target against the start value. */
function resolveTo(track: Track): void {
  if (!track.rel) return
  const amount = track.to
  track.to = track.rel === '+' ? track.from + amount : track.rel === '-' ? track.from - amount : track.from * amount
  track.rel = ''
}

function write(track: Track, e: number): void {
  const obj = track.obj
  switch (track.kind) {
    case Kind.Number:
      // Exactly the end values at the ends (no 0.9999999 left by rounding).
      obj[track.key] = e === 1 ? track.to : e === 0 ? track.from : track.from + (track.to - track.from) * e
      break
    case Kind.Unit:
      obj[track.key] = `${e === 1 ? track.to : e === 0 ? track.from : track.from + (track.to - track.from) * e}${track.unit}`
      break
    case Kind.Color:
      if (e === 1) (obj as Color).copy(track.toC!)
      else (obj as Color).lerpColors(track.fromC!, track.toC!, e)
      break
    case Kind.ColorText:
      obj[track.key] = '#' + _color.lerpColors(track.fromC!, track.toC!, e).getHexString()
      break
    case Kind.Quaternion:
      ;(obj as Quaternion).slerpQuaternions(track.fromQ!, track.toQ!, e)
      break
  }
}

// --- nodes --------------------------------------------------------------------------------

abstract class Node {
  readonly spec: PlaySpec
  total = 0
  /** Advances in the fixed physics steps (it moves a body). */
  fixed = false
  /** Its own handle, when it was made by `game.tween` / `chain` / `parallel`. */
  handle: TweenImpl | null = null
  onFinish: (() => void) | null = null
  reachedEnd = false
  private readonly a: Playhead = { time: 0, iteration: 0, reversed: false }
  private readonly b: Playhead = { time: 0, iteration: 0, reversed: false }

  constructor(
    readonly system: Tweens,
    readonly owner: Owner | null,
    spec: PlaySpec,
  ) {
    this.spec = spec
  }

  protected setDuration(duration: number): void {
    this.spec.duration = duration
    this.total = totalTime(this.spec)
  }

  /** Shows the node at time `t` (seconds from its start, delay included), coming from `prev`. */
  render(t: number, prev: number, silent: boolean): void {
    const spec = this.spec
    const ph = playheadAt(spec, t, this.a)
    const pp = playheadAt(spec, prev, this.b)
    if (ph.iteration === pp.iteration) this.inner(ph.time, pp.time, silent)
    else {
      const d = spec.duration
      // Across plays: to the end of the old play, to the start of the new one (a rewind when not yoyo), on.
      const forward = t > prev
      const from = forward ? (pp.reversed ? 0 : d) : pp.reversed ? d : 0
      const to = forward ? (ph.reversed ? d : 0) : ph.reversed ? 0 : d
      this.inner(from, pp.time, silent)
      if (from !== to) this.inner(to, from, true)
      this.inner(ph.time, to, silent)
    }
    // Reaching the end by playing (or finish()); a silent jump there (stop) is not finishing.
    if (!silent && !this.reachedEnd && t >= this.total && prev < this.total) {
      this.reachedEnd = true
      if (this.onFinish) this.system.call(this.owner, this.onFinish, undefined, 'tween onFinish')
      if (this.handle && this.handle.parent) this.handle.settle(true)
    }
  }

  /** Shows one play at time `t` (0..duration; negative: not started), coming from `prev`. */
  protected abstract inner(t: number, prev: number, silent: boolean): void
  abstract leaves(out: Leaf[]): void
}

export class Leaf extends Node {
  readonly tracks: Track[] = []
  ease: EaseFunction = easeFunction('smooth')!
  entity: TweenEntity | null = null
  /** Moves or turns its entity (position, rotation, quaternion). */
  moves = false
  begun = false
  live = 0
  private lastP = NaN
  onUpdate: ((amount: number) => void) | null = null
  root: TweenImpl | null = null

  setSeconds(seconds: number): void {
    this.setDuration(seconds)
  }

  protected inner(t: number, _prev: number, silent: boolean): void {
    if (!this.begun) {
      if (t < 0) return
      this.begin()
    }
    if (this.live === 0) return
    const d = this.spec.duration
    // Within a hair of the end is the end (steps of 1/60 s never add up exactly).
    const p = t <= 0 ? 0 : d <= 0 || t >= d - 1e-9 ? 1 : t / d
    if (p === this.lastP) return
    this.lastP = p
    const e = this.ease(p)
    const tracks = this.tracks
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i]!
      if (!track.dead) write(track, e)
    }
    if (!silent && this.onUpdate) this.system.call(this.owner, this.onUpdate, e, 'tween onUpdate')
  }

  begin(): void {
    this.begun = true
    for (const track of this.tracks) {
      if (!track.fixedFrom) readFrom(track)
      resolveTo(track)
      // A material's opacity shows only when it is transparent.
      const obj = track.obj
      if (track.key === 'opacity' && obj?.isMaterial && !obj.transparent && Math.min(track.from, track.to) < 1) {
        obj.transparent = true
        obj.needsUpdate = true
      }
    }
    this.system.began(this)
  }

  leaves(out: Leaf[]): void {
    out.push(this)
  }
}

class Group extends Node {
  readonly offsets: number[] = []
  constructor(
    system: Tweens,
    owner: Owner | null,
    spec: PlaySpec,
    readonly children: Node[],
    readonly together: boolean,
  ) {
    super(system, owner, spec)
    let at = 0
    let longest = 0
    for (const child of children) {
      this.offsets.push(together ? 0 : at)
      if (!together) at += child.total
      longest = Math.max(longest, child.total)
      if (child.fixed) this.fixed = true
    }
    this.setDuration(together ? longest : at)
  }

  protected inner(t: number, prev: number, silent: boolean): void {
    const children = this.children
    const offsets = this.offsets
    if (t >= prev) {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!
        const s = offsets[i]!
        if (s <= t && s + child.total > prev) child.render(t - s, prev - s, silent)
        else if (s > t) break
      }
    } else {
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i]!
        const s = offsets[i]!
        if (s < prev && s + child.total >= t) child.render(t - s, prev - s, silent)
      }
    }
  }

  leaves(out: Leaf[]): void {
    for (const child of this.children) child.leaves(out)
  }
}

class Call extends Node {
  constructor(
    system: Tweens,
    owner: Owner | null,
    readonly fn: () => void,
  ) {
    super(system, owner, { duration: 0 })
    this.total = 0
  }
  protected inner(t: number, prev: number, silent: boolean): void {
    if (!silent && prev < 0 && t >= 0) this.system.call(this.owner, this.fn, undefined, 'chain step')
  }
  leaves(): void {}
}

class Wait extends Node {
  constructor(system: Tweens, seconds: number) {
    super(system, null, { duration: seconds })
    this.total = seconds
  }
  protected inner(): void {}
  leaves(): void {}
}

// --- handles --------------------------------------------------------------------------------

type State = 'running' | 'paused' | 'done' | 'stopped' | 'dropped'
type Lane = 'frame' | 'fixed' | 'unscaled'

export class TweenImpl implements Tween {
  /** Seconds since it started. */
  time = 0
  /** The time it was last shown at (-1: never). */
  last = -1
  state: State = 'running'
  lane: Lane = 'frame'
  /** The chain or group that took it in (it is then controlled through that). */
  parent: TweenImpl | null = null
  /** In the system's list (false once taken into a group or ended). */
  listed = true
  readonly leafList: Leaf[] = []
  readonly entities: TweenEntity[] = []
  /** Handles of the tree (its own and those of the tweens taken in). */
  readonly handles: TweenImpl[] = [this]
  readonly held: TweenBody[] = []
  private settled: boolean | null = null
  private promise: Promise<boolean> | null = null
  private resolve: ((value: boolean) => void) | null = null

  constructor(
    readonly system: Tweens,
    readonly node: Node,
    readonly owner: Owner | null,
  ) {
    node.handle = this
  }

  /** The handle that controls it (its chain's, when in one). */
  top(): TweenImpl {
    let h: TweenImpl = this
    while (h.parent) h = h.parent
    return h
  }

  get finished(): boolean {
    return this.node.reachedEnd || this.top().state === 'done'
  }
  get playing(): boolean {
    const top = this.top()
    return top.state === 'running'
  }
  pause(): void {
    const top = this.top()
    if (top.state === 'running') top.state = 'paused'
  }
  resume(): void {
    const top = this.top()
    if (top.state === 'paused') top.state = 'running'
  }
  stop(at: TweenStopAt = 'end'): void {
    this.system.stop(this.top(), at)
  }
  finish(): void {
    this.system.finish(this.top())
  }

  settle(value: boolean): void {
    if (this.settled !== null) return
    this.settled = value
    this.resolve?.(value)
  }

  then<A = boolean, B = never>(onFulfilled?: ((value: boolean) => A | PromiseLike<A>) | null, onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    if (!this.promise) {
      this.promise = this.settled !== null ? Promise.resolve(this.settled) : new Promise<boolean>((resolve) => (this.resolve = resolve))
    }
    return this.promise.then(onFulfilled, onRejected)
  }

  toString(): string {
    return `Tween(${this.state})`
  }
}

// --- the system ----------------------------------------------------------------------------

interface Hold {
  count: number
  kind: BodyKind
  entity: TweenEntity
}

const DEFAULT_SECONDS = 0.5

function repeatOf(value: unknown): number {
  if (value === true) return Infinity
  if (typeof value !== 'number' || Number.isNaN(value)) return 0
  if (value < 0 || value === Infinity) return Infinity
  return Math.floor(value)
}

function secondsOf(value: unknown, what: string): number {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(`${what} needs a number of seconds (0 or more), got ${describe(value)}.`)
  return value
}

export class Tweens {
  private list: TweenImpl[] = []
  private dirty = false
  /** Who changes each value: (object, key) -> track. */
  private readonly control = new WeakMap<object, Map<string, Track>>()
  private readonly holds = new Map<TweenBody, Hold>()
  private readonly warned = new Set<string>()

  constructor(private readonly host: TweenHost) {}

  /** Running tweens (not counting those inside chains). */
  get count(): number {
    let n = 0
    for (const h of this.list) if (h.listed && (h.state === 'running' || h.state === 'paused')) n++
    return n
  }

  // --- making tweens ----------------------------------------------------------------------

  tween(target: unknown, to: unknown, options?: TweenOptions): Tween {
    if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
      fail(`game.tween(target, to, options) needs an object to change (entity.position, entity.sprite, a material...), got ${describe(target)}.`)
    }
    const o = (options ?? {}) as TweenOptions & { duration?: number; onComplete?: () => void }
    if (options !== undefined && !isPlainObject(options)) fail(`the third argument is the options, e.g. { seconds: 0.4, ease: 'backOut' } (got ${describe(options)}).`)
    const seconds = o.seconds ?? o.duration ?? DEFAULT_SECONDS
    const owner = currentOwner()
    const leaf = new Leaf(this, owner, {
      duration: secondsOf(seconds, 'seconds'),
      delay: secondsOf(o.delay, 'delay'),
      repeat: repeatOf(o.repeat),
      yoyo: o.yoyo === true,
    })
    leaf.setSeconds(leaf.spec.duration)
    leaf.ease = this.easeOf(o.ease)
    parseTracks(leaf, leaf.tracks, target, to, '')
    if (o.from !== undefined) this.applyFrom(leaf, target, o.from)
    if (leaf.tracks.length === 0) fail(`nothing to change: give the values to tween to, e.g. game.tween(entity.position, { y: 2 }).`)
    leaf.live = leaf.tracks.length
    if (typeof o.onUpdate === 'function') leaf.onUpdate = o.onUpdate
    const onFinish = o.onFinish ?? o.onComplete
    if (typeof onFinish === 'function') leaf.onFinish = onFinish
    // Whose values these are: dropped with the entity; moved in the physics steps when it has a body.
    const entity = this.entityOf(target)
    if (entity) {
      leaf.entity = entity
      const object = entity.object3D
      for (const track of leaf.tracks) {
        const obj = track.obj
        if (obj === object.position || obj === object.rotation || obj === object.quaternion) leaf.moves = true
        else if (obj === object.scale && entity.body) leaf.fixed = true
      }
      if (leaf.moves && entity.body) leaf.fixed = true
    }
    const handle = new TweenImpl(this, leaf, owner)
    leaf.root = handle
    handle.leafList.push(leaf)
    if (entity) handle.entities.push(entity)
    handle.lane = o.unscaled ? 'unscaled' : leaf.fixed ? 'fixed' : 'frame'
    this.list.push(handle)
    return handle
  }

  chain(steps: readonly TweenStep[], options?: TweenGroupOptions): Tween {
    return this.group(steps, options, false, 'chain')
  }

  parallel(steps: readonly TweenStep[], options?: TweenGroupOptions): Tween {
    return this.group(steps, options, true, 'parallel')
  }

  private group(steps: readonly TweenStep[], options: TweenGroupOptions | undefined, together: boolean, name: string): Tween {
    if (!Array.isArray(steps)) {
      throw new TweenError(`game.${name}(steps, options) needs a list of steps: tweens, seconds to wait, functions to call, or lists that run together (got ${describe(steps)}).`)
    }
    const o = (options ?? {}) as TweenGroupOptions & { onComplete?: () => void }
    const owner = currentOwner()
    const taken: TweenImpl[] = []
    const node = this.groupNode(steps, owner, together, name, taken, {
      duration: 0,
      delay: secondsOf(o.delay, 'delay'),
      repeat: repeatOf(o.repeat),
      yoyo: o.yoyo === true,
    })
    const onFinish = o.onFinish ?? o.onComplete
    if (typeof onFinish === 'function') node.onFinish = onFinish
    const handle = new TweenImpl(this, node, owner)
    for (const child of taken) {
      child.parent = handle
      for (const h of child.handles) handle.handles.push(h)
      for (const leaf of child.leafList) {
        handle.leafList.push(leaf)
        leaf.root = handle
      }
      for (const e of child.entities) if (!handle.entities.includes(e)) handle.entities.push(e)
    }
    handle.lane = o.unscaled ? 'unscaled' : node.fixed ? 'fixed' : 'frame'
    this.list.push(handle)
    return handle
  }

  private groupNode(steps: readonly TweenStep[], owner: Owner | null, together: boolean, name: string, taken: TweenImpl[], spec: PlaySpec): Group {
    const children: Node[] = []
    for (const step of steps) {
      if (step instanceof TweenImpl) {
        if (step.parent || step.last !== -1 || step.state !== 'running' || !step.listed) {
          throw new TweenError(`game.${name}: a tween can be in only one chain, written inside its list (e.g. game.${name}([game.tween(...), 0.5, game.tween(...)])), before it has started.`)
        }
        step.listed = false
        this.dirty = true
        taken.push(step)
        children.push(step.node)
      } else if (typeof step === 'number') {
        children.push(new Wait(this, secondsOf(step, `game.${name}: a wait`)))
      } else if (typeof step === 'function') {
        children.push(new Call(this, owner, step as () => void))
      } else if (Array.isArray(step)) {
        children.push(this.groupNode(step, owner, true, name, taken, { duration: 0 }))
      } else {
        throw new TweenError(`game.${name}: a step is a tween, a number of seconds, a function or a list (run together), got ${describe(step)}.`)
      }
    }
    return new Group(this, owner, spec, children, together)
  }

  private applyFrom(leaf: Leaf, target: unknown, from: unknown): void {
    const starts: Track[] = []
    parseTracks(leaf, starts, target, from, '')
    for (const start of starts) {
      let track = leaf.tracks.find((t) => t.obj === start.obj && t.key === start.key && t.kind === start.kind)
      if (!track) {
        // Only in `from`: it tweens back to where it is now.
        track = newTrack(leaf, start.kind, start.obj, start.key)
        track.unit = start.unit
        track.fromC = start.kind === Kind.Color || start.kind === Kind.ColorText ? new Color() : null
        track.fromQ = start.kind === Kind.Quaternion ? new Quaternion() : null
        readFrom(track)
        track.to = track.from
        track.toC = track.fromC ? track.fromC.clone() : null
        track.toQ = track.fromQ ? track.fromQ.clone() : null
        leaf.tracks.push(track)
      }
      // The start, relative to the value now.
      readFrom(track)
      if (start.kind === Kind.Color || start.kind === Kind.ColorText) track.fromC = start.toC
      else if (start.kind === Kind.Quaternion) track.fromQ = start.toQ
      else {
        start.from = track.from
        resolveTo(start)
        track.from = start.to
        if (start.unit && !track.unit) track.unit = start.unit
      }
      track.fixedFrom = true
      // Shown at once (a pop-in starts invisible, not for a frame at full size).
      write(track, 0)
    }
  }

  private easeOf(ease: unknown): EaseFunction {
    if (typeof ease === 'function') return ease as EaseFunction
    if (ease === undefined) return easeFunction('smooth')!
    const fn = typeof ease === 'string' ? easeFunction(ease) : null
    if (fn) return fn
    const key = String(ease)
    if (!this.warned.has(key)) {
      this.warned.add(key)
      this.host.warn(`game.tween: there is no ease ${describe(ease)}; using "smooth". Eases: ${EASE_NAMES.join(', ')} (or a function of t from 0 to 1).`)
    }
    return easeFunction('smooth')!
  }

  /** The entity a tweened value belongs to (its transform, sprite, light, mesh, material...), or null. */
  entityOf(target: unknown): TweenEntity | null {
    if (!target || typeof target !== 'object' || isPlainObject(target) || isElement(target)) return null
    for (const e of this.host.entities() as Iterable<TweenEntity>) {
      if (target === e) return e
      const o: Object3D = e.object3D
      if (target === o || target === o.position || target === o.rotation || target === o.quaternion || target === o.scale) return e
      if (target === e.sprite || target === e.model || target === e.effect || target === e.splat || target === e.camera) return e
      const light: { color?: unknown } | null | undefined = e.light
      if (light && (target === light || target === light.color)) return e
      const material = e.mesh?.material as { color?: unknown; emissive?: unknown } | undefined
      if (e.mesh && (target === e.mesh || target === material || (material && (target === material.color || target === material.emissive)))) return e
    }
    return null
  }

  // --- running -----------------------------------------------------------------------------

  /** A leaf started: hold its body, take its values over from other tweens. */
  began(leaf: Leaf): void {
    const root = leaf.root
    const body = leaf.entity?.body
    if (leaf.moves && body && root && !root.held.includes(body) && body.kind !== 'kinematic' && !body.character) {
      this.hold(body, leaf.entity!)
      root.held.push(body)
    }
    for (const track of leaf.tracks) {
      let map = this.control.get(track.obj)
      if (!map) this.control.set(track.obj, (map = new Map()))
      const other = map.get(track.key)
      if (other && other !== track && !other.dead && other.leaf.root !== root) {
        other.dead = true
        const otherLeaf = other.leaf
        otherLeaf.live--
        const otherRoot = otherLeaf.root
        // A lone tween with nothing left to change has been replaced.
        if (otherLeaf.live === 0 && otherRoot && otherRoot.node === otherLeaf) this.end(otherRoot, 'stopped')
      }
      map.set(track.key, track)
    }
  }

  /**
   * Something else moves this object for a while (a sequence, runtime/sequence.ts): a dynamic or
   * static body is held kinematic as a tween would hold it (shared with tweens). Returns the release.
   */
  holdBody(entity: TweenEntity): () => void {
    const body = entity.body
    if (!body || body.kind === 'kinematic' || body.character) return () => undefined
    this.hold(body, entity)
    let released = false
    return () => {
      if (released) return
      released = true
      this.release(body)
    }
  }

  /** Something else changes this value now (a sequence): a tween changing it stops changing it. */
  takeOver(obj: object, key: string): void {
    const track = this.control.get(obj)?.get(key)
    if (!track || track.dead) return
    track.dead = true
    const leaf = track.leaf
    leaf.live--
    this.control.get(obj)!.delete(key)
    const root = leaf.root
    if (leaf.live === 0 && root && root.node === leaf) this.end(root, 'stopped')
  }

  private hold(body: TweenBody, entity: TweenEntity): void {
    const hold = this.holds.get(body)
    if (hold) {
      hold.count++
      return
    }
    this.holds.set(body, { count: 1, kind: body.kind, entity })
    body.kind = 'kinematic'
  }

  private release(body: TweenBody): void {
    const hold = this.holds.get(body)
    if (!hold || --hold.count > 0) return
    this.holds.delete(body)
    if (hold.entity.destroyed || body.kind !== 'kinematic') return
    // Moving on as it moved (a dynamic body), or staying put (static).
    const v = body.raw.linvel()
    const w = body.raw.angvel()
    body.kind = hold.kind
    if (hold.kind === 'dynamic') {
      body.velocity.set(v.x, v.y, v.z)
      body.angularVelocity.set(w.x, w.y, w.z)
      body.raw.setLinvel(v, true)
      body.raw.setAngvel(w, true)
    }
  }

  /** Runs a callback as the code that made the tween (its errors are reported there). */
  call(owner: Owner | null, fn: (arg?: any) => unknown, arg: unknown, hook: string): void {
    if (owner) {
      if (owner.live) runAs(owner, hook, fn, arg)
    } else fn(arg)
  }

  /** One fixed physics step (game time): tweens that move bodies. */
  fixedStep(dt: number): void {
    this.advanceLane('fixed', dt)
  }

  /** Once a frame after the fixed steps: everything else (`dt` game time, `realDt` real time). */
  frame(dt: number, realDt: number): void {
    this.advanceLane('frame', dt)
    this.advanceLane('unscaled', realDt)
    this.compact()
  }

  /** A frame while the game is paused: only real-time (`unscaled`) tweens run. */
  pausedFrame(realDt: number): void {
    this.advanceLane('unscaled', realDt)
    this.compact()
  }

  private advanceLane(lane: Lane, dt: number): void {
    const list = this.list
    // Tweens made meanwhile start next time.
    const count = list.length
    for (let i = 0; i < count; i++) {
      const h = list[i]!
      if (!h.listed || h.lane !== lane) continue
      if (h.state !== 'running') {
        if (h.state === 'paused') this.check(h)
        continue
      }
      if (!this.check(h)) continue
      try {
        h.time += dt
        // Steps of 1/60 s add up to a hair under a whole number of seconds: that is the end.
        const total = h.node.total
        if (h.time < total && h.time > total - 1e-9) h.time = total
        h.node.render(h.time, h.last, false)
        h.last = h.time
        if (h.state === 'running' && h.time >= h.node.total) this.complete(h)
      } catch (error) {
        if (h.owner) h.owner.fail(error, 'tween')
        else this.host.warn(`A tween failed: ${error instanceof Error ? error.message : String(error)}`)
        this.end(h, 'dropped')
      }
    }
  }

  /** False when the tween ended: an object it changes was destroyed, or the code that made it is gone. */
  private check(h: TweenImpl): boolean {
    const entities = h.entities
    for (let i = 0; i < entities.length; i++) {
      if (entities[i]!.destroyed) {
        this.end(h, 'dropped')
        return false
      }
    }
    if (h.owner && !h.owner.live) {
      // Its maker is gone but the values stay in the game: leave them at the end, not half-way.
      this.seekEnd(h, true)
      this.end(h, 'dropped')
      return false
    }
    return true
  }

  private complete(h: TweenImpl): void {
    this.end(h, 'done')
  }

  stop(h: TweenImpl, at: TweenStopAt): void {
    if (h.state !== 'running' && h.state !== 'paused') return
    if (at === 'end') this.seekEnd(h, true)
    else if (at === 'start') {
      if (h.last > -1) h.node.render(-1, h.last, true)
      h.time = h.last = 0
    } else if (at !== 'here') fail(`stop(at) takes 'end', 'start' or 'here' (got ${describe(at)}).`)
    this.end(h, 'stopped')
  }

  finish(h: TweenImpl): void {
    if (h.state !== 'running' && h.state !== 'paused') return
    const reached = h.node.reachedEnd
    this.seekEnd(h, false)
    // A tween that repeats forever has no end of its own: it rests, and counts as finished.
    if (!reached && !h.node.reachedEnd) {
      h.node.reachedEnd = true
      if (h.node.onFinish) this.call(h.owner, h.node.onFinish, undefined, 'tween onFinish')
    }
    this.end(h, 'done')
  }

  /** Shows the tween at its end: the last play's end, or for one that loops forever, where its loop rests. */
  private seekEnd(h: TweenImpl, silent: boolean): void {
    let target = h.node.total
    if (!Number.isFinite(target)) target = this.restTime(h)
    if (!Number.isFinite(target)) return
    h.node.render(target, h.last, silent)
    h.time = h.last = target
  }

  private restTime(h: TweenImpl): number {
    const spec = h.node.spec
    const d = spec.duration
    if (!Number.isFinite(d) || d <= 0) return Infinity
    const delay = spec.delay ?? 0
    const period = spec.yoyo ? 2 * d : d
    const played = Math.max(0, h.time - delay)
    return delay + Math.max(1, Math.ceil(played / period - 1e-9)) * period
  }

  /** Ends a tween: frees its bodies and values, settles its promise (never when dropped with its object). */
  private end(h: TweenImpl, state: 'done' | 'stopped' | 'dropped'): void {
    if (h.state === 'done' || h.state === 'stopped' || h.state === 'dropped') return
    h.state = state
    h.listed = false
    this.dirty = true
    for (const body of h.held) this.release(body)
    h.held.length = 0
    for (const leaf of h.leafList) {
      for (const track of leaf.tracks) {
        const map = this.control.get(track.obj)
        if (map && map.get(track.key) === track) map.delete(track.key)
      }
    }
    if (state === 'dropped') return
    for (const handle of h.handles) {
      if (handle === h) handle.settle(state === 'done')
      else handle.settle(handle.node.reachedEnd)
    }
  }

  private compact(): void {
    if (!this.dirty) return
    this.dirty = false
    const list = this.list
    let j = 0
    for (let i = 0; i < list.length; i++) {
      const h = list[i]!
      if (h.listed) list[j++] = h
    }
    list.length = j
  }

  /** Forgets every tween without touching values (the game stopped). */
  clear(): void {
    for (const h of this.list) {
      if (h.listed) {
        for (const body of h.held) this.release(body)
        h.held.length = 0
        h.listed = false
        h.state = 'dropped'
      }
    }
    this.list = []
    this.dirty = false
  }
}

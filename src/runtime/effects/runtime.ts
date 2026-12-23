/**
 * Effects while the game runs: the `effect` component of an entity
 * (`entity.effect`) and `game.effects` (one-shots spawned by code that clean
 * themselves up, effects attached to moving things or a character's bone).
 * Both draw through EffectsHost, like the editor.
 */
import { Group, Object3D, Vector3 } from 'three'
import { EffectComponentSchema, type EffectComponent, type EffectDoc } from '@shared/effects/format'
import { BUILTIN_EFFECT_IDS, builtinEffect } from '@shared/effects/library'
import { MAX_WIND } from '@shared/effects/weather'
import type { EffectAssets } from './assets'
import type { EffectsHost } from './host'
import { EffectView, type BeamTarget } from './view'
import type { Effects, EffectPlayer, EffectTarget, SpawnedEffect, SpawnEffectOptions, WindSettings } from './api'
import type { SpawnOrigin } from '@shared/play'
import { grabPicture, LivePictureSource, picturePart, pictureSourceFor, type PictureGrab } from './sprite-source'
import type { PictureSource } from './source'
import { PictureRemnant } from './remnant'

/** Resolves "explosion" to "builtin:explosion"; paths stay as they are. */
export function effectRef(name: string): string {
  if (typeof name !== 'string' || !name) throw new TypeError('An effect name is needed: a built-in like "explosion" or a project file like "effects/fire.effect.json".')
  if (name.startsWith('builtin:') || name.includes('/') || name.endsWith('.json')) return name
  return `builtin:${name}`
}

/** Edit distance, for "did you mean" on a mistyped effect name. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]!
}

/** Built-ins that break a picture into its pieces (for entity.breakApart). */
function pictureBuiltins(): string[] {
  return BUILTIN_EFFECT_IDS.filter((id) => {
    const doc = builtinEffect(id)
    return !!doc && !!picturePart(doc)
  })
}

/**
 * The problem with an effect name that names no built-in (`builtin:portal-suck`), with the closest
 * names, or null when it is a built-in or a project file (a missing file is reported when it loads).
 */
export function unknownEffectProblem(ref: string, caller: string, pictureOnly = false): string | null {
  if (!ref.startsWith('builtin:')) return null
  const id = ref.slice('builtin:'.length)
  if (builtinEffect(id)) return null
  const pool = pictureOnly ? pictureBuiltins() : [...BUILTIN_EFFECT_IDS]
  const close = pool
    .map((name) => ({ name, d: Math.min(distance(id, name), name.includes(id) || id.includes(name) ? 1 : Infinity) }))
    .filter((c) => c.d <= Math.max(2, Math.floor(id.length / 3)))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((c) => `"${c.name}"`)
  const hint = close.length ? ` Did you mean ${close.join(' or ')}?` : ''
  const list = pictureOnly ? ` Built-ins that break a picture: ${pool.map((n) => `"${n}"`).join(', ')}, or a project effect with a \`shape: "picture"\` part.` : ' Use a built-in from the effect library (game.effects.builtins lists them) or a project file like "effects/fire.effect.json".'
  return `${caller}: there is no built-in effect "${id}", so nothing plays.${hint}${list}`
}

export interface EffectContext {
  assets: EffectAssets
  host: EffectsHost
  /** Pixels per meter for pixel-art effects (2D scenes), 0 for smooth ones. */
  pixelsPerUnit(style: EffectComponent['style']): number
  warn(message: string): void
  /** An object of the scene by id or name (beam targets), or null. */
  findObject?(ref: string): Object3D | null
}

/** The picture an effect's picture parts break (`shape: "picture"`), when it is not its owner's own sprite. */
export interface PictureOptions {
  /** A snapshot (game code, behaviors: the object may be gone next frame); null: no picture at all. */
  grab?: PictureGrab | null
  /** Pieces go once, in order (breakApart). */
  once?: boolean
  /** The object is gone: the effect draws what is left of its picture, dissolving as the pieces leave. */
  remnant?: boolean
  /** Called with each source made (breakApart links the sprite's dissolve to it). */
  onSource?: (source: PictureSource | null, doc: EffectDoc | null) => void
}

/** Finds a model bone of an object (entity.model.bone), or null. */
type BoneSource = { bone(name: string): Object3D | null } | null | undefined

/** Plays one effect: makes its view when the document is ready, keeps it attached, and stops/starts it. */
export class EffectPlayback implements EffectPlayer {
  view: EffectView | null = null
  private doc: EffectDoc | null = null
  private wantPlaying: boolean
  private unsubscribe: (() => void) | null = null
  private disposed = false
  /** Holds the view under the owner (or its bone). */
  readonly anchor = new Group()
  private _amount: number
  private _speed: number
  /** Called after the view is (re)built (the editor makes its still frame here). */
  onView: ((view: EffectView) => void) | null = null
  /** Where its beams go, as given, and what that is now (an object or a world point). */
  private _target: EffectTarget | null = null
  private resolved: BeamTarget | null = null
  /** A target named but not found yet (asked again now and then). */
  private pending: string | null = null
  private pendingWait = 0
  /** A target given as a point from the owner (the component's [x, y, z]). */
  private targetPoint: Object3D | null = null
  /**
   * The picture its picture parts break (`shape: "picture"`): a snapshot given when it was spawned
   * (`source`), else the owner's own sprite, live; null: none (those parts come from a ball).
   */
  grab: PictureGrab | null | undefined = undefined
  /** Pieces go once, in order (breakApart), instead of breaking again each cycle. */
  breakOnce = false
  /** The picture its parts break now (made with the view). */
  source: PictureSource | null = null
  private remnantWanted = false
  private remnant: PictureRemnant | null = null
  /** Called with each new source (breakApart links the sprite's dissolve to it). */
  onSource: ((source: PictureSource | null, doc: EffectDoc | null) => void) | null = null

  constructor(
    readonly name: string,
    private readonly owner: Object3D,
    private settings: EffectComponent,
    private readonly context: EffectContext,
    private readonly bones: () => BoneSource,
    autoplay: boolean,
    picture: PictureOptions = {},
  ) {
    if (picture.grab !== undefined) this.grab = picture.grab
    this.breakOnce = !!picture.once
    this.remnantWanted = !!picture.remnant
    this.onSource = picture.onSource ?? null
    this.anchor.name = 'Effect'
    this.anchor.userData.effectPart = true
    // The paused game's click finds who plays the particles under it (edit/particles.ts).
    this.anchor.userData.effectPlayback = this
    this.wantPlaying = autoplay
    this._amount = settings.amount
    this._speed = settings.speed
    owner.add(this.anchor)
    if (settings.target !== undefined) this.setComponentTarget(settings.target)
    const ref = name
    const cached = context.assets.get(ref)
    if (cached !== undefined) this.useDoc(cached)
    else void context.assets.load(ref).then((doc) => this.useDoc(doc))
    this.unsubscribe = context.assets.subscribe(ref, (doc) => this.useDoc(doc))
  }

  private useDoc(doc: EffectDoc | null): void {
    if (this.disposed) return
    this.doc = doc
    // An effect that could not load breaks nothing (breakApart then lets the object go at once).
    if (!doc) this.onSource?.(null, null)
    this.rebuild()
  }

  private rebuild(): void {
    this.remnant?.dispose()
    this.remnant = null
    if (this.view) {
      this.context.host.remove(this.view)
      this.view.dispose()
      this.view = null
    }
    const doc = this.doc
    if (!doc) return
    const s = this.settings
    this.source = this.pictureSource(doc)
    this.onSource?.(this.source, doc)
    const view = new EffectView(doc, {
      source: this.source,
      amount: this._amount,
      size: s.size,
      color: s.color,
      loop: s.loop,
      seed: s.seed ?? (Math.random() * 2 ** 31) | 0,
      light: s.light,
      props: s.props,
      pooledLight: true,
      pixelsPerUnit: this.context.pixelsPerUnit(s.style),
      pictures: this.context.assets.pictures,
    })
    this.anchor.add(view.object)
    // The object is gone: what is left of its picture stays where it was until its last piece left.
    if (this.remnantWanted && this.grab && this.source && this.source.count > 0) {
      const remnant = new PictureRemnant(this.grab)
      view.object.add(remnant.mesh)
      const before = this.source.onProgress
      this.source.onProgress = (share) => {
        before?.(share)
        remnant.setBroken(share)
      }
      this.remnant = remnant
    }
    view.timeScale = this._speed
    view.target = this.resolved
    this.view = view
    this.context.host.add(view, doc.extent * s.size)
    if (!this.wantPlaying) view.sim.stop()
    // Prewarm only what really loops here: a one-shot play of a looping effect starts at its beginning
    // (warming it would run its one cycle before the first frame).
    else if (doc.prewarm && view.sim.loop) {
      this.anchor.updateWorldMatrix(true, false)
      this.context.host.warm(view, Math.min(6, Math.max(doc.duration, maxLifetime(doc))))
    }
    this.onView?.(view)
  }

  /** The picture its picture parts break: the one it was given, else its owner's sprite as it is drawn. */
  private pictureSource(doc: EffectDoc): PictureSource | null {
    const part = picturePart(doc)
    if (!part) return null
    if (this.grab === null) return null
    if (this.grab) return pictureSourceFor(this.grab, doc, this.breakOnce)
    return new LivePictureSource(this.owner, part)
  }

  get target(): EffectTarget | null {
    return this._target
  }

  set target(value: EffectTarget | null) {
    this._target = value ?? null
    this.resolveTarget()
  }

  /** The component's target: an object's id or name, or a point from the owner. */
  private setComponentTarget(target: EffectComponent['target']): void {
    if (Array.isArray(target)) {
      this.targetPoint ??= new Object3D()
      this.targetPoint.name = 'Effect target'
      this.targetPoint.position.set(target[0], target[1], target[2])
      if (this.targetPoint.parent !== this.owner) this.owner.add(this.targetPoint)
      this.target = this.targetPoint
    } else {
      this.targetPoint?.removeFromParent()
      this.target = target ?? null
    }
  }

  private resolveTarget(): void {
    const t = this._target
    let resolved: BeamTarget | null = null
    this.pending = null
    if (typeof t === 'string') {
      resolved = this.context.findObject?.(t) ?? null
      if (!resolved) this.pending = t
    } else if (Array.isArray(t)) {
      if (t.length !== 3 || !t.every((v) => Number.isFinite(v))) throw new TypeError('effect.target: a point is [x, y, z] in meters.')
      resolved = new Vector3(t[0], t[1], t[2])
    } else if (t && (t as Vector3).isVector3) resolved = t as Vector3
    else if (t && (t as Object3D).isObject3D) resolved = t as Object3D
    else if (t && typeof t === 'object' && (t as { object3D?: Object3D }).object3D) resolved = (t as { object3D: Object3D }).object3D
    else if (t !== null) throw new TypeError('effect.target is an object, its id or name, a point [x, y, z], or null.')
    this.resolved = resolved
    if (this.view) this.view.target = resolved
  }

  /** Keeps the view on its bone (models load later and may be replaced). */
  follow(): void {
    // A named target that was not there yet (spawned later): asked again every few frames.
    if (this.pending && ++this.pendingWait >= 15) {
      this.pendingWait = 0
      const found = this.context.findObject?.(this.pending) ?? null
      if (found) {
        this.pending = null
        this.resolved = found
        if (this.view) this.view.target = found
      }
    }
    const bone = this.settings.bone
    if (!bone) return
    const target = this.bones()?.bone(bone) ?? this.owner
    if (this.anchor.parent !== target) target.add(this.anchor)
  }

  get playing(): boolean {
    return !!this.view?.sim.playing
  }

  get particles(): number {
    return this.view?.sim.alive ?? 0
  }

  get finished(): boolean {
    return !!this.view && this.view.sim.finished
  }

  get amount(): number {
    return this._amount
  }

  set amount(value: number) {
    const v = Number(value)
    if (!Number.isFinite(v) || v < 0) throw new RangeError('effect.amount must be 0 or more.')
    this._amount = v
    if (this.view) (this.view.sim as { amount: number }).amount = v
  }

  get speed(): number {
    return this._speed
  }

  set speed(value: number) {
    const v = Number(value)
    if (!Number.isFinite(v) || v < 0) throw new RangeError("effect.speed must be 0 or more.")
    this._speed = v
    if (this.view) this.view.timeScale = v
  }

  play(): void {
    this.wantPlaying = true
    if (!this.view) return
    if (!this.view.sim.playing || !this.view.doc.loop) this.view.sim.restart()
  }

  stop(): void {
    this.wantPlaying = false
    this.view?.sim.stop()
  }

  clear(): void {
    this.view?.sim.clear()
  }

  burst(count = 20): void {
    const n = Number(count)
    if (!Number.isFinite(n) || n < 0) throw new RangeError('effect.burst(count) needs a count of 0 or more.')
    if (!this.view) return
    this.anchor.updateWorldMatrix(true, false)
    this.context.host.burst(this.view, Math.min(100_000, n))
  }

  /** Changes the component's settings (game code or a hot reload). */
  apply(settings: EffectComponent): void {
    const rebuild = settings.size !== this.settings.size || settings.color !== this.settings.color || settings.style !== this.settings.style || settings.light !== this.settings.light || settings.loop !== this.settings.loop || settings.props !== this.settings.props
    const retarget = JSON.stringify(settings.target ?? null) !== JSON.stringify(this.settings.target ?? null)
    this.settings = settings
    this._amount = settings.amount
    this._speed = settings.speed
    if (retarget) this.setComponentTarget(settings.target)
    if (this.view) this.view.timeScale = settings.speed
    if (rebuild) this.rebuild()
    else if (this.view) (this.view.sim as { amount: number }).amount = settings.amount
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribe?.()
    this.remnant?.dispose()
    this.remnant = null
    if (this.view) {
      this.context.host.remove(this.view)
      this.view.dispose()
      this.view = null
    }
    this.anchor.removeFromParent()
    this.targetPoint?.removeFromParent()
  }
}

export function maxLifetime(doc: EffectDoc): number {
  let m = 0
  for (const e of doc.emitters) m = Math.max(m, typeof e.lifetime === 'number' ? e.lifetime : Math.max(...e.lifetime))
  return m
}

/** The `effect` component of an entity: `entity.effect`. */
export class EffectImpl extends EffectPlayback {
  constructor(owner: Object3D, component: unknown, context: EffectContext, bones: () => BoneSource) {
    const parsed = EffectComponentSchema.safeParse(component ?? {})
    const settings = parsed.success ? parsed.data : EffectComponentSchema.parse({})
    if (!parsed.success) context.warn(`The effect component is not valid (${parsed.error.issues[0]?.message ?? 'bad value'}); using the defaults.`)
    super(settings.effect, owner, settings, context, bones, settings.autoplay)
  }
}

// --- game.effects ---------------------------------------------------------------------------------

let spawnedCount = 0

/** An effect game code spawned (`game.effects.spawn`). */
export class Spawned extends EffectPlayback implements SpawnedEffect {
  destroyed = false
  remaining: number
  /** Its name in the paused game's picks while it plays ("effect-3"; it is not an object of the scene). */
  readonly pickId = `effect-${++spawnedCount}`
  /** What spawned it: the behavior whose code ran (and its setting naming the effect), else the game's own code. */
  origin: SpawnOrigin | null = null

  constructor(name: string, owner: Object3D, settings: EffectComponent, context: EffectContext, bones: () => BoneSource, duration: number | undefined, picture: PictureOptions = {}) {
    super(name, owner, settings, context, bones, true, picture)
    this.remaining = duration ?? Infinity
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.dispose()
  }
}

export class EffectsManager implements Effects {
  private readonly spawned = new Set<Spawned>()
  readonly builtins = BUILTIN_EFFECT_IDS.map((id) => `builtin:${id}`)
  private windOverride: WindSettings | null = null
  /** Called for every effect code spawns (sound plays the sound the effect carries). */
  onSpawn: ((effect: string, anchor: Object3D, alive: () => boolean) => void) | null = null
  /** Where a spawn comes from (the game sets it: the behavior running now), kept for the paused game's click. */
  originOf: ((effect: string) => SpawnOrigin | null) | null = null
  /** Effects built once while the scene loads (`warm`): kept, not drawn, until the scene ends. */
  private readonly warmed = new Map<string, EffectView>()
  private readonly warmGroup = new Group()

  constructor(
    private readonly context: EffectContext,
    /** Where spawned effects without an object to follow go (the scene root). */
    private readonly root: () => Object3D,
  ) {}

  get count(): number {
    return this.context.host.size
  }

  get wind(): WindSettings {
    if (this.windOverride) return { ...this.windOverride }
    const w = this.context.host.wind
    const speed = Math.hypot(w.x, w.z)
    return { strength: w.strength, direction: speed > 0 ? (Math.atan2(w.x, -w.z) * 180) / Math.PI : 0 }
  }

  set wind(value: WindSettings) {
    if (!value || typeof value !== 'object') throw new TypeError('game.effects.wind = { strength: 0..1, direction: degrees }')
    const strength = Math.min(1, Math.max(0, Number(value.strength) || 0))
    const direction = Number(value.direction) || 0
    this.windOverride = { strength, direction }
    const speed = strength * strength * MAX_WIND
    const a = (direction * Math.PI) / 180
    this.context.host.setWind({ x: Math.sin(a) * speed, z: -Math.cos(a) * speed, strength })
  }

  /** Effect names already reported as unknown (once each, not every spawn). */
  private readonly reported = new Set<string>()

  private reportUnknown(ref: string, caller: string, pictureOnly = false): void {
    if (this.reported.has(ref)) return
    const problem = unknownEffectProblem(ref, caller, pictureOnly)
    if (!problem) return
    this.reported.add(ref)
    this.context.warn(problem)
  }

  spawn(effect: string, positionOrOptions?: Vector3 | [number, number, number] | SpawnEffectOptions, maybeOptions?: SpawnEffectOptions): SpawnedEffect {
    const ref = effectRef(effect)
    this.reportUnknown(ref, `game.effects.spawn("${effect}")`)
    let options: SpawnEffectOptions = maybeOptions ?? {}
    if (positionOrOptions instanceof Vector3 || Array.isArray(positionOrOptions)) options = { ...options, position: positionOrOptions }
    else if (positionOrOptions && typeof positionOrOptions === 'object') options = { ...positionOrOptions, ...options }
    const settings = EffectComponentSchema.parse({
      effect: ref,
      size: options.size ?? 1,
      amount: options.amount ?? 1,
      speed: options.speed ?? 1,
      ...(options.color ? { color: options.color } : {}),
      ...(options.loop !== undefined ? { loop: options.loop } : {}),
      light: options.light ?? true,
      ...(options.bone ? { bone: options.bone } : {}),
      ...(options.seed !== undefined ? { seed: options.seed } : {}),
    })
    // `from`: an object to follow (like attach) or a world point (like position).
    const from = options.from
    if (from && !Array.isArray(from) && !(from as Vector3).isVector3 && (from as { object3D?: Object3D }).object3D) options = { ...options, attach: options.attach ?? (from as { object3D: Object3D }) }
    else if (from) options = { ...options, position: options.position ?? (from as Vector3 | [number, number, number]) }
    const attach = options.attach ?? null
    // A spawn with nothing saying how long it lasts (no duration, no loop, not attached) is a one-shot,
    // as spawn promises: a looping effect (magic-sparkle, portal, heal...) plays one cycle and is removed,
    // instead of staying wherever a coin was picked up. `loop: true`, a `duration` or `attach` keep it going.
    if (settings.loop === undefined && options.duration === undefined && !attach) settings.loop = false
    const owner = attach?.object3D ?? this.root()
    const model = attach?.model as BoneSource
    // `source`: the object whose picture its picture parts break, as it is now (it may be gone next frame).
    const picture: PictureOptions = (options as { picture?: PictureOptions }).picture ?? {}
    if ((options as { picture?: PictureOptions }).picture) {
      // breakApart: its own picture, already taken.
    } else if (options.source) {
      const object = (options.source as { object3D?: Object3D }).object3D ?? ((options.source as Object3D).isObject3D ? (options.source as Object3D) : null)
      if (!object) throw new TypeError('effects.spawn(..., { source }): the source is an object (an entity) whose picture the effect breaks into pieces.')
      picture.grab = grabPicture(object, true)
      picture.remnant = true
    } else if (!attach) picture.grab = null
    const spawned = new Spawned(ref, owner, settings, this.context, () => model, options.duration, picture)
    spawned.origin = this.originOf?.(ref) ?? null
    if (options.to !== undefined) spawned.target = options.to
    const anchor = spawned.anchor
    if (options.position) {
      const p = options.position instanceof Vector3 ? options.position : new Vector3(...options.position)
      if (attach) {
        // A world position next to an attached object: keep it as an offset from the object.
        owner.updateWorldMatrix(true, false)
        anchor.position.copy(owner.worldToLocal(p.clone()))
      } else anchor.position.copy(p)
    }
    if (options.rotation) anchor.rotation.set(options.rotation[0], options.rotation[1], options.rotation[2])
    anchor.updateMatrixWorld(true)
    this.spawned.add(spawned)
    this.onSpawn?.(ref, anchor, () => !spawned.destroyed && (spawned.playing || spawned.particles > 0))
    return spawned
  }

  /**
   * Builds each effect once while the scene loads, so its first spawn neither
   * builds its particle textures nor compiles its shader in the middle of
   * play. The views go in the scene (empty: nothing is drawn) until
   * `endWarm`, so the scene's background shader compile includes them; they
   * are kept (not drawn) until the scene ends, which keeps their compiled
   * shaders for the real spawns.
   */
  async warm(names: readonly string[]): Promise<void> {
    const refs = [...new Set(names.map((n) => effectRef(n)))].filter((r) => !this.warmed.has(r))
    const docs = await Promise.all(refs.map((r) => this.context.assets.load(r).catch(() => null)))
    // Their own pictures too, so the first spawn shows them at once.
    await Promise.all(docs.map((doc) => (doc ? this.context.assets.pictures.load(doc).catch(() => undefined) : undefined)))
    const style = EffectComponentSchema.parse({}).style
    this.warmGroup.name = 'Effects warming up'
    for (const [i, ref] of refs.entries()) {
      const doc = docs[i]
      if (!doc) continue
      // No light of its own (a new point light would recompile every lit material); light comes from the pool when spawned.
      const view = new EffectView(doc, { seed: 1, light: false, pooledLight: true, pixelsPerUnit: this.context.pixelsPerUnit(style), pictures: this.context.assets.pictures })
      view.sim.stop()
      this.warmGroup.add(view.object)
      this.warmed.set(ref, view)
    }
    if (this.warmGroup.children.length && !this.warmGroup.parent) this.root().add(this.warmGroup)
  }

  /** The warmed effects (for compiling them where the scene's own compile doesn't reach). */
  get warming(): Object3D {
    return this.warmGroup
  }

  /** The warmed effects leave the scene (their shaders stay compiled until the scene ends). */
  endWarm(): void {
    this.warmGroup.removeFromParent()
  }

  /** Some effect of this scene gives light (known ahead: its shaders keep places for it, render/light-room.ts). */
  get givesLight(): boolean {
    for (const view of this.warmed.values()) if (view.doc.light) return true
    for (const view of this.context.host.views()) if (view.doc.light) return true
    return false
  }

  /** Effects warmed for this scene (tests, the play report). */
  get warmedCount(): number {
    return this.warmed.size
  }

  /** Objects whose picture finished breaking apart: removed at the start of the next frame (never mid-draw). */
  private readonly broken: (() => void)[] = []

  /**
   * Breaks an object into the pieces of its picture (`entity.breakApart`): plays `effect` with the object's
   * picture as it is now; its sprite dissolves in step as pieces go (all at once for a burst, piece by piece for
   * a crumble), and `done` runs once the last piece went (at once when the effect breaks no picture).
   */
  breakApart(effect: string, object: Object3D, options: { size?: number; color?: string }, progress: (share: number) => void, done: () => void): SpawnedEffect {
    this.reportUnknown(effectRef(effect), `entity.breakApart("${effect}")`, true)
    const grab = grabPicture(object, true)
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      this.broken.push(done)
    }
    object.updateWorldMatrix(true, false)
    const where = new Vector3().setFromMatrixPosition(object.matrixWorld)
    return this.spawn(effect, where, {
      ...(options.size !== undefined ? { size: options.size } : {}),
      ...(options.color ? { color: options.color } : {}),
      light: false,
      picture: {
        grab,
        once: true,
        onSource: (source: PictureSource | null) => {
          if (!source || source.count === 0) return finish()
          source.onProgress = (share: number) => {
            if (finished) return
            progress(share)
            if (share >= 1) finish()
          }
        },
      },
    } as SpawnEffectOptions)
  }

  /** Each frame: follow bones, time limits, and remove finished one-shots. */
  update(dt: number): void {
    if (this.broken.length) for (const done of this.broken.splice(0)) done()
    for (const s of this.spawned) {
      if (s.destroyed) {
        this.spawned.delete(s)
        continue
      }
      s.follow()
      if (Number.isFinite(s.remaining)) {
        s.remaining -= dt
        if (s.remaining <= 0 && s.playing) s.stop()
      }
      if (s.finished) {
        s.destroy()
        this.spawned.delete(s)
      }
    }
  }

  /** The scene ended. */
  clear(): void {
    for (const s of this.spawned) s.destroy()
    this.spawned.clear()
    this.broken.length = 0
    this.windOverride = null
    this.warmGroup.removeFromParent()
    for (const view of this.warmed.values()) {
      view.object.removeFromParent()
      view.dispose()
    }
    this.warmed.clear()
  }
}

/**
 * `entity.sprite`: the game-code face of a sprite component. Wraps the
 * shared `SpriteView` (render/sprites) and keeps the entity's component data
 * in step, so `clone()` and snapshots see the current image, flips, tint and
 * animation.
 */
import { Vector3, type BufferGeometry, type Material, type Mesh } from 'three'
import { isRigPath, rigOrigin } from '@shared/rig/format'
import { directionalAnimation } from '@shared/sprite'
import type { SpriteBillboard, SpriteComponent } from '@shared/scene'
import { SPRITE_BILLBOARDS } from '@shared/scene'
import type { Sprite, SpriteCycles, SpriteDissolveSettings, SpriteOccluderSettings, SpritePlayOptions, SpriteRig, SpriteSwaySettings } from './api'
import { nextSway, type SpriteSway } from '@shared/sway'
import { SpriteOccluderSchema } from '@shared/layers2d/shadows'
import { DEFAULT_DISSOLVE, SpriteDissolveSchema, type SpriteDissolve } from '@shared/sprite-dissolve'
import { SpriteView, type SpriteAssets } from './render/sprites'
import type { WornSpec } from './render/sprites/rig'
import { currentOwner, runAs, type Owner } from './scope'

const scratch = new Vector3()

interface RigListener {
  event: string
  fn: (event: string, animation: string) => void
  owner: Owner | null
  removed: boolean
}

export interface SpriteHost {
  readonly name: string
  /** Ground under a world point (world y), or null within `maxDistance`: stepping legs of layered characters stand on it. */
  groundBelow?(x: number, y: number, maxDistance: number): number | null
  /** The sheet finished loading or the image changed: refit an `auto` collider. */
  spriteChanged(): void
  warn(message: string): void
  /** How an item of game data is worn in a slot (its look and colors), or null when there is no such item. */
  gear?(item: string, slot: string): WornSpec | null
}

export class SpriteImpl implements Sprite {
  readonly view: SpriteView
  private rigListeners: RigListener[] = []
  private rigApi: SpriteRig | null = null
  /** Gear by slot: what game code put on (`rig.wear`) and what the owner's inventories have in slots that show. */
  private wornByCode: Record<string, string> = {}
  private wornByInventory: Record<string, { item: string; hint?: string }> = {}
  private readonly host: SpriteHost

  constructor(
    assets: SpriteAssets,
    /** The entity's `components.sprite` object (kept up to date for clone). */
    private readonly data: SpriteComponent,
    host: SpriteHost,
  ) {
    this.host = host
    let lastLayout = ''
    this.view = new SpriteView(assets, {
      live: true,
      groundBelow: host.groundBelow ? (x, y, d) => host.groundBelow!(x, y, d) : undefined,
      onChange: () => {
        const l = this.view.layout
        const key = `${l.width},${l.height},${l.centerX},${l.centerY}`
        if (key !== lastLayout) {
          lastLayout = key
          host.spriteChanged()
        }
      },
      onProblem: (_view, message) => host.warn(`Entity "${host.name}" sprite: ${message}.`),
      onEvent: (_view, event, animation) => {
        for (const listener of [...this.rigListeners]) {
          if (listener.removed || (listener.event !== '*' && listener.event !== event)) continue
          const call = () => listener.fn(event, animation)
          if (listener.owner) runAs(listener.owner, 'sprite event', call)
          else call()
        }
      },
    })
    this.view.apply(data)
    const l = this.view.layout
    lastLayout = `${l.width},${l.height},${l.centerX},${l.centerY}`
  }

  get object(): Mesh<BufferGeometry, Material> {
    return this.view.object
  }

  sync(): void {
    const c = this.view.component
    Object.assign(this.data, c)
    // Settings turned off (sway = null, occluder = false, a removed shadow...) go from the
    // entity's data too, or copies (clone, spawn, snapshots) would bring them back.
    for (const key of Object.keys(this.data)) if (!(key in c)) delete (this.data as Record<string, unknown>)[key]
    // A clone restarts what is playing now.
    this.data.autoplay = this.view.animator.playing || (this.data.autoplay && !!c.animation && !this.view.animator.clip)
  }

  /**
   * The editor changed these settings of the sprite component during Play: they apply over what shows
   * now, so an animation game code plays goes on unless the change is about the animation itself.
   * `undefined` values remove optional settings.
   */
  applyEdit(changed: Partial<SpriteComponent>): void {
    const next: Record<string, unknown> = { ...this.view.component, ...changed }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    this.view.apply(next as SpriteComponent)
    this.sync()
  }

  get image(): string {
    return this.view.component.image
  }
  set image(path: string) {
    if (typeof path !== 'string') throw new TypeError('sprite.image must be a project-relative path string like "art/hero.sprite.json".')
    this.view.setImage(path)
    this.sync()
  }

  get ready(): boolean {
    return this.view.state === 'ready'
  }
  get error(): string | null {
    return this.view.error
  }

  play(name: string, options: SpritePlayOptions = {}): boolean {
    if (typeof name !== 'string' || !name) throw new TypeError('sprite.play(name) needs an animation name of the sheet, e.g. "run".')
    let onFinish = options.onFinish
    if (onFinish !== undefined) {
      if (typeof onFinish !== 'function') throw new TypeError('sprite.play(name, { onFinish }): onFinish must be a function.')
      const owner = currentOwner()
      const fn = onFinish
      if (owner) onFinish = () => void runAs(owner, 'sprite onFinish', fn)
    }
    const ok = this.view.play(name, { restart: options.restart, loop: options.loop, onFinish })
    this.sync()
    return ok
  }

  stop(): void {
    this.view.stop()
    this.sync()
  }

  get animation(): string {
    return this.view.animationName
  }

  get direction(): string {
    return this.view.component.direction ?? ''
  }
  set direction(value: string) {
    if (typeof value !== 'string') throw new TypeError('sprite.direction must be a direction name like "down" or "up-left" (or "" for none).')
    const known = this.view.directions
    if (value && known.length && !known.includes(value)) throw new Error(`sprite.direction: "${this.image}" has no direction "${value}" (it has: ${known.join(', ')}).`)
    this.view.setDirection(value)
    this.sync()
  }
  get directions(): readonly string[] {
    return this.view.directions
  }
  face(x: number, y: number): string {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError('sprite.face(x, y) needs a direction as numbers: x right, y up (e.g. the movement vector).')
    const out = this.view.face(x, y)
    this.sync()
    return out
  }
  get time(): number {
    return this.view.animator.time
  }
  set time(seconds: number) {
    this.view.animator.time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
    this.view.refresh()
  }
  get playing(): boolean {
    return this.view.animator.playing
  }
  get finished(): boolean {
    return this.view.animator.finished
  }
  get animations(): readonly string[] {
    return this.view.animationNames()
  }

  get frame(): number {
    return Math.max(0, this.view.frameIndex)
  }
  set frame(frame: number | string) {
    if (typeof frame === 'number' ? !(Number.isInteger(frame) && frame >= 0) : typeof frame !== 'string') {
      throw new TypeError('sprite.frame must be a frame index (0, 1, ...) or the name of a hand-placed frame.')
    }
    this.view.setFrame(frame)
    this.sync()
  }
  get frameCount(): number {
    return this.view.sheet?.frames.length ?? 0
  }

  get speed(): number {
    return this.view.component.speed
  }
  set speed(value: number) {
    const speed = Number.isFinite(value) ? Math.max(0, value) : 0
    this.view.component.speed = speed
    this.view.animator.speed = speed
    this.sync()
  }

  speedOf(animation: string = this.animation): number {
    const data = this.view.sheet
    if (!data || typeof animation !== 'string' || !animation) return 0
    // The facing's own clip, else its mirror source, else the plain animation.
    const direction = this.direction
    const mirror = direction ? data.sheet.mirror?.[direction] : undefined
    const names = [direction && directionalAnimation(animation, direction), mirror && directionalAnimation(animation, mirror), animation].filter(Boolean) as string[]
    // Art pixels per second: a sheet's animation (baked sheets), else a layered character's animation.
    const rig = data.rig?.loaded.animations
    let pixels = 0
    for (const name of names) {
      pixels = data.sheet.animations?.[name]?.speed ?? rig?.[name]?.speed ?? 0
      if (pixels) break
    }
    if (!pixels) return 0
    const ppu = data.rig?.composed.pixelsPerUnit || data.sheet.pixelsPerUnit || 1
    const parent = this.view.object.parent
    const scale = parent ? Math.abs(parent.getWorldScale(scratch).x) || 1 : 1
    return (pixels / ppu) * this.view.component.speed * scale
  }

  durationOf(animation: string = this.animation): number {
    const data = this.view.sheet
    if (!data || typeof animation !== 'string' || !animation) return 0
    const direction = this.direction
    const mirror = direction ? data.sheet.mirror?.[direction] : undefined
    const names = [direction && directionalAnimation(animation, direction), mirror && directionalAnimation(animation, mirror), animation].filter(Boolean) as string[]
    for (const name of names) {
      const clip = data.sheet.animations?.[name]
      if (clip && clip.frames.length && clip.fps > 0) return clip.frames.length / clip.fps
    }
    return 0
  }

  private set(key: 'flipX' | 'flipY' | 'lit', value: boolean): void {
    this.view.component[key] = Boolean(value)
    this.view.refresh()
    this.sync()
  }

  get flipX(): boolean {
    return this.view.component.flipX
  }
  set flipX(value: boolean) {
    if (value !== this.view.component.flipX) this.set('flipX', value)
  }
  get flipY(): boolean {
    return this.view.component.flipY
  }
  set flipY(value: boolean) {
    if (value !== this.view.component.flipY) this.set('flipY', value)
  }
  get lit(): boolean {
    return this.view.component.lit
  }
  set lit(value: boolean) {
    if (value !== this.view.component.lit) this.set('lit', value)
  }

  get color(): string {
    return this.view.component.color
  }
  set color(value: string) {
    if (typeof value !== 'string' || !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value)) {
      throw new TypeError(`sprite.color must be a hex color like "#ff8800" (got ${JSON.stringify(value)}).`)
    }
    this.view.setColor(value)
    this.sync()
  }

  get opacity(): number {
    return this.view.component.opacity
  }
  set opacity(value: number) {
    this.view.setColor(this.view.component.color, Number.isFinite(value) ? value : 1)
    this.sync()
  }

  get dissolve(): number {
    return this.view.component.dissolve?.amount ?? 0
  }
  set dissolve(value: number | SpriteDissolveSettings) {
    const now = this.view.component.dissolve ?? DEFAULT_DISSOLVE
    let next: SpriteDissolve
    if (typeof value === 'number') {
      next = { ...now, amount: Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0 }
    } else if (value && typeof value === 'object') {
      const parsed = SpriteDissolveSchema.safeParse({ ...now, ...value })
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw new TypeError(`sprite.dissolve: ${issue?.path.join('.') || 'value'} ${issue?.message ?? 'is not valid'}. Use an amount 0..1, or { amount, edgeColor: "#ffb347", edgeWidth: 0..0.5, pattern: "noise" | "dither" | "bottom" | "top" }.`)
      }
      next = parsed.data
    } else throw new TypeError('sprite.dissolve is an amount 0..1, or { amount, edgeColor, edgeWidth, pattern }.')
    this.view.component.dissolve = next
    this.view.refresh()
    this.sync()
  }

  get sway(): SpriteSway | null {
    const s = this.view.component.sway
    return s ? { ...s } : null
  }
  set sway(value: SpriteSwaySettings | null) {
    if (value === null || value === undefined) {
      delete this.view.component.sway
    } else if (typeof value === 'object') {
      try {
        this.view.component.sway = nextSway(this.view.component.sway, value as Partial<SpriteSway>)
      } catch (error) {
        const issue = (error as { issues?: { path: (string | number)[]; message: string }[] }).issues?.[0]
        throw new TypeError(`sprite.sway: ${issue?.path.join('.') || 'value'} ${issue?.message ?? 'is not valid'}. Use { amount: 0..2, anchor: "bottom" | "top" | "whole", touch: 0..1, stiffness: 0..1, speed: 0.1..4, rustle?: effect }, or null to stop.`)
      }
    } else throw new TypeError('sprite.sway is settings like { amount: 0.5, anchor: "bottom" }, or null to stop.')
    this.view.refresh()
    this.sync()
  }

  get occluder(): SpriteOccluderSettings | null {
    const o = this.view.component.occluder
    return o ? { shape: o.shape, size: [o.size[0], o.size[1]] } : null
  }
  set occluder(value: boolean | 'art' | 'box' | SpriteOccluderSettings | null) {
    if (value === null || value === false || value === undefined) {
      delete this.view.component.occluder
    } else {
      const raw = value === true ? {} : typeof value === 'string' ? { shape: value } : value
      const parsed = SpriteOccluderSchema.safeParse(raw)
      if (!parsed.success) throw new TypeError('sprite.occluder is true, "art", "box", { shape: "art" | "box", size: [w, h] (0..1) } or null.')
      this.view.component.occluder = parsed.data
    }
    this.sync()
  }

  get order(): number {
    return this.view.component.order
  }
  set order(value: number) {
    this.view.component.order = Math.round(Math.min(10000, Math.max(-10000, Number(value) || 0)))
    this.view.refresh()
    this.sync()
  }

  get billboard(): SpriteBillboard {
    return this.view.component.billboard
  }
  set billboard(value: SpriteBillboard) {
    if (!SPRITE_BILLBOARDS.includes(value)) throw new TypeError(`sprite.billboard must be one of ${SPRITE_BILLBOARDS.map((b) => `"${b}"`).join(', ')}.`)
    this.view.component.billboard = value
    this.view.refresh()
    this.sync()
  }

  get width(): number {
    return this.view.layout.width
  }
  get height(): number {
    return this.view.layout.height
  }

  private cyclesApi: SpriteCycles | null = null

  get cycles(): SpriteCycles {
    if (this.cyclesApi) return this.cyclesApi
    const view = this.view
    const cycler = () => view.colorCycles
    this.cyclesApi = {
      get names() {
        return [...cycler().cycleNames]
      },
      get playing() {
        return cycler().active && !cycler().paused && cycler().speed > 0
      },
      pause: () => void (cycler().paused = true),
      resume: () => void (cycler().paused = false),
      get speed() {
        return cycler().speed
      },
      set speed(value: number) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new TypeError('sprite.cycles.speed must be a number of 0 or more (1 = as set).')
        cycler().speed = value
      },
      get time() {
        return cycler().time
      },
      set time(value: number) {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('sprite.cycles.time must be a number of seconds.')
        cycler().setTime(value)
        view.refresh()
      },
      enable(name: string, on = true) {
        if (typeof name !== 'string' || !name) throw new TypeError('sprite.cycles.enable(name, on) needs a cycle name, e.g. "water".')
        const ok = cycler().enable(name, on !== false)
        view.refresh()
        return ok
      },
    }
    return this.cyclesApi
  }

  get rig(): SpriteRig | null {
    if (!isRigPath(this.view.component.image)) return null
    return (this.rigApi ??= this.createRigApi())
  }

  // --- gear -----------------------------------------------------------------------------

  /** Slot -> item worn now (inventories first, game code's `wear` on top). */
  get worn(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [slot, w] of Object.entries(this.wornByInventory)) out[slot] = w.item
    return { ...out, ...this.wornByCode }
  }

  /** Shows an item in a slot (layered and baked characters); null takes it off. */
  wear(slot: string, item: string | null): void {
    if (typeof slot !== 'string' || !slot) throw new TypeError('sprite.wear(slot, item) needs a slot id, e.g. "head".')
    if (item !== null && (typeof item !== 'string' || !item)) throw new TypeError('sprite.wear(slot, item): item is "table/id" of game data (e.g. "armor/iron-helmet"), or null to take it off.')
    if (item !== null && this.host.gear && !this.host.gear(item, slot)) throw new Error(`sprite.wear: there is no item "${item}" in the game data (use "table/id").`)
    if (item === null) delete this.wornByCode[slot]
    else this.wornByCode[slot] = item
    this.refreshGear()
  }

  /** What the owner's inventories have in slots that show (game data dresses the character with it). */
  dressFromInventories(worn: Record<string, { item: string; hint?: string }>): void {
    this.wornByInventory = { ...worn }
    this.refreshGear()
  }

  /** Looks up every worn item's look again (a row's look or colors changed) and shows the result. */
  refreshGear(): void {
    const gear: Record<string, WornSpec> = {}
    const hints = Object.fromEntries(Object.entries(this.wornByInventory).map(([s, w]) => [s, w.hint]))
    for (const [slot, item] of Object.entries(this.worn)) {
      const spec = this.host.gear?.(item, slot)
      if (!spec) continue
      const hint = hints[slot] ?? spec.hint
      gear[slot] = { ...spec, ...(hint ? { hint } : {}) }
    }
    const before = JSON.stringify(this.view.rigOverrides.gear ?? {})
    if (JSON.stringify(gear) === before) return
    this.view.setRigOverrides({ ...this.view.rigOverrides, gear })
  }

  private createRigApi(): SpriteRig {
    const view = this.view
    const info = () => view.sheet?.rig ?? null
    const part = (name: string) => info()?.loaded.rig.parts.find((p) => p.name === name) ?? null
    const checkPart = (name: string, method: string) => {
      if (typeof name !== 'string' || !name) throw new TypeError(`sprite.rig.${method} needs a part name, e.g. "item".`)
      const rig = info()
      if (rig && !part(name)) throw new Error(`sprite.rig.${method}: "${view.component.image}" has no part "${name}" (parts: ${rig.loaded.rig.parts.map((p) => p.name).join(', ')}).`)
    }
    const placed = (name: string) => {
      const rig = info()
      if (!rig) return null
      const live = view.live?.placements
      if (live) return live[name] ?? null
      const clip = view.animator.clip
      return rig.parts(clip?.name ?? '', clip ? view.animator.step : 0)[name] ?? null
    }
    const self = this
    // Kept here too so they apply once a live character finished loading (or reloaded).
    const waves = new Map<string, number>()
    let legsPaused = false
    view.onLiveCreated = (live) => {
      for (const [k, v] of waves) live.motion.waves.set(k, v)
      live.motion.legsPaused = legsPaused
    }
    return {
      get parts() {
        return info()?.loaded.rig.parts.map((p) => p.name) ?? []
      },
      variants: (name) => Object.keys(part(name)?.variants ?? {}),
      equipped: (name) => view.rigOverrides.variants?.[name] ?? null,
      equip(name, variant) {
        checkPart(name, 'equip')
        if (variant !== null && typeof variant !== 'string') throw new TypeError('sprite.rig.equip(part, variant): variant is a variant name, "" for the part’s own image, or null.')
        const p = part(name)
        if (p && variant && !p.variants[variant]) throw new Error(`sprite.rig.equip: part "${name}" has no variant "${variant}" (it has: ${Object.keys(p.variants).join(', ') || 'none'}).`)
        const variants = { ...(view.rigOverrides.variants ?? {}) }
        if (variant === null) delete variants[name]
        else variants[name] = variant
        view.component.equip = variants
        view.setRigOverrides({ ...view.rigOverrides, variants })
        self.sync()
      },
      setPartImage(name, image) {
        checkPart(name, 'setPartImage')
        if (image !== null && typeof image !== 'string') throw new TypeError('sprite.rig.setPartImage(part, image): image is a project-relative path, "" to hide the part, or null to restore it.')
        const images = { ...(view.rigOverrides.images ?? {}) }
        if (image === null) delete images[name]
        else images[name] = image
        view.setRigOverrides({ ...view.rigOverrides, images })
      },
      wear(slot, item) {
        self.wear(slot, item)
      },
      get worn() {
        return self.worn
      },
      on(event, fn) {
        if (typeof event !== 'string' || !event || typeof fn !== 'function') throw new TypeError('sprite.rig.on(event, fn) needs an event name ("footstep", or "*" for all) and a function.')
        const listener: RigListener = { event, fn, owner: currentOwner(), removed: false }
        self.rigListeners.push(listener)
        return () => {
          listener.removed = true
          self.rigListeners = self.rigListeners.filter((l) => l !== listener)
        }
      },
      point(name, target = new Vector3()) {
        const rig = info()
        if (!rig || typeof name !== 'string') return null
        const dot = name.indexOf('.')
        const p = placed(dot < 0 ? name : name.slice(0, dot))
        if (!p) return null
        const at = dot < 0 ? p.pivot : p.points[name.slice(dot + 1)]
        if (!at) return null
        const origin = rigOrigin(rig.loaded.rig)
        const ppu = rig.composed.pixelsPerUnit || 1
        const c = view.component
        target.set(((at[0] - origin[0]) / ppu) * (c.flipX ? -1 : 1), ((origin[1] - at[1]) / ppu) * (c.flipY ? -1 : 1), 0)
        const parent = view.object.parent
        if (parent) {
          parent.updateWorldMatrix(true, false)
          parent.localToWorld(target)
        }
        return target
      },
      speed: (animation) => self.speedOf(animation),
      setWave(chain, strength) {
        if (typeof chain !== 'string' || !chain || !Number.isFinite(strength)) throw new TypeError('sprite.rig.setWave(chain, strength) needs a chain part name and a number (1 as made, 0 still).')
        const p = part(chain)
        if (info() && !p?.chain) throw new Error(`sprite.rig.setWave: "${view.component.image}" has no chain "${chain}" (chains: ${info()!.loaded.rig.parts.filter((x) => x.chain).map((x) => x.name).join(', ') || 'none'}).`)
        waves.set(chain, Math.max(0, strength))
        view.live?.motion.waves.set(chain, Math.max(0, strength))
      },
      wave: (chain) => waves.get(chain) ?? 1,
      get legsPaused() {
        return legsPaused
      },
      set legsPaused(value: boolean) {
        legsPaused = !!value
        if (view.live) view.live.motion.legsPaused = legsPaused
      },
      get live() {
        return !!view.live
      },
      angle(name) {
        const p = placed(name)
        if (!p) return null
        // Frame angles turn clockwise (y down); scene angles counter-clockwise.
        const a = (-p.angle * Math.PI) / 180
        return view.component.flipX ? Math.PI - a : a
      },
    }
  }

  dispose(): void {
    this.rigListeners = []
    this.view.dispose()
  }

  toJSON(): string {
    return `Sprite(${this.image})`
  }
}

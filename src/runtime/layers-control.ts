/**
 * `game.layers`: the layers of a 2D scene for game code. Changes are live
 * (the next frame shows them) and last until the scene loads again.
 *
 *   game.layers.get('mist').opacity = 0.3
 *   await game.layers.get('dusk').fade(0, 2)       // fade a wash away over 2 s
 *   game.layers.get('clouds').drift = [0.5, 0]
 *   game.layers.get('far-hills').haze = { color: '#b8c8e0', amount: 0.5 }  // fade into the air
 *   game.layers.get('branches').blur = 0.3        // out of focus (world units; not in pixel art)
 *   entity.layer = 'foreground'                     // move an object to another layer
 *
 * Lights are entities: flicker one with `entity.light.intensity = ...`.
 */
import { MIX_MODES, type Fill, type Layer2D, type MixMode } from '@shared/layers2d/format'
import type { Haze } from '@shared/layers2d/depth'
import type { Flat2DRenderer } from './render/layers2d'

/** One layer of a 2D scene, live (see engine_reference "layers"). */
export interface Layer2DControl {
  readonly id: string
  readonly name: string
  /** Shown or hidden. */
  visible: boolean
  /** 0 to 1. */
  opacity: number
  /** Hex color multiplied with the layer ("#ffffff" leaves it unchanged). */
  tint: string
  /** How it mixes with what is below ("normal", "multiply", "screen", "add", "overlay"...). */
  mix: MixMode
  /** How much it moves with the camera per axis (1 like the world, 0 fixed to the screen). */
  parallax: [number, number]
  /** World units per second it moves on its own. */
  drift: [number, number]
  /** Shifts the layer, world units. */
  offset: [number, number]
  /** Lit by the scene's lights and fill light. */
  light: boolean
  /** The generated fill's fields (change them in place), or null when the layer has none. */
  readonly fill: Fill | null
  /**
   * Softens the layer: how far its picture spreads, world units at the screen (0: sharp).
   * Pixel-art scenes keep layers crisp unless `blurPixelArt` is true.
   */
  blur: number
  /** Blur this layer even in a pixel-art scene. */
  blurPixelArt: boolean
  /** Pulls the layer toward a color like distant things fading into the air: { color, amount 0-1 }, or null for none. */
  haze: { color: string; amount: number } | null
  /** Changes opacity to `to` over `seconds` of game time (0: at once). Resolves when done. */
  fade(to: number, seconds: number): Promise<void>
}

export interface Layers2D {
  /** A layer by id or name, or null. */
  get(idOrName: string): Layer2DControl | null
  /** Every layer, back to front. Empty when the scene has no layers. */
  readonly list: readonly Layer2DControl[]
}

interface Tween {
  layer: Layer2D
  from: number
  to: number
  start: number
  seconds: number
  resolve: () => void
}

const pair = (value: unknown, what: string): [number, number] => {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new TypeError(`layer.${what} needs two numbers, like [0.5, 1].`)
  }
  return [value[0], value[1]]
}

class LayerControlImpl implements Layer2DControl {
  constructor(
    private readonly layers: LayersImpl,
    private readonly spec: Layer2D,
  ) {}
  get id() {
    return this.spec.id
  }
  get name() {
    return this.spec.name
  }
  get visible() {
    return this.spec.visible
  }
  set visible(v: boolean) {
    this.spec.visible = Boolean(v)
  }
  get opacity() {
    return this.spec.opacity
  }
  set opacity(v: number) {
    this.layers.cancel(this.spec)
    this.spec.opacity = Math.min(1, Math.max(0, Number(v) || 0))
  }
  get tint() {
    return this.spec.tint
  }
  set tint(v: string) {
    if (typeof v !== 'string' || !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) throw new TypeError('layer.tint needs a hex color like "#ffb070".')
    this.spec.tint = v
  }
  get mix() {
    return this.spec.mix
  }
  set mix(v: MixMode) {
    if (!MIX_MODES.includes(v)) throw new TypeError(`layer.mix must be one of: ${MIX_MODES.join(', ')}.`)
    this.spec.mix = v
  }
  get parallax() {
    return [...this.spec.parallax] as [number, number]
  }
  set parallax(v: [number, number]) {
    this.spec.parallax = pair(v, 'parallax')
  }
  get drift() {
    return [...this.spec.drift] as [number, number]
  }
  set drift(v: [number, number]) {
    this.spec.drift = pair(v, 'drift')
  }
  get offset() {
    return [...this.spec.offset] as [number, number]
  }
  set offset(v: [number, number]) {
    this.spec.offset = pair(v, 'offset')
  }
  get light() {
    return this.spec.light
  }
  set light(v: boolean) {
    this.spec.light = Boolean(v)
  }
  get fill() {
    return this.spec.fill ?? null
  }
  get blur() {
    return this.spec.blur ?? 0
  }
  set blur(v: number) {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) throw new TypeError('layer.blur needs a number of world units, 0 or more (0 = sharp).')
    this.spec.blur = Math.min(1000, n)
  }
  get blurPixelArt() {
    return this.spec.blurPixelArt === true
  }
  set blurPixelArt(v: boolean) {
    this.spec.blurPixelArt = Boolean(v)
  }
  get haze() {
    return this.spec.haze ?? null
  }
  set haze(v: { color: string; amount: number } | null) {
    if (v === null || v === undefined) {
      delete this.spec.haze
      return
    }
    const color = v.color ?? this.spec.haze?.color ?? '#a9bcd6'
    if (typeof color !== 'string' || !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color)) throw new TypeError('layer.haze.color needs a hex color like "#b8c8e0".')
    const amount = Number(v.amount ?? 0.4)
    if (!Number.isFinite(amount)) throw new TypeError('layer.haze.amount needs a number from 0 to 1.')
    const haze: Haze = { color, amount: Math.min(1, Math.max(0, amount)) }
    this.spec.haze = haze
  }
  fade(to: number, seconds: number): Promise<void> {
    return this.layers.fade(this.spec, to, seconds)
  }
}

export class LayersImpl implements Layers2D {
  private readonly tweens = new Map<Layer2D, Tween>()
  private controls = new WeakMap<Layer2D, LayerControlImpl>()

  constructor(
    private readonly compositor: Flat2DRenderer | undefined,
    private readonly now: () => number,
  ) {
    if (compositor) compositor.beforeDraw = () => this.tick()
  }

  private control(spec: Layer2D): LayerControlImpl {
    let c = this.controls.get(spec)
    if (!c) {
      c = new LayerControlImpl(this, spec)
      this.controls.set(spec, c)
    }
    return c
  }

  get(idOrName: string): Layer2DControl | null {
    const layers = this.compositor?.layers ?? []
    const spec = layers.find((l) => l.id === idOrName) ?? layers.find((l) => l.name === idOrName)
    return spec ? this.control(spec) : null
  }

  get list(): readonly Layer2DControl[] {
    return (this.compositor?.layers ?? []).map((l) => this.control(l))
  }

  fade(layer: Layer2D, to: number, seconds: number): Promise<void> {
    this.cancel(layer)
    const target = Math.min(1, Math.max(0, Number(to) || 0))
    if (!(seconds > 0)) {
      layer.opacity = target
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      this.tweens.set(layer, { layer, from: layer.opacity, to: target, start: this.now(), seconds, resolve })
    })
  }

  cancel(layer: Layer2D): void {
    const tween = this.tweens.get(layer)
    if (!tween) return
    this.tweens.delete(layer)
    tween.resolve()
  }

  /** Advances fades (before each frame is drawn). */
  tick(): void {
    if (!this.tweens.size) return
    const now = this.now()
    for (const tween of [...this.tweens.values()]) {
      const t = Math.min(1, Math.max(0, (now - tween.start) / tween.seconds))
      const eased = t * t * (3 - 2 * t)
      tween.layer.opacity = tween.from + (tween.to - tween.from) * eased
      if (t >= 1) {
        this.tweens.delete(tween.layer)
        tween.resolve()
      }
    }
  }

  /** A new scene: running fades end. */
  reset(): void {
    for (const tween of [...this.tweens.values()]) tween.resolve()
    this.tweens.clear()
    this.controls = new WeakMap()
  }
}

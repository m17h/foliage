/**
 * `entity.sprite`: the game-code face of a sprite component. Wraps the
 * shared `SpriteView` (render/sprites) and keeps the entity's component data
 * in step, so `clone()` and snapshots see the current image, flips, tint and
 * animation.
 */
import type { BufferGeometry, Material, Mesh } from 'three'
import type { SpriteBillboard, SpriteComponent } from '@shared/scene'
import { SPRITE_BILLBOARDS } from '@shared/scene'
import type { Sprite, SpritePlayOptions } from './api'
import { SpriteView, type SpriteAssets } from './render/sprites'
import { currentOwner, runAs } from './scope'

export interface SpriteHost {
  readonly name: string
  /** The sheet finished loading or the image changed: refit an `auto` collider. */
  spriteChanged(): void
  warn(message: string): void
}

export class SpriteImpl implements Sprite {
  readonly view: SpriteView

  constructor(
    assets: SpriteAssets,
    /** The entity's `components.sprite` object (kept up to date for clone). */
    private readonly data: SpriteComponent,
    host: SpriteHost,
  ) {
    let lastLayout = ''
    this.view = new SpriteView(assets, {
      onChange: () => {
        const l = this.view.layout
        const key = `${l.width},${l.height},${l.centerX},${l.centerY}`
        if (key !== lastLayout) {
          lastLayout = key
          host.spriteChanged()
        }
      },
      onProblem: (_view, message) => host.warn(`Entity "${host.name}" sprite: ${message}.`),
    })
    this.view.apply(data)
    const l = this.view.layout
    lastLayout = `${l.width},${l.height},${l.centerX},${l.centerY}`
  }

  get object(): Mesh<BufferGeometry, Material> {
    return this.view.object
  }

  private sync(): void {
    const c = this.view.component
    Object.assign(this.data, c)
    // A clone restarts what is playing now.
    this.data.autoplay = this.view.animator.playing || (this.data.autoplay && !!c.animation && !this.view.animator.clip)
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
    return this.view.animator.clip?.name ?? ''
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
    return [...(this.view.sheet?.clips.keys() ?? [])]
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

  dispose(): void {
    this.view.dispose()
  }

  toJSON(): string {
    return `Sprite(${this.image})`
  }
}

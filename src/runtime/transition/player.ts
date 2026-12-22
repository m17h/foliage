/**
 * Plays scene transitions over a view: covers it (going out), holds it
 * covered, uncovers it (coming in), or shows one still moment (a sequence's
 * cover, the editor's previews). Runs on real time, so it plays the same
 * while the game is paused, in a hit-stop or slowed down.
 *
 * The fade is drawn exactly as every game drew it before transitions existed
 * (a colored box with a CSS opacity transition, `data-scene-fade`), so old
 * games look the same. The other kinds draw on a canvas over the view
 * (`data-scene-transition`, draw.ts).
 */
import { cssEasing, coverAt, type TransitionPhase } from '@shared/transition/math'
import type { TransitionSpec } from '@shared/transition/format'
import { drawTransition } from './draw'
import type { TransitionMasks } from './masks'

/** What the player needs to know about the view it covers. */
export interface TransitionView {
  /** Device pixels per art pixel when the view is pixel art, else 0. */
  artPixel(): number
  /** The iris centre in CSS pixels of the parent; null: the middle. */
  point(spec: TransitionSpec, phase: TransitionPhase): { x: number; y: number } | null
  /** Pixelate going out: a picture of the view as it is now (drawn and copied at once). */
  picture?(): CanvasImageSource | null
  /** The pictures of picture transitions. */
  masks?: TransitionMasks
}

/** Kinds that draw with a picture of the view as covering begins. */
const wantsView = (spec: TransitionSpec) => spec.kind === 'pixelate' || spec.kind === 'own'
/** How long a transition waits for its picture before it starts without it (it is read once, from disk). */
const MASK_WAIT_MS = 1500

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export class TransitionPlayer {
  private box: HTMLDivElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private context: CanvasRenderingContext2D | null = null
  /** The running animation: stops it, resolving its promise. */
  private stopRunning: (() => void) | null = null
  /** Counts what was asked, so a cover still waiting for its picture gives way to a newer one. */
  private asked = 0
  /** Coverage of the canvas now. */
  private p = 0
  /** Pixelate: the picture its blocks are made from (a copy). */
  private snapshot: HTMLCanvasElement | null = null
  private hasPicture = false
  /** Pixelate coming in: the game hands each frame it draws (`takeFrame`). */
  private wantsFrames = false

  constructor(
    private readonly parent: HTMLElement,
    private readonly view: TransitionView,
    private readonly zIndex = 1000,
    private readonly attribute: 'sceneFade' | 'sequenceFade' | 'transitionPreview' = 'sceneFade',
  ) {}

  /** Whether the view is (being) covered: a cover or a moment is showing. */
  get covering(): boolean {
    return this.p > 0 || (!!this.box && this.box.style.opacity !== '0' && this.box.style.display !== 'none')
  }

  /** Covers the view (half of nothing: `instant` covers at once). Resolves once covered. */
  cover(spec: TransitionSpec, instant = false): Promise<void> {
    return this.withMask(spec, instant, () => this.coverNow(spec, instant))
  }

  /** Runs `then` at once, or as soon as a picture transition's picture is there. */
  private withMask(spec: TransitionSpec, instant: boolean, then: () => Promise<void>): Promise<void> {
    const turn = ++this.asked
    const masks = this.view.masks
    if (instant || spec.kind !== 'picture' || !spec.picture || !masks || masks.get(spec.picture)) return then()
    return Promise.race([masks.load(spec.picture), new Promise((resolve) => setTimeout(resolve, MASK_WAIT_MS))]).then(() => (this.asked === turn ? then() : undefined))
  }

  private coverNow(spec: TransitionSpec, instant: boolean): Promise<void> {
    if (spec.kind === 'fade' && this.p <= 0) return this.coverWithBox(spec, instant)
    // Carries on from whatever covers now, so a cover never jumps back.
    const from = Math.max(this.p, this.boxOpacity())
    this.hideBox()
    this.hasPicture = false
    if (wantsView(spec)) this.grabPicture()
    return this.animate(spec, 'out', from, instant ? 0 : spec.out)
  }

  /** Uncovers the view. Resolves once clear. `keepPicture`: the view didn't change under the cover (a try). */
  uncover(spec: TransitionSpec, options: { keepPicture?: boolean } = {}): Promise<void> {
    return this.withMask(spec, false, () => this.uncoverNow(spec, options))
  }

  private uncoverNow(spec: TransitionSpec, options: { keepPicture?: boolean }): Promise<void> {
    if (spec.kind === 'fade' && this.p <= 0) return this.uncoverBox(spec)
    const from = Math.max(this.p, this.boxOpacity())
    this.hideBox()
    // Coming in, pixelate shows the new scene's frames as they are drawn (until the first, the color).
    if (!options.keepPicture) this.hasPicture = false
    this.wantsFrames = spec.kind === 'pixelate'
    return this.animate(spec, 'in', from, spec.in).then(() => {
      this.wantsFrames = false
    })
  }

  /** One still moment (0 clear .. 1 covered): a sequence's cover, a preview. */
  show(spec: TransitionSpec, p: number, phase: TransitionPhase = 'out'): void {
    this.asked++
    this.stop()
    if (spec.kind === 'fade' && this.attribute !== 'transitionPreview') {
      const box = this.ensureBox()
      box.style.transition = 'none'
      box.style.background = spec.color
      box.style.opacity = String(Math.min(1, Math.max(0, p)))
      box.style.display = p > 0 ? '' : 'none'
      this.hideCanvas()
      return
    }
    this.hideBox()
    if (wantsView(spec) && p > 0 && !this.hasPicture) this.grabPicture()
    this.draw(spec, phase, p)
  }

  /** Clears the view at once. */
  clear(): void {
    this.asked++
    this.stop()
    this.hideBox()
    this.hideCanvas()
  }

  /** The game drew a frame: pixelate coming in makes its blocks from it (copied in the same task, while the frame is intact). */
  takeFrame(source: CanvasImageSource & { width: number; height: number }): void {
    if (!this.wantsFrames || this.p <= 0) return
    if (this.copy(source)) this.hasPicture = true
  }

  dispose(): void {
    this.clear()
    this.box?.remove()
    this.canvas?.remove()
    this.box = null
    this.canvas = null
    this.context = null
    this.snapshot = null
  }

  // --- the fade box (exactly as before) ---------------------------------------------------------

  private ensureBox(): HTMLDivElement {
    if (!this.box) {
      this.box = document.createElement('div')
      this.box.dataset[this.attribute] = ''
      Object.assign(this.box.style, { position: 'absolute', inset: '0', opacity: '0', pointerEvents: 'none', zIndex: String(this.zIndex) })
      this.parent.appendChild(this.box)
    }
    return this.box
  }

  private coverWithBox(spec: TransitionSpec, instant: boolean): Promise<void> {
    this.stop()
    this.hideCanvas()
    const box = this.ensureBox().style
    const time = instant ? 0 : Math.max(0, spec.out)
    box.display = ''
    box.background = spec.color
    box.transition = time > 0 ? `opacity ${time}s ${cssEasing(spec.ease, 'out')}` : 'none'
    void this.box!.offsetWidth
    box.opacity = '1'
    return new Promise((resolve) => setTimeout(resolve, time * 1000 + 20))
  }

  private uncoverBox(spec: TransitionSpec): Promise<void> {
    this.stop()
    const box = this.box
    if (!box) return Promise.resolve()
    const time = Math.max(0, spec.in)
    box.style.transition = time > 0 ? `opacity ${time}s ${cssEasing(spec.ease, 'in')}` : 'none'
    box.style.opacity = '0'
    return new Promise((resolve) => setTimeout(resolve, time * 1000 + 20))
  }

  private boxOpacity(): number {
    if (!this.box || this.box.style.display === 'none') return 0
    const shown = typeof getComputedStyle === 'function' ? Number(getComputedStyle(this.box).opacity) : Number(this.box.style.opacity)
    return Number.isFinite(shown) ? shown : 0
  }

  private hideBox(): void {
    if (!this.box) return
    this.box.style.transition = 'none'
    this.box.style.opacity = '0'
  }

  // --- the canvas ---------------------------------------------------------------------------------

  private ensureCanvas(): CanvasRenderingContext2D | null {
    if (!this.canvas) {
      this.canvas = document.createElement('canvas')
      this.canvas.dataset.sceneTransition = ''
      Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: String(this.zIndex) })
      this.parent.appendChild(this.canvas)
      this.context = this.canvas.getContext('2d')
    }
    return this.context
  }

  /** Hides the canvas; `forget` also lets go of pixelate's picture (not when a cover is just starting at 0). */
  private hideCanvas(forget = true): void {
    this.p = 0
    if (this.canvas) this.canvas.style.display = 'none'
    if (!forget) return
    this.snapshot = null
    this.hasPicture = false
  }

  private scale(): number {
    return typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
  }

  private draw(spec: TransitionSpec, phase: TransitionPhase, p: number): void {
    this.p = Math.min(1, Math.max(0, p))
    if (this.p <= 0) {
      // Clear: the picture stays only while a cover is running (its first moment is at 0).
      this.hideCanvas(!this.stopRunning)
      return
    }
    const context = this.ensureCanvas()
    const canvas = this.canvas
    if (!context || !canvas) return
    const scale = this.scale()
    const cssW = this.parent.clientWidth || canvas.clientWidth || 1
    const cssH = this.parent.clientHeight || canvas.clientHeight || 1
    const width = Math.max(1, Math.round(cssW * scale))
    const height = Math.max(1, Math.round(cssH * scale))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    canvas.style.display = ''
    const at = spec.kind === 'iris' || spec.kind === 'own' ? this.view.point(spec, phase) : null
    drawTransition(context, {
      spec,
      phase,
      p: this.p,
      width,
      height,
      artPixel: this.view.artPixel(),
      scale,
      point: at ? { x: at.x * scale, y: at.y * scale } : null,
      picture: this.hasPicture ? this.snapshot : null,
      mask: spec.kind === 'picture' && spec.picture ? this.view.masks?.get(spec.picture) : null,
    })
  }

  private grabPicture(): void {
    try {
      const picture = this.view.picture?.()
      if (picture && this.copy(picture as CanvasImageSource & { width: number; height: number })) this.hasPicture = true
    } catch {
      this.hasPicture = false
    }
  }

  private copy(source: CanvasImageSource & { width: number; height: number }): boolean {
    const w = Math.round(source.width)
    const h = Math.round(source.height)
    if (!w || !h) return false
    this.snapshot ??= document.createElement('canvas')
    if (this.snapshot.width !== w) this.snapshot.width = w
    if (this.snapshot.height !== h) this.snapshot.height = h
    const c = this.snapshot.getContext('2d')
    if (!c) return false
    c.clearRect(0, 0, w, h)
    c.drawImage(source, 0, 0, w, h)
    return true
  }

  // --- time -----------------------------------------------------------------------------------

  private stop(): void {
    const stop = this.stopRunning
    this.stopRunning = null
    stop?.()
  }

  private animate(spec: TransitionSpec, phase: TransitionPhase, from: number, seconds: number): Promise<void> {
    this.stop()
    const start = now()
    const ms = Math.max(0, seconds) * 1000
    const at = (t: number) => (phase === 'out' ? from + (1 - from) * coverAt(spec.ease, 'out', t) : from * coverAt(spec.ease, 'in', t))
    return new Promise<void>((resolve) => {
      let done = false
      let frame = 0
      let timer: ReturnType<typeof setTimeout> | null = null
      const end = (draw: boolean) => {
        if (done) return
        done = true
        if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
        if (timer) clearTimeout(timer)
        if (this.stopRunning === stopThis) this.stopRunning = null
        if (draw) this.draw(spec, phase, phase === 'out' ? 1 : 0)
        resolve()
      }
      const stopThis = () => end(false)
      this.stopRunning = stopThis
      const step = () => {
        frame = 0
        if (done) return
        const t = ms > 0 ? (now() - start) / ms : 1
        if (t >= 1) return end(true)
        this.draw(spec, phase, at(t))
        frame = requestAnimationFrame(step)
      }
      this.draw(spec, phase, at(0))
      if (ms <= 0) return end(true)
      frame = requestAnimationFrame(step)
      // Frames stop while the window is hidden: finish on time anyway.
      timer = setTimeout(() => end(true), ms + 250)
    })
  }
}

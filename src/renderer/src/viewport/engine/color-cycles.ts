/**
 * Color cycles keep moving in the editor viewport (render/color-cycle.ts):
 * while some visible sprite cycles colors, a light timer moves them on with
 * real time and asks for a redraw only when a color actually steps. With no
 * cycling sprites the timer stops, so an idle editor stays idle.
 */
import type { SpriteView } from '@runtime/render/sprites'

const TICK_MS = 1000 / 30

export class EditorSpriteCycles {
  private timer: ReturnType<typeof setInterval> | null = null
  private last = 0

  constructor(
    /** Sprite views to move on: every cycling one, and whether it shows now. */
    private readonly sprites: () => Iterable<{ view: SpriteView; visible: boolean }>,
    private readonly onChange: () => void,
  ) {}

  /** Something in the scene changed: start moving colors if some sprite cycles them. */
  wake(): void {
    if (this.timer) return
    for (const s of this.sprites()) {
      if (!s.view.cycling) continue
      this.last = performance.now()
      this.timer = setInterval(this.tick, TICK_MS)
      return
    }
  }

  private readonly tick = (): void => {
    const now = performance.now()
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000))
    this.last = now
    let cycling = false
    let changed = false
    for (const s of this.sprites()) {
      if (!s.view.cycling) continue
      cycling = true
      // Hidden sprites keep their time, so they show the right colors when they come back.
      if (s.view.advanceCycles(dt) && s.visible) changed = true
    }
    if (!cycling) this.stop()
    if (changed) this.onChange()
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  dispose(): void {
    this.stop()
  }
}

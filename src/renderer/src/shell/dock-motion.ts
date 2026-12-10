/**
 * The docks' motion: opening, closing and resizing panels move over a fifth of
 * a second instead of jumping.
 *
 * The layout itself is never animated. The stores and react-resizable-panels
 * get the final sizes at once; this only draws the way there, by animating the
 * panels' `flex-grow` (in pixels) over what the library set. So saved sizes
 * cannot be touched by it, and dropping it at any point leaves the final
 * layout. All panels of an axis move with one clock and one curve: at every
 * moment their sizes add up to the whole, edges travel together, and the
 * viewport between them is laid out (and drawn) at its true size each frame.
 *
 * A panel's content keeps its full size while its panel opens or closes
 * (`pin`): it slides in from under the edge and its text never reflows.
 *
 * Interrupted (open, close, open), the next move starts from the sizes
 * on screen. A closing panel stays mounted until it has closed (`onSettled`);
 * the workspace makes it inert.
 */
import { motionMs } from '@/components/ui/motion'

/** Sizes along the axis in px, by panel (the center included). */
export type DockPx = Record<string, number>

export interface DockMove {
  from: DockPx
  to: DockPx
  /** Content size each side panel keeps during the move; none for panels that do not change. */
  pins: DockPx
  /** Any panel ends bigger than it started, the center aside: an opening, at the opening pace. */
  opening: boolean
}

export const lerpPx = (from: DockPx, to: DockPx, t: number): DockPx => {
  const out: DockPx = {}
  for (const id of Object.keys(to)) out[id] = (from[id] ?? 0) + ((to[id] ?? 0) - (from[id] ?? 0)) * t
  return out
}

/**
 * The move from the sizes on screen to the target. Panels missing from `shown`
 * open from nothing, panels with target 0 close. `pinned`: content sizes held
 * by a move this one interrupts (a closing panel keeps the size it was opening
 * to). Null when nothing visible would move.
 */
export function planDockMove(shown: DockPx, target: DockPx, center: string, pinned: DockPx = {}): DockMove | null {
  const ids = Object.keys(target)
  const from: DockPx = {}
  for (const id of ids) from[id] = shown[id] ?? 0
  const sides = ids.filter((id) => id !== center)
  const moving = sides.filter((id) => Math.abs(from[id]! - target[id]!) > 0.5)
  if (!moving.length) return null
  const pins: DockPx = {}
  for (const id of moving) pins[id] = target[id]! > 0 ? target[id]! : (pinned[id] ?? from[id]!)
  return { from, to: target, pins, opening: moving.some((id) => target[id]! > from[id]!) }
}

interface Running {
  move: DockMove
  animations: Animation[]
}

export interface DockMotionHost {
  axis: 'horizontal' | 'vertical'
  center: string
  /** Panels whose content sticks to their far edge (the one on the left slides in from the left). */
  anchorEnd: ReadonlySet<string>
  panel(id: string): HTMLElement | null
  /** The box in a panel that keeps the content's size. */
  content(id: string): HTMLElement | null
  /**
   * The move is over: unmount what closed and put the final layout in place. `now`: before returning (the drawing is
   * dropped right after); otherwise React is rendering already and does it in this same frame.
   */
  onSettled(now: boolean): void
}

export class DockMotion {
  private running: Running | null = null

  constructor(private readonly host: DockMotionHost) {}

  get active(): boolean {
    return this.running !== null
  }

  /** The sizes on screen while moving, else null. */
  shown(): DockPx | null {
    const run = this.running
    if (!run) return null
    const t = run.animations[0]?.effect?.getComputedTiming().progress ?? 0
    return lerpPx(run.move.from, run.move.to, t)
  }

  /** Moves from `shown` (or from where the running move is) to `target`. Returns false when there is nothing to move. */
  start(shown: DockPx, target: DockPx): boolean {
    const { host } = this
    const before = this.running
    const move = planDockMove(this.shown() ?? shown, target, host.center, before?.move.pins)
    const duration = move ? motionMs(move.opening ? '--motion-open' : '--motion-close') : 0
    if (!move || duration === 0) {
      if (before) this.finish(false)
      return false
    }
    const easing = getComputedStyle(document.documentElement).getPropertyValue('--ease-panel').trim() || 'ease-out'
    const animations: Animation[] = []
    for (const id of Object.keys(move.to)) {
      const el = host.panel(id)
      if (!el) continue
      animations.push(el.animate([{ flexGrow: String(move.from[id]) }, { flexGrow: String(move.to[id]) }], { duration, easing, fill: 'both' }))
    }
    // (Only now, so no frame shows the layout without a move over it.)
    if (before) this.drop(before)
    const run: Running = { move, animations }
    this.running = run
    for (const id of Object.keys(move.to)) if (id !== host.center) this.pin(id, move.pins[id])
    for (const id of Object.keys(move.to)) host.panel(id)?.setAttribute('data-moving', '')
    void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
      if (this.running === run) this.finish()
    })
    return true
  }

  /** Ends the move now, in its final state (a divider is grabbed, the window is resized). */
  finish(now = true): void {
    const run = this.running
    if (!run) return
    this.running = null
    this.host.onSettled(now)
    this.drop(run)
    for (const id of Object.keys(run.move.to)) if (id !== this.host.center) this.pin(id, undefined)
  }

  dispose(): void {
    const run = this.running
    this.running = null
    if (run) this.drop(run)
  }

  private drop(run: Running): void {
    for (const a of run.animations) a.cancel()
    for (const id of Object.keys(run.move.to)) this.host.panel(id)?.removeAttribute('data-moving')
  }

  private pin(id: string, px: number | undefined): void {
    const el = this.host.content(id)
    if (!el) return
    const [size, start, end] = this.host.axis === 'horizontal' ? (['width', 'left', 'right'] as const) : (['height', 'top', 'bottom'] as const)
    const atEnd = this.host.anchorEnd.has(id)
    el.style.position = px === undefined ? '' : 'absolute'
    el.style[size] = px === undefined ? '' : `${px}px`
    el.style[start] = px === undefined || atEnd ? '' : '0'
    el.style[end] = px !== undefined && atEnd ? '0' : ''
  }
}

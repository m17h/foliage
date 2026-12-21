/**
 * Scripted checks of the paused game (`window.__foliage.pauseEdit`, dev builds;
 * scripts/ui-tests and scripts/shot.mjs): the state, the session's questions
 * to the game, and real pointer events on the overlay, as a person's would be.
 */
import type { Vec3 } from '@shared/scene'
import { addScreenByHand } from '@/ui-docs/add'
import { compareOwnScreens } from '@/ui-docs/own-compare'
import { startHere } from './actions'
import { getPauseEditHandle } from './handle'
import * as session from './session'
import { pauseEditStore } from './store'
import { snapBackLines } from './snap-backs'
import { tagSelection } from '@/tags/selection'

const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

function canvas(): HTMLCanvasElement {
  const el = document.querySelector<HTMLCanvasElement>('[data-pause-edit=canvas]')
  if (!el) throw new Error('The paused game is not shown (pause it first).')
  return el
}

type Keys = { shift?: boolean; alt?: boolean; ctrl?: boolean; button?: number }

function fire(type: string, x: number, y: number, keys: Keys = {}): void {
  const el = canvas()
  const rect = el.getBoundingClientRect()
  const button = keys.button ?? 0
  el.dispatchEvent(
    new PointerEvent(type, {
      clientX: rect.left + x,
      clientY: rect.top + y,
      button: type === 'pointermove' ? -1 : button,
      buttons: type === 'pointerup' ? 0 : 1 << (button === 2 ? 1 : button === 1 ? 2 : 0),
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      shiftKey: !!keys.shift,
      altKey: !!keys.alt,
      ctrlKey: !!keys.ctrl,
    }),
  )
}

export const pauseEditDev = {
  store: pauseEditStore,
  /** What Claude is told about behaviors that ignored a hand move (snap-backs.ts). */
  snapBacks: () => snapBackLines(0),
  /** Built-in cards beside the documents "Make this screen my own" makes of them: every difference (none expected). */
  compareOwn: compareOwnScreens,
  /** Add › Screens by hand ("screen-settings", "screen-dialog", "screen-hud-panel", "screen-menu", "screen-shop"). */
  addScreen: addScreenByHand,
  session,
  handle: getPauseEditHandle,
  startHere,
  ask: tagSelection,
  /** A click at a point of the game view (CSS px), waiting for the game's answer. */
  async click(x: number, y: number, keys: Keys = {}): Promise<void> {
    fire('pointerdown', x, y, keys)
    fire('pointerup', x, y, keys)
    await new Promise((resolve) => setTimeout(resolve, 120))
    await frame()
  },
  /** A drag from one point to another in `steps` moves, one per frame. */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 12, keys: Keys = {}): Promise<void> {
    fire('pointerdown', from.x, from.y, keys)
    await frame()
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      fire('pointermove', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, keys)
      await frame()
    }
    fire('pointerup', to.x, to.y, keys)
    await frame()
  },
  /** The pointer over a point (hover pill, outline). */
  async hover(x: number, y: number): Promise<void> {
    fire('pointermove', x, y)
    await new Promise((resolve) => setTimeout(resolve, 260))
  },
  screenOf(point: Vec3) {
    return getPauseEditHandle()?.screenOf(point) ?? null
  },
  /** Where an object shows on the game view: the middle of what it draws (or its place), CSS px; null when it is not in the game. */
  async centerOf(id: string): Promise<{ x: number; y: number; behind: boolean } | null> {
    const pose = (await session.poses([id]))?.[id]
    if (!pose) return null
    const b = pose.bounds
    const point: Vec3 = b ? [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] : pose.world.position
    return getPauseEditHandle()?.screenOf(point) ?? null
  },
  handles() {
    return getPauseEditHandle()?.handlePoints() ?? null
  },
}

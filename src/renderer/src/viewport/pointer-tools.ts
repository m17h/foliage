/**
 * Tools that take the viewport's pointer for a while (3D): clicking a point
 * ("this is the floor", two points for real size) or brushing over a
 * surface (the splat shaping tools). One is active at a time; the viewport
 * gives it presses, drags, hovers and releases before selecting and moving
 * objects, and shows a crosshair while it is active. Esc is the tool's own
 * business (its bar's Done).
 */
import type { Ray } from 'three'

export interface PointerTool {
  /** A press: return true to take the drag (then move/up follow). */
  down(ray: Ray, e: PointerEvent, x: number, y: number): boolean
  move?(ray: Ray, e: PointerEvent, x: number, y: number): void
  up?(ray: Ray, e: PointerEvent, x: number, y: number): void
  /** No button held. */
  hover?(ray: Ray, e: PointerEvent, x: number, y: number): void
  /** The drag ended without a release (lost capture, cancel). */
  cancel?(): void
}

let active: PointerTool | null = null
const listeners = new Set<() => void>()

export const pointerTools = {
  get active(): PointerTool | null {
    return active
  },
  set(tool: PointerTool | null): void {
    if (active === tool) return
    active?.cancel?.()
    active = tool
    for (const l of listeners) l()
  },
  /** Clears `tool` if it is the active one. */
  clear(tool: PointerTool): void {
    if (active === tool) this.set(null)
  },
  onChange(fn: () => void): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  down(ray: Ray, e: PointerEvent, x: number, y: number): boolean {
    return !!active && e.button === 0 && !e.altKey && active.down(ray, e, x, y)
  },
  move(ray: Ray, e: PointerEvent, x: number, y: number): void {
    active?.move?.(ray, e, x, y)
  },
  up(ray: Ray, e: PointerEvent, x: number, y: number): void {
    active?.up?.(ray, e, x, y)
  },
  hover(ray: Ray, e: PointerEvent, x: number, y: number): void {
    active?.hover?.(ray, e, x, y)
  },
  cancel(): void {
    active?.cancel?.()
  },
}

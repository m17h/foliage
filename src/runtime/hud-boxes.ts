/**
 * Where the game's own UI is on screen, for the editor (Play in the editor
 * only): the Tuning panel and its pill sit where they cover the least of it.
 *
 * A few times a second the UI layer is walked once: every element that
 * draws something itself (words, a picture, a background, a border, a
 * shadow), shown and not faded out, gives its box; what is inside it is not
 * looked at again. Boxes that cover most of the view (a menu's backdrop, a
 * scene fade) say nothing about where a corner panel should go and are left
 * out (their contents still count). The editor hears `ui-boxes` only when
 * the boxes changed (rounded, so a bobbing prompt doesn't chatter).
 */
import { UI_BOXES_MAX as HUD_BOX_MAX, type UiBox } from '@shared/play'
/** How often the UI layer is looked at (milliseconds). */
const EVERY_MS = 300
/** Boxes covering more than this share of the view are backdrops, not HUD. */
const BACKDROP_SHARE = 0.4
/** Boxes are rounded to this many pixels. */
const GRID = 4
/** At most this many elements are looked at per walk. */
const MAX_ELEMENTS = 600

export interface HudStyle {
  display?: string
  opacity?: string
  visibility?: string
  backgroundColor?: string
  backgroundImage?: string
  borderTopWidth?: string
  borderTopStyle?: string
  boxShadow?: string
}

/** An element as the walk sees it (a DOM element; tests use stand-ins). */
export interface HudElement {
  tagName: string
  children: ArrayLike<HudElement>
  childNodes?: ArrayLike<{ nodeType: number; textContent: string | null }>
  getBoundingClientRect(): { left: number; top: number; width: number; height: number }
}

const DRAWS = new Set(['IMG', 'CANVAS', 'SVG', 'VIDEO', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'PROGRESS', 'METER'])

function transparent(color: string | undefined): boolean {
  const c = (color ?? '').replace(/\s+/g, '').toLowerCase()
  if (c === '' || c === 'transparent') return true
  const m = /^rgba\([^)]*,([\d.]+)\)$/.exec(c)
  return !!m && Number(m[1]) < 0.05
}

function ownText(element: HudElement): boolean {
  const nodes = element.childNodes
  if (!nodes) return false
  for (let i = 0; i < nodes.length; i++) if (nodes[i]!.nodeType === 3 && (nodes[i]!.textContent ?? '').trim()) return true
  return false
}

function draws(element: HudElement, s: HudStyle): boolean {
  if (DRAWS.has(element.tagName.toUpperCase())) return true
  if (ownText(element)) return true
  if (s.backgroundImage && s.backgroundImage !== 'none') return true
  if (!transparent(s.backgroundColor)) return true
  if (s.borderTopStyle && s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth ?? '0') > 0) return true
  if (s.boxShadow && s.boxShadow !== 'none') return true
  return false
}

/** The boxes of what the UI layer draws, in CSS pixels from the view's top-left corner, biggest first. */
export function collectHudBoxes(root: HudElement, style: (element: HudElement) => HudStyle): UiBox[] {
  const view = root.getBoundingClientRect()
  if (!(view.width > 0 && view.height > 0)) return []
  const out: UiBox[] = []
  let seen = 0
  const walk = (element: HudElement, opacity: number): void => {
    const kids = element.children
    for (let i = 0; i < kids.length && seen < MAX_ELEMENTS; i++) {
      const child = kids[i]!
      seen++
      const s = style(child)
      if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') continue
      const o = opacity * (Number.isFinite(parseFloat(s.opacity ?? '1')) ? parseFloat(s.opacity ?? '1') : 1)
      if (o < 0.05) continue
      if (draws(child, s)) {
        const r = child.getBoundingClientRect()
        const x0 = Math.max(0, r.left - view.left)
        const y0 = Math.max(0, r.top - view.top)
        const x1 = Math.min(view.width, r.left - view.left + r.width)
        const y1 = Math.min(view.height, r.top - view.top + r.height)
        const w = x1 - x0
        const h = y1 - y0
        // A small box is HUD (what is inside it is too); a backdrop, or a box with no size, is looked into.
        if (w >= 4 && h >= 4 && (w * h) / (view.width * view.height) <= BACKDROP_SHARE) {
          out.push(snap(x0, y0, x1, y1))
          continue
        }
      }
      walk(child, o)
    }
  }
  walk(root, 1)
  out.sort((a, b) => b.width * b.height - a.width * a.height)
  return dedupe(out).slice(0, HUD_BOX_MAX)
}

function snap(x0: number, y0: number, x1: number, y1: number): UiBox {
  const x = Math.floor(x0 / GRID) * GRID
  const y = Math.floor(y0 / GRID) * GRID
  return { x, y, width: Math.ceil(x1 / GRID) * GRID - x, height: Math.ceil(y1 / GRID) * GRID - y }
}

/** Boxes inside another box add nothing. */
function dedupe(boxes: UiBox[]): UiBox[] {
  const out: UiBox[] = []
  for (const b of boxes) {
    if (out.some((a) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height)) continue
    out.push(b)
  }
  return out
}

/** Looks at the UI layer a few times a second and tells the editor when its boxes changed. */
export class HudBoxReporter {
  private last = -Infinity
  private key = ''

  constructor(
    private readonly root: HTMLElement,
    private readonly post: (boxes: UiBox[], size: { width: number; height: number }) => void,
  ) {}

  frame(now: number): void {
    if (now - this.last < EVERY_MS) return
    this.last = now
    let boxes: UiBox[]
    try {
      boxes = collectHudBoxes(this.root as unknown as HudElement, (e) => getComputedStyle(e as unknown as Element) as unknown as HudStyle)
    } catch {
      return
    }
    const r = this.root.getBoundingClientRect()
    const size = { width: Math.round(r.width), height: Math.round(r.height) }
    const key = JSON.stringify([boxes, size])
    if (key === this.key) return
    this.key = key
    this.post(boxes, size)
  }

  /** The next frame looks again and sends (a new scene, a resize). */
  refresh(): void {
    this.last = -Infinity
    this.key = ''
  }
}

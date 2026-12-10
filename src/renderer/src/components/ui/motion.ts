/**
 * How things leave. Entering is plain CSS (ui.css: `data-motion` picks the
 * move); leaving needs the picture to outlive the thing.
 *
 * A closed thing is unmounted at once: its state, its key handlers and its
 * focus are gone the moment it closes, and whatever comes next works right
 * away. What stays for a moment is only its picture: `motionRef` puts the
 * element React just let go of back where it was (inert, no longer found by
 * role or test id), plays the way out and drops it. So a component that
 * returns null leaves as smoothly as one that plans its exit, with the content
 * it last showed, and nothing can be clicked or typed into while it goes.
 *
 * Opened again before it has gone, the new one starts from where the old
 * picture was, so quick toggling never flashes.
 *
 * Things that take room in the flow use `Collapse`; the docks have their own
 * motion (shell/dock-motion.ts). See "Motion" in README.md.
 */
import type { Ref, RefCallback } from 'react'

/**
 * The moves (ui.css): `pop` grows from its trigger (menus, popovers), `dialog`
 * rises to the middle, `rise` / `drop` / `left` / `right` come a few pixels
 * from that side (from below, from above, from the left, from the right) and
 * go back there, `corner` grows from a corner of the view (set
 * `transform-origin`), `screen` is a full-size screen, `fade` does not move.
 */
export type Motion = 'pop' | 'dialog' | 'rise' | 'drop' | 'left' | 'right' | 'corner' | 'screen' | 'fade'

const LEAVING = 'data-leaving'
/** Longer than any way out: a picture never stays, whatever happens to its animation. */
const LEAVE_LIMIT_MS = 600
/** What code and tests find things by: a leaving picture is not the thing any more. */
const IDENTITY = ['role', 'data-testid', 'data-screen', 'data-dock-region', 'data-slider-id', 'data-more']

export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** A duration token of theme.css in milliseconds (`--motion-open`); 0 with reduced motion. */
export function motionMs(token: string): number {
  if (reducedMotion()) return 0
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  const value = parseFloat(raw)
  return Number.isFinite(value) ? (raw.endsWith('ms') ? value : value * 1000) : 0
}

/** Positioning boxes around the element that moves (a Radix popper's wrapper, a centering row) go and come with it. */
const WRAPPERS = 3

interface Place {
  el: HTMLElement
  parent: ParentNode & Node
  next: Node | null
}

/** Where the element and the boxes around it are, innermost first. */
function places(node: HTMLElement): Place[] {
  const out: Place[] = []
  for (let el: HTMLElement | null = node; el?.parentNode && out.length <= WRAPPERS; el = el.parentElement) {
    out.push({ el, parent: el.parentNode as ParentNode & Node, next: el.nextSibling })
  }
  return out
}

/**
 * What to put back and where: the element, or the box around only it, whose
 * surroundings are still there. Null when it was not removed, or went together
 * with other things (the screen it was on).
 */
function removedAt(chain: readonly Place[]): Place | null {
  for (const place of chain) {
    if (place.el.isConnected) return null
    if (place.parent.isConnected) return place
    if (place.parent.childElementCount !== 1) return null
  }
  return null
}

function look(node: HTMLElement): { opacity: string; transform: string } {
  const style = getComputedStyle(node)
  return { opacity: style.opacity, transform: style.transform }
}

/** Scrolled elements lose their place when taken out of the page: note it, and give back a way to restore it. */
function keepScroll(root: HTMLElement): () => void {
  const places: Array<[Element, number, number]> = []
  for (const el of [root, ...root.querySelectorAll('*')]) if (el.scrollTop || el.scrollLeft) places.push([el, el.scrollTop, el.scrollLeft])
  return () => {
    for (const [el, top, left] of places) {
      el.scrollTop = top
      el.scrollLeft = left
    }
  }
}

function stripIdentity(root: HTMLElement): void {
  for (const name of IDENTITY) {
    root.removeAttribute(name)
    for (const el of root.querySelectorAll(`[${name}]`)) el.removeAttribute(name)
  }
  // (SVG ids stay: gradients and masks are found by them.)
  root.removeAttribute('id')
  for (const el of root.querySelectorAll('[id]')) if (el instanceof HTMLElement) el.removeAttribute('id')
}

const sameSpot = (a: DOMRect, b: DOMRect) => Math.abs(a.left - b.left) < 24 && Math.abs(a.top - b.top) < 24

/** The same thing is still on its way out here: go on from how it looks now. */
function takeOver(node: HTMLElement): void {
  for (const old of document.querySelectorAll<HTMLElement>(`[${LEAVING}]`)) {
    if (old.dataset.motion !== node.dataset.motion || old.dataset.motionKey !== node.dataset.motionKey || old.className !== node.className) continue
    // A popper is placed after it mounts, so where it is says nothing yet: two menus in a row are two things.
    if (node.parentElement?.hasAttribute('data-radix-popper-content-wrapper') || !sameSpot(old.getBoundingClientRect(), node.getBoundingClientRect())) continue
    const now = look(old)
    node.style.setProperty('--motion-from-opacity', now.opacity)
    node.style.setProperty('--motion-from-transform', now.transform)
    pictures.get(old)?.()
    return
  }
}

/** Pictures on their way out, with what drops each. */
const pictures = new WeakMap<HTMLElement, () => void>()

/** Puts the picture of something React just removed back, and plays its way out. */
function leave(node: HTMLElement): void {
  if (reducedMotion() || document.hidden) return
  const chain = places(node)
  const now = look(node)
  const restoreScroll = keepScroll(node)
  // React detaches the element right after this, in the same commit; before the next paint it is back as a picture.
  queueMicrotask(() => {
    // (Not a removal: React attaches refs twice in development.)
    const place = removedAt(chain)
    if (!place) return
    const { el: top, parent, next } = place
    stripIdentity(top)
    node.setAttribute(LEAVING, '')
    node.style.setProperty('--motion-from-opacity', now.opacity)
    node.style.setProperty('--motion-from-transform', now.transform)
    top.inert = true
    top.setAttribute('aria-hidden', 'true')
    parent.insertBefore(top, next?.parentNode === parent ? next : null)
    restoreScroll()
    const drop = () => {
      clearTimeout(limit)
      pictures.delete(node)
      top.remove()
    }
    const limit = setTimeout(drop, LEAVE_LIMIT_MS)
    pictures.set(node, drop)
    node.addEventListener('animationend', (event) => {
      if (event.target === node) drop()
    })
  })
}

/**
 * The ref of anything that opens and closes by being rendered or not. Put it
 * next to `data-motion` on the element that comes and goes:
 *
 *   if (!shown) return null
 *   return <div ref={motionRef} data-motion="rise" className="…">…</div>
 *
 * Things that look alike but are not the same (two screens) say which they are
 * with `data-motion-key`. `useMotionRef(ref)` joins it with a ref of your own; `<Appear>` is the same
 * as a component.
 */
export const motionRef: RefCallback<HTMLElement> = (node) => {
  if (!node) return
  takeOver(node)
  return () => leave(node)
}

/** `motionRef` together with another ref (keep the result stable: `useMotionRef` does). */
export function withMotion<T extends HTMLElement>(ref: Ref<T> | undefined): RefCallback<T> {
  if (!ref) return motionRef as RefCallback<T>
  return (node) => {
    const own = typeof ref === 'function' ? ref(node) : ((ref.current = node), undefined)
    const left = motionRef(node)
    return () => {
      if (typeof left === 'function') left()
      if (typeof own === 'function') own()
      else if (typeof ref === 'function') ref(null)
      else ref.current = null
    }
  }
}

/** Resolves once nothing in the editor is opening or closing (pictures of the interface are taken then). At most `limit` ms. */
export async function motionSettled(limit = 700): Promise<void> {
  const until = performance.now() + limit
  const busy = () => document.querySelector(`[${LEAVING}], [data-moving]`) !== null || document.getAnimations().some((a) => (a as CSSAnimation).animationName?.startsWith('ui-') && a.playState === 'running')
  while (busy() && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 16))
}

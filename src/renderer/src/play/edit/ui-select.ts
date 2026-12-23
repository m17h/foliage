/**
 * Which piece of the game's UI a click selects (pure, tested without a
 * game): a button at once (what people change most); other parts the whole
 * piece first (a UI document's top-level node, a built-in card), the exact
 * part inside on the next click, as the editor does for copies of reusable
 * objects. A double-click goes straight to the part (to retype it). Dragging
 * a part that follows a layout moves the whole piece (ui-drag.ts).
 */
import type { UiHit } from '@shared/play'

/** The whole piece a hit is part of, as a hit of its own (null: it is a whole piece). */
export function outerHit(hit: UiHit): UiHit | null {
  const o = hit.outer
  if (!o) return null
  if (hit.kind === 'node' && o.node !== undefined) return { kind: 'node', doc: hit.doc, node: o.node, label: o.label, rect: o.rect, ...(hit.said ? { said: hit.said } : {}) }
  if (o.part === 'card') return { kind: 'part', part: 'card', ...(hit.screen !== undefined ? { screen: hit.screen } : {}), label: o.label, rect: o.rect }
  return null
}

/** The same piece (by identity, not by box or words). */
export function sameUi(a: UiHit | null, b: UiHit | null): boolean {
  if (!a || !b) return a === b
  const keys = ['part', 'screen', 'choice', 'param', 'doc', 'node', 'owner', 'behavior', 'index'] as const
  return keys.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

/** Kinds of document nodes that are buttons (a click picks them at once). */
const BUTTON_NODES: ReadonlySet<string> = new Set(['button', 'toggle', 'slider', 'choice'])

/**
 * A button: a click picks it at once, even on a card (it looks like a thing of its own, and what people
 * change most). `nodeType`: a document node's type, when its document is read.
 */
export function isButtonHit(hit: UiHit, nodeType?: (hit: UiHit) => string | null): boolean {
  if (hit.kind === 'part') return hit.part === 'card' && hit.choice !== undefined
  if (hit.kind === 'node') {
    const type = nodeType?.(hit)
    return !!type && BUTTON_NODES.has(type)
  }
  return false
}

/**
 * What a click on `hit` selects, given what is selected now (`current`): a button at once; other parts
 * (words on a card, a part inside a panel) the whole piece first, the part on the next click.
 */
export function uiClickTarget(hit: UiHit, current: UiHit | null, nodeType?: (hit: UiHit) => string | null): UiHit {
  const outer = outerHit(hit)
  if (!outer) return hit
  if (isButtonHit(hit, nodeType)) return hit
  // Inside the piece already chosen (it, or another part of it): the part under the pointer.
  if (current && (sameUi(current, outer) || sameUi(outerHit(current), outer))) return hit
  return outer
}

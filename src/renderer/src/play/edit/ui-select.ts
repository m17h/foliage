/**
 * Which piece of the game's UI a click selects (pure, tested without a
 * game): the whole piece first (a UI document's top-level node, a built-in
 * card), the exact part inside on the next click, as the editor does for
 * copies of reusable objects. A double-click goes straight to the part (to
 * retype it).
 */
import type { UiHit } from '@shared/play'

/** The whole piece a hit is part of, as a hit of its own (null: it is a whole piece). */
export function outerHit(hit: UiHit): UiHit | null {
  const o = hit.outer
  if (!o) return null
  if (hit.kind === 'node' && o.node !== undefined) return { kind: 'node', doc: hit.doc, node: o.node, label: o.label, rect: o.rect }
  if (o.part === 'card') return { kind: 'part', part: 'card', ...(hit.screen !== undefined ? { screen: hit.screen } : {}), label: o.label, rect: o.rect }
  return null
}

/** The same piece (by identity, not by box or words). */
export function sameUi(a: UiHit | null, b: UiHit | null): boolean {
  if (!a || !b) return a === b
  const keys = ['part', 'screen', 'choice', 'param', 'doc', 'node', 'owner', 'behavior', 'index'] as const
  return keys.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

/** What a click on `hit` selects, given what is selected now (`current`). */
export function uiClickTarget(hit: UiHit, current: UiHit | null): UiHit {
  const outer = outerHit(hit)
  if (!outer) return hit
  // Inside the piece already chosen (it, or another part of it): the part under the pointer.
  if (current && (sameUi(current, outer) || sameUi(outerHit(current), outer))) return hit
  return outer
}

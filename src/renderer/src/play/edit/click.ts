/**
 * What a click on the paused game selects (design §1.3), pure so it is
 * tested without a game: the game's UI on top first; then the frontmost
 * object, with the editor's own rule for things made of parts (a part selects
 * the whole first, a second click goes inside: `selectTargetFor`); Alt cycles to
 * what is behind the current pick. Objects the game made while running are
 * not in the scene: they are shown, not selected in it.
 *
 * Backdrops (the sky, the ground, background layers: `PickHit.backdrop`,
 * the object's `backdrop` component or most of the view covered) are clicked
 * through, so a stray click never picks up the whole floor; Alt+click picks
 * them, and one already selected stays pickable (a 2D drag moves it).
 */
import type { BackdropWhy, PickHit, UiHit } from '@shared/play'
import type { SceneDoc } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { selectTargetFor } from '@/world/structure'

export type ClickTarget =
  | { kind: 'scene'; id: string; hit: PickHit }
  /** Made by the game while running, or an object of another scene than the one open. */
  | { kind: 'game'; hit: PickHit }
  | { kind: 'ui'; ui: UiHit }
  /** Nothing to pick; `backdrop`: the click went through this backdrop (Alt+click selects it). */
  | { kind: 'none'; backdrop?: PickHit }

export interface ClickContext {
  /** The open scene when the game plays it (null: the game is in another scene). */
  doc: SceneDoc | null
  selection: readonly string[]
  /** The selected object the game made (not in the scene), if any. */
  spawned: string | null
  /** Alt: what is behind the current pick. */
  behind: boolean
  /** Objects never picked (locked in the editor), with what hangs from them. */
  locked?: (id: string) => boolean
}

/** The object of the scene a hit stands for, or null (not in the open scene). */
function sceneId(doc: SceneDoc | null, hit: PickHit): string | null {
  if (!doc || !hit.inScene) return null
  return findEntity(doc, hit.id) ? hit.id : null
}

/** Whether a hit is a backdrop: the game says so, or the scene file marks it (or what it hangs from). */
export function isBackdropHit(hit: PickHit, doc: SceneDoc | null): boolean {
  if (doc) {
    const own = findEntity(doc, hit.id)
    const flag = (own?.components as Record<string, unknown> | undefined)?.backdrop
    if (flag === false) return false
    for (const id of hit.chain) if ((findEntity(doc, id)?.components as Record<string, unknown> | undefined)?.backdrop === true) return true
  }
  return hit.backdrop === true
}

/** Why a hit counts as a backdrop: the game's reason, or `scene` when only the scene file marks it. */
export function backdropReason(hit: PickHit): BackdropWhy | 'scene' {
  return hit.backdropWhy ?? (hit.backdrop ? 'cover' : 'scene')
}

export function clickTarget(answer: { ui: UiHit | null; hits: readonly PickHit[] }, ctx: ClickContext): ClickTarget {
  const all = answer.hits.filter((h) => !ctx.locked?.(h.id))
  // A soft shade or a see-through screen over the world: the object behind it is what was meant.
  const behindVeil = answer.ui?.veil && all.some((h) => !isBackdropHit(h, ctx.doc))
  if (answer.ui && !ctx.behind && !behindVeil) return { kind: 'ui', ui: answer.ui }
  // A plain click goes through backdrops (unless one is selected already: it stays in reach).
  const through = ctx.behind ? [] : all.filter((h) => isBackdropHit(h, ctx.doc) && !ctx.selection.some((id) => h.chain.includes(id)) && h.id !== ctx.spawned)
  const hits = through.length ? all.filter((h) => !through.includes(h)) : all
  if (!hits.length) return through.length ? { kind: 'none', backdrop: through[0]! } : { kind: 'none' }
  let hit = hits[0]!
  if (ctx.behind && hits.length > 1) {
    // The pick now: the newest selected object (or the spawned one); Alt goes one further back, then around.
    const current = ctx.spawned ?? ctx.selection[ctx.selection.length - 1] ?? null
    const index = current ? hits.findIndex((h) => h.id === current || h.chain.includes(current)) : -1
    hit = hits[index >= 0 ? (index + 1) % hits.length : 1]!
  }
  const id = sceneId(ctx.doc, hit)
  if (!id || !ctx.doc) return { kind: 'game', hit }
  // Alt picks exactly what is behind; a plain click picks the whole thing first, then inside.
  const target = ctx.behind ? id : selectTargetFor(ctx.doc, ctx.selection, id)
  return { kind: 'scene', id: target, hit }
}

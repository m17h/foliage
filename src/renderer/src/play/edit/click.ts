/**
 * What a click on the paused game selects (design §1.3), pure so it is
 * tested without a game: the game's UI on top first; then the frontmost
 * object, with the editor's own rule for copies (a part selects the whole
 * copy first, a second click goes inside: `selectTargetFor`); Alt cycles to
 * what is behind the current pick. Objects the game made while running are
 * not in the scene: they are shown, not selected in it.
 */
import type { PickHit, UiHit } from '@shared/play'
import type { SceneDoc } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { selectTargetFor } from '@/world/structure'

export type ClickTarget =
  | { kind: 'scene'; id: string; hit: PickHit }
  /** Made by the game while running, or an object of another scene than the one open. */
  | { kind: 'game'; hit: PickHit }
  | { kind: 'ui'; ui: UiHit }
  | { kind: 'none' }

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

export function clickTarget(answer: { ui: UiHit | null; hits: readonly PickHit[] }, ctx: ClickContext): ClickTarget {
  if (answer.ui && !ctx.behind) return { kind: 'ui', ui: answer.ui }
  const hits = answer.hits.filter((h) => !ctx.locked?.(h.id))
  if (!hits.length) return { kind: 'none' }
  let hit = hits[0]!
  if (ctx.behind && hits.length > 1) {
    // The pick now: the newest selected object (or the spawned one); Alt goes one further back, then around.
    const current = ctx.spawned ?? ctx.selection[ctx.selection.length - 1] ?? null
    const index = current ? hits.findIndex((h) => h.id === current || h.chain.includes(current)) : -1
    hit = hits[index >= 0 ? (index + 1) % hits.length : 1]!
  }
  const id = sceneId(ctx.doc, hit)
  if (!id || !ctx.doc) return { kind: 'game', hit }
  // Alt picks exactly what is behind; a plain click follows the copy rule (whole copy, then inside).
  const target = ctx.behind ? id : selectTargetFor(ctx.doc, ctx.selection, id)
  return { kind: 'scene', id: target, hit }
}

/**
 * Behaviors that ignored a hand move (the game's `snapped-back`, runtime/hand-moves.ts): the game
 * found one pulling its object back to where it was before the person moved it, put the object back
 * and started the behavior again there. The person gets a quiet note in the toolbar; Claude is told
 * with the next message (hand-edits.ts), so it can add `edited()` to that behavior. The person never
 * depends on that: the engine already handled it.
 */
import type { GameMessage } from '@shared/play'
import { pauseEditStore } from './store'

type SnappedBack = Extract<GameMessage, { type: 'snapped-back' }>

export interface SnapBack {
  entityId: string
  entityName: string
  behavior: string
  source?: string
  restarted: boolean
  at: number
}

let noted: SnapBack[] = []
/**
 * Objects last moved by an AI call or another program (a scene file rewritten while the game is paused
 * reaches the game as moves too): the engine restarts their behaviors the same way, but nobody is told that
 * the person moved something.
 */
const othersMoved = new Set<string>()

/** The open scene moved objects of the running game: by the person's hand, or not. */
export function noteMovers(ids: readonly string[], byHand: boolean): void {
  for (const id of ids) {
    if (byHand) othersMoved.delete(id)
    else othersMoved.add(id)
  }
}
let noteId = 0

/** The words of the quiet note. */
export function snapBackText(s: Pick<SnapBack, 'entityName' | 'behavior' | 'restarted'>): string {
  return s.restarted
    ? `“${s.entityName}” went back to its old place · restarted its ${s.behavior} where you put it`
    : `“${s.entityName}” went back to its old place · its ${s.behavior} starts there next play`
}

/** The game reported a behavior that ignored a hand move. */
export function noteSnapBack(message: SnappedBack): void {
  if (othersMoved.has(message.entityId)) return
  const entry: SnapBack = {
    entityId: message.entityId,
    entityName: message.entityName,
    behavior: message.behavior,
    ...(message.source ? { source: message.source } : {}),
    restarted: message.restarted,
    at: Date.now(),
  }
  noted = [...noted.filter((s) => !(s.entityId === entry.entityId && s.behavior === entry.behavior)), entry].slice(-8)
  pauseEditStore.setState({ runNote: { id: ++noteId, text: snapBackText(entry), at: entry.at } })
}

/** What Claude is told: behaviors that ignored a hand move since `since` (ms). */
export function snapBackLines(since: number): string[] {
  return noted
    .filter((s) => s.at >= since)
    .map((s) => {
      const where = s.source ? ` (${s.source})` : ''
      const what = s.restarted ? 'it was restarted' : 'it could not restart (stopped until the next play)'
      return `${s.behavior}${where} ignored a hand move of "${s.entityName}" (${s.entityId}) in the paused game: it pulled the object back to its old place; ${what}; add edited() to it (engine_reference("pause")).`
    })
}

export function forgetSnapBacks(): void {
  noted = []
  othersMoved.clear()
}

/**
 * Ways out of the play area that the user's own hand edits opened
 * (viewport/way-out/notice.ts finds them), kept so Claude is told with the
 * next message (hand-edits.ts: `changedByUserSinceYourLastReply`). An entry
 * goes away when the way out closes again (an undo, a wall put back, or
 * Claude closing it when asked). The user may have dismissed the notice:
 * that is said too.
 */

export interface OpenedWay {
  /** Where it leaves (rounded to the meter): the same spot is one entry. */
  key: string
  path: string
  /** What the user was told ("Wall North" no longer meets "Wall West": the player can leave here.). */
  text: string
  /** The object the edit changed, if known. */
  edited: { id: string; name: string } | null
  at: [number, number, number]
  openedAt: number
  dismissed: boolean
}

let opened: OpenedWay[] = []

export function noteOpenedWay(way: OpenedWay): void {
  opened = [...opened.filter((w) => !(w.path === way.path && w.key === way.key)), way].slice(-8)
}

export function markWayDismissed(path: string, key: string): void {
  opened = opened.map((w) => (w.path === path && w.key === key ? { ...w, dismissed: true } : w))
}

/** Keeps only the scene's entries still open (`stillOpen`), and every other scene's. */
export function keepOpenWays(path: string, stillOpen: (way: OpenedWay) => boolean): void {
  opened = opened.filter((w) => w.path !== path || stillOpen(w))
}

export function forgetOpenedWays(): void {
  opened = []
}

const round = (v: number) => Math.round(v * 10) / 10

/** The lines Claude is told: ways out the user's edits opened since `since` (ms) that are still open. */
export function openedWayLines(since: number): string[] {
  return opened
    .filter((w) => w.openedAt >= since)
    .map((w) => {
      const who = w.edited ? `Their hand edit of "${w.edited.name}" (${w.edited.id})` : 'Their hand edit'
      const seen = w.dismissed ? ' They saw the editor\'s notice about it and dismissed it.' : ''
      return `${who} [${w.path}] opened a way out of the play area at [${w.at.map(round).join(', ')}]: ${w.text}${seen}`
    })
}

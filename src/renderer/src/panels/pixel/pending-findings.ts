/**
 * Pixels to ring on a document's canvas the next time the studio shows it
 * (set by flows that create a document and then open the studio, like
 * turning pixel art drawn big into a sprite: its doubtful pixels).
 */
const pending = new Map<string, [number, number][]>()

export function setPendingFindings(path: string, points: [number, number][]): void {
  if (points.length) pending.set(path, points)
  else pending.delete(path)
}

/** The pixels waiting for `path` (once; null when none). */
export function takePendingFindings(path: string): [number, number][] | null {
  const points = pending.get(path) ?? null
  pending.delete(path)
  return points
}

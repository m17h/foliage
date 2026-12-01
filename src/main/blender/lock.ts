/**
 * One Blender at a time: agent runs and background model conversions share
 * this queue. It keeps memory use predictable, and an agent run's
 * before/after look at the project never mistakes a conversion's new .glb
 * for something its script did.
 */
let tail: Promise<unknown> = Promise.resolve()

export function oneBlenderAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const next = tail.then(fn, fn)
  tail = next.catch(() => undefined)
  return next
}

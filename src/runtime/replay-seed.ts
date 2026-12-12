/** Only the disposable, opt-in replay frame gets a repeatable Math.random.
 * Applied after module evaluation, before scene scripts and behaviors start.
 * Wall-clock timers, module globals and independent generators can vary. */
export function replayRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function replaySeedFrom(query: URLSearchParams, editor: boolean): number | undefined {
  const text = query.get('replay')
  if (!editor || query.get('mode') !== 'play' || !text || !/^\d{1,10}$/.test(text)) return undefined
  const value = Number(text)
  return value <= 0xffffffff ? value : undefined
}

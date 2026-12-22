/** What a hand does to a string that has been struck, on its recording at 48 kHz. */
const RATE = 48000

/** The side of a hand on the strings by the bridge: the pick is heard, then the highs go first and the low thump stays. */
export function palm(x: Float32Array, hz: number, velocity: number): void {
  // Harder strokes press less: the note opens up a little.
  const open = 0.75 + velocity * 0.5
  const lows = 0.052 * open * Math.min(1.4, Math.max(0.55, (110 / hz) ** 0.35))
  let a = 0
  let b = 0
  let c = 0
  let d = 0
  const split = 1 - Math.exp((-2 * Math.PI * Math.max(180, hz * 2.2)) / RATE)
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE
    const cut = Math.max(hz * 6, 5600 * Math.exp(-t / (0.034 * open)))
    const k = 1 - Math.exp((-2 * Math.PI * cut) / RATE)
    a += (x[i]! - a) * k
    b += (a - b) * k
    c += (b - c) * split
    d += (c - d) * split
    const body = d * 0.95 * Math.exp(-t / lows)
    const rest = (b - d) * Math.exp(-t / (lows * 0.6))
    x[i] = body + rest
  }
}

/** A gentle low-pass that shifts nothing in time: once forwards, once backwards. `k` of sample i. */
function softened(x: Float32Array, k: (i: number) => number): Float32Array {
  const out = new Float32Array(x.length)
  let low = 0
  for (let i = 0; i < x.length; i++) out[i] = low += (x[i]! - low) * k(i)
  low = 0
  for (let i = x.length - 1; i >= 0; i--) out[i] = low += (out[i]! - low) * k(i)
  return out
}

/**
 * The same hand, in tune. In `palm` the highs that die away reach the ear earlier than the low thump
 * that stays, so the note slides back while it fades and sounds 10 to 30 cents flat; here nothing is
 * shifted. For songs with `tuning` 2 (../../../program/format.ts); older ones keep `palm`.
 */
export function palmInTune(x: Float32Array, hz: number, velocity: number): void {
  const open = 0.75 + velocity * 0.5
  const lows = 0.052 * open * Math.min(1.4, Math.max(0.55, (110 / hz) ** 0.35))
  const split = 1 - Math.exp((-2 * Math.PI * Math.max(180, hz * 2.2)) / RATE)
  const b = softened(x, (i) => 1 - Math.exp((-2 * Math.PI * Math.max(hz * 6, 5600 * Math.exp(-i / RATE / (0.034 * open)))) / RATE))
  const d = softened(b, () => split)
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE
    x[i] = d[i]! * 0.95 * Math.exp(-t / lows) + (b[i]! - d[i]!) * Math.exp(-t / (lows * 0.6))
  }
}

/** Strings that are only touched: a scratch with a hint of a note. */
export function dead(x: Float32Array): void {
  let low = 0
  let high = 0
  const up = 1 - Math.exp((-2 * Math.PI * 260) / RATE)
  const down = 1 - Math.exp((-2 * Math.PI * 3400) / RATE)
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE
    low += (x[i]! - low) * up
    high += (x[i]! - low * 0.8 - high) * down
    x[i] = high * 1.5 * Math.exp(-t / 0.018)
  }
}

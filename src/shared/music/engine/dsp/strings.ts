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

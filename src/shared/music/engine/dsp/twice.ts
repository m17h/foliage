import { kaiserHalfband } from './halfband'

/** Twice as many samples and back, so a hard bend of the wave folds no wrong tones into the sound. */
export class Halfband {
  private static readonly side = kaiserHalfband(31, 7)
  private readonly up: Float64Array
  private readonly down: Float64Array
  constructor(private readonly n: number) {
    this.up = new Float64Array(n + 32)
    this.down = new Float64Array(n * 2 + 64)
  }

  raise(x: ArrayLike<number>, y: Float64Array): void {
    const { up, n } = this
    const side = Halfband.side
    up.copyWithin(0, n, n + 16)
    for (let i = 0; i < n; i++) up[16 + i] = x[i]!
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (let j = 0; j < 8; j++) sum += side[j]! * (up[i + 7 - j]! + up[i + 8 + j]!)
      y[2 * i] = up[i + 7]!
      y[2 * i + 1] = 2 * sum
    }
  }

  lower(x: Float64Array, y: Float64Array | Float32Array): void {
    const { down, n } = this
    const side = Halfband.side
    down.copyWithin(0, n * 2, n * 2 + 32)
    down.set(x.subarray(0, n * 2), 32)
    for (let i = 0; i < n; i++) {
      const c = 2 * i + 16
      let sum = 0.5 * down[c]!
      for (let j = 0; j < 8; j++) sum += side[j]! * (down[c - 2 * j - 1]! + down[c + 2 * j + 1]!)
      y[i] = sum
    }
  }
}

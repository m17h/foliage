import { kaiserHalfband } from './halfband'

/** Twice as many samples and back, so a hard bend of the wave folds no wrong tones into the sound. */
export class Halfband {
  /** Half of the filter's taps: written out below, since this is where distorted instruments spend their time. */
  private static readonly eight = Array.from(kaiserHalfband(31, 7)).slice(0, 8) as [number, number, number, number, number, number, number, number]
  private readonly up: Float64Array
  private readonly down: Float64Array
  constructor(private readonly n: number) {
    this.up = new Float64Array(n + 32)
    this.down = new Float64Array(n * 2 + 64)
  }

  raise(x: ArrayLike<number>, y: Float64Array): void {
    const { up, n } = this
    const [s0, s1, s2, s3, s4, s5, s6, s7] = Halfband.eight
    up.copyWithin(0, n, n + 16)
    for (let i = 0; i < n; i++) up[16 + i] = x[i]!
    for (let i = 0; i < n; i++) {
      const sum = s0 * (up[i + 7]! + up[i + 8]!) + s1 * (up[i + 6]! + up[i + 9]!) + s2 * (up[i + 5]! + up[i + 10]!) + s3 * (up[i + 4]! + up[i + 11]!) + s4 * (up[i + 3]! + up[i + 12]!) + s5 * (up[i + 2]! + up[i + 13]!) + s6 * (up[i + 1]! + up[i + 14]!) + s7 * (up[i]! + up[i + 15]!)
      y[2 * i] = up[i + 7]!
      y[2 * i + 1] = 2 * sum
    }
  }

  lower(x: Float64Array, y: Float64Array | Float32Array): void {
    const { down, n } = this
    const [s0, s1, s2, s3, s4, s5, s6, s7] = Halfband.eight
    down.copyWithin(0, n * 2, n * 2 + 32)
    down.set(x.subarray(0, n * 2), 32)
    for (let i = 0; i < n; i++) {
      const c = 2 * i + 16
      y[i] = 0.5 * down[c]! + s0 * (down[c - 1]! + down[c + 1]!) + s1 * (down[c - 3]! + down[c + 3]!) + s2 * (down[c - 5]! + down[c + 5]!) + s3 * (down[c - 7]! + down[c + 7]!) + s4 * (down[c - 9]! + down[c + 9]!) + s5 * (down[c - 11]! + down[c + 11]!) + s6 * (down[c - 13]! + down[c + 13]!) + s7 * (down[c - 15]! + down[c + 15]!)
    }
  }
}

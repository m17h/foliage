/**
 * The compressor behind `createDynamicsCompressor`, after the one browsers use: a soft knee, a
 * release that adapts to how far it has turned down, 6 ms of looking ahead and make-up gain.
 */
const db = (x: number): number => 20 * Math.log10(x)
const linear = (x: number): number => 10 ** (x / 20)
const LOOK = 0.006
/** Samples between two looks at how fast to move. */
const STEP = 32

export class Compressor {
  private known = ''
  private threshold = 0
  private kneeEnd = 0
  private kneeEndDb = 0
  private outDb = 0
  private slope = 1
  private k = 5
  private makeup = 1
  private attackSamples = 1
  private release: [number, number, number, number, number] = [0, 0, 0, 0, 0]
  // At rest: a browser's starts at 0 and lets the first tenth of a second swell.
  private average = 1
  private gain = 1
  private worst = -1
  private readonly held: [Float32Array, Float32Array]
  private at = 0

  constructor(private readonly rate: number) {
    const n = Math.max(1, Math.round(LOOK * rate))
    this.held = [new Float32Array(n), new Float32Array(n)]
  }

  /** It has let go of everything it held down. */
  get rested(): boolean {
    return this.average > 0.999 && this.gain > 0.999
  }

  get reduction(): number {
    return this.gain > 0 ? Math.min(0, db(Math.sin((Math.PI / 2) * this.gain))) : 0
  }

  set(threshold: number, knee: number, ratio: number, attack: number, release: number): void {
    const key = `${threshold},${knee},${ratio},${attack},${release}`
    if (key === this.known) return
    this.known = key
    this.threshold = linear(threshold)
    this.slope = 1 / Math.max(1, ratio)
    // The bend whose steepness at the knee's end is that of the ratio.
    const x = linear(threshold + knee)
    let [low, high] = [0.1, 10000]
    this.k = 5
    for (let i = 0; i < 15; i++) {
      const rise = x < this.threshold ? 1 : (db(this.bend(x * 1.001)) - db(this.bend(x))) / (db(x * 1.001) - db(x))
      if (rise < this.slope) high = this.k
      else low = this.k
      this.k = Math.sqrt(low * high)
    }
    this.kneeEndDb = threshold + knee
    this.kneeEnd = linear(this.kneeEndDb)
    this.outDb = db(this.bend(this.kneeEnd))
    this.makeup = (1 / this.curve(1)) ** 0.6
    this.attackSamples = Math.max(0.001, attack) * this.rate
    const [a, b, c, d] = [0.09, 0.16, 0.42, 0.98].map((zone) => zone * release * this.rate) as [number, number, number, number]
    this.release = [
      a,
      -1.5788320352845888 * a + 2.3305837032074286 * b - 0.9141194204840429 * c + 0.1623677525612032 * d,
      0.5334142869106424 * a - 1.272736789213631 * b + 0.9258856042207512 * c - 0.18656310191776226 * d,
      0.08783463138207234 * a - 0.1694162967925622 * b + 0.08588057951595272 * c - 0.00429891410546283 * d,
      -0.042416883008123074 * a + 0.1115693827987602 * b - 0.09764676325265872 * c + 0.028494263462021576 * d,
    ]
  }

  private bend(x: number): number {
    return x < this.threshold ? x : this.threshold + (1 - Math.exp(-this.k * (x - this.threshold))) / this.k
  }

  private curve(x: number): number {
    return x < this.kneeEnd ? this.bend(x) : linear(this.outDb + this.slope * (db(x) - this.kneeEndDb))
  }

  run(L: Float32Array, R: Float32Array, outL: Float32Array, outR: Float32Array): void {
    const n = L.length
    const [heldL, heldR] = this.held
    const fall = 0.0025 * this.rate
    for (let start = 0; start < n; start += STEP) {
      if (!Number.isFinite(this.average)) this.average = 1
      const wanted = Math.asin(Math.min(1, this.average)) / (Math.PI / 2)
      const difference = wanted <= 0 ? Infinity : db(this.gain / wanted)
      let speed: number
      if (wanted > this.gain) {
        this.worst = -1
        const x = 0.25 * (Math.max(-12, Math.min(0, Number.isFinite(difference) ? difference : -1)) + 12)
        const [a, b, c, d, e] = this.release
        speed = linear(5 / Math.max(1, a + b * x + c * x ** 2 + d * x ** 3 + e * x ** 4))
      } else {
        this.worst = Math.max(this.worst, Number.isFinite(difference) ? difference : 1)
        speed = 1 - (0.25 / Math.max(0.5, this.worst)) ** (1 / this.attackSamples)
      }
      for (let i = start; i < Math.min(n, start + STEP); i++) {
        const loud = Math.max(Math.abs(L[i]!), Math.abs(R[i]!))
        const held = loud <= 0.0001 ? 1 : this.curve(loud) / loud
        const rise = held > this.average ? linear(Math.max(2, -db(held)) / fall) - 1 : 1
        this.average = Math.min(1, this.average + (held - this.average) * rise)
        if (speed < 1) this.gain += (wanted - this.gain) * speed
        else this.gain = Math.min(1, Math.max(this.gain, 1e-6) * speed)
        const total = this.makeup * Math.sin((Math.PI / 2) * this.gain)
        const [l, r] = [heldL[this.at]!, heldR[this.at]!]
        heldL[this.at] = L[i]!
        heldR[this.at] = R[i]!
        this.at = (this.at + 1) % heldL.length
        outL[i] = l * total
        outR[i] = r * total
      }
    }
  }
}

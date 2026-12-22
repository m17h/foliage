/**
 * An audio graph rendered ahead of time in plain JavaScript: Web Audio's nodes under their own names
 * (`createOscillator`, `new BiquadFilterNode(audio, {...})`), so an instrument written the way every
 * browser example is written runs in the song renderer, in a worker and in Node alike, and gives the
 * same samples every time. On top of the standard: `process` (any DSP, sample by sample).
 *
 * Sounds are pulled block by block from the output. A node that will never sound again leaves the
 * graph, so thousands of notes cost only what is heard at the time.
 */
import { AMP_MODELS, CABINETS, cabinetResponse, GuitarAmp, type AmpSettings, type CabinetKind } from '../engine/dsp/amp'
import { RealFFT, type RealSpectrum } from '../engine/dsp/fft'
import { sinc, SINC_PHASES, SINC_TAPS } from '../engine/dsp/sinc'
import { Halfband } from '../engine/dsp/twice'
import { AudioParam, BLOCK, signal, type Clock, type Signal, type Source, type Wire } from './param'
import { Compressor } from './compressor'
import { PeriodicWave, standardWave } from './wave'

export { AudioParam, BLOCK, PeriodicWave }
export type { Signal }

/** Quieter than this is silence: it lets filters and echoes come to an end. */
const SILENT = 1e-7

const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

/** Samples, as `createBuffer` makes them. */
export class AudioBuffer {
  readonly length: number
  readonly sampleRate: number
  readonly numberOfChannels: number
  /** A recording: read between its samples as finely as recorded instruments are. */
  readonly fine: boolean = false
  private readonly data: Float32Array[]

  constructor(options: { length: number; sampleRate: number; numberOfChannels?: number; channels?: Float32Array[] }) {
    this.length = Math.max(1, Math.floor(finite(options.length, 1)))
    this.sampleRate = finite(options.sampleRate, 48000)
    this.numberOfChannels = Math.min(2, Math.max(1, Math.floor(finite(options.numberOfChannels, 1))))
    if (this.length > 48000 * 400) throw new RangeError('A buffer can hold 400 seconds at most.')
    if (options.channels) this.fine = true
    this.data = options.channels ?? Array.from({ length: this.numberOfChannels }, () => new Float32Array(this.length))
  }

  get duration(): number {
    return this.length / this.sampleRate
  }

  getChannelData(channel: number): Float32Array {
    const data = this.data[channel]
    if (!data) throw new RangeError(`This buffer has ${this.numberOfChannels} channel${this.numberOfChannels > 1 ? 's' : ''}.`)
    return data
  }

  copyToChannel(source: Float32Array, channel: number, start = 0): void {
    this.getChannelData(channel).set(source.subarray(0, Math.max(0, this.length - start)), start)
  }

  copyFromChannel(target: Float32Array, channel: number, start = 0): void {
    target.set(this.getChannelData(channel).subarray(start, start + target.length))
  }
}

export abstract class AudioNode implements Source {
  /** What is plugged in, per input. */
  protected readonly wires: Wire[][] = [[]]
  protected readonly outs: Signal[] = [signal()]
  private readonly targets: { node: AudioNode | AudioParam; output: number; input: number }[] = []
  private block = Number.NaN
  protected busy = false
  finished = false
  /** Accepted and without effect: sound here is always one or two channels. */
  channelCount = 2
  channelCountMode = 'max'
  channelInterpretation = 'speakers'
  readonly numberOfInputs: number = 1
  readonly numberOfOutputs: number = 1

  constructor(readonly context: AudioGraph) {
    if (!(context instanceof AudioGraph)) throw new TypeError(`new ${new.target.name}(audio, {...}): the first argument is the audio context the instrument was given.`)
  }

  connect(target: AudioNode, output?: number, input?: number): AudioNode
  connect(target: AudioParam, output?: number): void
  connect(target: AudioNode | AudioParam, output = 0, input = 0): AudioNode | void {
    if (!(target instanceof AudioNode) && !(target instanceof AudioParam)) throw new TypeError('connect() needs a node or a parameter of this audio context.')
    if (output >= this.numberOfOutputs) throw new RangeError(`This node has ${this.numberOfOutputs} output${this.numberOfOutputs === 1 ? '' : 's'}.`)
    if (target instanceof AudioNode && input >= target.numberOfInputs) throw new RangeError(`That node has ${target.numberOfInputs} input${target.numberOfInputs === 1 ? '' : 's'}.`)
    if (this.context.asking) return target instanceof AudioNode ? target : undefined
    if (!this.targets.some((t) => t.node === target && t.output === output && t.input === input)) {
      this.targets.push({ node: target, output, input })
      this.plug(target, output, input)
    }
    if (target instanceof AudioNode) return target
  }

  disconnect(target?: AudioNode | AudioParam | number): void {
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i]!
      if (target !== undefined && t.node !== target && t.output !== target) continue
      this.targets.splice(i, 1)
      const wires = t.node instanceof AudioParam ? t.node.wires : t.node.wires[t.input]!
      const at = wires.findIndex((w) => w.from === this && w.output === t.output)
      if (at >= 0) wires.splice(at, 1)
    }
    this.context.version++
  }

  private plug(target: AudioNode | AudioParam, output: number, input: number): void {
    const wires = target instanceof AudioParam ? target.wires : target.wires[input]!
    if (!wires.some((w) => w.from === this && w.output === output)) wires.push({ from: this, output })
    this.context.version++
    if (target instanceof AudioNode) target.wake()
  }

  /** Something new was plugged into a node that had come to an end: it is back in the graph. */
  private wake(): void {
    if (!this.finished || this instanceof AudioScheduledSourceNode) return
    this.finished = false
    for (const t of this.targets) this.plug(t.node, t.output, t.input)
  }

  /** The nodes that hear this one (./graph.ts uses it to find echoes that feed themselves). */
  get hears(): AudioNode[] {
    return this.targets.flatMap((t) => (t.node instanceof AudioNode ? [t.node] : []))
  }

  /** It has been heard, so from now on it is worked out in every block until it ends. */
  awake = false
  private known = -1
  private first = Infinity

  /** The first moment anything can be heard here: a note far ahead costs nothing until then. */
  get begins(): number {
    if (this.awake) return -Infinity
    if (this.known !== this.context.version) {
      this.known = this.context.version
      this.first = -Infinity
      this.first = this.earliest()
    }
    return this.first
  }

  protected earliest(): number {
    let first = Infinity
    for (const wires of this.wires) for (const { from } of wires) first = Math.min(first, from.begins)
    return first
  }

  pull(output: number): Signal {
    if (this.block !== this.context.block && !this.busy) {
      this.block = this.context.block
      this.awake = true
      this.busy = true
      this.run()
      this.busy = false
    }
    return this.outs[output]!
  }

  /** Works out one block into `outs`. */
  protected abstract run(): void

  private readonly mixed: Signal[] = []
  /** Everything plugged into an input, added up. The result may be another node's own signal: read only. */
  protected gather(input = 0): Signal {
    const wires = this.wires[input]!
    let only: Signal | null = null
    let sum: Signal | null = null
    for (let w = 0; w < wires.length; w++) {
      const { from, output } = wires[w]!
      if (from.begins >= this.context.until) continue
      const s = from.pull(output)
      if (from.finished) wires.splice(w--, 1)
      if (s.channels === 0) continue
      if (!only) {
        only = s
        continue
      }
      if (!sum) {
        sum = this.mixed[input] ??= signal()
        sum.L.set(only.L)
        if (only.channels === 2) sum.R.set(only.R)
        sum.channels = only.channels
      }
      const { L, R } = sum
      if (s.channels === 2 && sum.channels === 1) {
        R.set(L)
        sum.channels = 2
      }
      for (let i = 0; i < BLOCK; i++) L[i]! += s.L[i]!
      if (sum.channels === 2) {
        const from = s.channels === 2 ? s.R : s.L
        for (let i = 0; i < BLOCK; i++) R[i]! += from[i]!
      }
    }
    return sum ?? only ?? NOTHING
  }

  /** Nothing comes in and nothing is left inside: this node leaves the graph until something is plugged in. */
  protected rest(out: Signal): void {
    out.channels = 0
    if (this.wires.every((w) => w.length === 0)) this.finished = true
  }
}

const NOTHING = signal()

function option(node: object, options: Record<string, unknown> | undefined): void {
  for (const [name, value] of Object.entries(options ?? {})) {
    const target = (node as Record<string, unknown>)[name]
    if (target instanceof AudioParam) target.value = value as number
    else if (value !== undefined && !(name === 'disableNormalization')) (node as Record<string, unknown>)[name] = value
  }
}
type Options = Record<string, unknown>

// --- sources --------------------------------------------------------------------------------------

abstract class AudioScheduledSourceNode extends AudioNode {
  override readonly numberOfInputs = 0
  protected from = Infinity
  protected until = Infinity
  onended: (() => void) | null = null

  start(when = this.context.currentTime): void {
    if (this.from !== Infinity) throw new Error('A source can only be started once: make a new one for every note.')
    this.from = Math.max(this.context.currentTime, finite(when, this.context.currentTime))
    this.context.version++
  }

  protected override earliest(): number {
    return this.from
  }

  stop(when = this.context.currentTime): void {
    if (this.from === Infinity) throw new Error('stop() before start(): start the source first.')
    this.until = finite(when, this.context.currentTime)
  }

  /** The samples of this block it sounds in: [first, past the last], or null. */
  protected span(): [number, number] | null {
    const { frame, sampleRate } = this.context
    const first = Math.max(0, Math.ceil(this.from * sampleRate - 1e-6) - frame)
    const last = Math.min(BLOCK, Math.ceil(this.until * sampleRate - 1e-6) - frame)
    if (last <= 0) this.end()
    return first < BLOCK && last > first ? [first, last] : null
  }

  protected end(): void {
    this.finished = true
    this.outs[0]!.channels = 0
  }
}

export class OscillatorNode extends AudioScheduledSourceNode {
  readonly frequency: AudioParam
  readonly detune: AudioParam
  private shape: PeriodicWave = standardWave('sine')
  private kind = 'sine'
  private phase = 0
  private begun = false

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.frequency = new AudioParam(context, 440, 'frequency')
    this.detune = new AudioParam(context, 0, 'detune')
    const { periodicWave, ...rest } = options ?? {}
    // { type: 'custom', periodicWave } is how a browser wants it written.
    if (periodicWave && rest.type === 'custom') delete rest.type
    option(this, rest)
    if (periodicWave) this.setPeriodicWave(periodicWave as PeriodicWave)
  }

  get type(): string {
    return this.kind
  }

  set type(type: string) {
    this.shape = standardWave(type)
    this.kind = type
  }

  setPeriodicWave(wave: PeriodicWave): void {
    if (!(wave instanceof PeriodicWave)) throw new TypeError('setPeriodicWave() needs a wave made with createPeriodicWave().')
    this.shape = wave
    this.kind = 'custom'
  }

  protected run(): void {
    const out = this.outs[0]!
    out.channels = 0
    const span = this.span()
    if (!span) return
    const [first, last] = span
    const { sampleRate, frame } = this.context
    const { frequency, detune } = this
    frequency.run()
    detune.run()
    const { L } = out
    if (first > 0) L.fill(0, 0, first)
    if (last < BLOCK) L.fill(0, last)
    const perHz = 1 / sampleRate
    const steady = !frequency.moving && !detune.moving
    let step = frequency.steady * 2 ** (detune.steady / 1200) * perHz
    if (!this.begun) {
      this.begun = true
      this.phase += Math.max(0, frame + first - this.from * sampleRate) * step
    }
    let phase = this.phase - Math.floor(this.phase)
    if (steady) {
      phase = this.shape.read(L, first, last, phase, step)
    } else {
      const f = frequency.moving ? frequency.values : null
      const d = detune.moving ? detune.values : null
      // The pitch bend is worked out every 4 samples and drawn straight in between.
      let bend = 2 ** (detune.steady / 1200)
      let slope = 0
      const { shape } = this
      for (let i = first; i < last; i++) {
        if (d) {
          if ((i & 3) === 0 || i === first) {
            bend = 2 ** (d[i]! / 1200)
            const next = d[Math.min(BLOCK - 1, i + 4)]!
            slope = next === d[i]! ? 0 : (2 ** (next / 1200) - bend) / 4
          } else bend += slope
        }
        step = (f ? f[i]! : frequency.steady) * bend * perHz
        L[i] = shape.at(phase, step)
        phase += step
        phase -= Math.floor(phase)
      }
    }
    this.phase = phase
    out.channels = 1
  }
}

export class ConstantSourceNode extends AudioScheduledSourceNode {
  readonly offset: AudioParam

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.offset = new AudioParam(context, 1, 'offset')
    option(this, options)
  }

  protected run(): void {
    const out = this.outs[0]!
    out.channels = 0
    const span = this.span()
    if (!span) return
    this.offset.run()
    out.L.fill(0)
    for (let i = span[0]; i < span[1]; i++) out.L[i] = this.offset.moving ? this.offset.values[i]! : this.offset.steady
    out.channels = 1
  }
}

const bufferOnly = (buffer: AudioBuffer | null): AudioBuffer | null => {
  if (buffer && !(buffer instanceof AudioBuffer)) throw new TypeError(`buffer needs an AudioBuffer, not ${(buffer as object) instanceof AudioNode ? 'a node: connect to that node instead' : 'something else: audio.createBuffer(channels, length, sampleRate) makes one'}.`)
  return buffer
}

export class AudioBufferSourceNode extends AudioScheduledSourceNode {
  readonly playbackRate: AudioParam
  readonly detune: AudioParam
  private sound: AudioBuffer | null = null
  loop = false
  loopStart = 0
  loopEnd = 0
  private position = 0
  private left = Infinity
  private begun = false

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.playbackRate = new AudioParam(context, 1, 'playbackRate')
    this.detune = new AudioParam(context, 0, 'detune')
    option(this, options)
  }

  get buffer(): AudioBuffer | null {
    return this.sound
  }

  set buffer(buffer: AudioBuffer | null) {
    this.sound = bufferOnly(buffer)
  }

  override start(when?: number, offset = 0, duration = Infinity): void {
    super.start(when)
    this.position = Math.max(0, finite(offset, 0))
    this.left = duration === undefined ? Infinity : Math.max(0, duration)
  }

  protected run(): void {
    const out = this.outs[0]!
    out.channels = 0
    const span = this.span()
    const { buffer } = this
    if (!span) return
    if (!buffer) return this.end()
    const { sampleRate, frame } = this.context
    this.playbackRate.run()
    this.detune.run()
    const rate = buffer.sampleRate
    if (!this.begun) {
      this.begun = true
      this.position = this.position * rate + Math.max(0, frame + span[0] - this.from * sampleRate) * (rate / sampleRate) * this.playbackRate.steady
      this.left *= rate
    }
    const stereo = buffer.numberOfChannels === 2
    const a = buffer.getChannelData(0)
    const b = stereo ? buffer.getChannelData(1) : a
    const n = buffer.length
    const looping = this.loop
    const from = looping && this.loopEnd > this.loopStart ? Math.max(0, this.loopStart * rate) : 0
    const to = looping && this.loopEnd > this.loopStart ? Math.min(n, this.loopEnd * rate) : n
    const { L, R } = out
    L.fill(0)
    R.fill(0)
    const speed = rate / sampleRate
    const table = sinc()
    const bent = this.detune.moving ? null : 2 ** (this.detune.steady / 1200)
    let { position } = this
    for (let i = span[0]; i < span[1]; i++) {
      if (this.left <= 0 || (!looping && (position >= n || position < 0))) {
        this.finished = true
        break
      }
      if (looping && position >= to) position = from + ((position - from) % (to - from))
      const k = Math.floor(position)
      const x = position - k
      if (buffer.fine) {
        const row = Math.round(x * SINC_PHASES) * SINC_TAPS
        const first = k - SINC_TAPS / 2 + 1
        let l = 0
        let r = 0
        for (let t = 0; t < SINC_TAPS; t++) l += (a[first + t] ?? 0) * table[row + t]!
        if (stereo) for (let t = 0; t < SINC_TAPS; t++) r += (b[first + t] ?? 0) * table[row + t]!
        L[i] = l
        if (stereo) R[i] = r
      } else if (x === 0) {
        L[i] = a[k]!
        if (stereo) R[i] = b[k]!
      } else {
        const after = k + 1 < (looping ? to : n) ? k + 1 : looping ? Math.floor(from) : k
        L[i] = a[k]! + (a[after]! - a[k]!) * x
        if (stereo) R[i] = b[k]! + (b[after]! - b[k]!) * x
      }
      const step = speed * (this.playbackRate.moving ? this.playbackRate.values[i]! : this.playbackRate.steady) * (bent ?? 2 ** (this.detune.values[i]! / 1200))
      position += step
      this.left -= Math.abs(step)
    }
    this.position = position
    out.channels = stereo ? 2 : 1
  }
}

// --- what sound goes through ------------------------------------------------------------------------

export class GainNode extends AudioNode {
  readonly gain: AudioParam

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.gain = new AudioParam(context, 1, 'gain')
    option(this, options)
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (s.channels === 0) return this.rest(out)
    const { gain } = this
    gain.run()
    if (!gain.moving && gain.steady === 0) {
      out.channels = 0
      return
    }
    for (const [from, to] of s.channels === 2 ? [[s.L, out.L], [s.R, out.R]] : [[s.L, out.L]]) {
      if (gain.moving) for (let i = 0; i < BLOCK; i++) to![i] = from![i]! * gain.values[i]!
      else for (let i = 0; i < BLOCK; i++) to![i] = from![i]! * gain.steady
    }
    out.channels = s.channels
  }
}

export class StereoPannerNode extends AudioNode {
  readonly pan: AudioParam

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.pan = new AudioParam(context, 0, 'pan')
    option(this, options)
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (s.channels === 0) return this.rest(out)
    const { pan } = this
    pan.run()
    const { L, R } = out
    let l = 0
    let r = 0
    let p = 0
    for (let i = 0; i < BLOCK; i++) {
      if (i === 0 || pan.moving) {
        p = Math.max(-1, Math.min(1, pan.moving ? pan.values[i]! : pan.steady))
        const x = ((s.channels === 1 ? (p + 1) / 2 : p <= 0 ? p + 1 : p) * Math.PI) / 2
        l = Math.cos(x)
        r = Math.sin(x)
      }
      const a = s.L[i]!
      if (s.channels === 1) {
        L[i] = a * l
        R[i] = a * r
      } else {
        const b = s.R[i]!
        if (p <= 0) {
          L[i] = a + b * l
          R[i] = b * r
        } else {
          L[i] = a * l
          R[i] = b + a * r
        }
      }
    }
    out.channels = 2
  }
}

const FILTERS = ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass']
/** Samples between two looks at a filter that moves. */
const FILTER_STEP = 8

export class BiquadFilterNode extends AudioNode {
  readonly frequency: AudioParam
  readonly detune: AudioParam
  readonly Q: AudioParam
  readonly gain: AudioParam
  private kind = 'lowpass'
  private readonly state = new Float64Array(4)
  private b0 = 1
  private b1 = 0
  private b2 = 0
  private a1 = 0
  private a2 = 0
  private tuned = ''

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.frequency = new AudioParam(context, 350, 'frequency')
    this.detune = new AudioParam(context, 0, 'detune')
    this.Q = new AudioParam(context, 1, 'Q')
    this.gain = new AudioParam(context, 0, 'gain')
    option(this, options)
  }

  get type(): string {
    return this.kind
  }

  set type(type: string) {
    if (!FILTERS.includes(type)) throw new TypeError(`There is no filter "${type}" (${FILTERS.join(', ')}).`)
    this.kind = type
    this.tuned = ''
  }

  /** The filter's numbers, by the formulas of the Web Audio specification. */
  private tune(frequency: number, q: number, gain: number): void {
    const nyquist = this.context.sampleRate / 2
    const f = Math.max(0, Math.min(1, frequency / nyquist))
    const set = (b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): void => {
      this.b0 = b0 / a0
      this.b1 = b1 / a0
      this.b2 = b2 / a0
      this.a1 = a1 / a0
      this.a2 = a2 / a0
    }
    const { kind } = this
    const A = 10 ** (gain / 40)
    if (f >= 1 || f <= 0) {
      const passes = kind === 'lowpass' ? f >= 1 : kind === 'highpass' ? f <= 0 : kind !== 'bandpass'
      const level = kind === 'lowshelf' && f >= 1 ? A * A : kind === 'highshelf' && f <= 0 ? A * A : passes ? 1 : 0
      return set(level, 0, 0, 1, 0, 0)
    }
    const w = Math.PI * f
    const cos = Math.cos(w)
    const sin = Math.sin(w)
    const alpha = sin / (2 * Math.max(1e-4, q))
    const inDb = sin / (2 * 10 ** (q / 20))
    const slope = (sin / 2) * Math.SQRT2
    const root = 2 * Math.sqrt(A) * slope
    switch (kind) {
      case 'lowpass':
        return set((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + inDb, -2 * cos, 1 - inDb)
      case 'highpass':
        return set((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + inDb, -2 * cos, 1 - inDb)
      case 'bandpass':
        return set(alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha)
      case 'notch':
        return set(1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha)
      case 'allpass':
        return set(1 - alpha, -2 * cos, 1 + alpha, 1 + alpha, -2 * cos, 1 - alpha)
      case 'peaking':
        return set(1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A)
      case 'lowshelf':
        return set(A * (A + 1 - (A - 1) * cos + root), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - root), A + 1 + (A - 1) * cos + root, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - root)
      default:
        return set(A * (A + 1 + (A - 1) * cos + root), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - root), A + 1 - (A - 1) * cos + root, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - root)
    }
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    const { state } = this
    if (s.channels === 0 && Math.abs(state[0]!) + Math.abs(state[1]!) + Math.abs(state[2]!) + Math.abs(state[3]!) < SILENT) {
      state.fill(0)
      return this.rest(out)
    }
    const { frequency, detune, Q, gain } = this
    frequency.run()
    detune.run()
    Q.run()
    gain.run()
    const moving = frequency.moving || detune.moving || Q.moving || gain.moving
    const read = (p: AudioParam, i: number): number => (p.moving ? p.values[i]! : p.steady)
    const channels = Math.max(s.channels, out.channels, 1) as 1 | 2
    // From one channel to two: the second goes on from where the first is.
    if (channels === 2 && out.channels === 1) {
      state[2] = state[0]!
      state[3] = state[1]!
    }
    for (let from = 0; from < BLOCK; from += moving ? FILTER_STEP : BLOCK) {
      const to = moving ? from + FILTER_STEP : BLOCK
      const key = moving ? '' : `${frequency.steady},${detune.steady},${Q.steady},${gain.steady}`
      if (moving || key !== this.tuned) this.tune(read(frequency, from) * 2 ** (read(detune, from) / 1200), read(Q, from), read(gain, from))
      this.tuned = key
      const { b0, b1, b2, a1, a2 } = this
      for (let c = 0; c < channels; c++) {
        const x = s.channels === 0 ? ZERO : c === 1 && s.channels === 2 ? s.R : s.L
        const y = c ? out.R : out.L
        let z1 = state[c * 2]!
        let z2 = state[c * 2 + 1]!
        for (let i = from; i < to; i++) {
          const v = x[i]!
          const w = b0 * v + z1
          z1 = b1 * v - a1 * w + z2
          z2 = b2 * v - a2 * w
          y[i] = w
        }
        if (!(Math.abs(z1) < 1e12)) z1 = z2 = 0
        state[c * 2] = z1
        state[c * 2 + 1] = z2
      }
    }
    out.channels = channels
  }
}
const ZERO = new Float32Array(BLOCK)

export class IIRFilterNode extends AudioNode {
  private readonly b: number[]
  private readonly a: number[]
  private readonly state: Float64Array[]

  constructor(context: AudioGraph, options: { feedforward: number[]; feedback: number[] }) {
    super(context)
    const a0 = options.feedback[0]
    if (!a0) throw new Error('An IIR filter needs a first feedback number that is not 0.')
    const n = Math.max(options.feedforward.length, options.feedback.length)
    this.b = Array.from({ length: n }, (_, i) => (options.feedforward[i] ?? 0) / a0)
    this.a = Array.from({ length: n }, (_, i) => (options.feedback[i] ?? 0) / a0)
    this.state = [new Float64Array(n), new Float64Array(n)]
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (s.channels === 0 && this.state.every((z) => z.every((v) => Math.abs(v) < SILENT))) return this.rest(out)
    const { a, b } = this
    for (let c = 0; c < 2; c++) {
      const x = s.channels === 0 ? ZERO : c && s.channels === 2 ? s.R : s.L
      const y = c ? out.R : out.L
      const z = this.state[c]!
      for (let i = 0; i < BLOCK; i++) {
        const w = b[0]! * x[i]! + z[0]!
        for (let k = 1; k < b.length; k++) z[k - 1] = b[k]! * x[i]! - a[k]! * w + (z[k] ?? 0)
        y[i] = w
      }
    }
    out.channels = Math.max(s.channels, out.channels, 1) as 1 | 2
  }
}

export class DelayNode extends AudioNode {
  readonly delayTime: AudioParam
  private readonly size: number
  private readonly rings: [Float32Array, Float32Array]
  private quiet = Infinity
  /** Blocks since both sides last differed: a sound in the middle comes out as one channel, for a panner after it. */
  private middle = Infinity
  /** It hears itself again: then it gives out what it holds first and listens after. Set by the graph. */
  loops = false

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    const { maxDelayTime, ...rest } = options ?? {}
    const longest = finite(maxDelayTime, Math.max(1, finite(rest.delayTime, 0)))
    if (longest <= 0 || longest > 60) throw new RangeError('The longest delay is between 0 and 60 seconds.')
    this.delayTime = new AudioParam(context, 0, 'delayTime')
    this.size = 2 ** Math.ceil(Math.log2(longest * context.sampleRate + BLOCK * 2))
    this.rings = [new Float32Array(this.size), new Float32Array(this.size)]
    option(this, rest)
    context.track(this)
  }

  protected run(): void {
    if (this.loops) {
      this.give(BLOCK)
      this.context.after.push(() => this.listen())
    } else {
      this.listen()
      this.give(0)
    }
  }

  private listen(): void {
    const s = this.gather()
    const at = this.context.frame & (this.size - 1)
    if (s.channels === 0) {
      if (this.quiet >= this.size) {
        if (this.wires[0]!.length === 0) this.finished = true
        return
      }
      this.quiet += BLOCK
      this.middle += BLOCK
      this.rings[0].fill(0, at, at + BLOCK)
      this.rings[1].fill(0, at, at + BLOCK)
      return
    }
    let loud = false
    const [l, r] = this.rings
    const R = s.channels === 2 ? s.R : s.L
    for (let i = 0; i < BLOCK; i++) {
      l[at + i] = s.L[i]!
      r[at + i] = R[i]!
      if (!loud && (Math.abs(s.L[i]!) > SILENT || Math.abs(R[i]!) > SILENT)) loud = true
    }
    this.quiet = loud ? 0 : this.quiet + BLOCK
    this.middle = s.channels === 2 ? 0 : this.middle + BLOCK
  }

  private give(least: number): void {
    const out = this.outs[0]!
    if (this.quiet >= this.size) {
      out.channels = 0
      return
    }
    const { delayTime, size } = this
    delayTime.run()
    const rate = this.context.sampleRate
    const mask = size - 1
    const { frame } = this.context
    const most = size - BLOCK - 1
    const [l, r] = this.rings
    for (let i = 0; i < BLOCK; i++) {
      const wait = Math.max(least, Math.min(most, (delayTime.moving ? delayTime.values[i]! : delayTime.steady) * rate))
      const whole = Math.floor(wait)
      const x = wait - whole
      const a = (frame + i - whole) & mask
      const b = (a - 1) & mask
      out.L[i] = l[a]! + (l[b]! - l[a]!) * x
      out.R[i] = r[a]! + (r[b]! - r[a]!) * x
    }
    out.channels = this.middle >= size ? 1 : 2
  }
}

export class WaveShaperNode extends AudioNode {
  private shape: Float32Array | null = null
  private times = 1
  private bands: Halfband[][] = []
  private readonly a = new Float64Array(BLOCK * 2)
  private readonly b = new Float64Array(BLOCK * 4)
  private tail = 0

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    option(this, options)
  }

  get curve(): Float32Array | null {
    return this.shape
  }

  set curve(curve: ArrayLike<number> | null) {
    if (curve && curve.length < 2) throw new RangeError('A shaper curve needs at least two values.')
    this.shape = curve ? Float32Array.from(curve) : null
  }

  get oversample(): string {
    return this.times === 1 ? 'none' : `${this.times}x`
  }

  set oversample(value: string) {
    this.times = value === '4x' ? 4 : value === '2x' ? 2 : 1
    this.bands = []
    if (this.times > 1) for (let c = 0; c < 2; c++) this.bands.push(this.times === 4 ? [new Halfband(BLOCK), new Halfband(BLOCK * 2)] : [new Halfband(BLOCK)])
  }

  private bend(x: Float64Array | Float32Array, y: Float64Array | Float32Array, n: number): void {
    const curve = this.shape!
    const last = curve.length - 1
    for (let i = 0; i < n; i++) {
      const at = ((x[i]! + 1) / 2) * last
      if (at <= 0) y[i] = curve[0]!
      else if (at >= last) y[i] = curve[last]!
      else {
        const k = at | 0
        y[i] = curve[k]! + (curve[k + 1]! - curve[k]!) * (at - k)
      }
    }
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (s.channels === 0) {
      // The filters around the curve still hold a moment of sound.
      if (this.tail <= 0) return this.rest(out)
      this.tail--
    } else this.tail = this.times > 1 ? 1 : 0
    const channels = Math.max(s.channels, s.channels === 0 ? out.channels : 1) as 1 | 2
    for (let c = 0; c < channels; c++) {
      const x = s.channels === 0 ? ZERO : c && s.channels === 2 ? s.R : s.L
      const y = c ? out.R : out.L
      if (!this.shape) y.set(x)
      else if (this.times === 1) this.bend(x, y, BLOCK)
      else {
        const [first, second] = this.bands[c]!
        const { a, b } = this
        first!.raise(x, a)
        if (second) {
          second.raise(a, b)
          this.bend(b, b, BLOCK * 4)
          second.lower(b, a)
        } else this.bend(a, a, BLOCK * 2)
        first!.lower(a, y)
      }
    }
    out.channels = channels
  }
}

/** One step's spectrum of what came in; `null`: nothing did. */
interface Stage {
  size: number
  from: number
  parts: RealSpectrum[]
  past: (RealSpectrum | null)[]
  /** Spectra to write into again. */
  spare: RealSpectrum[]
  fft: RealFFT
  input: Float32Array
  sum: RealSpectrum
  at: number
  next: number
  tail: Float32Array
}

const spectrum = (size: number): RealSpectrum => ({ real: new Float64Array(size + 1), imag: new Float64Array(size + 1) })

function sounds(x: Float32Array): boolean {
  for (let i = 0; i < x.length; i++) if (x[i] !== 0) return true
  return false
}

/** Adds `p[k] * h[k]` to `sum`, one after the other: four in one pass, because loading and storing the sum costs more than the arithmetic. */
function addProducts({ real: sr, imag: si }: RealSpectrum, p: readonly RealSpectrum[], h: readonly RealSpectrum[]): void {
  const n = sr.length
  let k = 0
  for (; k + 4 <= p.length; k += 4) {
    const { real: ar, imag: ai } = p[k]!
    const { real: br, imag: bi } = p[k + 1]!
    const { real: cr, imag: ci } = p[k + 2]!
    const { real: dr, imag: di } = p[k + 3]!
    const { real: er, imag: ei } = h[k]!
    const { real: fr, imag: fi } = h[k + 1]!
    const { real: gr, imag: gi } = h[k + 2]!
    const { real: hr, imag: hi } = h[k + 3]!
    for (let i = 0; i < n; i++) {
      const a = ar[i]!
      const b = ai[i]!
      const c = br[i]!
      const d = bi[i]!
      const e = cr[i]!
      const f = ci[i]!
      const g = dr[i]!
      const o = di[i]!
      const s = er[i]!
      const t = ei[i]!
      const u = fr[i]!
      const v = fi[i]!
      const w = gr[i]!
      const x = gi[i]!
      const y = hr[i]!
      const z = hi[i]!
      sr[i] = sr[i]! + (a * s - b * t) + (c * u - d * v) + (e * w - f * x) + (g * y - o * z)
      si[i] = si[i]! + (a * t + b * s) + (c * v + d * u) + (e * x + f * w) + (g * z + o * y)
    }
  }
  for (; k < p.length; k++) {
    const { real: ar, imag: ai } = p[k]!
    const { real: hr, imag: hi } = h[k]!
    for (let i = 0; i < n; i++) {
      sr[i]! += ar[i]! * hr[i]! - ai[i]! * hi[i]!
      si[i]! += ar[i]! * hi[i]! + ai[i]! * hr[i]!
    }
  }
}

/** A long impulse response in two sizes of steps: short ones for its start, so nothing is late, and long ones for the rest. Steps in which nothing came in cost nothing. */
class Convolution {
  private readonly stages: Stage[] = []
  private readonly pending: Float32Array
  private readonly mask: number
  private frame = 0

  constructor(response: Float32Array) {
    const big = 2048
    const room = 2 ** Math.ceil(Math.log2(big * 4))
    this.pending = new Float32Array(room)
    this.mask = room - 1
    const add = (size: number, from: number, to: number): void => {
      if (from >= to) return
      const fft = new RealFFT(size * 2)
      const parts: RealSpectrum[] = []
      for (let k = from; k < to; k += size) parts.push(fft.forward(response.subarray(k, Math.min(to, k + size))))
      this.stages.push({ size, from, parts, past: parts.map(() => null), spare: [], fft, input: new Float32Array(size), sum: spectrum(size), at: 0, next: 0, tail: new Float32Array(size * 2) })
    }
    add(BLOCK, 0, Math.min(response.length, big))
    add(big, big, response.length)
  }

  run(x: Float32Array, y: Float32Array): void {
    const { pending, mask } = this
    for (const s of this.stages) {
      s.input.set(x, s.at)
      s.at += BLOCK
      if (s.at < s.size) continue
      s.at = 0
      const { past, parts, spare, sum } = s
      const gone = past[s.next]
      if (gone) spare.push(gone)
      past[s.next] = sounds(s.input) ? s.fft.forward(s.input, spare.pop() ?? spectrum(s.size)) : null
      const heard: RealSpectrum[] = []
      const through: RealSpectrum[] = []
      for (let k = 0; k < parts.length; k++) {
        const p = past[(s.next - k + parts.length) % parts.length]
        if (!p) continue
        heard.push(p)
        through.push(parts[k]!)
      }
      s.next = (s.next + 1) % parts.length
      if (!heard.length) continue
      sum.real.fill(0)
      sum.imag.fill(0)
      addProducts(sum, heard, through)
      s.fft.inverse(sum, s.tail)
      // This step's input began `size - BLOCK` samples ago; its response starts `from` later.
      const at = this.frame + BLOCK - s.size + s.from
      for (let i = 0; i < s.size * 2; i++) pending[(at + i) & mask]! += s.tail[i]!
    }
    for (let i = 0; i < BLOCK; i++) {
      const k = (this.frame + i) & mask
      y[i] = pending[k]!
      pending[k] = 0
    }
    this.frame += BLOCK
  }
}

export class ConvolverNode extends AudioNode {
  normalize = true
  private response: AudioBuffer | null = null
  private sides: [Convolution, Convolution] | null = null
  private quiet = Infinity

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    if (options?.disableNormalization) this.normalize = false
    option(this, options)
  }

  get buffer(): AudioBuffer | null {
    return this.response
  }

  set buffer(buffer: AudioBuffer | null) {
    this.response = bufferOnly(buffer)
    this.sides = null
    if (!buffer) return
    let gain = 1
    if (this.normalize) {
      let power = 0
      for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) power += v * v
      power = Math.max(0.000125, Math.sqrt(power / (buffer.numberOfChannels * buffer.length)))
      gain = (1 / power) * 0.00125 * (44100 / buffer.sampleRate)
    }
    const side = (c: number): Convolution => new Convolution(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).map((v) => v * gain))
    this.sides = [side(0), side(1)]
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (!this.sides) return this.rest(out)
    if (s.channels === 0) {
      if (this.quiet > this.response!.length + 4096) return this.rest(out)
      this.quiet += BLOCK
    } else this.quiet = 0
    for (const c of [0, 1] as const) {
      const x = s.channels === 0 ? ZERO : c && s.channels === 2 ? s.R : s.L
      this.sides[c].run(x, c ? out.R : out.L)
    }
    out.channels = 2
  }
}

export class DynamicsCompressorNode extends AudioNode {
  readonly threshold: AudioParam
  readonly knee: AudioParam
  readonly ratio: AudioParam
  readonly attack: AudioParam
  readonly release: AudioParam
  private readonly inner: Compressor
  private quiet = Infinity
  private sides: 1 | 2 = 1

  constructor(context: AudioGraph, options?: Options) {
    super(context)
    this.threshold = new AudioParam(context, -24, 'threshold')
    this.knee = new AudioParam(context, 30, 'knee')
    this.ratio = new AudioParam(context, 12, 'ratio')
    this.attack = new AudioParam(context, 0.003, 'attack')
    this.release = new AudioParam(context, 0.25, 'release')
    this.inner = new Compressor(context.sampleRate)
    option(this, options)
  }

  /** How far it turns the sound down now, in dB. */
  get reduction(): number {
    return this.inner.reduction
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (s.channels === 0) {
      if (this.quiet > 1024 && this.inner.rested) return this.rest(out)
      this.quiet += BLOCK
    } else this.quiet = 0
    for (const p of [this.threshold, this.knee, this.ratio, this.attack, this.release]) p.run()
    this.inner.set(this.threshold.steady, this.knee.steady, this.ratio.steady, this.attack.steady, this.release.steady)
    const L = s.channels === 0 ? ZERO : s.L
    this.inner.run(L, s.channels === 2 ? s.R : L, out.L, out.R)
    if (s.channels > 0) this.sides = s.channels as 1 | 2
    out.channels = this.sides
  }
}

export class ChannelSplitterNode extends AudioNode {
  override readonly numberOfOutputs = 2
  protected override readonly outs: Signal[] = [signal(), signal()]

  protected run(): void {
    const s = this.gather()
    const [l, r] = this.outs as [Signal, Signal]
    r.channels = 0
    if (s.channels === 0) return this.rest(l)
    l.L.set(s.L)
    l.channels = 1
    if (s.channels === 2) {
      r.L.set(s.R)
      r.channels = 1
    }
  }
}

export class ChannelMergerNode extends AudioNode {
  override readonly numberOfInputs = 2
  protected override readonly wires: Wire[][] = [[], []]

  protected run(): void {
    const out = this.outs[0]!
    const sides = [this.gather(0), this.gather(1)] as const
    if (sides.every((s) => s.channels === 0)) return this.rest(out)
    sides.forEach((s, c) => {
      const to = c ? out.R : out.L
      if (s.channels === 0) to.fill(0)
      else if (s.channels === 1) to.set(s.L)
      else for (let i = 0; i < BLOCK; i++) to[i] = 0.5 * (s.L[i]! + s.R[i]!)
    })
    out.channels = 2
  }
}

/** Does the work of an AudioWorklet: reads `input` [left, right], fills `output` [left, right]. */
export type ProcessFunction = (output: [Float32Array, Float32Array], input: [Float32Array, Float32Array], time: number) => unknown

/** Any DSP written by hand. It runs from when it is made until it returns false (or the song ends). */
export class ProcessNode extends AudioNode {
  private readonly input: [Float32Array, Float32Array] = [new Float32Array(BLOCK), new Float32Array(BLOCK)]

  constructor(context: AudioGraph, private readonly work: ProcessFunction) {
    super(context)
    if (typeof work !== 'function') throw new TypeError('process() needs a function: audio.process((output, input, time) => {...}).')
  }

  protected override earliest(): number {
    return -Infinity
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    const [l, r] = this.input
    if (s.channels === 0) {
      l.fill(0)
      r.fill(0)
    } else {
      l.set(s.L)
      r.set(s.channels === 2 ? s.R : s.L)
    }
    out.L.fill(0)
    out.R.fill(0)
    out.channels = 2
    if (this.work([out.L, out.R], this.input, this.context.currentTime) === false) this.finished = true
  }
}

/** A guitar amplifier with its cabinet: everything that plays through it is distorted together. Two for a sound that differs left and right. */
export class AmpNode extends AudioNode {
  private readonly amps: { amp: GuitarAmp; box: Convolution | null }[] = []
  private readonly between = new Float32Array(BLOCK)
  private readonly make: () => { amp: GuitarAmp; box: Convolution | null }
  private readonly level: number
  private quiet = Infinity

  constructor(context: AudioGraph, options: AmpOptions = {}) {
    super(context)
    const { model = 'crunch', cabinet = model === 'clean' ? 'open' : 'closed' } = options
    if (!AMP_MODELS.includes(model)) throw new TypeError(`amp(): model is one of ${AMP_MODELS.map((m) => `"${m}"`).join(', ')}.`)
    if (!CABINETS.includes(cabinet)) throw new TypeError(`amp(): cabinet is one of ${CABINETS.map((c) => `"${c}"`).join(', ')}.`)
    const knob = (name: 'drive' | 'tone' | 'bass' | 'mid' | 'treble' | 'presence'): number => Math.max(0, Math.min(10, finite(options[name], 5)))
    const settings: AmpSettings = { model, drive: knob('drive'), bass: knob('bass'), mid: knob('mid'), treble: knob('treble'), presence: knob('presence') }
    const { sampleRate } = context
    this.level = 10 ** (finite(options.level, 0) / 20)
    this.make = () => ({ amp: new GuitarAmp(settings, sampleRate), box: cabinet === 'none' ? null : new Convolution(cabinetResponse(cabinet, knob('tone'), sampleRate)) })
  }

  protected run(): void {
    const out = this.outs[0]!
    const s = this.gather()
    if (s.channels === 0) {
      if (this.quiet > this.context.sampleRate) return this.rest(out)
      this.quiet += BLOCK
    } else this.quiet = 0
    const sides = Math.max(1, s.channels, this.amps.length)
    while (this.amps.length < sides) this.amps.push(this.make())
    this.amps.forEach(({ amp, box }, c) => {
      const to = c ? out.R : out.L
      amp.block(s.channels === 0 ? ZERO : c && s.channels === 2 ? s.R : s.L, box ? this.between : to)
      box?.run(this.between, to)
      for (let i = 0; i < BLOCK; i++) to[i] = to[i]! * this.level
    })
    out.channels = sides as 1 | 2
  }
}

class AudioDestinationNode extends AudioNode {
  override readonly numberOfOutputs = 1
  protected run(): void {
    const s = this.gather()
    const out = this.outs[0]!
    out.channels = s.channels
    if (s.channels === 0) return
    out.L.set(s.L)
    out.R.set(s.channels === 2 ? s.R : s.L)
  }
}

export interface AmpOptions extends Partial<AmpSettings> {
  cabinet?: CabinetKind
  /** 0..10: the microphone from the edge of the speaker to its middle. */
  tone?: number
  /** dB. */
  level?: number
}

/** The context an instrument is given. */
export class AudioGraph implements Clock {
  readonly destination: AudioNode
  frame: number
  block = 0
  /** What echoes that feed themselves still have to hear in this block. */
  readonly after: (() => void)[] = []
  /** Goes up when something is plugged in or out, or gets its start. */
  version = 0
  private looked = -1
  private readonly delays = new Set<DelayNode>()

  /** `asking`: nothing is played, only looked at for the recordings it wants; nodes are not kept. */
  constructor(readonly sampleRate: number, startFrame = 0, readonly asking = false) {
    this.frame = startFrame
    this.destination = new AudioDestinationNode(this)
  }

  get currentTime(): number {
    return this.frame / this.sampleRate
  }

  /** Seconds at the end of the block. */
  get until(): number {
    return (this.frame + BLOCK) / this.sampleRate
  }

  /** The next block of everything that reaches the destination. */
  next(): Signal {
    return this.nextOf([this.destination])[0]!
  }

  /** The next block at several places of the graph at once. */
  nextOf(nodes: readonly AudioNode[]): Signal[] {
    this.block++
    if (this.looked !== this.version && this.delays.size) this.findLoops()
    const all = nodes.map((node) => node.pull(0))
    while (this.after.length) this.after.shift()!()
    this.frame += BLOCK
    return all
  }

  /** Which delays hear themselves again. */
  private findLoops(): void {
    this.looked = this.version
    for (const delay of this.delays) {
      if (delay.finished) {
        this.delays.delete(delay)
        continue
      }
      const seen = new Set<AudioNode>()
      const look = [...delay.hears]
      delay.loops = false
      while (look.length) {
        const node = look.pop()!
        if (node === delay) {
          delay.loops = true
          break
        }
        if (seen.has(node)) continue
        seen.add(node)
        look.push(...node.hears)
      }
    }
  }

  track(node: DelayNode): void {
    if (this.asking) return
    this.delays.add(node)
  }

  createGain = (): GainNode => new GainNode(this)
  createOscillator = (): OscillatorNode => new OscillatorNode(this)
  createBufferSource = (): AudioBufferSourceNode => new AudioBufferSourceNode(this)
  createConstantSource = (): ConstantSourceNode => new ConstantSourceNode(this)
  createBiquadFilter = (): BiquadFilterNode => new BiquadFilterNode(this)
  createIIRFilter = (feedforward: number[], feedback: number[]): IIRFilterNode => new IIRFilterNode(this, { feedforward, feedback })
  createDelay = (maxDelayTime = 1): DelayNode => new DelayNode(this, { maxDelayTime })
  createWaveShaper = (): WaveShaperNode => new WaveShaperNode(this)
  createStereoPanner = (): StereoPannerNode => new StereoPannerNode(this)
  createConvolver = (): ConvolverNode => new ConvolverNode(this)
  createDynamicsCompressor = (): DynamicsCompressorNode => new DynamicsCompressorNode(this)
  createChannelSplitter = (): ChannelSplitterNode => new ChannelSplitterNode(this)
  createChannelMerger = (): ChannelMergerNode => new ChannelMergerNode(this)
  createBuffer = (numberOfChannels: number, length: number, sampleRate: number): AudioBuffer => new AudioBuffer({ numberOfChannels, length, sampleRate })
  createPeriodicWave = (real: ArrayLike<number>, imag: ArrayLike<number>, options?: { disableNormalization?: boolean }): PeriodicWave => new PeriodicWave(real, imag, !options?.disableNormalization)
  /** A guitar amplifier: "clean", "crunch" or "high-gain", its knobs from 0 to 10. */
  amp = (options?: AmpOptions): AmpNode => new AmpNode(this, options)
  /** A node whose sound a function works out, 128 samples at a time. */
  process = (work: ProcessFunction): ProcessNode => new ProcessNode(this, work)
}

/** What an instrument's code can name: the constructors of every node. */
export const NODES = {
  AudioParam,
  AudioBuffer,
  AudioNode,
  PeriodicWave,
  GainNode,
  OscillatorNode,
  AudioBufferSourceNode,
  ConstantSourceNode,
  BiquadFilterNode,
  IIRFilterNode,
  DelayNode,
  WaveShaperNode,
  StereoPannerNode,
  ConvolverNode,
  DynamicsCompressorNode,
  ChannelSplitterNode,
  ChannelMergerNode,
}

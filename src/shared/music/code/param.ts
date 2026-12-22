/**
 * The clock, the signals and the automatable values of the audio graph (./graph.ts). They follow the
 * Web Audio specification, so code written for a browser's AudioContext sounds the same here.
 */

/** Samples worked out at a time. */
export const BLOCK = 128

/** One block of sound. `channels` 0 is silence: the arrays then hold nothing of use. */
export interface Signal {
  L: Float32Array
  R: Float32Array
  channels: 0 | 1 | 2
}

export const signal = (): Signal => ({ L: new Float32Array(BLOCK), R: new Float32Array(BLOCK), channels: 0 })

export interface Clock {
  readonly sampleRate: number
  /** Seconds at the start of the block being worked out; before the song starts it is negative. */
  readonly currentTime: number
  /** The sample the block starts at, and a number that goes up with every block. */
  readonly frame: number
  readonly block: number
  /** Seconds at the end of the block. */
  readonly until: number
}

/** Something whose sound can be asked for, block by block. */
export interface Source {
  /** Works out this block (once) and gives its output. */
  pull(output: number): Signal
  /** It will never sound again. */
  readonly finished: boolean
  /** Seconds: nothing is heard from it before. */
  readonly begins: number
}

export interface Wire {
  from: Source
  output: number
}

interface ParamEvent {
  kind: 'set' | 'linear' | 'exponential' | 'target' | 'curve'
  time: number
  value: number
  /** `target`: the time constant. `curve`: how long it takes. */
  span: number
  curve?: Float32Array
  /** The value it starts from, once reached. */
  from?: number
}

const number = (value: unknown, what: string): number => {
  const n = Number(value)
  if (!Number.isFinite(n)) throw new TypeError(`${what} needs a number, not ${String(value)}.`)
  return n
}

/** A value of a node that can change over time (Web Audio's AudioParam), and that other nodes can move. */
export class AudioParam {
  readonly wires: Wire[] = []
  /** The value over the block when it moves (`moving`), and its first value when it does not. */
  readonly values = new Float32Array(BLOCK)
  moving = false
  steady: number
  private base: number
  private events: ParamEvent[] = []
  private at = -1
  private block = Number.NaN

  constructor(private readonly clock: Clock, readonly defaultValue: number, readonly name: string) {
    this.base = this.steady = defaultValue
  }

  get value(): number {
    return this.valueAt(this.clock.currentTime)
  }

  set value(value: number) {
    const v = number(value, this.name)
    if (this.events.length) this.setValueAtTime(v, this.clock.currentTime)
    else this.base = v
  }

  setValueAtTime(value: number, time: number): this {
    return this.add({ kind: 'set', value: number(value, this.name), time: number(time, 'setValueAtTime'), span: 0 })
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.anchor()
    return this.add({ kind: 'linear', value: number(value, this.name), time: number(time, 'linearRampToValueAtTime'), span: 0 })
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    const v = number(value, this.name)
    if (v === 0) throw new RangeError(`${this.name}: an exponential ramp cannot reach 0. Ramp to a small value like 0.0001.`)
    this.anchor()
    return this.add({ kind: 'exponential', value: v, time: number(time, 'exponentialRampToValueAtTime'), span: 0 })
  }

  setTargetAtTime(value: number, time: number, constant: number): this {
    return this.add({ kind: 'target', value: number(value, this.name), time: number(time, 'setTargetAtTime'), span: Math.max(0, number(constant, 'setTargetAtTime')) })
  }

  setValueCurveAtTime(curve: ArrayLike<number>, time: number, duration: number): this {
    if (curve.length < 2) throw new RangeError(`${this.name}: a value curve needs at least two values.`)
    const values = Float32Array.from(curve)
    return this.add({ kind: 'curve', value: values.at(-1)!, time: number(time, 'setValueCurveAtTime'), span: Math.max(1e-6, number(duration, 'setValueCurveAtTime')), curve: values })
  }

  cancelScheduledValues(time: number): this {
    this.events = this.events.filter((e) => e.time < time)
    this.at = Math.min(this.at, this.events.length - 1)
    return this
  }

  cancelAndHoldAtTime(time: number): this {
    const held = this.valueAt(time)
    const next = this.events.find((e) => e.time >= time)
    this.cancelScheduledValues(time)
    if (next?.kind === 'linear' || next?.kind === 'exponential') this.add({ kind: next.kind, value: held, time, span: 0 })
    else if (this.events.length) this.add({ kind: 'set', value: held, time, span: 0 })
    return this
  }

  /** A ramp with nothing before it starts now, from the value as it is. */
  private anchor(): void {
    if (!this.events.length) this.events.push({ kind: 'set', value: this.base, time: Math.max(this.clock.currentTime, -1e9), span: 0 })
  }

  private add(event: ParamEvent): this {
    const { events } = this
    let i = events.length
    while (i > 0 && events[i - 1]!.time > event.time) i--
    events.splice(i, 0, event)
    // An event written into the past or present of the timeline: find the place again.
    if (i <= this.at) this.at = -1
    return this
  }

  /** The value of event `e` at `time`, with `next` coming after it. */
  private during(e: ParamEvent, next: ParamEvent | undefined, time: number): number {
    if (next?.kind === 'linear' || next?.kind === 'exponential') {
      const from = e.kind === 'target' ? e.from! : e.value
      const start = e.kind === 'curve' ? e.time + e.span : e.time
      if (time >= start || e.kind !== 'curve') {
        const x = next.time > start ? Math.min(1, Math.max(0, (time - start) / (next.time - start))) : 1
        if (next.kind === 'linear') return from + (next.value - from) * x
        return from * next.value > 0 ? from * (next.value / from) ** x : from
      }
    }
    if (e.kind === 'target') return e.span > 0 ? e.value + (e.from! - e.value) * Math.exp(-(time - e.time) / e.span) : e.value
    if (e.kind === 'curve') {
      const x = ((time - e.time) / e.span) * (e.curve!.length - 1)
      const i = Math.min(e.curve!.length - 1, Math.max(0, Math.floor(x)))
      const a = e.curve![i]!
      return i + 1 < e.curve!.length ? a + (e.curve![i + 1]! - a) * (x - i) : a
    }
    return e.value
  }

  private valueAt(time: number): number {
    let value = this.base
    for (let i = 0; i < this.events.length && this.events[i]!.time <= time; i++) {
      const e = this.events[i]!
      const next = this.events[i + 1]
      e.from ??= value
      value = this.during(e, next, next ? Math.min(time, next.time) : time)
    }
    return value
  }

  /** Works out this block: afterwards `moving` says whether to read `values` or `steady`. */
  run(): void {
    if (this.block === this.clock.block) return
    this.block = this.clock.block
    this.timeline()
    if (this.wires.length) this.listen()
  }

  private timeline(): void {
    const { events, values, clock } = this
    if (!events.length) {
      this.moving = false
      this.steady = this.base
      return
    }
    const rate = clock.sampleRate
    const start = clock.frame
    const passed = (e: ParamEvent, sample: number): boolean => e.time * rate <= sample + 1e-6
    let before = this.at >= 0 ? this.during(events[this.at]!, undefined, events[this.at]!.time) : this.base
    const step = (sample: number): void => {
      while (this.at + 1 < events.length && passed(events[this.at + 1]!, sample)) {
        const next = events[this.at + 1]!
        const now = this.at >= 0 ? this.during(events[this.at]!, next, next.time) : this.base
        next.from ??= now
        before = now
        this.at++
      }
    }
    step(start)
    let i = 0
    this.moving = false
    while (i < BLOCK) {
      const e = this.at >= 0 ? events[this.at]! : null
      const next = events[this.at + 1]
      let end = next ? Math.min(BLOCK, Math.ceil(next.time * rate - 1e-6) - start) : BLOCK
      if (end <= i) end = i + 1
      const ramp = e && (next?.kind === 'linear' || next?.kind === 'exponential')
      const still = !e || (!ramp && (e.kind === 'set' || e.kind === 'linear' || e.kind === 'exponential' || (e.kind === 'curve' && start / rate >= e.time + e.span) || (e.kind === 'target' && Math.abs(before - e.value) < 1e-9 && e.from === e.value)))
      if (still) {
        const v = e ? e.value : this.base
        if (i === 0 && end === BLOCK) {
          this.steady = v
          return
        }
        values.fill(v, i, end)
      } else if (e.kind === 'curve') {
        for (let k = i; k < end; k++) values[k] = this.during(e, next, (start + k) / rate)
      } else {
        // Straight lines and exponentials go on from their first value.
        const t = (start + i) / rate
        const first = this.during(e, ramp ? next : undefined, t)
        if (ramp && next.kind === 'linear') {
          const from = e.kind === 'target' ? e.from! : e.value
          const slope = next.time > e.time ? (next.value - from) / (next.time - e.time) / rate : 0
          for (let k = i, v = first; k < end; k++, v += slope) values[k] = v
        } else if (ramp) {
          const from = e.kind === 'target' ? e.from! : e.value
          const factor = from * next.value > 0 && next.time > e.time ? (next.value / from) ** (1 / ((next.time - e.time) * rate)) : 1
          for (let k = i, v = first; k < end; k++, v *= factor) values[k] = v
        } else {
          const keep = e.span > 0 ? Math.exp(-1 / (e.span * rate)) : 0
          let gap = first - e.value
          // Arrived, as far as anyone can hear.
          if (Math.abs(gap) < 1e-7 * Math.max(1, Math.abs(e.value)) && i === 0 && end === BLOCK) {
            this.steady = e.value
            return
          }
          for (let k = i; k < end; k++, gap *= keep) values[k] = e.value + gap
        }
      }
      i = end
      if (i < BLOCK) step(start + i)
    }
    this.moving = true
    this.steady = values[0]!
  }

  private listen(): void {
    const { values, wires } = this
    for (let w = wires.length - 1; w >= 0; w--) {
      const { from, output } = wires[w]!
      if (from.begins >= this.clock.until) continue
      const s = from.pull(output)
      if (from.finished) wires.splice(w, 1)
      if (s.channels === 0) continue
      if (!this.moving) {
        values.fill(this.steady)
        this.moving = true
      }
      if (s.channels === 1) for (let i = 0; i < BLOCK; i++) values[i]! += s.L[i]!
      else for (let i = 0; i < BLOCK; i++) values[i]! += 0.5 * (s.L[i]! + s.R[i]!)
    }
    if (this.moving) this.steady = values[0]!
  }
}

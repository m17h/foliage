/**
 * A sound with a live slider while it plays: every step it was made at runs at once, and the ones
 * around the slider's value are heard. With a pitch known at both ends, what lies between two steps
 * glides in pitch instead of only fading from one to the other.
 */
import type { SoundRender } from '@shared/program/rendered'

export interface LiveSteps {
  slider: string
  min: number
  max: number
  /** The value it starts at. */
  value: number
  pitch?: { from: number; to: number }
  /** The steps are one sound changing (their waves add up), not sounds of their own. */
  alike: boolean
  /** Buffers by take, then by step from the lowest value on. */
  takes: AudioBuffer[][]
}

export const liveSteps = (live: NonNullable<SoundRender['live']>, takes: AudioBuffer[][], value: number | undefined): LiveSteps => ({ ...live, alike: live.alike === true, value: value ?? live.min, takes })

/** Gain and playback rate of every step at `value`. */
export function liveMix({ min, max, pitch, alike }: Pick<LiveSteps, 'min' | 'max' | 'pitch' | 'alike'>, count: number, value: number): { gain: number; rate: number }[] {
  const at = Math.min(1, Math.max(0, (value - min) / (max - min || 1))) * (count - 1)
  const low = Math.min(count - 2, Math.floor(at))
  const t = at - low
  const hz = (step: number): number => (pitch ? pitch.from * (pitch.to / pitch.from) ** (step / (count - 1)) : 1)
  return Array.from({ length: count }, (_, i) => {
    const near = i === low ? 1 - t : i === low + 1 ? t : 0
    return { gain: alike && !pitch ? near : Math.sin((near * Math.PI) / 2), rate: hz(at) / hz(i) }
  })
}

export class LiveSource {
  private readonly sources: AudioBufferSourceNode[] = []
  private readonly gains: GainNode[] = []
  onended: (() => void) | null = null

  constructor(private readonly context: BaseAudioContext, private readonly live: LiveSteps, take: number, out: AudioNode, loop: boolean, private value: number, private rate: number) {
    const mix = liveMix(live, live.takes[take]!.length, value)
    live.takes[take]!.forEach((buffer, i) => {
      const source = context.createBufferSource()
      const gain = context.createGain()
      source.buffer = buffer
      source.loop = loop
      source.playbackRate.value = rate * mix[i]!.rate
      gain.gain.value = mix[i]!.gain
      source.connect(gain).connect(out)
      this.sources.push(source)
      this.gains.push(gain)
    })
  }

  /** `offset`: seconds into the sound. */
  start(at: number, offset: number): void {
    let left = this.sources.length
    for (const source of this.sources) {
      source.onended = () => {
        if (--left === 0) this.onended?.()
      }
      source.start(at, offset % source.buffer!.duration)
    }
  }

  private apply(seconds: number): void {
    const now = this.context.currentTime
    liveMix(this.live, this.sources.length, this.value).forEach(({ gain, rate }, i) => {
      this.gains[i]!.gain.setTargetAtTime(gain, now, seconds)
      this.sources[i]!.playbackRate.setTargetAtTime(this.rate * rate, now, seconds)
    })
  }

  set(value: number): void {
    if (value === this.value) return
    this.value = value
    this.apply(0.03)
  }

  setRate(rate: number): void {
    this.rate = rate
    this.apply(0.02)
  }

  stop(): void {
    for (const source of this.sources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // Not started.
      }
      source.disconnect()
    }
    for (const gain of this.gains) gain.disconnect()
  }
}

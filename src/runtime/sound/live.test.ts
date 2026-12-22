/** The live slider of a sound: which steps are heard at a value, at what pitch. No audio device: the nodes are stand-ins. */
import { describe, expect, it } from 'vitest'
import { liveMix, LiveSource, type LiveSteps } from './live'

const range = { min: 0, max: 100 }
const power = (gains: number[]): number => gains.reduce((sum, g) => sum + g * g, 0)

describe('a live slider', () => {
  it('plays the two nearest steps, always equally loud together', () => {
    const at = (value: number) => liveMix({ ...range, alike: false }, 5, value).map((m) => m.gain)
    expect(at(0).map((g) => Math.round(g * 100))).toEqual([100, 0, 0, 0, 0])
    expect(at(100).map((g) => Math.round(g * 100))).toEqual([0, 0, 0, 0, 100])
    expect(at(37).filter((g) => g > 0.001)).toHaveLength(2)
    for (const value of [0, 12, 25, 37, 63, 99, 100, 140, -5]) expect(power(at(value))).toBeCloseTo(1, 5)
  })

  it('adds up two steps of the same wave instead of making them louder between steps', () => {
    const gains = liveMix({ ...range, alike: true }, 3, 25).map((m) => m.gain)
    expect(gains).toEqual([0.5, 0.5, 0])
  })

  it('glides in pitch between steps when the pitch is known: both heard steps sound the same note', () => {
    const pitch = { from: 50, to: 200 }
    const mix = liveMix({ ...range, pitch, alike: false }, 3, 25)
    const hz = [50, 100, 200]
    expect(mix[0]!.rate * hz[0]!).toBeCloseTo(70.71, 1)
    expect(mix[1]!.rate * hz[1]!).toBeCloseTo(70.71, 1)
  })

  it('moves what plays, and says once when all of it has ended', () => {
    const sources: { onended: (() => void) | null; rate: number; stopped: boolean }[] = []
    const gains: number[] = []
    const context = {
      currentTime: 0,
      createGain: () => {
        const i = gains.push(0) - 1
        return { gain: { set value(v: number) { gains[i] = v }, setTargetAtTime: (v: number) => (gains[i] = v) }, connect: (x: unknown) => x, disconnect() {} }
      },
      createBufferSource: () => {
        const source = { onended: null as (() => void) | null, rate: 1, stopped: false, buffer: null, loop: false, playbackRate: { set value(v: number) { source.rate = v }, setTargetAtTime: (v: number) => (source.rate = v) }, connect: (x: unknown) => x, disconnect() {}, start() {}, stop() { source.stopped = true } }
        sources.push(source)
        return source
      },
    }
    const buffer = { duration: 1 } as AudioBuffer
    const live: LiveSteps = { slider: 'speed', ...range, value: 0, alike: false, pitch: { from: 50, to: 100 }, takes: [[buffer, buffer]] }
    const playing = new LiveSource(context as unknown as BaseAudioContext, live, 0, {} as AudioNode, true, 0, 1)
    let ended = 0
    playing.onended = () => ended++
    playing.start(0, 0)
    expect(gains).toEqual([1, 0])
    playing.set(100)
    expect(gains.map((g) => Math.round(g * 100))).toEqual([0, 100])
    playing.setRate(1.5)
    expect(sources.map((s) => s.rate)).toEqual([3, 1.5])
    for (const s of sources) s.onended?.()
    expect(ended).toBe(1)
    playing.stop()
    expect(sources.every((s) => s.stopped)).toBe(true)
  })
})

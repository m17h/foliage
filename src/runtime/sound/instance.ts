/**
 * A handle on one play (`SoundInstance`): the sound may still be loading or
 * rendering when it is asked for, so the handle keeps what game code sets
 * (volume, pitch, stop) and hands it to the voice when it exists.
 */
import type { SoundInstance } from './api'
import type { Voice } from './engine'

export class SoundHandle implements SoundInstance {
  voice: Voice | null = null
  private _volume = 1
  private _pitch: number | null = null
  private readonly sliders = new Map<string, number>()
  private stopped = false
  private fade: { volume: number; seconds: number } | null = null
  /** Waiting for its sound to load. */
  pending = true

  /** `warn`: told when a slider is moved that the sound does not have. */
  constructor(readonly sound: string, private readonly warn: (message: string) => void = () => {}) {}

  attach(voice: Voice | null): void {
    this.pending = false
    if (!voice) {
      this.stopped = true
      return
    }
    this.voice = voice
    if (this.stopped) {
      voice.stop(0)
      return
    }
    if (this._volume !== 1) voice.volume = this._volume
    if (this._pitch !== null) voice.pitch = this._pitch
    for (const [name, value] of this.sliders) this.set(name, value)
    if (this.fade) voice.fadeTo(this.fade.volume, this.fade.seconds)
  }

  get playing(): boolean {
    if (this.stopped) return false
    return this.pending || !!this.voice?.playing
  }

  get volume(): number {
    return this.voice?.volume ?? this._volume
  }
  set volume(v: number) {
    const value = Number(v)
    if (!Number.isFinite(value) || value < 0) throw new RangeError('sound.volume must be 0 or more.')
    this._volume = Math.min(2, value)
    if (this.voice) this.voice.volume = this._volume
  }

  get pitch(): number {
    return this.voice?.pitch ?? this._pitch ?? 1
  }
  set pitch(v: number) {
    const value = Number(v)
    if (!Number.isFinite(value) || value <= 0) throw new RangeError('sound.pitch must be more than 0.')
    this._pitch = value
    if (this.voice) this.voice.pitch = value
  }

  set(slider: string, value: number): void {
    const v = Number(value)
    if (!Number.isFinite(v)) throw new TypeError(`sound.set("${slider}", value): the value must be a number.`)
    this.sliders.set(slider, v)
    if (!this.voice?.playing || this.voice.setSlider(slider, v)) return
    const { live } = this.voice.sound
    this.warn(`Sound "${this.sound}" has no live slider "${slider}" (${live ? `it has "${live.slider}"` : 'its file names one in "live"'}).`)
  }

  /** Like `set`, when the sound has that slider: an object plays sounds that do not. */
  move(slider: string, value: number): void {
    this.sliders.set(slider, value)
    this.voice?.setSlider(slider, value)
  }

  stop(fade = 0.05): void {
    this.stopped = true
    this.voice?.stop(Math.max(0, Number(fade) || 0))
  }

  fadeTo(volume: number, seconds: number): void {
    if (this.voice) this.voice.fadeTo(volume, seconds)
    else this.fade = { volume, seconds }
  }
}

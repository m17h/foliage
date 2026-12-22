/**
 * `audio`, what a program gets first: a Web Audio context to build a graph in when that suits the
 * sound, what the file says (length, sliders, take, notes), and recordings to play or bend.
 */
import { AudioBuffer, AudioBufferSourceNode, AudioGraph, NODES } from '../music/code/graph'
import { placeOf, played, SongAudio, type CodeNote, type CodeSong, type PlayedNote } from '../music/code/play'
import { cleanPath, isSoundFile, type SampleOptions, type SoundShelf } from '../music/code/sounds'
import { recordingNames } from '../music/recorded'
import type { ProgramJob } from './job'
import { RECORDINGS } from './recordings'
import { channelsOf, resample, type Sound, type SoundLike } from './sound'

export interface RecordingOptions extends SampleOptions {
  /** Semitones up or down, faster or slower with it. */
  pitch?: number
}

export interface PlayOptions {
  /** Seconds. */
  at?: number
  /** Goes round until it is stopped. */
  loop?: boolean
  /** Semitones. */
  pitch?: number
}

/** `new OfflineAudioContext(2, audio.length, audio.sampleRate)`, for a graph that is rendered to samples inside the program. */
export class OfflineAudioContext extends AudioGraph {
  readonly length: number
  constructor(channels: number | { numberOfChannels?: number; length: number; sampleRate: number }, length?: number, sampleRate?: number) {
    const o = typeof channels === 'object' ? channels : { length: length!, sampleRate: sampleRate! }
    if (!(o.length > 0) || !(o.sampleRate >= 8000 && o.sampleRate <= 192_000)) throw new RangeError('new OfflineAudioContext(channels, length in samples, sampleRate): length and sampleRate must be numbers over 0.')
    super(o.sampleRate)
    this.length = Math.ceil(o.length)
  }

  startRendering = async (): Promise<AudioBuffer> => {
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: this.length, sampleRate: this.sampleRate })
    const [L, R] = [buffer.getChannelData(0), buffer.getChannelData(1)]
    while (this.frame < this.length) {
      const at = this.frame
      const s = this.next()
      if (!s.channels) continue
      const n = Math.min(s.L.length, this.length - at)
      L.set(s.L.subarray(0, n), at)
      R.set((s.channels === 2 ? s.R : s.L).subarray(0, n), at)
    }
    return buffer
  }
}

/** What the code can name besides `audio` and `dsp`. */
export const PROGRAM_GLOBALS: Record<string, unknown> = { ...NODES, OfflineAudioContext }

const NO_SONG: CodeSong = { tempo: 0, beat: NaN, bar: NaN, beatsPerBar: 0, bars: 0, seconds: 0, key: '', transpose: 0, loop: false, intro: 0, sections: [] }

/** Reads a table and says when the code asks for something the file does not have. */
function asked<T extends object>(table: T, missing: (name: string) => unknown): T {
  return new Proxy(table, { get: (all, name) => (typeof name !== 'string' || name in all ? Reflect.get(all, name) : missing(name)) })
}

export class ProgramAudio extends SongAudio {
  readonly sliders: Readonly<Record<string, number>>
  readonly take: number
  readonly takes: number
  readonly loop: boolean
  /** Seconds that play once before the part that goes round. */
  readonly intro: number
  readonly score: Readonly<Record<string, PlayedNote[]>>
  /** What to tell about the code, once each. */
  readonly remarks = new Set<string>()

  constructor(private readonly program: ProgramJob, shelf: SoundShelf | null) {
    const song = program.song ?? { ...NO_SONG, seconds: (program.samples ?? 0) / program.sampleRate, loop: program.loops, intro: program.intro / program.sampleRate }
    super({ file: program.file, code: '', play: '', track: '', params: {}, notes: [], song, sampleRate: program.sampleRate, sounds: program.sounds, tuning: program.tuning, seed: program.seed, samples: program.samples ?? 0, loops: program.loops, ring: 0 }, 0, [], shelf)
    this.take = program.take
    this.takes = program.takes
    this.loop = program.loops
    this.intro = program.intro / program.sampleRate
    this.sliders = asked({ ...program.sliders }, (name) => {
      this.remarks.add(`The code reads the slider "${name}", which the file does not have (sliders: ${Object.keys(program.sliders).join(', ') || 'none'}).`)
      return undefined
    })
    const notes = Object.fromEntries(Object.entries(program.score ?? {}).map(([name, list]) => [name, played({ notes: list.map((n): CodeNote => ({ ...n, midi: n.midi ?? NaN })), song }, [0])]))
    this.score = asked(notes, (name) => {
      this.remarks.add(`The code plays the notes of "${name}", which the score does not have (it has: ${Object.keys(notes).join(', ') || 'nothing'}).`)
      return []
    })
    const play = this.sample
    this.sample = (name, options) => {
      if (typeof name !== 'string' || !Object.hasOwn(RECORDINGS, name)) return play(name, options)
      return this.sourceOf(this.takeOf(name, options?.take))
    }
    this.at = (bar: number, beat?: number) => {
      if (!song.tempo) throw new Error('audio.at(bar, beat) needs a tempo in the file.')
      return ((bar - 1) * song.beatsPerBar + (beat ?? 1) - 1) * song.beat
    }
    // Everything is asked for before it is rendered, so there is nothing to wait for.
    this.each = (beats, fn) => {
      if (!(beats > 0)) throw new RangeError('audio.each(beats, fn): beats must be more than 0.')
      if (!song.tempo) throw new Error('audio.each(beats, fn) needs a tempo in the file.')
      const span = beats * song.beat
      const count = Math.max(1, Math.round(song.seconds / span))
      if (count > 500_000) throw new Error(`audio.each(${beats}) asks for too many steps.`)
      for (let index = 0; index < count; index++) fn({ time: index * span, duration: span, index, ...placeOf(song, index * span) })
    }
  }

  /** Samples of one round. */
  get length(): number {
    if (this.program.samples === null) throw new Error('The file does not say how long this sound is, so audio.length and audio.seconds are not known: write "length" (seconds) into it, or make the sound as long as you like without them.')
    return this.program.samples
  }

  get seconds(): number {
    return this.length / this.sampleRate
  }

  /** The shelf id of a recording or file the code names. */
  private idOf(name: string): string {
    const { sounds } = this.program
    const id = sounds && Object.hasOwn(sounds, name) ? sounds[name]! : null
    if (!id) throw new Error(`"${name}": write the whole name of the recording or file in quotes in the code, not put together from pieces, so Foliage knows which sounds are used.`)
    return id
  }

  private takeOf(name: string, take = this.program.take): Sound {
    const { takes } = RECORDINGS[name]!
    const [start, end] = takes[((Math.floor(take) % takes.length) + takes.length) % takes.length]!
    return this.handed(this.idOf(name), Math.round(start * 48000), Math.round(end * 48000))
  }

  /** Handed-over sound (48 kHz) as samples. */
  private handed(id: string, from = 0, to = Infinity): Sound {
    const length = this.shelf?.length(id)
    const sound = length ? this.shelf?.take({ id, from, to: Math.min(length, to) }) : null
    if (!sound) throw new Error(`"${id.split('#')[0]}" could not be read.`)
    const channels = [sound.left, ...(sound.right ? [sound.right] : [])].map((c) => resample(Float32Array.from(c, (v) => v * sound.scale), 48000 / this.sampleRate))
    return channels.length > 1 ? [channels[0]!, channels[1]!] : channels[0]!
  }

  /**
   * A recording or a sound file of the project as samples to work on: `recording('thunder', { take: 2 })`,
   * `recording('sounds/clank.wav')`, `recording('cello', { note: 'C2' })`, `recording('rock-kit/snare')`.
   */
  recording = (name: string, options: RecordingOptions = {}): Sound => {
    if (typeof name !== 'string' || !name) throw new TypeError('audio.recording() needs a name: recording("thunder") or recording("sounds/clank.wav").')
    const bend = 2 ** ((options.pitch ?? 0) / 12)
    const bent = (x: Sound, rate: number): Sound => (Math.abs(rate - 1) < 1e-9 ? x : Array.isArray(x) ? [resample(x[0], rate), resample(x[1], rate)] : resample(x, rate))
    if (Object.hasOwn(RECORDINGS, name)) return bent(this.takeOf(name, options.take), bend)
    if (isSoundFile(name) && options.note === undefined) return bent(this.handed(this.idOf(cleanPath(name))), bend)
    if (!isSoundFile(name) && !recordingNames().includes(name.split('/')[0]!)) throw new Error(`There is no recording "${name}". A file of the project needs its path and ending ("sounds/clank.wav"). There are: ${Object.keys(RECORDINGS).join(', ')}. Instruments: ${recordingNames().join(', ')}.`)
    const source = this.sample(name, options)
    const buffer = source.buffer!
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
    return bent(channels.length > 1 ? [channels[0]!, channels[1]!] : channels[0]!, (source.playbackRate.value * bend * buffer.sampleRate) / this.sampleRate)
  }

  /** Samples as an AudioBuffer, for `createBufferSource` or `createConvolver`. */
  buffer = (x: SoundLike): AudioBuffer => {
    if (x instanceof AudioBuffer) return x
    const channels = channelsOf(x, this.sampleRate, 'audio.buffer')
    return new AudioBuffer({ length: channels[0]!.length, sampleRate: this.sampleRate, numberOfChannels: channels.length, channels })
  }

  private sourceOf(x: SoundLike): AudioBufferSourceNode {
    const source = new AudioBufferSourceNode(this)
    source.buffer = this.buffer(x)
    return source
  }

  /** Samples as a node that plays them from `at` on, started already: `audio.play(x, { at: 1.5 }).connect(reverb)`. */
  play = (x: SoundLike, { at = 0, loop = false, pitch = 0 }: PlayOptions = {}): AudioBufferSourceNode => {
    const source = this.sourceOf(x)
    source.loop = loop
    source.playbackRate.value = 2 ** (pitch / 12)
    source.start(at)
    return source
  }

  decodeAudioData = (): never => {
    throw new Error('A program has no file to decode: audio.recording("sounds/clank.wav") gives the samples of a sound file of the project.')
  }
}

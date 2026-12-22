/**
 * Plays an instrument written as code: calls its function once with the audio context, then hands it
 * the track's notes in time and renders what it builds. Runs in the instrument sandbox
 * (./sandbox-worker.ts) and, for code of this repository only, straight in Node.
 *
 * A loop is played from a while before its start, with the notes of its own end, so what rings over
 * the seam is heard at the start; its last moment glides into the start. That way an amp, an echo
 * or a room inside the instrument goes round as if the music had never begun.
 */
import { dead, palm, palmInTune } from '../engine/dsp/strings'
import { AudioBuffer, AudioBufferSourceNode, AudioGraph, BLOCK, NODES, type AudioNode } from './graph'
import { cleanPath, isSoundFile, pickZone, SoundsNeeded, type SampleOptions, type SoundNeed, type SoundShelf } from './sounds'

export interface CodeNote {
  /** Seconds from the start of the song. */
  time: number
  duration: number
  /** NaN for a drum piece. */
  midi: number
  velocity: number
  /** How it is played ("mute", "slide"), as written in the song. */
  how: string
  piece: string
}

export interface CodeSection {
  name: string
  /** Seconds. */
  start: number
  end: number
  /** First bar (from 1) and length in bars. */
  bar: number
  bars: number
}

export interface CodeSong {
  tempo: number
  /** Seconds of a beat and of a bar. */
  beat: number
  bar: number
  beatsPerBar: number
  bars: number
  seconds: number
  key: string
  /** Semitones the whole song is moved by. */
  transpose: number
  loop: boolean
  /** Seconds that play once before the loop's start (0: all of it loops). After `seconds` the loop's start is played again. */
  intro: number
  sections: CodeSection[]
}

export interface CodeJob {
  /** The file the code is from, for messages. */
  file: string
  code: string
  /** The function that plays. */
  play: string
  /** The track, for messages. */
  track: string
  params: Record<string, number>
  notes: CodeNote[]
  song: CodeSong
  sampleRate: number
  /** The recordings and sound files its code speaks of, with the id each is handed over under (./sounds.ts). */
  sounds?: Record<string, string>
  /** 2: recordings by the pitch an ear hears (../../program/format.ts). */
  tuning?: number
  seed: number
  /** Samples of the result. A loop's are exactly one round. */
  samples: number
  /** The end goes on at the start. */
  loops: boolean
  /** Seconds it may ring on after `samples` (0 for a loop). */
  ring: number
}

export interface CodeResult {
  L: Float32Array
  R: Float32Array
  warnings: string[]
}

/** The functions of a file by name. `names` are those worth looking for. */
export type LoadCode = (code: string, globals: Record<string, unknown>, names: readonly string[]) => Record<string, unknown>

/** Seconds a note is handed over before it sounds: room for a riser or a slide that leads into it. */
export const EARLY = 4
/** Seconds a loop's end glides into its start. */
const SEAM = 0.03
const LIMIT_MS = 170_000

const NAME = /^[A-Za-z_$][\w$]*$/

/** A file's text as a plain script: `export` goes, line numbers stay. Throws for what cannot work here. */
export function scriptOf(code: string, file: string): { text: string; names: string[] } {
  const names: string[] = []
  const at = (index: number): number => code.slice(0, index).split('\n').length
  const imports = /^[ \t]*import\b(?!\s*\.)/m.exec(code)
  if (imports) throw new Error(`${file}:${at(imports.index)}: an instrument file stands alone, so "import" does not work. Put what it needs into this file.`)
  const text = code
    .replace(/^([ \t]*)export[ \t]+default[ \t]+(?:async[ \t]+)?function\b[ \t]*(?=\()/gm, '$1function play')
    .replace(/^([ \t]*)export[ \t]+(?:default[ \t]+)?(?=(?:function|const|let|var|class)\b)/gm, '$1')
    .replace(/^[ \t]*export[ \t]*\{[^}]*\};?/gm, (all) => all.replace(/[^\n]/g, ' '))
  for (const match of text.matchAll(/^(?:function\s*\*?|const|let|var|class)\s*([A-Za-z_$][\w$]*)/gm)) if (!names.includes(match[1]!)) names.push(match[1]!)
  return { text, names }
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

export function midiOf(note: unknown): number {
  if (typeof note === 'number' && Number.isFinite(note)) return note
  const match = /^([A-Ga-g])([#b]*)(-?\d+)$/.exec(String(note).trim())
  if (!match) throw new TypeError(`"${String(note)}" is not a note. Write it like "E2", "F#4" or as a MIDI number.`)
  let midi = LETTERS[match[1]!.toUpperCase()]! + (Number(match[3]) + 1) * 12
  for (const sign of match[2]!) midi += sign === '#' ? 1 : -1
  return midi
}

export function seeded(seed: number): () => number {
  let state = (seed >>> 0) || 0x6d2b79f5
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface RoomOptions {
  seconds?: number
  darken?: number
  delay?: number
  shape?: number
}

/** What a note looks like to the code. */
export interface PlayedNote extends CodeNote {
  hz: number
  /** Position in the track, from 0. */
  index: number
  section: string
  /** Bar of the song and beat of the bar, from 1. */
  bar: number
  beat: number
  previous: PlayedNote | null
  next: PlayedNote | null
  /** The notes sung or bowed in one go from this one on (each starts where the last one ends); null for a note inside such a phrase. */
  phrase: PlayedNote[] | null
}

/** Stands in for recordings while the code is only asked which it wants. */
let SILENCE = new Float32Array(0)
/** Seconds a string under a palm, or only touched, can be heard. */
const SHORT = { mute: 0.7, dead: 0.2 }

interface Step {
  time: number
  run(): void
}

/** The context an instrument gets: Web Audio's, and what a player knows about the song. */
export class SongAudio extends AudioGraph {
  readonly out: AudioNode
  readonly song: Readonly<CodeSong>
  readonly notes: readonly PlayedNote[]
  readonly random: () => number
  private readonly noises = new Map<string, AudioBuffer>()
  /** Things to do in time that the code asked for. */
  readonly steps: { beats: number; fn: (moment: { time: number; duration: number; index: number; bar: number; beat: number; section: string }) => void }[] = []

  private readonly buffers = new Map<string, AudioBuffer>()
  private readonly turns = new Map<string, number>()
  /** While `asking`: the recordings the code wants. */
  readonly wanted = new Map<string, SoundNeed>()

  constructor(protected readonly job: CodeJob, from: number, notes: readonly PlayedNote[], protected readonly shelf: SoundShelf | null, asking = false) {
    super(job.sampleRate, from, asking)
    this.out = this.destination
    this.song = job.song
    this.notes = notes
    this.random = seeded(job.seed)
  }

  /** Seconds of a bar and beat of the song, both from 1: `audio.at(5, 3)`. */
  at = (bar: number, beat = 1): number => ((bar - 1) * this.song.beatsPerBar + beat - 1) * this.song.beat

  /** The pitch of a note name or MIDI number in Hz, moved with the song's key. */
  hz = (note: string | number): number => 440 * 2 ** ((midiOf(note) + this.song.transpose - 69) / 12)

  /** A few seconds of noise to play with a buffer source: "white", "pink" or "brown", one channel or two that differ. */
  noise = (color = 'white', seconds = 4, channels = 1): AudioBuffer => {
    const key = `${color}/${seconds}/${channels}`
    let buffer = this.noises.get(key)
    if (buffer) return buffer
    buffer = new AudioBuffer({ numberOfChannels: channels, length: Math.ceil(Math.max(0.1, seconds) * this.sampleRate), sampleRate: this.sampleRate })
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c)
      const p = [0, 0, 0]
      let brown = 0
      for (let i = 0; i < data.length; i++) {
        const w = this.random() * 2 - 1
        if (color === 'pink') {
          p[0] = 0.99765 * p[0]! + w * 0.099046
          p[1] = 0.963 * p[1]! + w * 0.2965164
          p[2] = 0.57 * p[2]! + w * 1.0526913
          data[i] = (p[0] + p[1] + p[2] + w * 0.1848) * 0.22
        } else if (color === 'brown') {
          brown = (brown + 0.02 * w) / 1.02
          data[i] = brown * 3.5
        } else data[i] = w
      }
    }
    this.noises.set(key, buffer)
    return buffer
  }

  /** A room to send sound into: a convolver with a decaying noise tail, darker as it dies. */
  room = (time: number | RoomOptions = 2, options: RoomOptions = typeof time === 'object' ? time : {}): AudioNode => {
    const { darken = 0.6, delay = 0.012, shape = 2.4 } = options
    const seconds = typeof time === 'number' ? time : (time.seconds ?? 2)
    const wait = Math.round(delay * this.sampleRate)
    const n = Math.ceil(Math.min(12, Math.max(0.05, seconds)) * this.sampleRate)
    const buffer = this.createBuffer(2, n + wait, this.sampleRate)
    for (const c of [0, 1]) {
      const data = buffer.getChannelData(c)
      let low = 0
      for (let i = 0; i < n; i++) {
        const x = i / n
        const open = Math.exp(-darken * 5 * x)
        low += (this.random() * 2 - 1 - low) * open
        data[wait + i] = low * (1 - x) ** shape * Math.min(1, i / 48)
      }
    }
    const room = this.createConvolver()
    room.buffer = buffer
    return room
  }

  private midi(note: number | string): number {
    return typeof note === 'number' ? note : midiOf(note) + this.song.transpose
  }

  /** A stretch of handed-over sound as a buffer. */
  protected bufferOf(need: SoundNeed, gain: number, how: '' | 'mute' | 'dead', hz: number, velocity: number): AudioBuffer {
    const inTune = (this.job.tuning ?? 1) > 1
    const hard = how === 'mute' ? Math.round(velocity * 5) / 5 : 1
    const key = `${need.id}/${need.from}/${how}/${hard}`
    let buffer = this.buffers.get(key)
    if (buffer) return buffer
    const length = need.to - need.from
    const sound = this.asking ? null : this.shelf?.take(need)
    if (this.asking) {
      this.wanted.set(key, need)
      if (SILENCE.length < length) SILENCE = new Float32Array(length)
      buffer = new AudioBuffer({ length, sampleRate: 48000, channels: [SILENCE.subarray(0, length)] })
    } else {
      if (!sound) throw new SoundsNeeded([need])
      const wide = (x: Int16Array): Float32Array => {
        const out = Float32Array.from(x, (v) => v * sound.scale * gain)
        if (how === 'mute') (inTune ? palmInTune : palm)(out, hz, hard)
        else if (how === 'dead') dead(out)
        return out
      }
      const channels = sound.right ? [wide(sound.left), wide(sound.right)] : [wide(sound.left)]
      buffer = new AudioBuffer({ length, sampleRate: 48000, numberOfChannels: channels.length, channels })
    }
    this.buffers.set(key, buffer)
    return buffer
  }

  /**
   * A recording, ready to play: a buffer source, tuned to the note, that you connect and start.
   * `sample('electric-guitar', { note: note.midi, velocity: note.velocity })`, `sample('rock-kit/snare')`
   * or a sound file of the project, `sample('sounds/clank.wav')`.
   */
  sample = (name: string, options: SampleOptions = {}): AudioBufferSourceNode => {
    const { velocity = 0.8, take, how = '' } = options
    if (typeof name !== 'string' || !name) throw new TypeError('sample() needs a name: sample("rock-kit/snare") or sample("sounds/clank.wav").')
    const file = isSoundFile(name)
    const slash = file ? -1 : name.indexOf('/')
    const base = file ? cleanPath(name) : slash < 0 ? name : name.slice(0, slash)
    const id = this.job.sounds && Object.hasOwn(this.job.sounds, base) ? this.job.sounds[base]! : null
    if (!id && !file) pickZone(base, { midi: 60, piece: name.slice(slash + 1), velocity, turn: () => 0 })
    if (!id) throw new Error(`"${name}": write the whole name of the ${file ? 'file' : 'recording'} in quotes in this code ("${file ? 'sounds/clank.wav' : base}"), not put together from parts, so Foliage knows which sounds the song uses.`)
    const source = new AudioBufferSourceNode(this)
    if (file) {
      const length = this.shelf?.length(id)
      if (!length) throw new Error(`"${name}" could not be read.`)
      source.buffer = this.bufferOf({ id, from: 0, to: length }, 1, '', 0, 1)
      if (options.note !== undefined) {
        if (options.root === undefined) throw new Error(`To tune "${name}" say which pitch it was recorded at: sample("${name}", { note, root: "C4" }).`)
        source.playbackRate.value = 2 ** ((this.midi(options.note) - midiOf(options.root)) / 12)
      }
      return source
    }
    const midi = options.note === undefined ? undefined : this.midi(options.note)
    const zone = pickZone(base, {
      midi,
      piece: slash < 0 ? options.piece : name.slice(slash + 1),
      velocity,
      turn: (key) => {
        if (take !== undefined) return Math.floor(take)
        const turn = this.turns.get(key) ?? 0
        this.turns.set(key, turn + 1)
        return turn
      },
    })
    const touch = /mute|palm/i.test(how) ? 'mute' : /dead|ghost|scratch/i.test(how) ? 'dead' : ''
    const pitch = (this.job.tuning ?? 1) > 1 ? (zone.ear ?? zone.note) : zone.note
    const hz = pitch === undefined ? 200 : 440 * 2 ** ((pitch - 69) / 12)
    source.buffer = this.bufferOf({ id, from: zone.at, to: zone.at + Math.min(zone.length, touch ? SHORT[touch] * 48000 : Infinity) }, zone.gain, touch, hz, velocity)
    if (midi !== undefined && pitch !== undefined) source.playbackRate.value = 2 ** ((midi - pitch) / 12)
    if (zone.loop && !touch) {
      source.loop = true
      source.loopStart = zone.loop[0] / 48000
      source.loopEnd = zone.loop[1] / 48000
    }
    return source
  }

  /** Calls `fn` every so many beats, all through the song: for code that writes its own notes. */
  each = (beats: number, fn: (moment: { time: number; duration: number; index: number; bar: number; beat: number; section: string }) => void): void => {
    if (!(beats > 0)) throw new RangeError('each(beats, fn): beats must be more than 0.')
    this.steps.push({ beats, fn })
  }
}

export function placeOf(song: CodeSong, time: number): { section: string; bar: number; beat: number } {
  const at = song.intro > 0 && time + 0.03 >= song.seconds ? time - song.seconds + song.intro : time
  const beats = (at + 0.03) / song.beat
  const bar = Math.floor(beats / song.beatsPerBar)
  return { section: song.sections.find((s) => at + 0.03 >= s.start && at + 0.03 < s.end)?.name ?? '', bar: bar + 1, beat: Math.round((beats - 0.03 / song.beat - bar * song.beatsPerBar) * 1000) / 1000 + 1 }
}

/** Notes this close together (seconds) are one phrase. */
const TOUCH = 0.04

/** The notes as the code gets them; a loop's also a round earlier and later, all linked in a row. */
export function played(job: Pick<CodeJob, 'notes' | 'song'>, rounds: readonly number[]): PlayedNote[] {
  const sorted = [...job.notes].sort((a, b) => a.time - b.time)
  const notes = rounds.flatMap((by) => sorted.map((n, index): PlayedNote => ({ ...n, time: n.time + by, hz: Number.isFinite(n.midi) ? 440 * 2 ** ((n.midi - 69) / 12) : 0, index, ...placeOf(job.song, n.time), previous: null, next: null, phrase: null })))
  notes.forEach((n, i) => {
    n.previous = notes[i - 1] ?? null
    n.next = notes[i + 1] ?? null
  })
  const joined = (n: PlayedNote): boolean => !!n.previous && n.time - n.previous.time > TOUCH && Math.abs(n.previous.time + n.previous.duration - n.time) < TOUCH
  for (const first of notes) {
    if (joined(first)) continue
    first.phrase = [first]
    for (let n = first.next; n && joined(n); n = n.next) first.phrase.push(n)
  }
  return notes
}

/** The message of an error in the instrument's code, with the line it happened in. */
function lineOf(error: unknown, job: CodeJob, offset: number): string {
  const stack = error instanceof Error ? String(error.stack ?? '') : ''
  const found = /(?:instrument-code\.js|<anonymous>|blob:[^\s)]+?):(\d+):\d+/g
  for (const match of stack.matchAll(found)) {
    const line = Number(match[1]) - offset
    if (line >= 1 && line <= job.code.split('\n').length) return `${job.file}:${line}`
  }
  return job.file
}

export interface PlayOptions {
  lineOffset?: number
  limitMs?: number
  /** Where `audio.sample` gets its sound. */
  shelf?: SoundShelf
  /** Plays nothing: throws SoundsNeeded with every recording the code will want, or gives silence when it wants none. */
  asking?: boolean
}

export function playCode(job: CodeJob, load: LoadCode, options: PlayOptions = {}): CodeResult {
  const warnings: string[] = []
  const rate = job.sampleRate
  const { text, names } = scriptOf(job.code, job.file)
  if (!NAME.test(job.play)) throw new Error(`"${job.play}" is not a function name.`)
  const round = job.samples / rate
  const longest = job.notes.reduce((most, n) => Math.max(most, n.duration), 0)
  const runIn = job.loops ? Math.min(round, Math.max(8, longest + 6)) : 0
  const from = -Math.ceil((runIn * rate) / BLOCK) * BLOCK
  const seam = job.loops ? Math.min(job.samples >> 1, Math.round(SEAM * rate)) : 0
  const notes = played(job, job.loops ? [-round, 0, round] : [0])
  const audio = new SongAudio(job, from, notes.filter((n) => !job.loops || (n.time >= -0.05 && n.time < round - 0.05)), options.shelf ?? null, options.asking)
  const where = (error: unknown, doing: string): Error => error instanceof SoundsNeeded ? error : new Error(`${lineOf(error, job, options.lineOffset ?? 0)}: ${error instanceof Error ? error.message : String(error)} (${doing} "${job.track}")`)

  // Everything random in the code comes out the same every time.
  const chance = Math.random
  Math.random = audio.random
  try {
    let play: unknown
    try {
      play = load(text, { ...NODES }, [job.play, ...names])[job.play]
    } catch (error) {
      throw where(error, 'loading the instrument of')
    }
    if (typeof play !== 'function') throw new Error(`${job.file} has no function "${job.play}"${names.length ? ` (it has: ${names.join(', ')})` : ''}. Write: export function ${job.play}(audio, params) { … return (note) => { … } }`)
    let onNote: unknown
    try {
      onNote = (play as (audio: SongAudio, params: Record<string, number>) => unknown)(audio, { ...job.params })
    } catch (error) {
      if (options.asking) throw audio.wanted.size ? new SoundsNeeded([...audio.wanted.values()]) : error
      throw where(error, 'setting up')
    }
    if (typeof onNote !== 'function' && notes.length && !audio.steps.length) warnings.push(`${job.file}: ${job.play}() returns no function for notes, so the notes of "${job.track}" are not played. Return (note) => { … }.`)

    const steps: Step[] = []
    if (typeof onNote === 'function') {
      const handle = onNote as (note: PlayedNote) => unknown
      for (const note of notes) {
        if (job.loops && (note.time < -runIn || note.time > round + seam / rate + EARLY)) continue
        steps.push({ time: note.time, run: () => { handle(note) } })
      }
    }
    for (const { beats, fn } of audio.steps) {
      const span = beats * job.song.beat
      const count = Math.max(1, Math.round(job.song.seconds / span))
      if (count > 200_000) throw new Error(`${job.file}: each(${beats}) asks for too many steps.`)
      const add = (index: number, by: number): void => {
        const time = index * span
        steps.push({ time: time + by, run: () => { fn({ time: time + by, duration: span, index, ...placeOf(job.song, time) }) } })
      }
      for (let i = 0; i < count; i++) {
        add(i, 0)
        if (job.song.intro > 0 && i * span >= job.song.intro - 1e-6 && i * span < job.song.intro + round - job.song.seconds) add(i, job.song.seconds - job.song.intro)
        if (!job.loops) continue
        if (i * span - round >= -runIn) add(i, -round)
        if (i * span < seam / rate + EARLY) add(i, round)
      }
    }
    steps.sort((a, b) => a.time - b.time)

    if (options.asking) {
      const started = Date.now()
      for (const step of steps) {
        if (Date.now() - started > 10_000) break
        try {
          step.run()
        } catch {
          // Said when it is played.
        }
      }
      if (audio.wanted.size) throw new SoundsNeeded([...audio.wanted.values()])
      return { L: new Float32Array(0), R: new Float32Array(0), warnings: [] }
    }

    const most = job.samples + seam + Math.ceil(job.ring * rate)
    const L = new Float32Array(most)
    const R = new Float32Array(most)
    const started = Date.now()
    let next = 0
    let broken = false
    let quiet = 0
    let end = from
    for (let block = 0; end < most; block++) {
      const ahead = audio.currentTime + EARLY
      while (next < steps.length && steps[next]!.time <= ahead) {
        const step = steps[next++]!
        try {
          step.run()
        } catch (error) {
          const { bar, beat } = placeOf(job.song, step.time)
          throw where(error, `bar ${bar}, beat ${beat} of`)
        }
      }
      let s
      try {
        s = audio.next()
      } catch (error) {
        throw where(error, 'rendering')
      }
      const at = end
      end += BLOCK
      let loud = false
      if (s.channels && end > 0) {
        const right = s.channels === 2 ? s.R : s.L
        for (let i = Math.max(0, -at); i < BLOCK && at + i < most; i++) {
          const l = s.L[i]!
          const r = right[i]!
          if (!Number.isFinite(l) || !Number.isFinite(r)) {
            broken = true
            continue
          }
          L[at + i] = l
          R[at + i] = r
          if (l > 1e-5 || l < -1e-5 || r > 1e-5 || r < -1e-5) loud = true
        }
      }
      // After the end: until it has died away.
      quiet = loud ? 0 : quiet + BLOCK
      if (!job.loops && end > job.samples && quiet > rate * 0.5) break
      if ((block & 255) === 0 && Date.now() - started > (options.limitMs ?? LIMIT_MS)) throw new Error(`${job.file}: "${job.track}" takes too long to play. Stop every source, build shared parts once instead of per note, and look for endless work.`)
    }
    if (broken) warnings.push(`${job.file}: "${job.track}" gave numbers that are not sound (NaN or infinite). Look for a filter that runs away or a division by zero.`)
    let peak = 0
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!))
    if (peak < 1e-4 && (notes.length || audio.steps.length)) warnings.push(`${job.file}: "${job.track}" is silent. Connect what each note builds to audio.out, and start its sources at note.time.`)
    // The end of the loop glides into its start.
    for (const x of [L, R]) for (let i = 0; i < seam; i++) x[i] = x[i]! + (x[job.samples + i]! - x[i]!) * (1 - i / seam)
    const length = job.loops ? job.samples : Math.max(job.samples, Math.min(most, end - quiet + BLOCK))
    return { L: L.slice(0, length), R: R.slice(0, length), warnings }
  } finally {
    Math.random = chance
  }
}

/**
 * Loads code of this repository in Node (tests, scripts). Never for a project's code: that runs in
 * the sandbox only.
 */
export const loadHere: LoadCode = (code, globals, names) => {
  const keys = Object.keys(globals)
  const make = new Function(...keys, `"use strict";${code}\n;return {${names.map((n) => `${n}: typeof ${n} === "undefined" ? undefined : ${n}`).join(',')}}\n//# sourceURL=instrument-code.js`)
  return make(...keys.map((k) => globals[k])) as Record<string, unknown>
}
/** `new Function` puts two lines before the code. */
export const HERE_OFFSET = 2

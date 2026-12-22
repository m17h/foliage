/**
 * What a song needs played by its instruments written as code: one job per track, with the notes as
 * the engine times them. The jobs run in the sandbox before the song is rendered (`renderSong` gets
 * the audio as `played`), so the renderer itself never runs a project's code.
 */
import { createRng, hashString } from '../engine/rng'
import { planMusic } from '../engine/music/index'
import type { CodeInstrument } from '../engine/spec/schema'
import type { Stereo } from '../engine/types'
import { compileSong } from '../compile'
import type { SongDoc } from '../format'
import { recording } from '../recorded'
import { longHash } from '../rendered'
import { codeSounds, insideProject, type HandedSound, type SoundShelf } from './sounds'
import { playCode, loadHere, HERE_OFFSET, type CodeJob, type CodeSection } from './play'

/** Seconds a song that plays once may ring on. */
const RING = 10

export interface TrackJob extends CodeJob {
  /** The same key is the same audio. */
  key: string
}

export const paramValue = (param: NonNullable<CodeInstrument['params']>[string]): number => (typeof param === 'number' ? param : param.value)

export const hasCode = (doc: Pick<SongDoc, 'instruments'>): boolean => Object.values(doc.instruments ?? {}).some((i) => i.type === 'code')

/** The recordings and files a piece of code plays, by name, with the id their sound is handed over under: a file's changes with what is in it. */
function soundsOf(instrument: CodeInstrument, file: string): Record<string, string> | undefined {
  const { recordings, files } = codeSounds(instrument.code)
  if (!recordings.length && !files.length) return undefined
  const out: Record<string, string> = Object.fromEntries(recordings.map((name) => [name, name]))
  for (const path of files) {
    if (!insideProject(path)) throw new Error(`${file} plays "${path}", which is outside the project. Copy the sound into the project and write its path from there: "sounds/clank.wav".`)
    const hash = instrument.sounds?.[path]
    if (!hash) throw new Error(`${file} plays "${path}", and there is no such sound file in the project.`)
    out[path] = `${path}#${hash}`
  }
  return out
}

/** The jobs of a song, none for songs without such instruments. Its code must be in it (`withSongCode`). */
export function codeJobs(doc: SongDoc, sampleRate: number): TrackJob[] {
  if (!hasCode(doc)) return []
  const compiled = compileSong(doc)
  const { spec, intro } = compiled
  const plan = planMusic(spec, { sampleRate, tempo: spec.tempo, rng: createRng(spec.seed ?? 1), warn: () => {} })
  const bar = compiled.seconds / compiled.bars
  const sections = compiled.sections.map((s): CodeSection => ({ name: s.name, start: s.startBar * bar, end: (s.startBar + s.bars) * bar, bar: s.startBar + 1, bars: s.bars }))
  // A silent track still plays when another one ducks under it.
  const keys = new Set([...spec.tracks, ...Object.values(spec.buses ?? {})].flatMap((t) => (t.effects ?? []).flatMap((e) => (e.type === 'duck' ? [e.key] : []))))
  return plan.tracks.flatMap(({ name, track, notes }) => {
    const instrument = spec.instruments[track.instrument]
    if (instrument?.type !== 'code' || (track.mute && !keys.has(name))) return []
    const file = instrument.file ?? `the code of "${track.instrument}"`
    if (!instrument.code) throw new Error(`${file} was not found, so "${name}" cannot play. Write the file, or give the track another instrument.`)
    const sounds = soundsOf(instrument, file)
    const job: CodeJob = {
      file,
      code: instrument.code,
      play: instrument.play,
      track: name,
      params: Object.fromEntries(Object.entries(instrument.params ?? {}).map(([k, v]) => [k, paramValue(v)])),
      notes: notes.map((n) => ({ time: n.time, duration: n.dur, midi: n.midi, velocity: n.velocity, how: n.how ?? '', piece: n.piece ?? '' })),
      song: {
        tempo: spec.tempo,
        beat: 60 / spec.tempo,
        bar,
        beatsPerBar: compiled.beatsPerBar,
        bars: compiled.bars,
        seconds: compiled.seconds,
        key: spec.key ?? '',
        transpose: doc.transpose ?? 0,
        loop: doc.loop,
        intro: intro?.seconds ?? 0,
        sections,
      },
      sampleRate,
      ...(sounds ? { sounds } : {}),
      seed: ((spec.seed ?? 1) * 7919 + hashString(name)) >>> 0,
      samples: plan.songSamples,
      loops: plan.loop,
      ring: plan.loop ? 0 : intro ? 0 : RING,
    }
    return [{ ...job, key: longHash(JSON.stringify(job)) }]
  })
}

/** A shelf over whole sounds: `get` gives one by its id. */
export function shelfOf(get: (id: string) => HandedSound | null | undefined): SoundShelf {
  return {
    length: (id) => get(id)?.left.length ?? null,
    take: ({ id, from, to }) => {
      const sound = get(id)
      return sound ? { scale: sound.scale, left: sound.left.slice(from, to), right: sound.right?.slice(from, to) ?? null } : null
    },
  }
}

/** The recordings loaded here (../recorded.ts), for a shelf. */
export function loadedSound(name: string): HandedSound | null {
  const set = recording(name)
  return set ? { left: set.left, right: set.right === set.left ? null : set.right, scale: 1 / 32768 } : null
}

type Played = Stereo & { key: string }

/** Plays the jobs right here. For the code of this repository (tests, scripts), never a project's. */
export function playHere(doc: SongDoc, sampleRate: number, kept?: Map<string, Played>, get: (id: string) => HandedSound | null | undefined = loadedSound): { played: Map<string, Played>; warnings: string[] } {
  const played = new Map<string, Played>()
  const warnings: string[] = []
  for (const job of codeJobs(doc, sampleRate)) {
    let audio = kept?.get(job.key)
    if (!audio) {
      const { L, R, warnings: more } = playCode(job, loadHere, { lineOffset: HERE_OFFSET, shelf: shelfOf(get) })
      warnings.push(...more)
      audio = { sampleRate, L, R, key: job.key }
      kept?.set(job.key, audio)
    }
    played.set(job.track, audio)
  }
  return { played, warnings }
}

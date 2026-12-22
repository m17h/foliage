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
import { hashText } from '../rendered'
import { playCode, loadHere, HERE_OFFSET, type CodeJob, type CodeSection } from './play'

/** Seconds a song that plays once may ring on. */
const RING = 10

export interface TrackJob extends CodeJob {
  /** The same key is the same audio. */
  key: string
}

export const paramValue = (param: NonNullable<CodeInstrument['params']>[string]): number => (typeof param === 'number' ? param : param.value)

export const hasCode = (doc: Pick<SongDoc, 'instruments'>): boolean => Object.values(doc.instruments ?? {}).some((i) => i.type === 'code')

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
      seed: ((spec.seed ?? 1) * 7919 + hashString(name)) >>> 0,
      samples: plan.songSamples,
      loops: plan.loop,
      ring: plan.loop ? 0 : intro ? 0 : RING,
    }
    return [{ ...job, key: hashText(JSON.stringify(job)) }]
  })
}

/** Plays the jobs right here. For the code of this repository (tests, scripts), never a project's. */
export function playHere(doc: SongDoc, sampleRate: number, kept?: Map<string, Stereo>): { played: Map<string, Stereo>; warnings: string[] } {
  const played = new Map<string, Stereo>()
  const warnings: string[] = []
  for (const job of codeJobs(doc, sampleRate)) {
    let audio = kept?.get(job.key)
    if (!audio) {
      const { L, R, warnings: more } = playCode(job, loadHere, { lineOffset: HERE_OFFSET })
      warnings.push(...more)
      audio = { sampleRate, L, R }
      kept?.set(job.key, audio)
    }
    played.set(job.track, audio)
  }
  return { played, warnings }
}

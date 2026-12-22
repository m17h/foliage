/**
 * The work rendering and checking a song is made of. What needs it is written as a generator that
 * yields rounds of work and goes on with the results; who runs the generator decides where the work
 * is done: right here, one piece after the other (`doHere`, for tests and scripts), or side by side
 * in several workers with what was made before kept (the editor, src/renderer/src/music). The
 * result is the same to the last bit.
 */
import { analyzeAudio, measureLoopSeam, spectrumOf, type Analysis } from './engine/analysis/index'
import { kPower, measureLoudness, momentaryCurve } from './engine/analysis/loudness'
import { makeMusic, type Made, type MusicWork } from './engine/music/index'
import type { Stereo } from './engine/types'
import { measureTrack, type MeasureWork, type TrackMeasure } from './measure'
import { bandPower, type BandWork } from './tone'

/** Looks at audio. `analysis` leaves out the spectrum, which takes as long as all the rest. */
export interface StudyWork {
  kind: 'study'
  audio: Stereo
  want: 'analysis' | 'spectrum' | 'loudness' | 'seam'
}
/** `curve`: loudness of 400 ms, ten times a second. */
export interface Studies {
  analysis: { analysis: Omit<Analysis, 'spectrum'>; curve: number[] }
  spectrum: Analysis['spectrum']
  loudness: number
  seam: number
}

export type SongWork = MusicWork | MeasureWork | StudyWork | BandWork
export type ResultOf<W extends SongWork> = W extends MusicWork ? Made : W extends MeasureWork ? TrackMeasure : W extends BandWork ? number : W extends { want: infer K extends keyof Studies } ? Studies[K] : never

/** Something that takes work: what it yields is done by whoever runs it. */
export type Steps<T> = Generator<SongWork[], T, unknown[]>

/** One round of work, typed: `const [a, b] = yield* ask([workA, workB])`. */
export function* ask<const W extends readonly SongWork[]>(work: W): Generator<SongWork[], { -readonly [K in keyof W]: ResultOf<W[K]> }, unknown[]> {
  return (work.length ? yield [...work] : []) as { -readonly [K in keyof W]: ResultOf<W[K]> }
}

/** Several at once: their rounds become one, so more can be done side by side. */
export function* sideBySide<T>(all: readonly Generator<SongWork[], T, never[]>[]): Steps<T[]> {
  const runs = all as readonly Generator<SongWork[], T, unknown[]>[]
  const turns = runs.map((run) => run.next())
  for (;;) {
    const open = turns.flatMap((turn, i) => (turn.done ? [] : [{ i, work: turn.value }]))
    if (!open.length) return turns.map((turn) => turn.value as T)
    const done = yield open.flatMap((o) => o.work)
    let at = 0
    for (const { i, work } of open) turns[i] = runs[i]!.next(done.slice(at, (at += work.length)))
  }
}

function study({ audio, want }: StudyWork): Studies[keyof Studies] {
  if (want === 'spectrum') return spectrumOf(audio)
  if (want === 'loudness') return measureLoudness(audio).integrated
  if (want === 'seam') return measureLoopSeam(audio)
  const power = kPower(audio)
  const { spectrum: _elsewhere, ...analysis } = analyzeAudio(audio, { power, spectrum: {} as Analysis['spectrum'] })
  return { analysis, curve: momentaryCurve(audio, 0.1, power) }
}

export function doWork(work: SongWork): ResultOf<SongWork> {
  if (work.kind === 'measure') return measureTrack(work)
  if (work.kind === 'band') return bandPower(work)
  return work.kind === 'study' ? study(work) : makeMusic(work)
}

/** Keeps finished tracks by their key. */
export interface TrackCache {
  get(key: string): Made | undefined
  set(key: string, made: Made): void
}

/** Runs it here, one piece of work after the other. */
export function doHere<T>(steps: Steps<T>, tracks?: TrackCache): T {
  let turn = steps.next()
  while (!turn.done) {
    turn = steps.next(turn.value.map((work) => {
      if (work.kind !== 'track' || !tracks) return doWork(work)
      const known = tracks.get(work.key)
      if (known) return known
      const made = makeMusic(work)
      tracks.set(work.key, made)
      return made
    }))
  }
  return turn.value
}

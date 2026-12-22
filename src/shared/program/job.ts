/** One run of a program: everything it depends on, so the same key is the same sound. */
import type { CodeNote, CodeSong } from '../music/code/play'

export interface ProgramJob {
  /** 'master' runs only the program's `master` over a finished mix. */
  kind: 'sound' | 'master'
  /** The program's file, and it with everything it imports, by path. */
  file: string
  files: Record<string, string>
  sampleRate: number
  /** Samples of one round, or null when the file does not say. */
  samples: number | null
  loops: boolean
  /** Samples that play once before the part that goes round. */
  intro: number
  sliders: Record<string, number>
  take: number
  takes: number
  seed: number
  /** How recordings are tuned (./format.ts); not there: as in older songs. */
  tuning?: number
  /** Tempo, bars and sections of a song. */
  song: CodeSong | null
  /** Notes per line of the score; `midi` null for a drum. */
  score: Record<string, (Omit<CodeNote, 'midi'> & { midi: number | null })[]> | null
  /** The recordings and sound files the code names, with the id each is handed over under. */
  sounds?: Record<string, string>
  /** For 'master': the id its mix is handed over under, and which layers are in it (for messages). */
  mix?: string
}

/** One part of a run, in 16 bits (times `scale`). */
export interface RunPart {
  name: string
  samples: number
  scale: number
  stereo: boolean
}

export interface RunInfo {
  parts: RunPart[]
  /** Samples of one round (what the file says, or how long the sound turned out). */
  samples: number
  /** With an intro: samples of the loop's start that follow the end once more, with the end ringing over them. */
  again: number
  /** Samples of ringing from the end that were laid over the loop's start. */
  tail: number
  /** The program has a `master`. */
  master: boolean
  /** Something is wrong. */
  faults: string[]
  /** Worth knowing, nothing wrong. */
  notes: string[]
  /** What the program printed. */
  logs: string[]
  ms: number
}

/** What the editor asks the main process, and gets. The parts are then taken one by one (`song:programPart`). */
export type ProgramAnswer =
  | ({ ok: true; key: string } & RunInfo)
  /** `wants`: sounds to hand over first (`song:handSound`), by id. */
  | { ok: false; error: string; wants?: string[] }

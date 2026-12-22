/** Messages between the editor and its song worker (song.worker.ts), and between that one and its helpers. */
import type { TrackJob } from '@shared/music/code/jobs'
import type { HandedSound, PlayedAudio } from '@shared/music/code/rpc'
import type { SongReport } from '@shared/music/check'
import type { KeptTrack } from '@shared/music/kept'
import type { SongRender } from '@shared/music/rendered'
import type { SongWork } from '@shared/music/work'
import type { ProgramJob, RunInfo } from '@shared/program/job'
import type { Levels } from '@shared/program/moment'
import type { AnyRender } from '@shared/program/rendered'
import type { ProgramDrawing } from '@shared/program/report'

/** `song`: the file as written with its code in it; also a sound made by a program. */
export type SongJob =
  /** Render a song file for the game: its audio as Ogg Opus with a description. */
  | { kind: 'files'; path: string; song: unknown }
  /** Render to plain samples, to hear a change at once. */
  | { kind: 'listen'; path: string; song: unknown }
  /** Measure a song for someone who cannot hear it. */
  | { kind: 'check'; path: string; song: unknown }
  /** The same for a song or sound made by a program. */
  | { kind: 'report'; path: string; song: unknown }
  /** How loud every part or track is over time, to say which ones are heard at a moment. */
  | { kind: 'levels'; path: string; song: unknown }

export interface StemSamples {
  layer: string
  left: Float32Array<ArrayBuffer>
  /** The same array as `left`: one channel. */
  right: Float32Array<ArrayBuffer>
}

/** Notes for the picture of a song: seconds, pitch (-1: a drum), per track. */
export interface SongLanes {
  tracks: { name: string; notes: { time: number; seconds: number; midi: number; velocity: number }[] }[]
}

export type SongResult =
  | { kind: 'files'; render: AnyRender; files: { name: string; data: Uint8Array<ArrayBuffer> }[]; ms: { render: number; encode: number } }
  /** Of a sound made by a program: a stem per file its render names, in order. */
  | { kind: 'listen'; render: AnyRender; stems: StemSamples[]; sampleRate: number; ms: { render: number } }
  | { kind: 'check'; summary: string; report: SongReport; lanes: SongLanes }
  | { kind: 'report'; summary: string; drawing: ProgramDrawing; loudness: number; faults: string[] }
  | { kind: 'levels'; levels: Levels }

/** What only the editor can do for the worker, with the answer to each. */
export interface SongAsks {
  /** Play a track whose instrument is code: the worker never runs a project's code. */
  play: { with: TrackJob; answer: PlayedAudio & { warnings: string[] } }
  /** A track kept on disk. */
  read: { with: string; answer: KeptTrack | null }
  keep: { with: { key: string; track: KeptTrack }; answer: null }
  /** Run a program (or find the run it made before). `mix`: what its master step works on. */
  program: { with: { job: ProgramJob; fresh: boolean; mix?: HandedSound }; answer: { key: string } & RunInfo }
  /** A part of a run; null when it is gone. */
  part: { with: { key: string; index: number }; answer: PlayedAudio | null }
  /** A sound file of the project, decoded: "path#hash". */
  file: { with: string; answer: HandedSound }
}
export type SongAsk = { [K in keyof SongAsks]: { what: K; with: SongAsks[K]['with'] } }[keyof SongAsks]
export type SongAskAnswer = SongAsks[keyof SongAsks]['answer']

/** What the worker is told: a job, a bundled recording to decode for the instrument sandbox, the answer to something it asked. */
export type ToSongWorker =
  | { type: 'job'; id: number; job: SongJob }
  | { type: 'decode'; id: number; name: string }
  | { type: 'answer'; id: number; answer: SongAskAnswer }
  | { type: 'refused'; id: number; error: string }

export type FromSongWorker =
  | { type: 'done'; id: number; result: SongResult }
  | { type: 'failed'; id: number; error: string }
  /** Null when it could not be decoded. */
  | { type: 'sound'; id: number; sound: HandedSound | null }
  | ({ type: 'ask'; id: number } & SongAsk)

/** One piece of a song for a helper. */
export type ToHelper = SongWork
export type FromHelper =
  /** `standIn`: a recording could not be loaded and something else played. `ms`: what the work took. */
  | { ok: true; result: unknown; ms: number; standIn: boolean }
  | { ok: false; error: string }

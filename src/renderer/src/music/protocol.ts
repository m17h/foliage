/** Messages between the editor and its song worker (song.worker.ts), and between that one and its helpers. */
import type { TrackJob } from '@shared/music/code/jobs'
import type { HandedSound, PlayedAudio } from '@shared/music/code/rpc'
import type { SongReport } from '@shared/music/check'
import type { KeptTrack } from '@shared/music/kept'
import type { SongRender } from '@shared/music/rendered'
import type { SongWork } from '@shared/music/work'

export type SongJob =
  /** Render a song file for the game: its audio as Ogg Opus with a description. */
  | { kind: 'files'; path: string; song: unknown }
  /** Render to plain samples, to hear a change at once. */
  | { kind: 'listen'; path: string; song: unknown }
  /** Measure a song for someone who cannot hear it. */
  | { kind: 'check'; path: string; song: unknown }

export interface StemSamples {
  layer: string
  left: Float32Array<ArrayBuffer>
  right: Float32Array<ArrayBuffer>
}

/** Notes for the picture of a song: seconds, pitch (-1: a drum), per track. */
export interface SongLanes {
  tracks: { name: string; notes: { time: number; seconds: number; midi: number; velocity: number }[] }[]
}

export type SongResult =
  | { kind: 'files'; render: SongRender; files: { name: string; data: Uint8Array<ArrayBuffer> }[]; ms: { render: number; encode: number } }
  | { kind: 'listen'; render: SongRender; stems: StemSamples[]; sampleRate: number; ms: { render: number } }
  | { kind: 'check'; summary: string; report: SongReport; lanes: SongLanes }

/** What only the editor can do for the worker, with the answer to each. */
export interface SongAsks {
  /** Play a track whose instrument is code: the worker never runs a project's code. */
  play: { with: TrackJob; answer: PlayedAudio & { warnings: string[] } }
  /** A track kept on disk. */
  read: { with: string; answer: KeptTrack | null }
  keep: { with: { key: string; track: KeptTrack }; answer: null }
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

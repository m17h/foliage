/** Messages between the editor and its song worker (song.worker.ts). */
import type { TrackJob } from '@shared/music/code/jobs'
import type { SongReport } from '@shared/music/check'
import type { SongRender } from '@shared/music/rendered'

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

/** What an instrument written as code played, in 16 bits (times `scale`) to keep a long song's instruments in little memory. */
export interface PlayedAudio {
  scale: number
  L: Int16Array<ArrayBuffer>
  R: Int16Array<ArrayBuffer>
}
export type PlayedTrack = PlayedAudio & { track: string; sampleRate: number }

/** The worker cannot run a project's code: it asks the editor for what those instruments play, then goes on. */
export interface SongNeeds {
  id: number
  needs: TrackJob[]
}
/** What the worker is told: a job, or the instruments it asked for. */
export type SongOrder = { id: number; job: SongJob } | { id: number; played: PlayedTrack[]; warnings: string[] } | { id: number; failed: string }

export type SongAnswer = { id: number; ok: true; result: SongResult } | { id: number; ok: false; error: string }

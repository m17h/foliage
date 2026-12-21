/** Messages between the editor and its song worker (song.worker.ts). */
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

export type SongAnswer = { id: number; ok: true; result: SongResult } | { id: number; ok: false; error: string }

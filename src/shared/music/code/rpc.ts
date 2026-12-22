/** Playing instruments written as code: what the editor asks the sandbox for, and its answer. */
import type { CodeJob } from './play'

export type { CodeJob }

export type PlayedInstrument =
  | { ok: true; L: Float32Array; R: Float32Array; warnings: string[] }
  | { ok: false; error: string }

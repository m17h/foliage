/**
 * Engine RPC for sound: the AI's `describe_sound` and `compose_song` tools. The AI cannot hear, so
 * both measure for it (`compose_song` also writes sound files): length, loudness over time, brightness, energy by band, pitch, attack and
 * decay, loop seam and a picture; for a song also what its notes do. See engine_reference("sound")
 * and engine_reference("music").
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'
import { MOST_CHOICES } from '../music/versions'

export const soundRpcSchemas = {
  'sound.describe': z.strictObject({
    sound: z.string().min(1).max(500).optional().describe('builtin:<id>, a .sound.json, .song.json or audio file path'),
    sounds: z.array(z.string().min(1).max(500)).min(2).max(24).optional().describe('Or several at once, to balance them: a line each'),
    entity: z.string().min(1).optional().describe('Or an object with a sound component'),
  }),
  'song.compose': z.strictObject({
    path: z.string().min(1).max(300).optional().describe('music/<name>.song.json (new songs: default from the name) or sounds/<name>.sound.json'),
    song: z.record(z.string(), z.unknown()).optional().describe('The whole file: the song, or the sound'),
    changes: z.array(z.strictObject({ at: z.string().min(1).max(200), to: z.unknown().optional() })).min(1).max(200).optional().describe('Or parts of it'),
    versions: z.array(z.strictObject({
      name: z.string().min(1).max(60), about: z.string().max(200).optional(),
      song: z.record(z.string(), z.unknown()).optional(), changes: z.array(z.strictObject({ at: z.string().min(1).max(200), to: z.unknown().optional() })).min(1).max(200).optional(),
    })).min(1).max(MOST_CHOICES).optional().describe('Or versions the user hears side by side and picks from'),
    ask: z.string().min(1).max(200).optional().describe('With versions: the question'),
    keep: z.string().min(1).max(60).optional().describe('Version the user chose in words: its name, "before" (the last changes) or "now"'),
    scene: z.boolean().optional().describe('true: make it the open scene\'s music'),
    force: z.boolean().optional().describe('Also change what the user set by hand; only when asked to'),
  }),
}

export interface SoundRpcMethods {
  'sound.describe': { params: z.infer<(typeof soundRpcSchemas)['sound.describe']>; result: { summary: string; picture: EngineCapture } }
  'song.compose': { params: z.infer<(typeof soundRpcSchemas)['song.compose']>; result: { path: string; summary: string; picture: EngineCapture; more?: EngineCapture[] } }
}

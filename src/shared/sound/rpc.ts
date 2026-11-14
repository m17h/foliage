/**
 * Engine RPC for sound: the AI's `describe_sound` tool. The AI cannot hear,
 * so this measures a sound for it: length, loudness over time, brightness,
 * energy by band, pitch, attack and decay, loop seam, and a picture (a
 * spectrogram over a waveform). See engine_reference("sound").
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'

export const soundRpcSchemas = {
  'sound.describe': z.strictObject({
    sound: z.string().min(1).max(500).optional().describe('builtin:<id>, a .sound.json or an audio file path'),
    entity: z.string().min(1).optional().describe('Or an object with a sound component'),
  }),
}

export interface SoundRpcMethods {
  'sound.describe': { params: z.infer<(typeof soundRpcSchemas)['sound.describe']>; result: { summary: string; picture: EngineCapture } }
}

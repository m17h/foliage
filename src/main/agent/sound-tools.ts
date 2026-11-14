/**
 * The AI's one sound tool: hear a sound by measuring it. Sounds are made by
 * writing `*.sound.json` recipes and `sound` components
 * (engine_reference("sound")); the AI cannot listen, so this describes what
 * it made: length, loudness over time, brightness, bands, pitch, and a
 * spectrogram picture.
 */
import { soundRpcSchemas, type SoundRpcMethods } from '../../shared/sound/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

export function soundTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'describe_sound',
      'Measure a sound you cannot hear: length, loudness over time, brightness, energy by band, pitch, attack and decay, loop seam, variants, and a spectrogram over the waveform. Pass a builtin:<id>, a .sound.json or audio file path, or an object id. Check every sound you write; how to judge: engine_reference("sound").',
      soundRpcSchemas['sound.describe'].shape,
      {},
      async (p) => {
        try {
          const r = (await invoke('sound.describe', p)) as SoundRpcMethods['sound.describe']['result']
          return { content: [{ type: 'text' as const, text: r.summary }, { type: 'image' as const, data: r.picture.base64, mimeType: r.picture.mimeType }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

export function soundToolLabels(p: Record<string, unknown>): Record<string, string> {
  return { describe_sound: `Listen to ${JSON.stringify(typeof p.sound === 'string' ? p.sound : typeof p.entity === 'string' ? p.entity : '')}` }
}

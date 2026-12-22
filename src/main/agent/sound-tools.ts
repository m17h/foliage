/**
 * The AI's two sound tools. It cannot listen, so both answer with measurements and a picture.
 * `describe_sound` hears a sound by measuring it. `compose_song` writes or changes a song or a sound
 * (`*.song.json`, `*.sound.json`; engine_reference("sound-as-code")): it refuses one without a real
 * name or with mistakes, saves it, and says how it sounds.
 */
import { soundRpcSchemas, type SoundRpcMethods } from '../../shared/sound/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

type Picture = SoundRpcMethods['sound.describe']['result']['picture']

async function answer(run: () => Promise<{ summary: string; picture: Picture; more?: Picture[] }>) {
  try {
    const r = await run()
    return { content: [{ type: 'text' as const, text: r.summary }, ...[r.picture, ...(r.more ?? [])].map((p) => ({ type: 'image' as const, data: p.base64, mimeType: p.mimeType }))] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}

export function soundTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'describe_sound',
      'Measure a sound or song you cannot hear: length, loudness over time, brightness, bands, pitch, loop seam, takes, and a picture; several at once to balance them. compose_song answers with this already. How to judge: engine_reference("sound").',
      soundRpcSchemas['sound.describe'].shape,
      {},
      (p) => answer(() => invoke('sound.describe', p) as Promise<SoundRpcMethods['sound.describe']['result']>),
    ),
    compactTool(
      'compose_song',
      'Make a song, ambience or effect from a program you wrote (or notes for listed instruments), or change one; saves it; answers with loop, levels, faults and a picture. Only path: measure again. versions: the user picks one by ear. First read engine_reference("sound-as-code"). Give it a real name.',
      soundRpcSchemas['song.compose'].shape,
      {
        loose: {
          song: 'The whole file: {name, code: "music/x.js", tempo?, key?, sections?: [{name, bars}] or length, score?, sliders?, parts?} for a song; {name, code, takes?, loop?, length?, sliders?, radius?} for a sound',
          changes: 'Or changes by place: [{at: "parts/bass/gain", to: -8}, {at: "score/+", to: {...}}, {at: "tempo", to: 96}]; to null removes',
          versions: 'Or 2 to 5 the user hears side by side: [{name: "Rising line", about, song: {...} or changes: [...]}]',
        },
        topic: 'sound-as-code',
      },
      (p) => answer(() => invoke('song.compose', p) as Promise<SoundRpcMethods['song.compose']['result']>),
    ),
  ]
}

export function soundToolLabels(p: Record<string, unknown>): Record<string, string> {
  const song = p.song && typeof p.song === 'object' ? (p.song as { name?: unknown }).name : undefined
  const what = typeof song === 'string' && song ? song : typeof p.path === 'string' ? p.path : ''
  return {
    describe_sound: `Listen to ${JSON.stringify(typeof p.sound === 'string' ? p.sound : typeof p.entity === 'string' ? p.entity : '')}`,
    compose_song: `${p.versions ? 'Offer versions of' : p.keep ? 'Keep a version of' : p.song ? 'Compose' : p.changes ? 'Change' : 'Listen to'} ${JSON.stringify(what)}`,
  }
}

/**
 * The AI's two sound tools. It cannot listen, so both answer with measurements and a picture.
 * `describe_sound` hears a sound by measuring it; sounds are made by writing `*.sound.json` recipes
 * and `sound` components (engine_reference("sound")). `compose_song` writes or changes a song
 * (`*.song.json`, engine_reference("music")): it refuses one without a real name or with mistakes,
 * saves it, and says how it sounds.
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
      'Measure a sound or song you cannot hear: length, loudness over time, brightness, energy by band, pitch, attack and decay, loop seam, variants, and a picture. Pass a builtin:<id>, a .sound.json, .song.json or audio file path, or an object id. Check every sound you write; how to judge: engine_reference("sound").',
      soundRpcSchemas['sound.describe'].shape,
      {},
      (p) => answer(() => invoke('sound.describe', p) as Promise<SoundRpcMethods['sound.describe']['result']>),
    ),
    compactTool(
      'compose_song',
      'Write music for the game as notes, chords and drum patterns (*.song.json), or change part of a song; saves it and answers with what is heard in each section, levels, faults and a picture of the notes. Only path: measure it again. With versions the user picks one by ear. First read engine_reference "music", "music-craft" and "music-code" (own sounds). Give it a real name.',
      soundRpcSchemas['song.compose'].shape,
      {
        loose: {
          song: 'The whole song: {name, tempo, key, sections: [{name, bars}], order?, layers?, tracks: [{name, instrument, gain, sends?, layer?, parts: [{in?, kind: melody|chords|steps|notes, ...}]}], loop?}',
          changes: 'Or changes by place: [{at: "tracks/Piano/gain", to: -8}, {at: "tracks/+", to: {...}}, {at: "tempo", to: 96}]; to null removes',
          versions: 'Or 2 to 5 hooks or sketches the user hears side by side: [{name: "Rising line", about, song: {...} or changes: [...]}]',
        },
        topic: 'music',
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

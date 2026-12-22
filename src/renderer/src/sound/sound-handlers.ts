/**
 * Engine RPC handlers for sound (shared/sound/rpc): `describe_sound` for the
 * AI. The sound is loaded fresh (the AI may have just written the file),
 * rendered or decoded without playing it, measured, and drawn: a
 * spectrogram (time across, pitch up on a log scale, brighter is louder)
 * over its waveform, with every variant's loudness listed. Songs are measured
 * and written by music/compose (`compose_song`).
 */
import { soundRpcSchemas, type SoundRpcMethods } from '@shared/sound/rpc'
import { isSoundPath, SoundComponentSchema, soundRef } from '@shared/sound/format'
import { isProgram } from '@shared/program/format'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { describeLoaded, loadFresh } from './measure-sound'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { composeSong, describeSongFile } from '@/music/compose'
import { drawSounds } from '@/music/program-picture'
import { isSong } from '@/music/service'
import { loudest } from '@shared/program/loudness'
import { NOT_HEARD, pictured } from '@shared/program/report'

type Handlers = { [M in keyof SoundRpcMethods]: (params: SoundRpcMethods[M]['params']) => Promise<SoundRpcMethods[M]['result']> }

export const soundSchemas = soundRpcSchemas

/** Several sounds at once: how loud each is as the game plays it, and what is wrong. */
async function compareSounds(refs: readonly string[]): Promise<SoundRpcMethods['sound.describe']['result']> {
  const rows: string[] = []
  const faults: string[] = []
  const pictures: ReturnType<typeof pictured>[] = []
  for (const asked of refs) {
    const ref = soundRef(asked)
    try {
      if (isSong(ref) || (await isMadeByProgram(ref))) {
        const made = await describeSongFile(ref)
        const volume = made.volume ?? 1
        rows.push(`${ref} | ${made.seconds.toFixed(2)} s | ${made.takes} | ${(made.loudness + 20 * Math.log10(Math.max(0.001, volume))).toFixed(1)} | ${made.loudness.toFixed(1)} | ${volume}`)
        faults.push(...made.faults.map((f) => `- ${ref}: ${f}`))
        const [first] = made.drawing?.sounds ?? []
        if (first) pictures.push({ ...first, label: ref })
        continue
      }
      const sound = await loadFresh(ref)
      const [buffer] = sound.buffers
      if (!buffer) {
        rows.push(`${ref} | long file, plays by streaming`)
        continue
      }
      const audio = { sampleRate: buffer.sampleRate, L: buffer.getChannelData(0), R: buffer.getChannelData(buffer.numberOfChannels - 1) }
      const loud = loudest(audio, sound.doc.loop ? 3 : 0.1)
      rows.push(`${ref} | ${buffer.duration.toFixed(2)} s | ${sound.buffers.length} | ${(loud + 20 * Math.log10(Math.max(0.001, sound.doc.volume))).toFixed(1)} | ${loud.toFixed(1)} | ${sound.doc.volume}`)
      pictures.push(pictured(ref, audio, 360, 72))
    } catch (error) {
      faults.push(`- ${ref}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return {
    summary: [
      'sound | length | takes | loudness in the game, LUFS | of the audio itself | "volume"',
      ...rows,
      'Loudness: the loudest 0.1 s (loops: 3 s; songs: all of it) as ears weigh it. Two sounds with the same number seem equally loud; 3 more is clearly louder, 10 more about twice as loud.',
      ...(faults.length ? ['Faults to fix:', ...faults] : ['No faults found.']),
      'Picture: the first take of each, all on one time scale.',
      NOT_HEARD,
    ].join('\n'),
    picture: drawSounds(pictures.length ? pictures : [{ label: 'nothing could be read', seconds: 1, width: 1, height: 1, db: new Float32Array([-90]), minHz: 40, maxHz: 16000, levels: [-90] }]),
  }
}

async function isMadeByProgram(ref: string): Promise<boolean> {
  if (!isSoundPath(ref)) return false
  try {
    return isProgram(JSON.parse((await readProjectText(ref)) ?? 'null'))
  } catch {
    return false
  }
}

export const soundHandlers: Handlers = {
  async 'sound.describe'(p) {
    if (p.sounds) return compareSounds(p.sounds)
    let ref = p.sound ? soundRef(p.sound) : undefined
    let componentNote = ''
    if (p.entity) {
      const entity = sceneStore.getState().doc?.entities.find((e) => e.id === p.entity)
      if (!entity) throw new Error(`No object with id "${p.entity}".`)
      const raw = (entity.components as { sound?: unknown }).sound
      if (!raw) throw new Error(`Object "${entity.name}" has no sound component.`)
      const c = SoundComponentSchema.parse(raw)
      ref ??= soundRef(c.sound)
      componentNote = `Object "${entity.name}": volume ${c.volume}, ${c.spatial ? `heard within ${c.radius ?? 'the sound’s radius'} m` : 'heard everywhere'}${c.loop !== undefined ? `, loop ${c.loop}` : ''}${c.pitch !== 1 ? `, pitch ${c.pitch}` : ''}.`
    }
    if (!ref) throw new Error('Say which sound: sound ("builtin:fire", "sounds/zap.sound.json", "assets/sfx/jump.wav"), sounds (several) or entity (an object with a sound component).')
    if (isSong(ref) || (await isMadeByProgram(ref))) {
      const { summary, picture } = await describeSongFile(ref)
      return { summary: [summary, componentNote].filter(Boolean).join('\n'), picture }
    }
    const { summary, picture } = describeLoaded(ref, await loadFresh(ref), componentNote)
    return { summary, picture }
  },
  'song.compose': (p) => composeSong(p),
}

// Scripted checks (scripts/shot.mjs): window.__foliageSound.
if (DEV_HOOKS) void import('./dev').then((m) => m.installSoundDevHooks())

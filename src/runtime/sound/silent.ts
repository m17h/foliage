/**
 * Sound that does nothing: where there is no audio (tests in Node, a page
 * without Web Audio) game code still calls `game.sound`, `game.music` and
 * `entity.sound` without checking first.
 */
import { BUILTIN_SOUND_IDS } from '@shared/sound/library'
import type { Music, SoundPlayer, Sounds } from './api'

export const SILENT_PLAYER: SoundPlayer = {
  play: () => null,
  stop: () => {},
  playing: false,
  sound: null,
  volume: 1,
  set: () => {},
}

export function silentSounds(): Sounds {
  const volumes = { master: 1, effects: 1, ambience: 1, music: 1, voices: 1, interface: 1 }
  return {
    play: () => null,
    footstep: () => null,
    surfaceAt: () => null,
    stopAll: () => {},
    preload: async () => {},
    volumes,
    setVolume: (group, volume) => {
      volumes[group] = Math.min(1, Math.max(0, Number(volume) || 0))
    },
    muted: false,
    listener: 'auto',
    ambience: 'none',
    automatic: false,
    voices: 0,
    builtins: BUILTIN_SOUND_IDS.map((id) => `builtin:${id}`),
  }
}

export function silentMusic(): Music {
  return { play: () => {}, fadeTo: () => {}, stop: () => {}, layer: () => {}, section: () => {}, sting: () => null, current: null, volume: 1 }
}

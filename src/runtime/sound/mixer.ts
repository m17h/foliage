/**
 * The mixing math of the audio engine, apart from Web Audio so it can be
 * tested: how loud a sound is at a distance, how dull far and muffled sounds
 * get, where a 2D sound sits left to right, how group volumes and ducking
 * combine, and which voice gives way when too many play.
 */
import type { SoundGroup } from '@shared/sound/format'

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Loudness at `distance` meters from a sound heard up to `radius`: full
 * within a near zone (a meter or so), then a natural fall (a little gentler
 * than the inverse law, as games do), reaching silence smoothly at `radius`.
 */
export function distanceGain(distance: number, radius: number, near = Math.max(1, Math.min(6, radius * 0.06))): number {
  if (!(radius > 0)) return 0
  if (distance >= radius) return 0
  if (distance <= near) return 1
  return Math.pow(near / distance, 0.8) * (1 - smoothstep(radius * 0.5, radius, distance))
}

/** Cutoff (Hz) of the air between a sound and the listener: far sounds lose their highs; muffled ones (0..1) more. */
export function airCutoff(distance: number, radius: number, muffled = 0): number {
  const far = radius > 0 ? Math.pow(0.15, Math.min(1, distance / radius)) : 1
  const air = Math.exp(-distance / 1500)
  const wall = 1 - muffled * 0.93
  return Math.max(200, Math.min(20000, 20000 * far * air * wall))
}

/** A muffled sound is also quieter (-8 dB fully behind a wall). */
export function muffleGain(muffled: number): number {
  return 1 - muffled * 0.6
}

/** 2D: left-right position (-1..1) from where a sound is on screen; sounds beyond the edge lean fully to that side. */
export function pan2d(x: number, cameraX: number, halfWidth: number): number {
  if (!(halfWidth > 0)) return 0
  return Math.max(-1, Math.min(1, (x - cameraX) / (halfWidth * 1.15))) * 0.8
}

/** 2D: how far a sound is from the visible area (0 on screen). */
export function offscreenDistance(x: number, y: number, cameraX: number, cameraY: number, halfWidth: number, halfHeight: number): number {
  const dx = Math.max(0, Math.abs(x - cameraX) - halfWidth)
  const dy = Math.max(0, Math.abs(y - cameraY) - halfHeight)
  return Math.hypot(dx, dy)
}

export type GroupVolumes = Record<SoundGroup | 'master', number>

export const DEFAULT_VOLUMES: GroupVolumes = { master: 1, effects: 1, ambience: 1, music: 1, voices: 1, interface: 1 }

/** The level a group plays at: its own volume, the master, (music, ambience) the duck, and the pause dip. */
export function groupLevel(volumes: GroupVolumes, group: SoundGroup, duck: number, paused = false): number {
  const ducked = group === 'music' || group === 'ambience' ? duck : 1
  return clamp01(volumes.master) * clamp01(volumes[group]) * ducked * (paused ? PAUSED_LEVELS[group] : 1)
}

/**
 * While the game is paused (its pause menu): the world goes quiet, the music
 * plays on softly under the menu, and the menu's own clicks (interface) are heard.
 */
export const PAUSED_LEVELS: Record<SoundGroup, number> = { effects: 0, voices: 0, ambience: 0.25, music: 0.4, interface: 1 }

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1
}

/** Music and ambience dip to this level while a ducking sound plays. */
export const DUCK_LEVEL = 0.45
export const DUCK_ATTACK = 0.08
export const DUCK_RELEASE = 0.7

/**
 * The duck level after `dt` seconds: falls quickly toward DUCK_LEVEL while
 * a ducking sound plays and comes back slowly after.
 */
export function stepDuck(current: number, ducking: boolean, dt: number): number {
  const target = ducking ? DUCK_LEVEL : 1
  const time = ducking ? DUCK_ATTACK : DUCK_RELEASE
  const k = 1 - Math.exp(-dt / time)
  return current + (target - current) * k
}

export const PRIORITY_WEIGHT = { low: 0, normal: 1, high: 2 } as const
export type Priority = keyof typeof PRIORITY_WEIGHT

export interface VoiceRank {
  priority: Priority
  /** How loud it is heard now (0..1, after distance and volume). */
  audibility: number
  /** Seconds since it started. */
  playedFor: number
  loop: boolean
}

/** How much a voice deserves to keep playing: priority first, then how loud it is heard, then loops over old one-shots. */
export function voiceScore(v: VoiceRank): number {
  const fading = v.loop ? 0 : Math.min(1, v.playedFor / 4)
  return PRIORITY_WEIGHT[v.priority] * 10 + Math.min(1, v.audibility) * 5 + (v.loop ? 0.5 : 0) - fading
}

/**
 * When all voices are taken: the index of the voice to stop for `incoming`
 * (the one that deserves it least, if it deserves it less by more than
 * `margin`), or -1 when the incoming sound should not play (or wait, for loops).
 */
export function chooseVictim(voices: readonly VoiceRank[], incoming: VoiceRank, margin = 0): number {
  let worst = -1
  let worstScore = Infinity
  for (let i = 0; i < voices.length; i++) {
    const s = voiceScore(voices[i]!)
    if (s < worstScore) {
      worstScore = s
      worst = i
    }
  }
  return worst >= 0 && worstScore + margin < voiceScore(incoming) ? worst : -1
}

/** Voices per Quality level. */
export const VOICES_BY_QUALITY = { low: 16, medium: 24, high: 32 } as const

/** Picks a variant at random, never the one played last (when there are several). */
export function pickVariant(count: number, last: number, random: () => number): number {
  if (count <= 1) return 0
  const i = Math.floor(random() * (count - 1))
  return i >= last && last >= 0 ? i + 1 : i
}

/** Random pitch (playback rate) and volume of one play from a sound's variation (± semitones, ± dB). */
export function randomizePlay(variation: { pitch: number; volume: number }, random: () => number): { rate: number; gain: number } {
  const semis = (random() * 2 - 1) * variation.pitch
  const db = (random() * 2 - 1) * variation.volume
  return { rate: Math.pow(2, semis / 12), gain: Math.pow(10, db / 20) }
}

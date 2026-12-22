/**
 * Sound for game code: `game.sound` (play anywhere, footsteps, volumes),
 * `game.music` (tracks with crossfades) and `entity.sound` (sounds that come
 * from an object and follow it). See engine_reference("sound").
 */
import type { Vector3 } from 'three'
import type { SoundGroup } from '@shared/sound/format'
import type { AmbienceChoice } from '@shared/sound/scene'
import type { Surface } from '@shared/sound/library'

export type { SoundGroup } from '@shared/sound/format'
export type { AmbienceChoice } from '@shared/sound/scene'
export type { Surface } from '@shared/sound/library'

/** Something with a place in the world: an entity (followed while it moves) or a fixed point. */
export type SoundPlace = Vector3 | readonly [number, number, number] | { readonly object3D: import('three').Object3D }

export interface PlaySoundOptions {
  /** Multiplies the sound's own volume (0..2). */
  volume?: number
  /** Playback speed and pitch (0.5 an octave down, 2 an octave up); multiplies the random variation. */
  pitch?: number
  /** Overrides the sound's own looping. */
  loop?: boolean
  /** Where it comes from: an entity (followed) or a position. Omitted: heard everywhere at the same level. */
  at?: SoundPlace
  /** Heard up to this many meters away (omitted: the sound's own radius). */
  radius?: number
  /** Mix group (omitted: the sound's own). */
  group?: SoundGroup
  /** Seconds to fade in. */
  fadeIn?: number
  /** Seconds to wait before it starts. */
  delay?: number
  /** Dull and quieter behind walls and hills (default true for sounds with a place). */
  muffle?: boolean
  /** Where the sound's live slider starts: `{ force: 0.8 }`. */
  sliders?: Record<string, number>
}

/** One playing sound. */
export interface SoundInstance {
  readonly sound: string
  /** Playing now (false once stopped or finished; a far-away loop that waits to be heard counts as playing). */
  readonly playing: boolean
  /** 0..2, changes smoothly. */
  volume: number
  /** Playback rate. */
  pitch: number
  /** Moves the sound's live slider while it plays: `engine.set('speed', 0.4)`. */
  set(slider: string, value: number): void
  /** Stops, fading out over `fade` seconds (default 0.05). */
  stop(fade?: number): void
  /** Changes the volume over `seconds`. */
  fadeTo(volume: number, seconds: number): void
}

/** `entity.sound`: the `sound` component's sound and any sound played from this object. */
export interface SoundPlayer {
  /** Plays a sound from this object (it follows it). Without a name: the component's sound. */
  play(name?: string, options?: PlaySoundOptions): SoundInstance | null
  /** Stops every sound this object plays. */
  stop(fade?: number): void
  /** Something plays from this object. */
  readonly playing: boolean
  /** Moves the live slider of every sound this object plays: `car.sound.set('speed', 0.4)`. Kept for sounds it plays later. */
  set(slider: string, value: number): void
  /** The component's sound (null without a sound component). */
  readonly sound: string | null
  /** The component's volume multiplier (0..2). */
  volume: number
}

export interface FootstepOptions {
  /** Multiplies the step's volume (walking 0.7, sprinting 1.2...). */
  volume?: number
  /** The surface, when you know it better than the engine. */
  surface?: Surface
  /** The object stepping (its own collider is ignored when looking for the ground). */
  by?: { readonly object3D: import('three').Object3D }
}

/** `game.sound`. */
export interface Sounds {
  /** Plays a sound: `game.sound.play('coin')`, `game.sound.play('explosion', { at: position })`. */
  play(name: string, options?: PlaySoundOptions): SoundInstance | null
  /** A footstep at a place, on the surface found there (terrain paint, materials, names); returns that surface. */
  footstep(at: SoundPlace, options?: FootstepOptions): Surface | null
  /** The surface at a point on the ground (terrain paint layer, the material or name of what is there). */
  surfaceAt(position: Vector3): Surface | null
  /** Stops every sound (music included), fading over `fade` seconds. */
  stopAll(fade?: number): void
  /** Renders or loads sounds ahead of time, so their first play has no delay. */
  preload(names: readonly string[]): Promise<void>
  /** Group volumes 0..1 (a settings menu): master, effects, ambience, music, voices, interface. */
  readonly volumes: Readonly<Record<SoundGroup | 'master', number>>
  setVolume(group: SoundGroup | 'master', volume: number): void
  /** Silences everything (the volumes stay). */
  muted: boolean
  /**
   * Where the ears are: `auto` (the player character when there is one near the camera, turned like the
   * camera; else the camera), `camera`, or an entity.
   */
  listener: 'auto' | 'camera' | { readonly object3D: import('three').Object3D }
  /** The scene's background ambience; set it to change it ('forest', 'cave', 'none', 'auto'...). */
  ambience: AmbienceChoice
  /** Effects, weather, water and characters make their own sounds in this scene (Scene settings > Sound). */
  readonly automatic: boolean
  /** Sounds playing now (not counting far loops waiting to be heard). */
  readonly voices: number
  /** Every built-in sound, as `builtin:<id>`. */
  readonly builtins: readonly string[]
}

export interface MusicOptions {
  /** 0..1 of the music volume. */
  volume?: number
  /** Seconds of crossfade from the track that plays (default 1.5; 0 cuts). */
  fade?: number
  /** Default true. */
  loop?: boolean
}

export interface StingOptions {
  /** 0..1 of the stinger's own volume (default 1). */
  volume?: number
  /** How loud the music stays under it (0..1, default 0.2); it comes back when the stinger ends. */
  duck?: number
}

/** `game.music`: one track at a time, crossfading between tracks. */
export interface Music {
  /** Plays a track (a .song.json song, an audio file or a .sound.json); the current one fades out. The same track keeps playing. */
  play(name: string, options?: MusicOptions): void
  /** Crossfades to another track over `seconds`. */
  fadeTo(name: string, seconds?: number): void
  /** Fades the music out. */
  stop(fade?: number): void
  /**
   * Raises or lowers a layer of the song (its "layers"): `game.music.layer('danger', 1)` when enemies
   * see the player, `0` when it is over. All layers run in step, so they always fit. Kept for the
   * song that plays; another song starts as it is written.
   */
  layer(name: string, level: number, fade?: number): void
  /**
   * Moves the song to one of its sections at the next bar and stays there; `null` plays on through the
   * whole song.
   */
  section(name: string | null): void
  /** A short piece over the music (won, lost, found something), which steps back until it is over. */
  sting(name: string, options?: StingOptions): SoundInstance | null
  /** The track playing (null: none). */
  readonly current: string | null
  /** The track's volume (0..1, on top of the music group's volume). */
  volume: number
}

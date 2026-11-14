/**
 * A scene's sound (`environment.sound`): the background ambience, the music
 * and whether things make their own sounds (effects, weather, water,
 * characters' footsteps). Scenes without `sound` make no sound by
 * themselves: projects made before sound existed stay silent until the user
 * turns it on (Scene settings > Sound), while new scenes (the templates and
 * demos) come with `"sound": {}`, which means everything automatic.
 * Sound components and sounds played by game code always play.
 *
 * An ambience is beds (seamless loops heard everywhere) plus spots: short
 * sounds (a bird call, a drip, a creak) played now and then at random places
 * around the listener, so it never sounds like a loop.
 */
import { z } from 'zod'
import type { Environment, SceneMode } from '../scene'

export const AMBIENCE_IDS = ['forest', 'meadow', 'breeze', 'night', 'cave', 'shore', 'rain', 'storm', 'windy', 'indoors'] as const
export type AmbienceId = (typeof AMBIENCE_IDS)[number]
export const AMBIENCE_CHOICES = ['auto', 'none', ...AMBIENCE_IDS] as const
export type AmbienceChoice = (typeof AMBIENCE_CHOICES)[number]

export const AMBIENCE_LABELS: Record<AmbienceChoice, string> = {
  auto: 'Automatic',
  none: 'None',
  forest: 'Forest',
  meadow: 'Meadow',
  breeze: 'Light breeze',
  night: 'Night',
  cave: 'Cave',
  shore: 'Shore',
  rain: 'Rain',
  storm: 'Storm',
  windy: 'Windy',
  indoors: 'Indoors',
}

export const SceneSoundSchema = z.object({
  /** Effects, weather, water and characters make their own sounds. */
  automatic: z.boolean().default(true),
  /** Background sound; `auto` follows the mood, the weather and the time of day. */
  ambience: z.enum(AMBIENCE_CHOICES).default('auto'),
  ambienceVolume: z.number().min(0).max(1).default(0.6),
  /** An audio file (or *.sound.json) that plays as the scene's music, looping; empty: none. */
  music: z.string().max(500).default(''),
  musicVolume: z.number().min(0).max(1).default(0.6),
  /** Everything this scene plays (0..1). */
  volume: z.number().min(0).max(1).default(1),
})
export type SceneSound = z.infer<typeof SceneSoundSchema>

/** The scene's sound settings, or null when the scene has none (it makes no sound by itself). */
export function sceneSound(environment: Environment | undefined | null): SceneSound | null {
  const raw = (environment as { sound?: unknown } | undefined)?.sound
  if (raw === undefined || raw === null) return null
  const parsed = SceneSoundSchema.safeParse(raw)
  return parsed.success ? parsed.data : SceneSoundSchema.parse({})
}

export interface AmbienceBed {
  sound: string
  volume: number
}
export interface AmbienceSpot {
  sound: string
  /** Seconds between plays. */
  every: [number, number]
  /** Meters from the listener (3D). */
  distance: [number, number]
  volume: number
  /** Only up high (birds) or down low; the height above the listener, meters. */
  height?: [number, number]
}
export interface Ambience {
  beds: AmbienceBed[]
  spots: AmbienceSpot[]
}

/** What each ambience is made of (built-in sounds, see ./library). */
export const AMBIENCES: Record<AmbienceId, Ambience> = {
  forest: {
    beds: [{ sound: 'builtin:leaves-bed', volume: 0.55 }, { sound: 'builtin:breeze-bed', volume: 0.35 }],
    spots: [
      { sound: 'builtin:bird-call', every: [1.5, 6], distance: [8, 35], volume: 0.5, height: [3, 12] },
      { sound: 'builtin:bird-trill', every: [6, 18], distance: [10, 40], volume: 0.4, height: [4, 14] },
      { sound: 'builtin:twig', every: [10, 30], distance: [4, 15], volume: 0.35 },
    ],
  },
  meadow: {
    beds: [{ sound: 'builtin:breeze-bed', volume: 0.6 }, { sound: 'builtin:insects-bed', volume: 0.18 }],
    spots: [
      { sound: 'builtin:bird-call', every: [4, 14], distance: [12, 45], volume: 0.4, height: [2, 10] },
      { sound: 'builtin:bird-trill', every: [10, 28], distance: [15, 50], volume: 0.3, height: [3, 12] },
    ],
  },
  breeze: {
    beds: [{ sound: 'builtin:breeze-bed', volume: 0.45 }],
    spots: [],
  },
  night: {
    beds: [{ sound: 'builtin:crickets', volume: 0.45 }, { sound: 'builtin:breeze-bed', volume: 0.25 }],
    spots: [
      { sound: 'builtin:owl', every: [14, 40], distance: [20, 60], volume: 0.35, height: [4, 12] },
      { sound: 'builtin:cricket-chirp', every: [2, 7], distance: [3, 12], volume: 0.3, height: [-1, 0] },
    ],
  },
  cave: {
    beds: [{ sound: 'builtin:cave-tone', volume: 0.6 }],
    spots: [
      { sound: 'builtin:drip', every: [0.8, 4], distance: [3, 18], volume: 0.5, height: [1, 6] },
      { sound: 'builtin:rock-settle', every: [15, 45], distance: [8, 30], volume: 0.3 },
    ],
  },
  shore: {
    beds: [{ sound: 'builtin:shore', volume: 0.65 }, { sound: 'builtin:breeze-bed', volume: 0.35 }],
    spots: [{ sound: 'builtin:gull', every: [8, 25], distance: [15, 50], volume: 0.3, height: [6, 20] }],
  },
  rain: {
    beds: [{ sound: 'builtin:rain-light', volume: 0.7 }],
    spots: [{ sound: 'builtin:drip', every: [1, 4], distance: [2, 8], volume: 0.25 }],
  },
  storm: {
    beds: [{ sound: 'builtin:rain-heavy', volume: 0.75 }, { sound: 'builtin:wind-strong', volume: 0.45 }],
    spots: [{ sound: 'builtin:thunder', every: [12, 35], distance: [300, 1500], volume: 0.8 }],
  },
  windy: {
    beds: [{ sound: 'builtin:wind', volume: 0.6 }],
    spots: [{ sound: 'builtin:wind-gust', every: [6, 16], distance: [5, 20], volume: 0.4 }],
  },
  indoors: {
    beds: [{ sound: 'builtin:room-tone', volume: 0.45 }],
    spots: [{ sound: 'builtin:creak', every: [18, 50], distance: [3, 10], volume: 0.25 }],
  },
}

export interface AmbienceContext {
  mode: SceneMode
  /** The scene has a terrain. */
  terrain: boolean
  /** The terrain is planted with trees. */
  trees: boolean
}

/**
 * The ambience `auto` stands for: the weather first (storm, rain, wind),
 * then, on a terrain, the time of day (night) and the land (forest with
 * trees, else meadow). An empty world with only a sky stays silent (no wind
 * in an empty world); 2D scenes follow only the weather. Null: none.
 */
export function autoAmbience(environment: Environment, context: AmbienceContext): AmbienceId | null {
  const weather = environment.weather
  const kind = weather?.kind ?? 'none'
  if (kind === 'heavy-rain' || environment.mood === 'stormy') return 'storm'
  if (kind === 'rain') return 'rain'
  if (kind === 'snow' || kind === 'dust' || (weather && weather.wind > 0.6)) return 'windy'
  if (context.mode === '2d' || !context.terrain) return null
  const hour = environment.sky?.timeOfDay
  if (environment.mood === 'night' || (typeof hour === 'number' && (hour < 6 || hour > 20))) return 'night'
  return context.trees ? 'forest' : 'meadow'
}

/** The ambience a scene plays (null: none). */
export function sceneAmbience(environment: Environment, context: AmbienceContext): AmbienceId | null {
  const settings = sceneSound(environment)
  if (!settings) return null
  if (settings.ambience === 'none') return null
  if (settings.ambience === 'auto') return autoAmbience(environment, context)
  return settings.ambience
}

/** Sounds weather adds by itself (scenes with automatic sound), with how loud at the weather's strength. */
export function weatherSounds(environment: Environment): AmbienceBed[] {
  const weather = environment.weather
  if (!weather || weather.kind === 'none') {
    const wind = weather?.wind ?? 0
    return wind > 0.35 ? [{ sound: 'builtin:wind', volume: Math.min(0.7, (wind - 0.35) * 1.4) }] : []
  }
  const amount = weather.amount
  const out: AmbienceBed[] = []
  if (weather.kind === 'rain') out.push({ sound: 'builtin:rain-light', volume: 0.3 + amount * 0.5 })
  if (weather.kind === 'heavy-rain') out.push({ sound: 'builtin:rain-heavy', volume: 0.4 + amount * 0.5 })
  if (weather.wind > 0.3 || weather.kind === 'snow' || weather.kind === 'dust') out.push({ sound: weather.wind > 0.6 ? 'builtin:wind-strong' : 'builtin:wind', volume: Math.min(0.8, 0.15 + weather.wind * 0.7) })
  return out
}

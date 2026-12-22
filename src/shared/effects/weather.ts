/**
 * Weather: a scene setting next to the mood (`environment.weather`): rain,
 * heavy rain (with splashes and ripples), snow, blowing leaves, dust or
 * drifting mist, at a strength, with the scene-wide wind that effects,
 * terrain grass and trees all follow. 2D scenes get the same weather as
 * screen layers.
 *
 * Moods bring weather of their own (Stormy: heavy rain and strong wind;
 * Foggy morning: drifting mist). That weather is marked `fromMood`, so the
 * next mood replaces it while weather the user chose stays. Scenes without
 * `weather` have none and no wind: they look exactly as before.
 */
import { z } from 'zod'

export const WEATHER_KINDS = ['none', 'rain', 'heavy-rain', 'snow', 'leaves', 'dust', 'mist'] as const
export type WeatherKind = (typeof WEATHER_KINDS)[number]

export const WEATHER_LABELS: Record<WeatherKind, string> = {
  none: 'Clear',
  rain: 'Rain',
  'heavy-rain': 'Heavy rain',
  snow: 'Snow',
  leaves: 'Blowing leaves',
  dust: 'Dust',
  mist: 'Mist',
}

export const WeatherSchema = z.object({
  // "clear", "sunny" and "off" are read as none (a natural word for no weather should never stop a game from starting).
  kind: z.preprocess((v) => (typeof v === 'string' && ['clear', 'sunny', 'off', 'calm'].includes(v) ? 'none' : v), z.enum(WEATHER_KINDS).default('none')),
  /** How much: 0 a few drops, 1 a downpour. */
  amount: z.number().min(0).max(1).default(0.6),
  /** Wind strength: 0 calm, 1 a gale (about 14 m/s). Moves effects, grass, trees and the weather. */
  wind: z.number().min(0).max(1).default(0.25),
  /** Compass direction the wind blows toward, degrees: 0 north (-Z), 90 east (+X). */
  windDirection: z.number().min(-360).max(360).default(60),
  /**
   * A picture of the project's own for what falls (petals, ash, embers, pages, stars): an image, sheet or pixel
   * document; several frames give each piece one of them. The kind still decides how it moves.
   */
  picture: z.string().min(1).max(500).optional(),
  /** The picture's frames, when it is a plain image holding a grid of them. */
  columns: z.number().int().min(1).max(64).optional(),
  rows: z.number().int().min(1).max(64).optional(),
  /** Color of what falls (multiplies a picture). */
  tint: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/).optional(),
  /** How big each piece is, times the usual. */
  size: z.number().min(0.05).max(50).optional(),
  /** How fast it falls, times the usual; negative rises (embers, bubbles). */
  fall: z.number().min(-20).max(20).optional(),
  /** Surfaces look wet while it rains. */
  wet: z.boolean().default(true),
  /** Set by a mood; the next mood replaces it (weather chosen by hand stays). */
  fromMood: z.boolean().optional(),
})
export type Weather = z.infer<typeof WeatherSchema>

/** Wind speed at full strength, m/s. */
export const MAX_WIND = 14

/** The wind as a world vector (x, z) in m/s. */
export function windVector(weather: Weather | undefined): [number, number] {
  if (!weather || !(weather.wind > 0)) return [0, 0]
  const speed = weather.wind * weather.wind * MAX_WIND
  const a = (weather.windDirection * Math.PI) / 180
  return [Math.sin(a) * speed, -Math.cos(a) * speed]
}

/** Weather a mood brings (omitted: none). */
export const MOOD_WEATHER: Record<string, Partial<Weather>> = {
  stormy: { kind: 'heavy-rain', amount: 0.75, wind: 0.62, windDirection: 70 },
  'foggy-morning': { kind: 'mist', amount: 0.6, wind: 0.08, windDirection: 40 },
  overcast: { kind: 'none', wind: 0.3, windDirection: 60 },
}

/**
 * The weather after applying mood `moodId`: the mood's own weather replaces
 * weather that came from a mood; weather chosen by hand stays.
 */
export function weatherForMood(moodId: string, current: Weather | undefined): Weather | undefined {
  if (current && !current.fromMood) return current
  const given = MOOD_WEATHER[moodId]
  if (!given) return undefined
  return WeatherSchema.parse({ ...given, fromMood: true })
}

/** Particle budget per quality level (heavy rain at amount 1), and the roof map. */
export const WEATHER_QUALITY = {
  low: { rain: 4000, snow: 3000, splashes: 250, roofs: 0, roofArea: 0 },
  medium: { rain: 10000, snow: 6000, splashes: 700, roofs: 256, roofArea: 48 },
  high: { rain: 18000, snow: 10000, splashes: 1400, roofs: 512, roofArea: 72 },
} as const

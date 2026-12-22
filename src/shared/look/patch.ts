/**
 * One change to a scene's look, as the agent's `set_environment` and scripted
 * edits send it: a mood first (all of sky, sun, fog and grade), then fields
 * merged over it, then the time of day (which turns the sun). Pure; the
 * caller commits the result as one undo step.
 */
import { z } from 'zod'
import { closest, parseMeant, readMeant } from '../repair-input'
import { EnvironmentSchema, type SceneDoc } from '../scene'
import { applyMood, clearMood, MOODS, setTimeOfDay } from './moods'
import { FogSchema, IndoorSchema, LookSchema, NEW_PIXEL_CRISP, NEW_PIXEL_ROUND, PixelLookSchema, QUALITY_LEVELS, SkySchema } from './schema'
import { WeatherSchema } from '../effects/weather'
import { SceneSoundSchema } from '../sound/scene'

export const MOOD_IDS = MOODS.map((m) => m.id)

export interface EnvironmentPatch {
  background?: string
  ambientColor?: string
  ambientIntensity?: number
  /** A mood id, or "none" for the plain look (no sky, fog or post-processing). */
  mood?: string
  /** Hour 0-24: turns the sun light. */
  timeOfDay?: number
  /** Fields merged into the sky / fog / look; null removes that part. */
  sky?: Record<string, unknown> | null
  fog?: Record<string, unknown> | null
  look?: Record<string, unknown> | null
  quality?: (typeof QUALITY_LEVELS)[number] | null
  /** Indoor light fields merged ({} = on with defaults: sky, bounce); null turns it off. */
  indoor?: Record<string, unknown> | null
  /** 3D as pixel art: fields merged ({} = on with defaults: height, outline, edges, shades); null turns it off. */
  pixels?: Record<string, unknown> | null
  /** Weather fields merged (kind, amount, wind, windDirection, wet); null clears it. */
  weather?: Record<string, unknown> | null
  /** Scene sound fields merged ({} = everything automatic; see sound/scene.ts); null makes the scene silent. */
  sound?: Record<string, unknown> | null
}

function mergePart<S extends z.ZodObject>(name: string, schema: S, current: unknown, patch: Record<string, unknown>): z.infer<S> {
  // The names first ("colour"), so they replace what is there; then the whole part.
  const cleared = Object.keys(patch).filter((key) => patch[key] === null && key in schema.shape)
  const given = Object.fromEntries(Object.entries(patch).filter(([key]) => !cleared.includes(key)))
  const fields = readMeant(schema.partial().strict(), given, name).input as Record<string, unknown>
  // null: the field as if it was never set.
  const kept = Object.fromEntries(Object.entries((current as object | undefined) ?? {}).filter(([key]) => !cleared.includes(key)))
  return parseMeant(schema.strict() as unknown as S, { ...kept, ...fields }, name)
}

/** Applies a patch. Throws a readable error (what is wrong and what is allowed) on a bad field. */
export function patchEnvironment(doc: SceneDoc, patch: EnvironmentPatch): SceneDoc {
  let next = doc
  if (patch.mood !== undefined) {
    const mood = patch.mood === 'none' || MOOD_IDS.includes(patch.mood) ? patch.mood : closest(patch.mood, MOOD_IDS)
    if (mood === 'none') next = clearMood(next)
    else if (!mood) throw new Error(`Unknown mood "${patch.mood}". Moods: ${MOOD_IDS.join(', ')}, or "none".`)
    else next = applyMood(next, mood)
  }
  const env = { ...next.environment }
  if (patch.background !== undefined) env.background = patch.background
  if (patch.ambientColor !== undefined) env.ambientColor = patch.ambientColor
  if (patch.ambientIntensity !== undefined) env.ambientIntensity = patch.ambientIntensity
  if (patch.sky === null) delete env.sky
  else if (patch.sky) env.sky = mergePart('sky', SkySchema, env.sky, patch.sky)
  if (patch.fog === null) delete env.fog
  else if (patch.fog) env.fog = mergePart('fog', FogSchema, env.fog, patch.fog)
  if (patch.look === null) delete env.look
  else if (patch.look) env.look = mergePart('look', LookSchema, env.look, patch.look)
  if (patch.weather === null) delete env.weather
  else if (patch.weather) {
    // Weather set by hand is the user's own: the next mood keeps it.
    const { fromMood: _fromMood, ...current } = env.weather ?? {}
    env.weather = mergePart('weather', WeatherSchema, current, patch.weather)
  }
  if (patch.sound === null) delete env.sound
  else if (patch.sound) env.sound = mergePart('sound', SceneSoundSchema, env.sound, patch.sound)
  if (patch.indoor === null) delete env.indoor
  else if (patch.indoor) env.indoor = mergePart('indoor', IndoorSchema, env.indoor, patch.indoor)
  if (patch.pixels === null) delete env.pixels
  // A look turned on now starts with rounded foliage and a little crispness; saved looks keep what they have.
  else if (patch.pixels) env.pixels = mergePart('pixels', PixelLookSchema, env.pixels, env.pixels ? patch.pixels : { round: NEW_PIXEL_ROUND, crisp: NEW_PIXEL_CRISP, ...patch.pixels })
  if (patch.quality === null) delete env.quality
  else if (patch.quality !== undefined) env.quality = patch.quality
  const parsed = EnvironmentSchema.safeParse(env)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new Error(`${issue.path.join('.') || 'environment'}: ${issue.message}`)
  }
  next = { ...next, environment: parsed.data }
  if (patch.timeOfDay !== undefined) next = setTimeOfDay(next, patch.timeOfDay)
  return next
}

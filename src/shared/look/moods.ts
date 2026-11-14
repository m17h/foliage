/**
 * Moods: complete looks for a 3D world (sky, sun, fog, fill light and color
 * grade together), and the document operations behind the inspector's
 * mood row, the time-of-day slider and the agent's `set_environment`.
 * Applying one is a single document change, so it is one undo step.
 */
import type { Entity, Environment, LightComponent, SceneDoc } from '../scene'
import { LightComponentSchema } from '../scene'
import { addEntity, generateEntityId, updateEntity } from '../scene-ops'
import { FogSchema, LookSchema, SkySchema, type Fog, type Look, type Sky } from './schema'
import { lightDirectionForRotation, sunRotationForTime, timeForSunDirection, type Vec3 } from './sun'
import { weatherForMood } from '../effects/weather'

export interface MoodPreset {
  id: string
  name: string
  /** One short line for tooltips and the agent. */
  description: string
  sky: Partial<Sky>
  fog: Partial<Fog>
  look: Partial<Look>
  ambientColor: string
  ambientIntensity: number
  /** The sun light's color and intensity (the sky still tints it by the sun's height). */
  sunColor: string
  sunIntensity: number
}

export const MOODS: readonly MoodPreset[] = [
  {
    id: 'clear-day',
    name: 'Clear day',
    description: 'Blue sky, a few clouds, crisp sunlight.',
    sky: { timeOfDay: 15.5, haze: 0.2, clouds: 0.25, cloudShade: 0.2 },
    fog: { amount: 0.06 },
    look: { exposure: 1.12, bloom: 0.2, ao: 0.55, vignette: 0.12, contrast: 0.06, saturation: 0.08 },
    ambientColor: '#ffffff',
    ambientIntensity: 0.1,
    sunColor: '#fffaf2',
    sunIntensity: 3,
  },
  {
    id: 'golden-hour',
    name: 'Golden hour',
    description: 'Low warm sun, long shadows, glowing haze.',
    sky: { timeOfDay: 18.1, haze: 0.3, clouds: 0.3, cloudShade: 0.1 },
    // A little more haze than by day: it glows toward the sun (lit haze) and softens the distance.
    fog: { amount: 0.06 },
    look: { exposure: 1.2, temperature: 0.05, bloom: 0.45, ao: 0.5, vignette: 0.18, contrast: 0.08, saturation: 0.1 },
    // Cool fill: shadows lit by the sky overhead, against the warm low sun (gentle: warm ground under blue light turns purple).
    ambientColor: '#b9c3e0',
    ambientIntensity: 0.1,
    sunColor: '#ffffff',
    sunIntensity: 3.6,
  },
  {
    id: 'overcast',
    name: 'Overcast',
    description: 'Gray cloud cover, soft light, no hard shadows.',
    sky: { timeOfDay: 12.5, haze: 0.55, clouds: 1, cloudShade: 0.45, lighting: 1.5 },
    fog: { amount: 0.18 },
    look: { exposure: 1.1, grade: 'muted', saturation: -0.1, bloom: 0.12, ao: 0.7, vignette: 0.12 },
    ambientColor: '#e8edf2',
    ambientIntensity: 0.12,
    sunColor: '#ffffff',
    sunIntensity: 0.7,
  },
  {
    id: 'foggy-morning',
    name: 'Foggy morning',
    description: 'Early sun through mist pooling on the ground.',
    sky: { timeOfDay: 7.6, haze: 0.8, clouds: 0.45, cloudShade: 0.2 },
    fog: { amount: 0.4, ground: 0.5, height: 5 },
    look: { exposure: 1.1, grade: 'cool', temperature: -0.05, bloom: 0.35, ao: 0.5, vignette: 0.15, contrast: -0.05 },
    ambientColor: '#eef2ff',
    ambientIntensity: 0.08,
    sunColor: '#ffffff',
    sunIntensity: 2.2,
  },
  {
    id: 'night',
    name: 'Night',
    description: 'Moonlight, stars and a deep blue sky.',
    sky: { timeOfDay: 23.5, haze: 0.2, clouds: 0.2, cloudShade: 0.3, stars: 1 },
    fog: { amount: 0.08 },
    look: { exposure: 2.3, temperature: -0.1, bloom: 0.5, ao: 0.45, vignette: 0.28, contrast: 0.05 },
    ambientColor: '#8ea4d9',
    ambientIntensity: 0.12,
    sunColor: '#ffffff',
    sunIntensity: 3,
  },
  {
    id: 'stormy',
    name: 'Stormy',
    description: 'Dark heavy clouds, dim light, thick air.',
    sky: { timeOfDay: 16, haze: 0.7, clouds: 1, cloudShade: 0.9, lighting: 1.2 },
    fog: { amount: 0.22, ground: 0.1, height: 10 },
    look: { exposure: 1.1, grade: 'cinematic', contrast: 0.15, saturation: -0.3, bloom: 0.15, ao: 0.65, vignette: 0.3 },
    ambientColor: '#c9d2dc',
    ambientIntensity: 0.1,
    sunColor: '#e9eef5',
    sunIntensity: 0.6,
  },
  {
    id: 'stylized',
    name: 'Toon sky',
    description: 'Bright stylized sky with crisp clouds, saturated colors.',
    sky: { timeOfDay: 13, style: 'stylized', top: '#2f7bff', horizon: '#c4ecff', clouds: 0.4, cloudShade: 0.15, haze: 0.2 },
    fog: { amount: 0.05 },
    look: { exposure: 1.05, grade: 'storybook', saturation: 0.2, contrast: 0.05, bloom: 0.2, ao: 0.4, vignette: 0.08 },
    ambientColor: '#ffffff',
    ambientIntensity: 0.12,
    sunColor: '#fff6e8',
    sunIntensity: 2.8,
  },
]

/** The mood new 3D projects start with. */
export const DEFAULT_MOOD_ID = 'clear-day'

export function findMood(id: string): MoodPreset | undefined {
  return MOODS.find((m) => m.id === id)
}

/** The environment a mood gives, keeping the scene's background and quality. */
export function moodEnvironment(mood: MoodPreset, current: Environment): Environment {
  const sky = SkySchema.parse({ ...mood.sky, heading: current.sky?.heading ?? 0, ...(current.sky?.sun ? { sun: current.sky.sun } : {}) })
  // Stormy brings rain and wind, Foggy morning mist; weather chosen by hand stays (effects/weather.ts).
  const { weather: previous, ...rest } = current
  const weather = weatherForMood(mood.id, previous)
  return {
    ...rest,
    ...(weather ? { weather } : {}),
    ambientColor: mood.ambientColor,
    ambientIntensity: mood.ambientIntensity,
    sky,
    fog: FogSchema.parse(mood.fog),
    look: LookSchema.parse(mood.look),
    mood: mood.id,
  }
}

// --- the sun -----------------------------------------------------------------------------

/** The entity that is the sun: `sky.sun`, else the first enabled directional light. */
export function findSunEntity(doc: SceneDoc): Entity | undefined {
  const wanted = doc.environment.sky?.sun
  if (wanted) {
    const entity = doc.entities.find((e) => e.id === wanted)
    if (entity?.components.light?.kind === 'directional') return entity
  }
  return doc.entities.find((e) => e.enabled && e.components.light?.kind === 'directional')
}

/** Hour of the day the scene shows: from the sun light when there is one, else `sky.timeOfDay`. */
export function sceneTimeOfDay(doc: SceneDoc): number {
  const sun = findSunEntity(doc)
  const heading = doc.environment.sky?.heading ?? 0
  if (!sun || sun.parent !== null) return doc.environment.sky?.timeOfDay ?? 14
  const light = lightDirectionForRotation(sun.transform.rotation)
  const toSun: Vec3 = [-light[0], -light[1], -light[2]]
  return timeForSunDirection(toSun, heading)
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** Sets the time of day: `sky.timeOfDay`, and the sun light turns to it. */
export function setTimeOfDay(doc: SceneDoc, hours: number): SceneDoc {
  const h = round2(((hours % 24) + 24) % 24)
  const sky = SkySchema.parse({ ...(doc.environment.sky ?? {}), timeOfDay: h })
  let next: SceneDoc = { ...doc, environment: { ...doc.environment, sky } }
  const sun = findSunEntity(next)
  if (sun) next = updateEntity(next, sun.id, { transform: { rotation: sunRotationForTime(h, sky.heading) } })
  return next
}

/** Applies a mood: environment, and a sun light set to its time and light (added when the scene has none). */
export function applyMood(doc: SceneDoc, moodId: string): SceneDoc {
  const mood = findMood(moodId)
  if (!mood) throw new Error(`Unknown mood "${moodId}". Moods: ${MOODS.map((m) => m.id).join(', ')}.`)
  const environment = moodEnvironment(mood, doc.environment)
  let next: SceneDoc = { ...doc, environment }
  const rotation = sunRotationForTime(environment.sky!.timeOfDay, environment.sky!.heading)
  const sun = findSunEntity(next)
  if (sun) {
    const light: LightComponent = { ...sun.components.light!, color: mood.sunColor, intensity: mood.sunIntensity, castShadow: true }
    next = updateEntity(next, sun.id, { transform: { rotation }, components: { light } })
  } else {
    next = addEntity(next, {
      id: generateEntityId(),
      name: 'Sun',
      parent: null,
      enabled: true,
      transform: { position: [0, 10, 0], rotation, scale: [1, 1, 1] },
      components: { light: LightComponentSchema.parse({ kind: 'directional', color: mood.sunColor, intensity: mood.sunIntensity, castShadow: true }) },
    })
  }
  return next
}

/** Back to the plain look: no sky, fog or post-processing (the environment's background color and ambient light). */
export function clearMood(doc: SceneDoc): SceneDoc {
  const { sky: _sky, fog: _fog, look: _look, mood: _mood, weather, ...rest } = doc.environment
  // Weather a mood brought goes with it; weather chosen by hand stays.
  return { ...doc, environment: weather && !weather.fromMood ? { ...rest, weather } : rest }
}

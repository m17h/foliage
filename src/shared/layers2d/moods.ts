/**
 * Moods of 2D scenes: one choice sets the fill light, the look (grade,
 * bloom, vignette), which layers light falls on, and a wash layer over the
 * world ("Mood" layer, id `mood-wash`), all in one undo step. Pure: the
 * editor commits `applyMood2d`; the AI writes the same fields (or reads them
 * here to start from).
 */
import { LookSchema, type Look } from '../look/schema'
import type { SceneDoc } from '../scene'
import { defaultLayer, defaultLight2d, FillSchema, type Fill, type Layer2D, type MixMode } from './format'
import { defaultShadows2d } from './shadows'
import { defaultLayerId, use2dLightUnits, withLayers } from './ops'

export interface Mood2D {
  id: string
  label: string
  line: string
  ambientColor: string
  /** Fill light in 2D units (1 = the art as drawn). */
  ambientIntensity: number
  /** Light falls on the world (and nearer layers). */
  lit: boolean
  look: Partial<Look>
  /** A wash over everything; omitted: the mood has none. */
  wash?: { fill: Partial<Fill>; mix: MixMode; opacity: number }
  /** Two swatch colors for the chooser. */
  swatch: [string, string]
  /** Turns on shadows from lights (walls and solid tiles block light; layers2d/shadows.ts). */
  shadows?: boolean
}

export const MOOD_WASH_ID = 'mood-wash'

export const MOODS_2D: Mood2D[] = [
  {
    id: '2d-day',
    label: 'Bright day',
    line: 'The art as drawn, a little sparkle',
    ambientColor: '#ffffff',
    ambientIntensity: 1,
    lit: false,
    look: { bloom: 0.15, vignette: 0.06, saturation: 0.05 },
    swatch: ['#8fd3ff', '#fff3b0'],
  },
  {
    id: '2d-dusk',
    label: 'Dusk',
    line: 'Warm low light, long shadows of color',
    ambientColor: '#ffb48a',
    ambientIntensity: 0.78,
    lit: true,
    look: { grade: 'warm', bloom: 0.4, vignette: 0.25, contrast: 0.05 },
    wash: { fill: { kind: 'gradient', colors: ['#5a4aa8', '#ff9466'] }, mix: 'softLight', opacity: 0.55 },
    swatch: ['#5a4aa8', '#ff9466'],
  },
  {
    id: '2d-night',
    label: 'Night',
    line: 'Blue dark; lights and glows carry the scene',
    ambientColor: '#5566aa',
    ambientIntensity: 0.35,
    lit: true,
    look: { grade: 'cool', bloom: 0.55, vignette: 0.35, saturation: -0.1 },
    wash: { fill: { kind: 'color', color: '#47549a' }, mix: 'multiply', opacity: 0.45 },
    swatch: ['#141c3d', '#4f63b8'],
    shadows: true,
  },
  {
    id: '2d-cave',
    label: 'Cave',
    line: 'Near darkness; only what is lit shows',
    ambientColor: '#2c2838',
    ambientIntensity: 0.16,
    lit: true,
    look: { bloom: 0.6, vignette: 0.45, contrast: 0.08, saturation: -0.05 },
    wash: { fill: { kind: 'vignette', color: '#000000', amount: 0.7, softness: 0.7 }, mix: 'multiply', opacity: 0.9 },
    swatch: ['#09080d', '#3a3348'],
    shadows: true,
  },
  {
    id: '2d-dream',
    label: 'Dream',
    line: 'Soft pastel haze and glow',
    ambientColor: '#fff0ff',
    ambientIntensity: 1,
    lit: false,
    look: { grade: 'storybook', bloom: 0.8, vignette: 0.2, saturation: 0.1, contrast: -0.06 },
    wash: { fill: { kind: 'gradient', colors: ['#ffb3e6', '#a8c8ff'] }, mix: 'screen', opacity: 0.4 },
    swatch: ['#ffb3e6', '#a8c8ff'],
  },
]

export function mood2dById(id: string | undefined): Mood2D | undefined {
  return MOODS_2D.find((m) => m.id === id)
}

/** How much of a lit mood's level even ("sun") lights may carry; the fill light carries the rest. */
const EVEN_LIGHT_SHARE = 0.3

/**
 * The scene with a 2D mood applied (the scene gets layers if it had none).
 * Light falls on the default layer and the layers in front of it that are
 * not fills; far backgrounds keep their painted colors and get the wash.
 *
 * A lit mood's level is the light on open ground: its fill light plus the
 * scene's directional lights, which shine evenly on everything (every new 2D
 * scene has one). So those are turned down to a share of the level and the
 * fill light makes up the rest. Without this a cave is as bright as day and
 * dusk burns pale art out. Point and cone lights are left alone: they are
 * what a mood is lit by.
 */
export function applyMood2d(doc: SceneDoc, id: string): SceneDoc {
  const mood = mood2dById(id)
  if (!mood) return doc
  // Mood values are 2D light units: the scene moves to them first (its lights keep their look).
  const layered = use2dLightUnits(withLayers(doc))
  const mainId = defaultLayerId(layered.layers)
  const mainIndex = layered.layers.findIndex((l) => l.id === mainId)
  let layers: Layer2D[] = layered.layers
    .filter((l) => l.id !== MOOD_WASH_ID)
    .map((l) => {
      const index = layered.layers.indexOf(l)
      const near = !l.fill && (l.id === mainId || (index > mainIndex && l.parallax[0] >= 0.9))
      return near && l.light !== mood.lit ? { ...l, light: mood.lit } : l
    })
  if (mood.wash) {
    layers = [
      ...layers,
      defaultLayer({ id: MOOD_WASH_ID, name: 'Mood', mix: mood.wash.mix, opacity: mood.wash.opacity, parallax: [0, 0], fill: FillSchema.parse(mood.wash.fill) }),
    ]
  }
  let entities = layered.entities
  let fill = mood.ambientIntensity
  if (mood.lit) {
    const even = entities.filter((e) => e.enabled !== false && e.components.light?.kind === 'directional')
    const total = even.reduce((sum, e) => sum + Math.max(0, e.components.light!.intensity), 0)
    const allowed = mood.ambientIntensity * EVEN_LIGHT_SHARE
    if (total > allowed) {
      const k = allowed / total
      const ids = new Set(even.map((e) => e.id))
      const round = (n: number) => Math.round(n * 1000) / 1000
      entities = entities.map((e) => (ids.has(e.id) ? { ...e, components: { ...e.components, light: { ...e.components.light!, intensity: round(e.components.light!.intensity * k) } } } : e))
    }
    fill = Math.round((mood.ambientIntensity - Math.min(total, allowed)) * 1000) / 1000
  }
  // Dark moods turn shadows from lights on (choosing another mood leaves them as they are).
  const light2d = mood.shadows ? { ...(layered.environment.light2d ?? defaultLight2d()), shadows: { ...(layered.environment.light2d?.shadows ?? defaultShadows2d()), on: true } } : layered.environment.light2d
  return {
    ...layered,
    entities,
    layers,
    environment: {
      ...layered.environment,
      ...(light2d ? { light2d } : {}),
      ambientColor: mood.ambientColor,
      ambientIntensity: fill,
      look: LookSchema.parse({ ...mood.look, ao: 0, antialias: false }),
      mood: mood.id,
    },
  }
}

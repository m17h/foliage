/**
 * three.js program keys, read: what makes one shader program differ from another. Used to say why a program
 * was built ("point lights 2 to 3") and to find a program that can draw a thing for the moment its own one
 * is still being made (warmup.ts).
 */
import { EXTRAS_DEFINE } from './extras'

/** The numbers in three's program key after its shader and defines, in order (WebGLPrograms.getProgramCacheKeyParameters); a test keeps them in step. */
export const KEY_PARAMETERS = [
  'precision', 'outputColorSpace', 'envMapMode', 'envMapPMREM', 'envMapMaxLod', 'envMapSize', 'mapUv', 'alphaMapUv', 'lightMapUv', 'aoMapUv', 'bumpMapUv', 'normalMapUv',
  'displacementMapUv', 'emissiveMapUv', 'metalnessMapUv', 'roughnessMapUv', 'anisotropyMapUv', 'clearcoatMapUv', 'clearcoatNormalMapUv', 'clearcoatRoughnessMapUv',
  'diffuseRoughnessMapUv', 'iridescenceMapUv', 'iridescenceThicknessMapUv', 'sheenColorMapUv', 'sheenRoughnessMapUv', 'specularMapUv', 'specularColorMapUv',
  'specularIntensityMapUv', 'transmissionMapUv', 'thicknessMapUv', 'combine', 'fogExp2', 'sizeAttenuation', 'morphTargetsCount', 'numSunLights', 'numDirLights', 'numPointLights',
  'numSpotLights', 'numSpotLightMaps', 'numHemiLights', 'numRectAreaLights', 'numSunLightShadows', 'numDirLightShadows', 'numPointLightShadows', 'numSpotLightShadows',
  'numSpotLightShadowsWithMaps', 'numLightProbes', 'numLightProbeGrids', 'shadowMapType', 'toneMapping', 'numClippingPlanes', 'numClipIntersection', 'depthPacking',
] as const

const WORDS: Partial<Record<(typeof KEY_PARAMETERS)[number], string>> = {
  numSunLights: 'sun lights', numDirLights: 'directional lights', numPointLights: 'point lights', numSpotLights: 'spot lights', numSpotLightMaps: 'spot lights with a picture',
  numHemiLights: 'sky lights', numRectAreaLights: 'area lights', numSunLightShadows: 'suns with shadows', numDirLightShadows: 'directional lights with shadows',
  numPointLightShadows: 'point lights with shadows', numSpotLightShadows: 'spot lights with shadows', toneMapping: 'the look', outputColorSpace: 'where it is drawn',
  mapUv: 'its picture', envMapMode: 'reflections', envMapSize: 'reflections', fogExp2: 'fog', numLightProbes: 'light probes', numLightProbeGrids: 'light probe grids',
}

/** The parameters of a program key by name; null when it has none (a raw shader). */
export function parametersOf(key: string): { head: string; values: string[]; tail: string } | null {
  const parts = key.split(',')
  const from = parts.findIndex((p) => p === 'highp' || p === 'mediump' || p === 'lowp')
  if (from < 0) return null
  const to = from + KEY_PARAMETERS.length
  return { head: parts.slice(0, from).join(), values: parts.slice(from, to), tail: parts.slice(to).join() }
}

/** The engine's extras in a key's defines (extras.ts): a shader without them draws the same thing a little plainer. */
const EXTRAS = new RegExp(`(^|,)${EXTRAS_DEFINE},\\d+(?=,|$)`)

/** What a new program needs that the most alike program made before did not ("point lights 2 to 3"); '' for a kind of shader not seen yet. */
export function programChange(key: string, others: Iterable<string>): string {
  const mine = parametersOf(key)
  if (!mine) return ''
  let best: string[] | null = null
  for (const other of others) {
    const its = other === key ? null : parametersOf(other)
    if (!its || its.head.replace(EXTRAS, '') !== mine.head.replace(EXTRAS, '')) continue
    const changes: string[] = []
    if (its.head !== mine.head) changes.push('wet weather, indoor light or the pixel look')
    for (let i = 0; i < KEY_PARAMETERS.length; i++) {
      const [was, is] = [its.values[i], mine.values[i]]
      if (was === is) continue
      const word = WORDS[KEY_PARAMETERS[i]!] ?? KEY_PARAMETERS[i]!
      changes.push(/^\d+$/.test(was ?? '') && /^\d+$/.test(is ?? '') && word.includes('lights') ? `${word} ${was} to ${is}` : word)
    }
    if (its.tail !== mine.tail) changes.push('its features')
    if (!best || changes.length < best.length) best = changes
    if (best.length === 1) break
  }
  return best ? [...new Set(best)].join(', ') : ''
}

/** Flags of the key (WebGLPrograms.getProgramCacheKeyBooleans) that say how a thing's shape is fed to the shader, or how its colors come out: these must be the same. */
const SHAPE_1 = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 11) | (1 << 18) | (1 << 20) | (1 << 23)
const SHAPE_2 = (1 << 3) | (1 << 4) | (1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 11) | (1 << 12) | (1 << 13) | (1 << 17)
/** A program may do without these, but not have them when the wanted one has not. */
const EXTRA_1 = (1 << 4) | (1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15) | (1 << 16) | (1 << 17) | (1 << 21) | (1 << 25)
const EXTRA_2 = (1 << 0) | (1 << 10) | (1 << 15) | (1 << 16) | (1 << 18) | (1 << 19) | (1 << 20)
const SAME = new Set<string>(['precision', 'outputColorSpace', 'toneMapping', 'morphTargetsCount', 'shadowMapType', 'numClippingPlanes', 'numClipIntersection', 'depthPacking'])

/**
 * How far a program with key `other` is from the wanted one, when it can draw in its place for a moment (the
 * same shape fed the same way, nothing sampled that is not there, no more lights than there are); null when it
 * cannot. `own`: both were made for the same material (its own shader changes may differ).
 */
export function standInDistance(wanted: string, other: string, own: boolean): number | null {
  const want = parametersOf(wanted)
  const has = parametersOf(other)
  if (!want || !has || want.head.replace(EXTRAS, '') !== has.head.replace(EXTRAS, '')) return null
  let distance = want.head === has.head ? 0 : 1
  for (let i = 0; i < KEY_PARAMETERS.length; i++) {
    const w = want.values[i] ?? ''
    const h = has.values[i] ?? ''
    if (w === h) continue
    const name = KEY_PARAMETERS[i]!
    if (SAME.has(name)) return null
    if (name.startsWith('num')) {
      if (!(Number(h) <= Number(w))) return null
    } else if (name.startsWith('envMap')) {
      // Reflections of another size are read wrongly; none at all is only duller.
      if (has.values[KEY_PARAMETERS.indexOf('envMapMode')] !== 'false') return null
    } else if (h !== 'false' && h !== '' && h !== 'undefined') return null
    distance++
  }
  const [w1, w2, ...wRest] = want.tail.split(',')
  const [h1, h2, ...hRest] = has.tail.split(',')
  const a = Number(w1), b = Number(w2), c = Number(h1), d = Number(h2)
  if ((a ^ c) & SHAPE_1 || (b ^ d) & SHAPE_2) return null
  if (c & ~a & EXTRA_1 || d & ~b & EXTRA_2) return null
  if (a !== c) distance++
  if (b !== d) distance++
  if (wRest.join() !== hRest.join()) {
    if (!own) return null
    distance++
  }
  return distance
}

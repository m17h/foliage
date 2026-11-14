/**
 * The procedural sky's atmosphere, computed on the CPU (pure math, unit
 * tested) and shared by the sky shader, the fog and the scene light so they
 * always agree:
 *
 *  - single scattering through a spherical, exponential atmosphere
 *    (Rayleigh air and Mie haze, Nishita style) gives, for 16 view
 *    elevations, the light scattered toward the viewer without its phase
 *    function; the sky shader multiplies by the Rayleigh and Mie phases for
 *    the angle to the sun, so the glow around the sun, blue zenith, pale
 *    horizon and red sunsets (and the earth's shadow at dusk) come out of
 *    the same numbers;
 *  - the sun's own color is its transmittance through the air mass;
 *  - the fog uses the horizon entry (elevation 0) with the same phases, so
 *    distant things fade exactly into the horizon behind them;
 *  - at night a moon opposite the sun takes over, with a dim blue sky,
 *    stars and moonlight.
 *
 * Radiance is linear, scaled so a clear noon zenith is about 0.3 (with
 * exposure 1 and neutral tone mapping the sky reads as a mid blue).
 */
import { normalize, type Vec3 } from './sun'

export const SKY_SAMPLES = 16

const R_EARTH = 6_360_000
const R_TOP = 6_420_000
const H_RAYLEIGH = 8_000
const H_MIE = 1_200
const BETA_R: Vec3 = [5.802e-6, 13.558e-6, 33.1e-6]
/** Ozone absorption at its densest (25 km): it keeps the zenith blue at sunset. */
const BETA_O: Vec3 = [0.65e-6, 1.881e-6, 0.085e-6]
/** Mie phase asymmetry (forward glow around the sun). */
export const MIE_G = 0.78
/** Sun irradiance, tuned for the overall brightness of the sky. */
const SUN_E = 14
const OBSERVER_HEIGHT = 2
const VIEW_STEPS = 24
const LIGHT_STEPS = 8

/** Night sky radiance (linear), overhead and at the horizon. */
const NIGHT_ZENITH: Vec3 = [0.008, 0.014, 0.034]
const NIGHT_HORIZON: Vec3 = [0.022, 0.028, 0.046]
/** Twilight (multiple scattering the single-scattering model misses): blue overhead, afterglow toward the sun. */
const TWILIGHT_ZENITH: Vec3 = [0.012, 0.024, 0.065]
const TWILIGHT_HORIZON: Vec3 = [0.03, 0.03, 0.045]
const TWILIGHT_GLOW: Vec3 = [0.12, 0.045, 0.016]
/** Per-channel tilt of the sky when the sun is low (see computeSkyTable). */
const LOW_SUN_TILT: Vec3 = [1.1, 0.84, 1.5]
/** Strength of the multiple-scattering approximation. */
const MULTI_SCATTER = 0.004
/** Saturation of the Rayleigh (blue sky) light: single scattering alone looks grayer than a real sky. */
const SKY_SATURATION = 1.3
/** Moonlight as a fraction of the sun light's intensity, and its color. */
export const MOON_LIGHT = 0.4
export const MOON_COLOR: Vec3 = [0.62, 0.72, 1]

export interface SkyTable {
  /** SKY_SAMPLES x RGB: Rayleigh light scattered toward the viewer at elevation sin = (i / (N-1))², without phase. */
  rayleigh: Float32Array
  /** Same for Mie (haze). */
  mie: Float32Array
  /** Direction toward the sun. */
  sunDir: Vec3
  /** Color of sunlight at the ground, brightest channel 1. */
  sunColor: Vec3
  /** 0..1: how strong direct sunlight is here (air mass, horizon). 0 below the horizon. */
  sunStrength: number
  /** 0 day .. 1 full night. */
  night: number
  /** Direction toward the moon (roughly opposite the sun). */
  moonDir: Vec3
  /** 0..1: how strongly the moon lights the scene. */
  moonStrength: number
  /** Radiance added to the atmosphere overhead and at the horizon (night sky, twilight). */
  baseZenith: Vec3
  baseHorizon: Vec3
}

export interface AtmosphereOptions {
  /** 0..1, see Sky.haze. */
  haze: number
  /** Brightness multiplier (Sky.brightness). */
  brightness?: number
}

/** Elevation sine of table entry `i`. Entries crowd near the horizon, where the sky changes fastest. */
export function sampleSine(i: number): number {
  const t = i / (SKY_SAMPLES - 1)
  return t * t
}

function mieBeta(haze: number): number {
  return 3e-6 + haze * haze * 6e-5 + haze * 1.2e-5
}

/** Distance along a ray from `o` (|o| = radius) with direction cosine `mu` (to the vertical) to a sphere of radius `r`. */
function rayToSphere(radius: number, mu: number, r: number): number {
  const b = radius * mu
  const c = radius * radius - r * r
  const d = b * b - c
  if (d < 0) return -1
  return -b + Math.sqrt(d)
}

const ozone = (h: number) => Math.max(0, 1 - Math.abs(h - 25_000) / 15_000)

/** Optical depth (Rayleigh, Mie, ozone) from a point at `radius` toward direction cosine `mu`, or null when the ray hits the ground. */
function lightDepth(radius: number, mu: number): [number, number, number] | null {
  // The ground is in the way.
  if (mu < 0) {
    const b = radius * mu
    if (b * b - (radius * radius - R_EARTH * R_EARTH) > 0) return null
  }
  const length = rayToSphere(radius, mu, R_TOP)
  if (length <= 0) return [0, 0, 0]
  const ds = length / LIGHT_STEPS
  let dr = 0
  let dm = 0
  let dO = 0
  for (let i = 0; i < LIGHT_STEPS; i++) {
    const t = (i + 0.5) * ds
    // Height of the sample: |o + t d| with o vertical.
    const h = Math.sqrt(radius * radius + t * t + 2 * radius * t * mu) - R_EARTH
    dr += Math.exp(-h / H_RAYLEIGH) * ds
    dm += Math.exp(-h / H_MIE) * ds
    dO += ozone(h) * ds
  }
  return [dr, dm, dO]
}

function extinction(c: number, bm: number, r: number, m: number, o: number): number {
  return BETA_R[c]! * r + bm * 1.11 * m + BETA_O[c]! * o
}

/** Sunlight transmittance at the observer for a sun at elevation sine `sinSun`. */
export function sunTransmittance(sinSun: number, haze: number): Vec3 {
  const depth = lightDepth(R_EARTH + OBSERVER_HEIGHT, sinSun)
  if (!depth) return [0, 0, 0]
  const bm = mieBeta(haze)
  return [0, 1, 2].map((c) => Math.exp(-extinction(c, bm, depth[0], depth[1], depth[2]))) as Vec3
}

/** Rayleigh phase function. */
export function phaseRayleigh(cos: number): number {
  return (3 / (16 * Math.PI)) * (1 + cos * cos)
}

/** Cornette-Shanks Mie phase function. */
export function phaseMie(cos: number, g = MIE_G): number {
  const g2 = g * g
  return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + cos * cos))) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * cos, 1.5))
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Moon direction for a sun direction: opposite it, a little higher, so moonlight comes from above at night. */
export function moonDirectionFor(sunDir: Vec3): Vec3 {
  return normalize([-sunDir[0] * 0.85, -sunDir[1] + 0.18, -sunDir[2] * 0.85])
}

/** The whole sky for a sun direction (from the ground toward the sun). */
export function computeSkyTable(sunDirection: Vec3, options: AtmosphereOptions): SkyTable {
  const sunDir = normalize(sunDirection)
  const haze = Math.min(1, Math.max(0, options.haze))
  const brightness = options.brightness ?? 1
  const bm = mieBeta(haze)
  const sinSun = sunDir[1]

  // With the sun low, single scattering turns the sky olive; real evening skies go pink and blue (ozone, multiple scattering).
  const lowSun = 1 - smoothstep(0.03, 0.4, sinSun)
  // Twilight peaks with the sun just below the horizon and is gone by astronomical night.
  const twilight = smoothstep(-0.22, -0.02, sinSun) * (1 - smoothstep(0.0, 0.1, sinSun))
  const rayleigh = new Float32Array(SKY_SAMPLES * 3)
  const mie = new Float32Array(SKY_SAMPLES * 3)
  const radius0 = R_EARTH + OBSERVER_HEIGHT

  for (let i = 0; i < SKY_SAMPLES; i++) {
    const sinView = sampleSine(i)
    const cosView = Math.sqrt(1 - sinView * sinView)
    // View along +X (elevated), sun in the Y-Z plane: 90° apart in azimuth.
    const length = rayToSphere(radius0, sinView, R_TOP)
    let odR = 0
    let odM = 0
    let odO = 0
    const sumR: Vec3 = [0, 0, 0]
    const sumM: Vec3 = [0, 0, 0]
    // Multiple scattering (approximation): diffuse skylight the air scatters again, without the sun path's reddening.
    const sumMS: Vec3 = [0, 0, 0]
    let prev = 0
    for (let s = 0; s < VIEW_STEPS; s++) {
      // Steps grow with distance: the dense air near the ground matters most.
      const next = length * ((s + 1) / VIEW_STEPS) ** 2
      const t = (prev + next) / 2
      const ds = next - prev
      prev = next
      const px = cosView * t
      const py = radius0 + sinView * t
      const radius = Math.hypot(px, py)
      const h = radius - R_EARTH
      const dR = Math.exp(-h / H_RAYLEIGH) * ds
      const dM = Math.exp(-h / H_MIE) * ds
      const dO = ozone(h) * ds
      odR += dR * 0.5
      odM += dM * 0.5
      odO += dO * 0.5
      // Sun direction (0, sinSun, cosSun) against the local vertical p / |p| at the sample.
      const light = lightDepth(radius, (py * sinSun) / radius)
      if (light) {
        let sunLum = 0
        for (let c = 0; c < 3; c++) {
          const att = Math.exp(-extinction(c, bm, odR + light[0], odM + light[1], odO + light[2]))
          sumR[c] = sumR[c]! + dR * att
          sumM[c] = sumM[c]! + dM * att
          sunLum += Math.exp(-extinction(c, bm, light[0], light[1], light[2])) * [0.2126, 0.7152, 0.0722][c]!
        }
        for (let c = 0; c < 3; c++) {
          const view = Math.exp(-extinction(c, bm, odR, odM, odO))
          sumMS[c] = sumMS[c]! + dR * view * sunLum * Math.max(0, sinSun + 0.1)
        }
      }
      odR += dR * 0.5
      odM += dM * 0.5
      odO += dO * 0.5
    }
    // The table is multiplied by the Rayleigh phase in the shader; the isotropic part is divided by it at 90°.
    const ray: Vec3 = [0, 1, 2].map((c) => (sumR[c]! + (sumMS[c]! * MULTI_SCATTER) / phaseRayleigh(0)) * BETA_R[c]! * SUN_E) as Vec3
    const y = 0.2126 * ray[0] + 0.7152 * ray[1] + 0.0722 * ray[2]
    // Afterglow toward the sun, low over the horizon.
    const glow = twilight * (1 - sinView) ** 6
    for (let c = 0; c < 3; c++) {
      // Full saturation overhead, natural at the horizon (where it turned cyan).
      const saturation = 1 + (SKY_SATURATION - 1) * Math.sqrt(sinView)
      rayleigh[i * 3 + c] = Math.max(0, y + (ray[c]! - y) * saturation) * LOW_SUN_TILT[c]! ** lowSun * brightness
      mie[i * 3 + c] = (sumM[c]! * bm * SUN_E + TWILIGHT_GLOW[c]! * glow) * brightness
    }
  }

  const trans = sunTransmittance(sinSun, haze)
  const peak = Math.max(trans[0], trans[1], trans[2])
  const noon = sunTransmittance(1, haze)
  const lum = (v: Vec3) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
  // A little less saturated than the raw transmittance (pleasant warm light, not pure orange).
  const sunColor: Vec3 = peak > 0 ? ([0, 1, 2].map((c) => 0.2 + 0.8 * (trans[c]! / peak)) as Vec3) : [1, 0.55, 0.36]
  // Softer than physical (an eye or camera adapts to the evening light): sqrt of the relative brightness.
  const sunStrength = Math.sqrt(Math.min(1, lum(trans) / Math.max(1e-6, lum(noon)))) * smoothstep(-0.035, 0.04, sinSun)
  const night = 1 - smoothstep(-0.2, -0.03, sinSun)
  const moonDir = moonDirectionFor(sunDir)
  const moonStrength = night * smoothstep(0.0, 0.2, moonDir[1])

  return {
    rayleigh,
    mie,
    sunDir,
    sunColor,
    sunStrength,
    night,
    moonDir,
    moonStrength,
    baseZenith: NIGHT_ZENITH.map((v, c) => (v * night + TWILIGHT_ZENITH[c]! * twilight) * brightness) as Vec3,
    baseHorizon: NIGHT_HORIZON.map((v, c) => (v * night + TWILIGHT_HORIZON[c]! * twilight) * brightness) as Vec3,
  }
}

/** Table entry for an elevation sine (linear interpolation, as the shader does). */
export function tableAt(table: Float32Array, sinElevation: number): Vec3 {
  const x = Math.sqrt(Math.min(1, Math.max(0, sinElevation))) * (SKY_SAMPLES - 1)
  const i = Math.min(SKY_SAMPLES - 2, Math.floor(x))
  const f = x - i
  return [0, 1, 2].map((c) => table[i * 3 + c]! * (1 - f) + table[(i + 1) * 3 + c]! * f) as Vec3
}

/** Sky radiance (linear) seen in `direction`, without clouds, stars, moon or the sun's disc. */
export function skyRadiance(sky: SkyTable, direction: Vec3): Vec3 {
  const d = normalize(direction)
  const cos = d[0] * sky.sunDir[0] + d[1] * sky.sunDir[1] + d[2] * sky.sunDir[2]
  const r = tableAt(sky.rayleigh, d[1])
  const m = tableAt(sky.mie, d[1])
  const pr = phaseRayleigh(cos)
  const pm = phaseMie(cos)
  const up = Math.sqrt(Math.max(0, d[1]))
  return [0, 1, 2].map(
    (c) => r[c]! * pr + m[c]! * pm + sky.baseHorizon[c]! + (sky.baseZenith[c]! - sky.baseHorizon[c]!) * up,
  ) as Vec3
}

/**
 * Fog colors that match the horizon of this sky: fog(direction) =
 * `base` + `rayleigh` * phaseRayleigh(cos) + `mie` * phaseMie(cos), cos being
 * the angle between the view direction and the sun (as the shader computes).
 */
export function fogColorsFor(sky: SkyTable): { base: Vec3; rayleigh: Vec3; mie: Vec3 } {
  return { base: [...sky.baseHorizon] as Vec3, rayleigh: tableAt(sky.rayleigh, 0), mie: tableAt(sky.mie, 0) }
}

/** The fog's color looking along the horizon at right angles to the sun (one representative color). */
export function horizonColor(sky: SkyTable): Vec3 {
  const right: Vec3 = normalize([sky.sunDir[2], 0, -sky.sunDir[0]])
  return skyRadiance(sky, Math.abs(sky.sunDir[1]) > 0.999 ? [1, 0, 0] : right)
}

/** Light falling on open ground (relative units): direct sun on flat ground plus the sky's mean glow. */
export function groundKeyLight(sky: SkyTable): number {
  const lum = (v: Vec3) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
  const sun = 0.9 * sky.sunStrength * Math.max(0, sky.sunDir[1]) * lum(sky.sunColor)
  return sun + 0.5 * (lum(skyRadiance(sky, [0, 1, 0])) + lum(horizonColor(sky)))
}

/** Ground key light of a clear afternoon: what adaptation brings lower suns toward. */
const KEY_REFERENCE = 0.75
/** At most this much more light on the land (low sun), and how strongly it compensates (1 = fully). */
const MAX_ADAPTATION = 2.6
const ADAPTATION_POWER = 0.65

/**
 * How much the land's light (sun and sky fill, not the sky itself) is raised
 * for this sky, as an eye adapts: 1 for a sun high in the sky, up to about
 * 2.6 near sunset, when the light on the ground is four times weaker while
 * the sky still glows, then back to 1 through twilight into night (night
 * looks are lit by the moon and their own exposure). Without it a golden
 * hour landscape is darker than a moonlit one.
 */
export function lightAdaptation(sky: SkyTable): number {
  const key = groundKeyLight(sky)
  const day = Math.min(MAX_ADAPTATION, Math.max(1, Math.pow(KEY_REFERENCE / Math.max(1e-4, key), ADAPTATION_POWER)))
  return 1 + (day - 1) * (1 - sky.night)
}

/** Linear RGB -> "#rrggbb" (sRGB). */
export function linearToHex(c: readonly number[]): string {
  const enc = (v: number) => {
    const x = Math.min(1, Math.max(0, v))
    const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055
    return Math.round(s * 255).toString(16).padStart(2, '0')
  }
  return `#${enc(c[0] ?? 0)}${enc(c[1] ?? 0)}${enc(c[2] ?? 0)}`
}

/** "#rrggbb" (sRGB) -> linear RGB. */
export function hexToLinear(hex: string): Vec3 {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = Number.parseInt(h, 16)
  const dec = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return [dec((n >> 16) & 255), dec((n >> 8) & 255), dec(n & 255)]
}

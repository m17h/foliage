/**
 * Pure math of 2D shadows (no three.js, unit tested under Node):
 *   - how strongly a 2D light falls on a point (the same falloff the light
 *     shader draws, shaders.ts LIGHT_FRAGMENT);
 *   - where a sprite's light-following shadows lie (`castShadows`): a contact
 *     shadow from the fill light plus one per strong nearby light, each a
 *     linear map of the art's silhouette about its feet;
 *   - which lights cast shadows from things that block light this frame
 *     (`pickShadowLights`: the budget, with a smooth hand-over at its end).
 */
import { lightFalloff } from './math'

/** A light as shadows see it: where it is (world), how strong (linear RGB, 2D units), its shape. */
export interface ShadowLight {
  kind: 0 | 1 | 2
  x: number
  y: number
  r: number
  g: number
  b: number
  /** Point and spot: reach (world units). */
  range: number
  softness: number
  /** Spot: the direction it points (unit) and its cone (cos of the outer and inner angles). */
  dirX: number
  dirY: number
  cosOuter: number
  cosInner: number
  /** Directional: toward the light (unit). */
  dir3: [number, number, number]
  /** Its shadows can be blocked by walls (it casts shadows). */
  casts: boolean
}

/** Height of a point or spot light above the ground it lights (shaders: uHeight). Keep in step with compositor LIGHT_HEIGHT. */
export function lightHeight(range: number): number {
  return range * 0.35 + 0.25
}

const luminance = (l: { r: number; g: number; b: number }) => 0.2126 * l.r + 0.7152 * l.g + 0.0722 * l.b

/** How much light (luminance, 2D units) a light gives at (px, py). */
export function lightAt(light: ShadowLight, px: number, py: number): number {
  const lum = luminance(light)
  if (!(lum > 0)) return 0
  if (light.kind === 2) return lum
  const dx = px - light.x
  const dy = py - light.y
  const q = Math.hypot(dx, dy) / Math.max(1e-6, light.range)
  if (q >= 1) return 0
  let f = lightFalloff(q, light.softness)
  if (light.kind === 1) {
    const len = Math.hypot(dx, dy) || 1e-6
    const c = (dx / len) * light.dirX + (dy / len) * light.dirY
    f *= smoothstep(light.cosOuter, light.cosInner, c)
  }
  return lum * f
}

function smoothstep(a: number, b: number, x: number): number {
  if (a === b) return x < a ? 0 : 1
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** One shadow quad: where the art's across (x) and up (y) axes go, about its feet (world units per art height), and how dark. */
export interface CastShadow {
  /** Image of the art's x axis (1, 0). */
  ax: number
  ay: number
  /** Image of the art's y axis (0, 1). */
  ux: number
  uy: number
  alpha: number
}

export interface CastInput {
  /** Feet (bottom middle of the art), world. */
  x: number
  y: number
  /** Height of the art, world units. */
  height: number
  ground: 'side' | 'top'
  /** Fill light (luminance, 2D units). */
  ambient: number
  /** The sprite shadow's opacity. */
  opacity: number
  /** Most light shadows (besides the contact shadow). */
  max?: number
  /** Whether a light reaches the feet (walls between them block it); omitted: every light does. */
  reaches?: (light: ShadowLight) => boolean
}

/** Lights weaker than this part of the strongest at the feet cast no shadow of their own. */
const MIN_PART = 0.15
/** The contact shadow keeps this much of its strength even where lights carry the scene. */
const CONTACT_FLOOR = 0.3
/** Longest a shadow gets (times the art's height). */
const MAX_LENGTH = 1.8
/** How flat the contact shadow is (of the art's height). */
const CONTACT_FLAT = 0.22
/** How flat a side-view shadow lies along the ground. */
const SIDE_FLAT = 0.16

/**
 * A sprite's shadows from the light around it: first the contact shadow (a
 * flat silhouette under it, strongest where the fill light carries the
 * scene), then one shadow per light, strongest first, at most `max` (default
 * 3). How dark they are follows how much of the light at the feet comes from
 * lights rather than the fill light: in a dark dungeon the strongest torch's
 * shadow has the sprite shadow's full opacity, in daylight lights barely cast;
 * weaker lights' shadows are paler by their strength against the strongest.
 */
export function castShadows(input: CastInput, lights: readonly ShadowLight[], out: CastShadow[] = []): CastShadow[] {
  out.length = 0
  const { x, y, height, ground, opacity } = input
  const max = input.max ?? 3
  const h = Math.max(1e-3, height)
  const strengths: { light: ShadowLight; s: number }[] = []
  let total = Math.max(0, input.ambient)
  for (const light of lights) {
    if (input.reaches && !input.reaches(light)) continue
    const s = lightAt(light, x, y)
    if (!(s > 0)) continue
    total += s
    strengths.push({ light, s })
  }
  if (!(total > 1e-6) || !(opacity > 0)) return out
  const ambient = Math.max(0, input.ambient)
  // How much lights (not the fill light) carry the light here.
  const lit = (total - ambient) / total
  out.push({ ax: 1, ay: 0, ux: 0, uy: -CONTACT_FLAT, alpha: opacity * (1 - lit * (1 - CONTACT_FLOOR)) })
  strengths.sort((a, b) => b.s - a.s)
  const strongest = strengths[0]?.s ?? 0
  for (const { light, s } of strengths) {
    if (out.length >= max + 1) break
    const part = s / strongest
    if (part < MIN_PART) break
    const shadow = ground === 'side' ? sideShadow(light, x, y, h) : topShadow(light, x, y)
    if (!shadow) continue
    shadow.alpha = opacity * lit * Math.pow(part, 0.75) * shadow.alpha
    out.push(shadow)
  }
  return out
}

/** Seen from above: the silhouette laid along the ground away from the light, longer the farther and lower the light. */
function topShadow(light: ShadowLight, x: number, y: number): CastShadow | null {
  let dx: number
  let dy: number
  let length: number
  if (light.kind === 2) {
    const [lx, ly, lz] = light.dir3
    const flat = Math.hypot(lx, ly)
    if (flat < 1e-3) return { ax: 1, ay: 0, ux: 0, uy: -CONTACT_FLAT, alpha: 1 }
    dx = -lx / flat
    dy = -ly / flat
    length = clamp(flat / Math.max(0.05, lz), 0.15, MAX_LENGTH)
  } else {
    dx = x - light.x
    dy = y - light.y
    const d = Math.hypot(dx, dy)
    const height = lightHeight(light.range)
    if (d < 1e-4) {
      dx = 0
      dy = -1
    } else {
      dx /= d
      dy /= d
    }
    length = clamp(d / height, 0.3, MAX_LENGTH)
  }
  // Across: perpendicular to the way it falls (turning with it, so it never flips while a light passes).
  return { ax: dy, ay: -dx, ux: dx * length, uy: dy * length, alpha: 1 }
}

/** Side view: a flat shadow on the ground under the feet, sliding and stretching away from the light. */
function sideShadow(light: ShadowLight, x: number, y: number, h: number): CastShadow | null {
  let lean: number
  if (light.kind === 2) {
    const [lx, ly] = light.dir3
    if (ly <= 0.02) return null
    lean = clamp(-lx / Math.max(0.2, ly), -3, 3)
  } else {
    const above = light.y - y
    // A light below the ground the thing stands on casts nothing onto that ground.
    if (above < -0.1 * h) return null
    const height = Math.max(above, 0.2 * h)
    lean = clamp((x - light.x) / (height + 0.3 * h), -3, 3)
  }
  return { ax: 1 + 0.3 * Math.abs(lean), ay: 0, ux: lean * 0.5, uy: -SIDE_FLAT, alpha: 1 }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A light competing for the shadow budget: its score (how much it matters in view). */
export interface Candidate {
  score: number
}

/**
 * Which candidates cast shadows this frame: the `budget` highest scores, each
 * with a strength (1, except the last one kept, which fades as the next one
 * catches up, so a light never pops between casting and not).
 */
export function pickShadowLights<T extends Candidate>(candidates: readonly T[], budget: number): { item: T; strength: number }[] {
  if (budget <= 0) return []
  const sorted = candidates.filter((c) => c.score > 0).sort((a, b) => b.score - a.score)
  const kept = sorted.slice(0, budget).map((item) => ({ item, strength: 1 }))
  const next = sorted[budget]
  if (next && kept.length) {
    const last = kept[kept.length - 1]!
    last.strength = clamp(((last.item.score - next.score) / Math.max(1e-6, last.item.score)) * 4, 0, 1)
  }
  return kept
}

/**
 * Claude's numbers about an effect (view_effect) and its `check` findings,
 * each with a concrete fix (a `set` patch where one fits), the effect
 * counterpart of pixel_view's craft check:
 *
 *   - budget:       particles at the peak against the project's particle budget;
 *   - linger:       a one-shot's particles still alive long after its moment;
 *   - invisible-tail: particles that live on after they faded out (cost, nothing seen);
 *   - off-palette:  colors that are not on the effect's palette, or the project's;
 *   - sub-pixel:    pixel-art particles smaller than one art pixel;
 *   - style-look:   a project effect not in the project's look (chunky: stepped motion);
 *   - built-in:     a built-in used where the game's own would stand out.
 *
 * Pure apart from the simulation (no DOM, no WebGL): runs in the editor and in tests.
 */
import { curveTable, LUT_SIZE, rangeOf } from '@shared/effects/curves'
import { gradientToStops, sampleGradient, tidy, type EffectRaw } from '@shared/effects/edit'
import type { EffectDoc, Emitter, Gradient } from '@shared/effects/format'
import { paletteMatcher, paletteOps } from '@shared/effects/picture'
import { CHUNKY_COLORS, CHUNKY_FPS, opsToPatch, type EffectStyle } from '@shared/effects/style'
import { EffectSim, effectBudget } from '@runtime/effects/sim'

// --- measuring ----------------------------------------------------------------------------------

export interface EffectMeasure {
  /** Most particles alive at once, and when (seconds after it starts). */
  peak: number
  peakAt: number
  /** Most alive at once per part. */
  perPart: Record<string, number>
  /** One-shots: when each part's last particle is gone (seconds); loops: not measured. */
  partEnds: Record<string, number>
  /** One-shots: when the last particle is gone; Infinity for loops. */
  lastAlive: number
}

const STEP = 1 / 30
const STILL = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], windX: 0, windZ: 0, ground: () => 0 }

export function maxLife(e: Emitter): number {
  return rangeOf(e.lifetime)[1]
}

/** Plays the effect standing still (seed fixed, every particle counted as on High) and measures it. */
export function measureEffect(doc: EffectDoc, options: { amount?: number } = {}): EffectMeasure {
  const saved = effectBudget.scale
  effectBudget.scale = 1
  try {
    const sim = new EffectSim(doc, { seed: 7, amount: options.amount })
    const perPart: Record<string, number> = {}
    const partEnds: Record<string, number> = {}
    let peak = 0
    let peakAt = 0
    let longest = 0
    for (const e of doc.emitters) longest = Math.max(longest, maxLife(e))
    if (doc.loop && doc.prewarm) sim.warm(Math.min(6, Math.max(doc.duration, longest)), STILL, STEP)
    // Loops: two cycles or two lives, whichever is longer; one-shots: until the last particle is gone.
    const span = doc.loop ? Math.min(12, Math.max(doc.duration * 2, longest * 2.5, 1)) : 30
    let t = 0
    while (t < span) {
      sim.step(STEP, STILL)
      t += STEP
      const alive = sim.alive
      if (alive > peak) {
        peak = alive
        peakAt = t
      }
      for (const e of sim.emitters) {
        if (e.count > (perPart[e.name] ?? 0)) perPart[e.name] = e.count
        if (e.count > 0) partEnds[e.name] = t
      }
      if (!doc.loop && sim.finished) break
    }
    let lastAlive = doc.loop ? Infinity : 0
    if (!doc.loop) for (const end of Object.values(partEnds)) lastAlive = Math.max(lastAlive, end)
    return { peak, peakAt: Math.round(peakAt * 100) / 100, perPart, partEnds, lastAlive }
  } finally {
    effectBudget.scale = saved
  }
}

// --- context ------------------------------------------------------------------------------------

export interface CheckContext {
  /** The palette the effect keeps to: its own `pixel.palette`, else the project's effect style's (null: none). */
  palette: { spec: string | string[]; colors: string[]; from: 'effect' | 'style' } | null
  /** Particles a scene's placed effects may reach together (the project's effect style). */
  budget: number
  /** Art pixels per meter when it is drawn as pixel art (a 2D scene, or asked for); null: smooth. */
  pixelsPerUnit: number | null
  /** The project's effect style (null: the project has none). */
  style: EffectStyle | null
  /** A built-in (not a project file). */
  builtin: boolean
  /** The effect file's JSON as written (fixes are written against it); null for built-ins. */
  raw: EffectRaw | null
}

export interface EffectFinding {
  id: 'budget' | 'linger' | 'invisible-tail' | 'off-palette' | 'sub-pixel' | 'style-look' | 'built-in'
  severity: 'error' | 'warn' | 'info'
  message: string
  /** What to do, in words. */
  fix: string
  /** The fix as a view_effect `set` patch, where one fits. */
  set?: Record<string, unknown>
}

const r2 = (v: number) => Math.round(v * 100) / 100
const s2 = (v: number) => `${r2(v)} s`
const hex6 = (hex: string) => {
  const h = hex.trim().toLowerCase().replace(/^#/, '')
  return `#${h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6)}`
}

function gradientColors(gradient: Gradient | undefined): string[] {
  if (gradient === undefined) return []
  if (typeof gradient === 'string') return [gradient]
  return (gradient as unknown[]).map((g) => (typeof g === 'string' ? g : Array.isArray(g) ? String(g[1]) : '')).filter(Boolean)
}

/** Every color the effect draws with (written or default), lower-case #rrggbb. */
export function effectColors(doc: EffectDoc): string[] {
  const out = new Set<string>()
  const add = (list: string[]) => list.forEach((c) => out.add(hex6(c)))
  add([doc.color])
  if (doc.light) add([doc.light.color])
  if (doc.impact?.flash) add([doc.impact.flash.color])
  for (const e of doc.emitters) {
    // A bend draws no color.
    if (e.distort) continue
    add(gradientColors(e.color))
    if (e.palette) add(e.palette)
    if (e.colorVariation) add([e.colorVariation.color])
    if (e.render.trail?.color) add(gradientColors(e.render.trail.color))
    if (e.beam?.colorOverLength) add(gradientColors(e.beam.colorOverLength))
  }
  return [...out]
}

/** Visible part of a particle's life (0..1): where its opacity and size have not yet gone to nothing. */
export function visibleLife(e: Emitter): number {
  const opacity = curveTable(e.opacity)
  const size = curveTable(e.sizeOverLife)
  let last = -1
  for (let i = 0; i < LUT_SIZE; i++) if (opacity[i]! > 0.03 && size[i]! > 0.02) last = i
  return last < 0 ? 0 : Math.min(1, (last + 1) / (LUT_SIZE - 1))
}

/** Smallest and largest drawn size over the visible life (multiplier of `size`). */
function sizeSpan(e: Emitter): [number, number] {
  const opacity = curveTable(e.opacity)
  const size = curveTable(e.sizeOverLife)
  let lo = Infinity
  let hi = 0
  for (let i = 0; i < LUT_SIZE; i++) {
    if (opacity[i]! <= 0.1) continue
    lo = Math.min(lo, size[i]!)
    hi = Math.max(hi, size[i]!)
  }
  return lo === Infinity ? [0, 0] : [lo, hi]
}

/** A curve resampled over [0, f] of the life as evenly spaced values. */
function squeezeCurve(curve: EffectDoc['emitters'][number]['opacity'], f: number, count = 5): number[] | number {
  if (typeof curve === 'number') return curve
  const table = curveTable(curve)
  return Array.from({ length: count }, (_, i) => {
    const t = (i / (count - 1)) * f
    const x = t * (LUT_SIZE - 1)
    const a = Math.floor(x)
    const b = Math.min(LUT_SIZE - 1, a + 1)
    return tidy(table[a]! + (table[b]! - table[a]!) * (x - a), 2)
  })
}

function squeezeGradient(gradient: Gradient, f: number): Gradient {
  if (typeof gradient === 'string') return gradient
  const stops = gradientToStops(gradient)
  const n = Math.min(4, Math.max(2, stops.length))
  return Array.from({ length: n }, (_, i) => sampleGradient(stops, (i / (n - 1)) * f))
}

const scaled = (range: [number, number], k: number): number | [number, number] => {
  const a = tidy(range[0] * k, 3)
  const b = tidy(range[1] * k, 3)
  return a === b ? a : [a, b]
}

// --- findings -----------------------------------------------------------------------------------

/** The findings for an effect, worst first. */
export function effectFindings(doc: EffectDoc, m: EffectMeasure, ctx: CheckContext): EffectFinding[] {
  const out: EffectFinding[] = []

  // Budget: one effect should leave room for the rest of the scene.
  const share = m.peak / Math.max(1, ctx.budget)
  if (share > 0.5) {
    const k = Math.max(0.05, (0.4 * ctx.budget) / Math.max(1, m.peak))
    const heavy = Object.entries(m.perPart).filter(([, n]) => n >= m.peak * 0.2).map(([name]) => name)
    const emitters = doc.emitters
      .filter((e) => heavy.includes(e.name))
      .map((e) => ({ name: e.name, ...(e.rate > 0 ? { rate: tidy(e.rate * k, 1) } : {}), ...(e.bursts.length ? { bursts: e.bursts.map((b) => ({ ...b, count: Math.max(1, Math.round(b.count * k)) })) } : {}) }))
    out.push({
      id: 'budget',
      severity: share > 1 ? 'error' : 'warn',
      message: `It peaks at ${m.peak} particles (${s2(m.peakAt)}), ${Math.round(share * 100)}% of the project's particle budget of ${ctx.budget} for a whole scene, so a few of these use it all up.`,
      fix: `Fewer, bigger particles: lower ${heavy.join(', ')} to about ${Math.round(k * 100)}% (rate and bursts) and raise size to keep the look, or raise the budget in the effect style if the game can afford it.`,
      ...(emitters.length && ctx.raw ? { set: { emitters } } : {}),
    })
  }

  // Lingering: a one-shot's moment is over, its particles are not.
  if (!doc.loop) {
    const end = doc.duration
    const allowed = end + Math.max(1, end)
    const late = doc.emitters.filter((e) => (m.partEnds[e.name] ?? 0) > allowed)
    if (late.length) {
      const emitters = late.map((e) => {
        const over = (m.partEnds[e.name] ?? 0) - allowed
        const life = rangeOf(e.lifetime)
        // A little under the limit, so the fix clears it with room to spare.
        const k = Math.max(0.1, (life[1] - over - 0.1) / life[1])
        return { name: e.name, lifetime: scaled(life, k) }
      })
      out.push({
        id: 'linger',
        severity: 'warn',
        message: `Particles linger: ${late.map((e) => `${e.name} until ${s2(m.partEnds[e.name] ?? 0)}`).join(', ')}, long after the effect's ${s2(end)}. In a hit or a pickup they hang around after the moment is over.`,
        fix: `Shorten their lifetime (below), or make duration longer if the slow tail is meant (smoke after an explosion).`,
        ...(ctx.raw ? { set: { emitters } } : {}),
      })
    }
  }

  // Invisible tails: alive (counted, simulated) after they faded to nothing. (A trail's fade runs along it, not over a life.)
  for (const e of doc.emitters) {
    if (e.ribbon) continue
    const f = visibleLife(e)
    if (f <= 0 || f >= 0.72) continue
    const life = rangeOf(e.lifetime)
    const patch: Record<string, unknown> = { name: e.name, lifetime: scaled(life, f), opacity: squeezeCurve(e.opacity, f) }
    if (typeof e.sizeOverLife !== 'number') patch.sizeOverLife = squeezeCurve(e.sizeOverLife, f)
    if (typeof e.color !== 'string') patch.color = squeezeGradient(e.color, f)
    out.push({
      id: 'invisible-tail',
      severity: 'info',
      message: `${e.name}: its particles are invisible for the last ${Math.round((1 - f) * 100)}% of their life (opacity or size reaches 0 early): they cost and count without being seen.`,
      fix: `End the life where they fade: lifetime ${JSON.stringify(scaled(life, f))} with opacity, size and color over life squeezed to fit (below), so it looks the same.`,
      ...(ctx.raw ? { set: { emitters: [patch] } } : {}),
    })
  }

  // Palette: every color on the palette the effect (or the project) uses.
  if (ctx.palette) {
    const on = new Set(ctx.palette.colors.map(hex6))
    const colors = effectColors(doc)
    const off = colors.filter((c) => !on.has(c))
    if (off.length) {
      const { nearest } = paletteMatcher(ctx.palette.colors)
      const name = typeof ctx.palette.spec === 'string' ? ctx.palette.spec : `${ctx.palette.spec.length} colors`
      const ops = ctx.raw ? paletteOps(ctx.raw, ctx.palette.spec, ctx.palette.colors) : []
      out.push({
        id: 'off-palette',
        severity: ctx.palette.from === 'effect' && ctx.pixelsPerUnit ? 'info' : 'warn',
        message: `${off.length} of ${colors.length} colors are off the ${ctx.palette.from === 'style' ? "project's effect style palette" : 'palette'} (${name}): ${off.slice(0, 6).map((c) => `${c} → ${nearest(c)}`).join(', ')}${off.length > 6 ? '…' : ''}.${ctx.palette.from === 'effect' && ctx.pixelsPerUnit ? ' Pixel art snaps them, but they are written off it (3D and recoloring use them as written).' : ''}`,
        fix: `Move every color to its nearest palette color${ctx.palette.from === 'style' ? ' and set pixel.palette' : ''} (below; the Particles section's Palette row does the same by hand).`,
        ...(ops.length ? { set: opsToPatch(ops) } : {}),
      })
    }
  }

  // Pixel art: particles smaller than one art pixel.
  if (ctx.pixelsPerUnit) {
    const ppu = ctx.pixelsPerUnit
    const tiny: { e: Emitter; lo: number; hi: number }[] = []
    for (const e of doc.emitters) {
      // Pictures, bends and pieces of the object's picture are as big as they are drawn.
      if (e.render.picture || e.distort || e.shape.type === 'picture') continue
      const [smin, smax] = rangeOf(e.size)
      const [lo, hi] = sizeSpan(e)
      const k = doc.pixel.size * ppu
      if (smin * lo * k < 1) tiny.push({ e, lo: smin * lo * k, hi: smax * hi * k })
    }
    for (const { e, lo, hi } of tiny) {
      const always = hi < 1
      const want = 2 / (ppu * doc.pixel.size)
      const [smin, smax] = rangeOf(e.size)
      const size = smin >= want ? smax : ([tidy(want, 3), tidy(Math.max(want, smax), 3)] as [number, number])
      out.push({
        id: 'sub-pixel',
        severity: 'info',
        message: `${e.name}: ${always ? `always under one art pixel (${r2(lo)}–${r2(hi)} px)` : `at its smallest ${r2(lo)} art px`} at ${ppu} px per meter: ${always ? 'every particle is drawn as a 1-pixel dot, so its shape, size and growth do not show' : 'below 1 px it stays a 1-pixel dot instead of shrinking away'}. Fine for sparks and specks.`,
        fix: `For anything with a shape (puffs, flames, debris), pixel art reads best with few, bigger particles: size at least ${tidy(want, 3)} m (2 art pixels)${always ? '' : ', or let them end by fading or breaking up'}.`,
        ...(ctx.raw ? { set: { emitters: [{ name: e.name, size }] } } : {}),
      })
    }
  }

  // The project's look (chunky: stepped motion, few shades), for its own effects.
  if (ctx.style && !ctx.builtin && ctx.style.look === 'chunky' && ctx.pixelsPerUnit && doc.pixel.fps === undefined) {
    out.push({
      id: 'style-look',
      severity: 'info',
      message: `The project's effect style is chunky (stepped ${CHUNKY_FPS} fps, ${CHUNKY_COLORS} shades), and this effect moves smoothly.`,
      fix: 'Step it like the others (below).',
      set: { pixel: { fps: CHUNKY_FPS, ...(doc.pixel.colors === 4 ? { colors: CHUNKY_COLORS } : {}) } },
    })
  }

  if (ctx.builtin) {
    out.push({
      id: 'built-in',
      severity: 'info',
      message: 'A built-in effect: fine for background things (torches, dust, fireflies).',
      fix: "For one of the game's signature moments (attacks, pickups, level-ups, hurt, bosses), make the project's own: view_effect with entity and set makes a copy in the project's effect style, or write effects/<name>.effect.json from it.",
    })
  }

  const order = { error: 0, warn: 1, info: 2 }
  return out.sort((a, b) => order[a.severity] - order[b.severity])
}

// --- words --------------------------------------------------------------------------------------

/** The numbers view_effect reports, one line. */
export function numbersLine(doc: EffectDoc, m: EffectMeasure, ctx: CheckContext, findings: readonly EffectFinding[]): string {
  const parts = [`peak ${m.peak} particles at ${s2(m.peakAt)} (${Math.round((m.peak / Math.max(1, ctx.budget)) * 100)}% of the scene budget ${ctx.budget})`]
  if (!doc.loop) parts.push(`last particle gone at ${s2(m.lastAlive)} (the effect is ${s2(doc.duration)})`)
  if (ctx.palette) {
    const on = new Set(ctx.palette.colors.map(hex6))
    const colors = effectColors(doc)
    const off = colors.filter((c) => !on.has(c)).length
    parts.push(off ? `${off} of ${colors.length} colors off the ${ctx.palette.from === 'style' ? 'effect style' : ''} palette`.replace('  ', ' ') : 'every color on the palette')
  }
  if (ctx.pixelsPerUnit) {
    let smallest = Infinity
    let which = ''
    for (const e of doc.emitters) {
      if (e.render.picture || e.distort || e.shape.type === 'picture') continue
      const px = rangeOf(e.size)[0] * sizeSpan(e)[0] * doc.pixel.size * ctx.pixelsPerUnit
      if (px < smallest) {
        smallest = px
        which = e.name
      }
    }
    if (smallest < Infinity) parts.push(`smallest particle ${r2(smallest)} art px (${which})`)
  }
  const problems = findings.filter((f) => f.severity !== 'info').length
  const notes = findings.filter((f) => f.severity === 'info' && f.id !== 'built-in').length
  const more = problems ? ` ${problems} problem${problems > 1 ? 's' : ''}${notes ? ` and ${notes} note${notes > 1 ? 's' : ''}` : ''}: check: true lists them with fixes.` : notes ? ` ${notes} note${notes > 1 ? 's' : ''}: check: true.` : ''
  return `Numbers: ${parts.join('; ')}.${more}`
}

/** The `check` answer: findings with their fixes, like pixel_view's craft check. */
export function formatFindings(findings: readonly EffectFinding[]): string {
  const real = findings.filter((f) => f.id !== 'built-in')
  const head = real.length === 0 ? 'Effect checks: all clear.' : `Effect checks: ${real.length} finding${real.length > 1 ? 's' : ''}${findings.some((f) => f.severity === 'error') ? ', blocking errors' : ''}.`
  const lines = findings.map((f) => `- [${f.id} ${f.severity}] ${f.message} Fix: ${f.fix}${f.set ? ` set: ${JSON.stringify(f.set)}` : ''}`)
  return [head, ...lines].join('\n')
}

/**
 * Sliders: the project's own controls (the Tuning panel), made by the user or
 * by the AI on request ("give me a slider for grass density"). A slider is a
 * remote control: a label, a range and the things it drives; besides number
 * sliders there are switches, colors, choices, text and buttons (a button drives
 * nothing: game code runs when it is pressed). Moving it changes those
 * real settings (the scene's look, object properties, a terrain, a material
 * file), so the files always hold what the game shows; game code can read
 * every slider's value too (`game.sliders.get('grass')`), which makes a
 * slider for literally anything possible.
 *
 * All of a project's sliders live in one plain file, `sliders.json` at the
 * project root:
 *
 *   {
 *     "format": "foliage.sliders", "version": 1,
 *     "sliders": [
 *       { "id": "grass", "label": "Grass density", "group": "World",
 *         "min": 0, "max": 2, "step": 0.05, "unit": "×", "default": 1, "value": 1.4,
 *         "targets": [
 *           { "on": "terrain", "field": "scatter.grass.density", "map": "multiply",
 *             "base": { "terrains/meadow.terrain.json": 1 } }
 *         ] }
 *     ]
 *   }
 *
 * `base` holds the value(s) each target had before the slider took over
 * (filled in by the engine): multiply / add / color mappings work from it,
 * and "Put back how it was" restores it. See address.ts for `on` and
 * `field`, mapping.ts for `map`.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { stringifyPretty } from '../scene'
import { slidersWithoutRemovedTargets } from '../removed-features'

export const SLIDERS_FILE = 'sliders.json'
export const SLIDERS_FORMAT = 'foliage.sliders'
export const SLIDERS_VERSION = 1
export const MAX_SLIDERS = 300
export const MAX_TARGETS = 200

export const SLIDER_KINDS = ['number', 'switch', 'color', 'choice', 'text', 'button'] as const
/** Longest value a text control holds (a title, a message). */
export const MAX_TEXT_VALUE = 200
export type SliderKind = (typeof SLIDER_KINDS)[number]

/**
 * How a target follows the slider. The slider's value (or, with `to`, the
 * value between `to[0]` and `to[1]` at the slider's position) is the operand:
 *   set         the target becomes the operand
 *   blend       the target goes from to[0] (slider at min) to to[1] (at max); numbers or colors
 *   multiply    base × operand (numbers; colors are tinted by a color operand)
 *   add         base + operand
 *   hue         colors: the base color takes this hue (degrees 0-360); gray bases get `amount` saturation
 *   hueShift    colors: the base color's hue turns by the operand (degrees)
 *   saturation  colors: base saturation × operand
 *   brightness  colors: base brightness × operand
 */
export const SLIDER_MAPS = ['set', 'blend', 'multiply', 'add', 'hue', 'hueShift', 'saturation', 'brightness'] as const
export type SliderMap = (typeof SLIDER_MAPS)[number]

/** Shape of the slider's travel before `to` and the mapping apply (numbers only). */
export const SLIDER_CURVES = ['linear', 'smooth', 'easeIn', 'easeOut'] as const
export type SliderCurve = (typeof SLIDER_CURVES)[number]

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')
export const SLIDER_ID_PATTERN = /^[a-z][a-zA-Z0-9-]{0,39}$/
const SliderId = z.string().regex(SLIDER_ID_PATTERN, 'Slider ids start with a lowercase letter: letters, digits and dashes, like "grass" or "light-hue"')

/** A plain JSON value a target can take (numbers, booleans, strings, colors, vectors). */
export const TargetValueSchema = z.union([z.number(), z.boolean(), z.string(), z.array(z.number()).max(4), z.null()])
export type TargetValue = z.infer<typeof TargetValueSchema>

export const SliderTargetSchema = z.object({
  /**
   * What it drives (see address.ts): "environment", "object:<id>",
   * "tag:<tag>", "behavior:<Name>", "all:<component>" (every light,
   * sprite...), "terrain" or "terrain:<file>", "material:<file>".
   */
  on: z.string().min(1).max(500),
  /** The setting on it, as a dotted path: "fog.amount", "light.intensity", "behaviors.Jumper.height", "scatter.grass.density". */
  field: z.string().min(1).max(200),
  map: z.enum(SLIDER_MAPS).default('set'),
  /** The operand at the slider's min and max (numbers or colors); for choice sliders, an object: option -> value. */
  to: z.union([z.tuple([TargetValueSchema, TargetValueSchema]), z.record(z.string(), TargetValueSchema)]).optional(),
  curve: z.enum(SLIDER_CURVES).optional(),
  /** `hue`: saturation given to gray colors (0-1, default 0.5). */
  amount: z.number().min(0).max(1).optional(),
  /**
   * Scene the objects or environment are in: a scene path, or "*" for every
   * scene (the target applies in whichever scene runs: "the player's run
   * speed" in level 2 too). Filled in by the engine; omitted: the open scene.
   */
  scene: z.string().min(1).max(500).optional(),
  /**
   * The value before the slider took over, filled in by the engine: one
   * value, or one per object / file (id -> value). Omit it when writing a
   * slider by hand.
   */
  base: z.union([TargetValueSchema, z.record(z.string(), TargetValueSchema)]).optional(),
  /**
   * Filled in by the engine when a hand edit re-anchored the target (its base
   * moved): the values from before the slider ever took over, which "Put back
   * how it was" restores. Omitted: `base` is that.
   */
  origin: z.union([TargetValueSchema, z.record(z.string(), TargetValueSchema)]).optional(),
  /**
   * Filled in by the engine when hand edits made the things a "set" or "blend" target drives
   * differ (one enemy's speed typed by hand): the target became "add" (each moves from its own
   * value) and the panel shows the slider as mixed. When they are all the same again it goes
   * back to this mapping.
   */
  from: z.enum(['set', 'blend']).optional(),
})
export type SliderTarget = z.infer<typeof SliderTargetSchema>

export const SliderValueSchema = z.union([z.number(), z.boolean(), z.string()])
export type SliderValue = z.infer<typeof SliderValueSchema>

export const SliderSchema = z.object({
  id: SliderId,
  label: z.string().min(1).max(60),
  /** Sliders with the same group are shown together under that heading. */
  group: z.string().max(40).optional(),
  /** One plain sentence: what it changes (shown as its tooltip). */
  description: z.string().max(300).optional(),
  kind: z.enum(SLIDER_KINDS).default('number'),
  /** number: range, step and unit shown after the value. */
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  unit: z.string().max(12).optional(),
  /** choice: the options. */
  options: z.array(z.string().min(1).max(40)).min(2).max(60).optional(),
  /** Where "Reset" goes. Omitted: the value when the slider was made. */
  default: SliderValueSchema.optional(),
  /** The value (buttons have none: it is always false). */
  value: SliderValueSchema,
  /**
   * number: a switch on the slider's row ("Bloom: on/off + strength"). Off:
   * the targets get `offValue` (default the slider's min) and game code
   * reads that; on: the slider's value.
   */
  toggle: z.object({ on: z.boolean(), offValue: z.number().optional() }).optional(),
  /** Shown while playing: when some controls have it, only those show in Play (everything shows while paused). */
  inPlay: z.boolean().optional(),
  targets: z.array(SliderTargetSchema).max(MAX_TARGETS).default([]),
})
export type Slider = z.infer<typeof SliderSchema>

export const SlidersDocSchema = z.object({
  format: formatField(SLIDERS_FORMAT),
  version: z.literal(SLIDERS_VERSION).default(SLIDERS_VERSION),
  sliders: z.array(SliderSchema).max(MAX_SLIDERS).default([]),
})
export type SlidersDoc = z.infer<typeof SlidersDocSchema>

export const EMPTY_SLIDERS: SlidersDoc = { format: SLIDERS_FORMAT, version: SLIDERS_VERSION, sliders: [] }

export type SlidersParseResult = { ok: true; doc: SlidersDoc } | { ok: false; error: string }

/** Range of a number slider (defaults 0..1). */
export function sliderRange(slider: Pick<Slider, 'min' | 'max'>): [number, number] {
  const min = slider.min ?? 0
  const max = slider.max ?? 1
  return max > min ? [min, max] : [min, min + 1]
}

/** Puts a value inside the slider's range and on its step (or option list); null when it cannot be one. */
export function coerceSliderValue(slider: Pick<Slider, 'kind' | 'min' | 'max' | 'step' | 'options'>, value: unknown): SliderValue | null {
  switch (slider.kind) {
    case 'number': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
      if (!Number.isFinite(n)) return null
      const [min, max] = sliderRange(slider)
      let v = Math.min(max, Math.max(min, n))
      if (slider.step) {
        v = min + Math.round((v - min) / slider.step) * slider.step
        v = Math.min(max, Math.max(min, v))
        // Keep the step's decimals (0.1 + 0.2 stays 0.3).
        const decimals = Math.min(10, (String(slider.step).split('.')[1] ?? '').length)
        v = Number(v.toFixed(decimals))
      }
      return v
    }
    case 'switch':
      return typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : null
    case 'color':
      return typeof value === 'string' && HexColor.safeParse(value).success ? normalizeHex(value) : null
    case 'choice':
      return typeof value === 'string' && (slider.options ?? []).includes(value) ? value : null
    case 'text':
      return typeof value === 'string' ? value.slice(0, MAX_TEXT_VALUE) : typeof value === 'number' && Number.isFinite(value) ? String(value) : null
    case 'button':
      return false
  }
}

/** The value a slider's targets (and game code) get: a number slider switched off gives its off value. */
export function drivenValue(slider: Pick<Slider, 'kind' | 'min' | 'max' | 'toggle' | 'value'>): SliderValue {
  if (slider.kind === 'number' && slider.toggle && !slider.toggle.on) return slider.toggle.offValue ?? sliderRange(slider)[0]
  return slider.value
}

/** Every scene ("*"): the target applies in whichever scene runs. */
export const EVERY_SCENE = '*'

export function normalizeHex(hex: string): string {
  const h = hex.toLowerCase()
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h
}

function check(doc: SlidersDoc): string | null {
  const ids = new Set<string>()
  for (const s of doc.sliders) {
    if (ids.has(s.id)) return `Two sliders have the id "${s.id}"; ids must be different.`
    ids.add(s.id)
    if (s.kind === 'number' && s.min !== undefined && s.max !== undefined && !(s.max > s.min)) return `Slider "${s.id}": max must be greater than min.`
    if (s.kind === 'choice' && !s.options) return `Slider "${s.id}" is a choice: give it "options" (at least two).`
    if (s.kind === 'choice' && new Set(s.options).size !== s.options!.length) return `Slider "${s.id}": options must be different.`
    if (coerceSliderValue(s, s.value) === null) return `Slider "${s.id}": value ${JSON.stringify(s.value)} does not fit a ${s.kind} slider${s.kind === 'choice' ? ` (options: ${s.options!.join(', ')})` : ''}.`
    if (s.default !== undefined && coerceSliderValue(s, s.default) === null) return `Slider "${s.id}": default ${JSON.stringify(s.default)} does not fit a ${s.kind} slider.`
    if (s.kind === 'button' && s.targets.length) return `Slider "${s.id}" is a button: buttons drive nothing themselves; game code runs when it is pressed (game.sliders.onPress("${s.id}", () => ...)). Remove its targets.`
    if (s.toggle && s.kind !== 'number') return `Slider "${s.id}": "toggle" (a switch on the row) is for number sliders.`
    for (const [i, t] of s.targets.entries()) {
      if (t.map === 'blend' && !t.to) return `Slider "${s.id}", target ${i + 1}: "blend" needs "to": [value at min, value at max].`
    }
  }
  return null
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('\n')
}

/** Buttons have no value in the file: false stands in for it. */
function withButtonValues(value: unknown): unknown {
  const doc = value as { sliders?: unknown } | null
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.sliders)) return value
  if (!doc.sliders.some((s) => s && typeof s === 'object' && (s as { kind?: unknown }).kind === 'button' && (s as { value?: unknown }).value === undefined)) return value
  return { ...doc, sliders: doc.sliders.map((s) => (s && typeof s === 'object' && (s as { kind?: unknown }).kind === 'button' && (s as { value?: unknown }).value === undefined ? { ...s, value: false } : s)) }
}

export function validateSliders(value: unknown): SlidersParseResult {
  // Targets of features Foliage no longer has (removed-features.ts).
  const parsed = SlidersDocSchema.safeParse(withButtonValues(slidersWithoutRemovedTargets(value)))
  if (!parsed.success) return { ok: false, error: formatZodError(parsed.error) }
  const problem = check(parsed.data)
  if (problem) return { ok: false, error: problem }
  return { ok: true, doc: JSON.parse(JSON.stringify(parsed.data)) as SlidersDoc }
}

/** Parses `sliders.json` text. Never throws. */
export function parseSliders(text: string): SlidersParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return validateSliders(raw)
}

export function serializeSliders(doc: SlidersDoc): string {
  const checked = validateSliders(doc)
  if (!checked.ok) throw new Error(`Cannot save sliders: ${checked.error}`)
  // A button's value means nothing: it is not written.
  const sliders = checked.doc.sliders.map((s) => {
    if (s.kind !== 'button') return s
    const { value: _value, default: _default, ...rest } = s
    void _value
    void _default
    return rest
  })
  return stringifyPretty({ ...checked.doc, sliders })
}

/** The value "Reset" goes to. */
export function sliderDefault(slider: Slider): SliderValue {
  return slider.default ?? slider.value
}

/** A new id from a label that is not taken yet: "Grass density" -> "grass-density". */
export function sliderIdFor(label: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  let base = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  if (!/^[a-z]/.test(base)) base = `slider${base ? '-' + base : ''}`.slice(0, 32)
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}

/** Groups in display order (first appearance), with their sliders; ungrouped first. */
export function groupSliders<S extends Pick<Slider, 'group'>>(sliders: readonly S[]): { group: string | null; sliders: S[] }[] {
  const out: { group: string | null; sliders: S[] }[] = []
  for (const s of sliders) {
    const key = s.group?.trim() || null
    let entry = out.find((g) => g.group === key)
    if (!entry) {
      entry = { group: key, sliders: [] }
      if (key === null) out.unshift(entry)
      else out.push(entry)
    }
    entry.sliders.push(s)
  }
  return out
}

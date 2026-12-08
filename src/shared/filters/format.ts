/**
 * Screen filters: the project's own post-processing, drawn over the whole
 * picture after the built-in look (exposure, bloom, grade, vignette, the 2D
 * screen effects), in 3D and 2D scenes, identically in the editor viewport
 * and in Play. One file per filter, `filters/<id>.filter.json`:
 *
 *   {
 *     "format": "foliage.filter", "version": 1,
 *     "label": "Pixelate", "enabled": true, "order": 0,
 *     "uniforms": { "size": { "type": "number", "value": 4, "min": 1, "max": 32, "step": 1 } },
 *     "fragment": "vec4 effect(vec2 uv) {\n  vec2 cell = vec2(size) / resolution;\n  return texture(tDiffuse, (floor(uv / cell) + 0.5) * cell);\n}"
 *   }
 *
 * The contract (kept small on purpose): `fragment` is GLSL ES 3.00 that
 * defines `vec4 effect(vec2 uv)`, the new color of the pixel at `uv` (0..1,
 * origin bottom left). It may read:
 *   tDiffuse    sampler2D  the picture so far, display colors (sRGB, 0..1)
 *   resolution  vec2       its size in pixels
 *   time        float      seconds since the game started (0 in the editor's still view)
 * and every declared uniform by name (`number` -> float, `color` -> vec3 in
 * display colors 0..1, `switch` -> bool). `texture2D` works as `texture`.
 * The color it returns is clamped to 0..1 and drawn opaque.
 *
 * Filters draw in `order` (then id). A filter that does not compile is
 * skipped (the picture shows without it, never black) and the error, with
 * the fragment's line numbers, goes to the Console and to Claude. Game code
 * can add its own: `game.look.addFilter(id, { fragment, uniforms })`.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { stringifyPretty } from '../scene'

export const FILTERS_DIR = 'filters'
export const FILTER_SUFFIX = '.filter.json'
export const FILTER_FORMAT = 'foliage.filter'
export const FILTER_VERSION = 1
export const MAX_FILTER_UNIFORMS = 16
export const MAX_FRAGMENT_LENGTH = 20_000

export const FILTER_ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/
export const FILTER_UNIFORM_TYPES = ['number', 'color', 'switch'] as const
export type FilterUniformType = (typeof FILTER_UNIFORM_TYPES)[number]

/** Names the engine declares itself (or GLSL keeps): not allowed for a filter's own uniforms. */
const RESERVED_NAMES = new Set([
  'tDiffuse', 'resolution', 'time', 'uv', 'vUv', 'effect', 'main', 'foliageColor', 'texture', 'texture2D',
  // GLSL ES 3.00 keywords and reserved words a uniform could plausibly be named.
  'attribute', 'const', 'uniform', 'varying', 'layout', 'centroid', 'flat', 'smooth', 'break', 'continue', 'do', 'for', 'while', 'switch', 'case', 'default',
  'if', 'else', 'in', 'out', 'inout', 'float', 'int', 'void', 'bool', 'true', 'false', 'invariant', 'discard', 'return', 'mat2', 'mat3', 'mat4',
  'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4', 'bvec2', 'bvec3', 'bvec4', 'uint', 'uvec2', 'uvec3', 'uvec4', 'lowp', 'mediump', 'highp',
  'precision', 'sampler2D', 'sampler3D', 'samplerCube', 'struct', 'filter', 'input', 'output', 'sample', 'common', 'active', 'class', 'union',
  'enum', 'typedef', 'template', 'this', 'goto', 'inline', 'public', 'static', 'extern', 'interface', 'long', 'short', 'double', 'half', 'fixed',
  'unsigned', 'superp', 'namespace', 'using', 'sizeof', 'cast', 'volatile', 'packed', 'resource', 'patch', 'subroutine', 'noperspective',
  // Built-in functions: a uniform with their name would hide them.
  'dot', 'mix', 'length', 'distance', 'normalize', 'cross', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'pow', 'exp', 'exp2', 'log', 'log2',
  'sqrt', 'abs', 'sign', 'floor', 'ceil', 'round', 'fract', 'mod', 'min', 'max', 'clamp', 'step', 'smoothstep', 'radians', 'degrees', 'reflect',
])
const UNIFORM_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const FilterUniformSchema = z.object({
  /** number -> float, color -> vec3 (display colors 0..1), switch -> bool. */
  type: z.enum(FILTER_UNIFORM_TYPES).default('number'),
  value: z.union([z.number(), z.boolean(), HexColor]),
  /** number: the range the editor offers (and a slider made for it starts with). */
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  /** Plain name shown in the editor ("Strength"). */
  label: z.string().min(1).max(40).optional(),
})
export type FilterUniform = z.infer<typeof FilterUniformSchema>

export const FilterDocSchema = z.object({
  format: formatField(FILTER_FORMAT),
  version: z.literal(FILTER_VERSION).default(FILTER_VERSION),
  /** Plain name ("CRT screen"); omitted: the id. */
  label: z.string().min(1).max(60).optional(),
  /** One sentence: what it does. */
  description: z.string().max(300).optional(),
  enabled: z.boolean().default(true),
  /** Filters draw from the lowest order up (ties: by id). */
  order: z.number().default(0),
  /** GLSL defining `vec4 effect(vec2 uv)` (see the file comment). */
  fragment: z.string().min(1).max(MAX_FRAGMENT_LENGTH),
  uniforms: z.record(z.string(), FilterUniformSchema).default({}),
})
export type FilterDoc = z.infer<typeof FilterDocSchema>

export type FilterParseResult = { ok: true; doc: FilterDoc } | { ok: false; error: string }

/** `filters/crt.filter.json` -> "crt"; null for other paths. */
export function filterIdOfPath(path: string): string | null {
  const p = path.replaceAll('\\', '/').replace(/^\.\//, '')
  const m = /^filters\/([^/]+)\.filter\.json$/i.exec(p)
  if (!m) return null
  const id = m[1]!.toLowerCase()
  return FILTER_ID_PATTERN.test(id) ? id : null
}

export function filterPath(id: string): string {
  return `${FILTERS_DIR}/${id}${FILTER_SUFFIX}`
}

export function isFilterPath(path: string): boolean {
  return /(^|[\\/])filters[\\/][^\\/]+\.filter\.json$/i.test(path)
}

/** What is wrong with a uniform declaration, or null. */
function uniformProblem(name: string, u: FilterUniform): string | null {
  if (!UNIFORM_NAME.test(name)) return `Uniform "${name}": names start with a letter and use letters, digits and _ (at most 32).`
  if (RESERVED_NAMES.has(name) || name.startsWith('gl_')) return `Uniform "${name}": that name is taken by the engine or GLSL; pick another (e.g. "${name}Amount").`
  if (u.type === 'number' && typeof u.value !== 'number') return `Uniform "${name}" is a number: its value must be a number.`
  if (u.type === 'color' && (typeof u.value !== 'string' || !u.value.startsWith('#'))) return `Uniform "${name}" is a color: its value must be "#rrggbb".`
  if (u.type === 'switch' && typeof u.value !== 'boolean') return `Uniform "${name}" is a switch: its value must be true or false.`
  if (u.min !== undefined && u.max !== undefined && !(u.max > u.min)) return `Uniform "${name}": max must be greater than min.`
  return null
}

/** The `effect` function the contract asks for (any parameter name). */
const EFFECT_SIGNATURE = /\bvec4\s+effect\s*\(\s*(?:in\s+)?(?:(?:highp|mediump|lowp)\s+)?vec2\s+\w+\s*\)/

export function validateFilter(value: unknown): FilterParseResult {
  const parsed = FilterDocSchema.safeParse(value)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 6).map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`).join('\n') }
  }
  const doc = parsed.data
  const names = Object.keys(doc.uniforms)
  if (names.length > MAX_FILTER_UNIFORMS) return { ok: false, error: `A filter has at most ${MAX_FILTER_UNIFORMS} uniforms.` }
  for (const name of names) {
    const problem = uniformProblem(name, doc.uniforms[name]!)
    if (problem) return { ok: false, error: problem }
  }
  if (!EFFECT_SIGNATURE.test(stripComments(doc.fragment))) return { ok: false, error: 'The fragment must define `vec4 effect(vec2 uv)`: the new color of the pixel at uv (read the picture with texture(tDiffuse, uv)).' }
  return { ok: true, doc: JSON.parse(JSON.stringify(doc)) as FilterDoc }
}

export function parseFilter(text: string): FilterParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `Invalid JSON: ${(error as Error).message}` }
  }
  return validateFilter(raw)
}

export function serializeFilter(doc: FilterDoc): string {
  const checked = validateFilter(doc)
  if (!checked.ok) throw new Error(`Cannot save the filter: ${checked.error}`)
  return stringifyPretty(checked.doc)
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '')
}

/** A uniform's value fitted to its declaration (numbers clamped to min/max), or null when it cannot be one. */
export function fitUniformValue(u: Pick<FilterUniform, 'type' | 'min' | 'max'>, value: unknown): number | boolean | string | null {
  if (u.type === 'number') {
    const n = typeof value === 'number' ? value : NaN
    if (!Number.isFinite(n)) return null
    return Math.min(u.max ?? Infinity, Math.max(u.min ?? -Infinity, n))
  }
  if (u.type === 'switch') return typeof value === 'boolean' ? value : null
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value) ? value : null
}

/** "#rgb" / "#rrggbb" -> [r, g, b] in 0..1 (display colors, as the picture is). */
export function hexToUnitRgb(hex: string): [number, number, number] {
  let h = hex.toLowerCase().slice(1)
  if (h.length === 3) h = h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255]
}

// --- GLSL ------------------------------------------------------------------------------------

const GLSL_TYPE: Record<FilterUniformType, string> = { number: 'float', color: 'vec3', switch: 'bool' }

export const FILTER_VERTEX = `precision highp float;
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

/**
 * The fragment shader the engine compiles for a filter (GLSL ES 3.00 without
 * the `#version` line, which three.js adds). The author's code starts at
 * `#line 1`, so compile errors point at the author's own line numbers.
 */
export function filterFragmentSource(doc: Pick<FilterDoc, 'fragment' | 'uniforms'>): string {
  const uniforms = Object.entries(doc.uniforms).map(([name, u]) => `uniform ${GLSL_TYPE[u.type]} ${name};`)
  return [
    'precision highp float;',
    'precision highp int;',
    'uniform sampler2D tDiffuse;',
    'uniform vec2 resolution;',
    'uniform float time;',
    ...uniforms,
    'in vec2 vUv;',
    'out vec4 foliageColor;',
    '#define texture2D texture',
    '#line 1',
    doc.fragment,
    // The last line of the author's code is line N; main comes after it.
    'void main() {',
    '  vec4 foliageOut = effect(vUv);',
    '  foliageColor = vec4(clamp(foliageOut.rgb, 0.0, 1.0), 1.0);',
    '}',
    '',
  ].join('\n')
}

export interface FilterCompileError {
  /** The fragment's own line (1-based), when the error points into it. */
  line: number | null
  message: string
}

/**
 * Compile errors from a GL info log ("ERROR: 0:12: 'x' : undeclared
 * identifier"), in the author's line numbers (`#line 1` starts the fragment).
 */
export function parseCompileLog(log: string, fragment: string): FilterCompileError[] {
  const lines = fragment.split('\n').length
  const out: FilterCompileError[] = []
  for (const raw of log.split('\n')) {
    const text = raw.trim()
    if (!text) continue
    const m = /^(?:ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/.exec(text)
    if (!m) {
      if (!/^WARNING/.test(text)) out.push({ line: null, message: text.replace(/^ERROR:\s*/, '') })
      continue
    }
    if (text.startsWith('WARNING')) continue
    const line = Number(m[1])
    const message = m[2]!.replace(/\s+/g, ' ').trim()
    out.push(line >= 1 && line <= lines ? { line, message } : { line: null, message: line > lines ? `${message} (the code after your fragment calls effect(vUv): define vec4 effect(vec2 uv))` : message })
  }
  return out.slice(0, 8)
}

/**
 * Compile errors in plain text with the offending lines quoted, for the Console and Claude. The
 * code line before is quoted too: GLSL reports a missing ";" or ")" on the line after it.
 */
export function describeCompileErrors(id: string, errors: readonly FilterCompileError[], fragment: string): string {
  const src = fragment.split('\n')
  const quote = (n: number) => `    ${n} | ${src[n - 1]?.trim() ?? ''}`
  const parts = errors.map((e) => {
    if (!e.line) return e.message
    let before = e.line - 1
    while (before >= 1 && !src[before - 1]?.trim()) before--
    const shown = before >= 1 ? [quote(before), quote(e.line)] : [quote(e.line)]
    const open = before >= 1 && !/[;{}]\s*(\/\/.*)?$/.test(src[before - 1]!.trim())
    const hint = open && /syntax error|unexpected|expected/i.test(e.message) ? `\n    (line ${before} may be missing a ";" at its end)` : ''
    return `line ${e.line}: ${e.message}\n${shown.join('\n')}${hint}`
  })
  // The same line reported again ("compilation terminated") adds nothing new.
  return `Screen filter "${id}" does not compile, so it is skipped:\n${[...new Set(parts)].join('\n')}`
}

/** Filters in drawing order. */
export function sortFilters<T extends { id: string; doc: Pick<FilterDoc, 'order'> }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => a.doc.order - b.doc.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** Whether the fragment reads `time` (its picture changes on its own). */
export function usesTime(fragment: string): boolean {
  return /\btime\b/.test(stripComments(fragment))
}

// --- examples (engine_reference("filters") and tests) ---------------------------------------

export const FILTER_EXAMPLES: Record<string, Omit<FilterDoc, 'format' | 'version'>> = {
  pixelate: {
    label: 'Pixelate',
    description: 'Big square pixels.',
    enabled: true,
    order: 0,
    uniforms: { size: { type: 'number', value: 4, min: 1, max: 32, step: 1, label: 'Pixel size' } },
    fragment: [
      'vec4 effect(vec2 uv) {',
      '  vec2 cell = max(size, 1.0) / resolution;',
      '  return texture(tDiffuse, (floor(uv / cell) + 0.5) * cell);',
      '}',
    ].join('\n'),
  },
  crt: {
    label: 'CRT screen',
    description: 'A curved tube screen with scanlines and soft edges.',
    enabled: true,
    order: 10,
    uniforms: {
      amount: { type: 'number', value: 0.7, min: 0, max: 1, step: 0.01, label: 'Strength' },
      curve: { type: 'number', value: 0.25, min: 0, max: 1, step: 0.01, label: 'Curve' },
    },
    fragment: [
      'vec4 effect(vec2 uv) {',
      '  vec2 c = uv * 2.0 - 1.0;',
      '  c *= 1.0 + curve * amount * 0.25 * dot(c, c);',
      '  vec2 p = c * 0.5 + 0.5;',
      '  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);',
      '  vec3 col = texture(tDiffuse, p).rgb;',
      '  float lines = 0.5 + 0.5 * sin(p.y * resolution.y * 3.14159);',
      '  col *= mix(1.0, 0.65 + 0.35 * lines, amount);',
      '  float edge = smoothstep(1.0, 0.75, max(abs(c.x), abs(c.y)));',
      '  col *= mix(1.0, edge, amount);',
      '  return vec4(col, 1.0);',
      '}',
    ].join('\n'),
  },
  halftone: {
    label: 'Halftone',
    description: 'Printed dots: bigger where the picture is darker.',
    enabled: true,
    order: 0,
    uniforms: {
      amount: { type: 'number', value: 1, min: 0, max: 1, step: 0.01, label: 'Strength' },
      dotSize: { type: 'number', value: 6, min: 2, max: 24, step: 1, label: 'Dot size' },
      inkColor: { type: 'color', value: '#1d1a24', label: 'Ink' },
    },
    fragment: [
      'vec4 effect(vec2 uv) {',
      '  vec4 src = texture(tDiffuse, uv);',
      '  vec2 px = uv * resolution;',
      '  vec2 cell = mod(px, dotSize) - dotSize * 0.5;',
      '  float luma = dot(src.rgb, vec3(0.299, 0.587, 0.114));',
      '  float r = (1.0 - luma) * dotSize * 0.7;',
      '  float ink = 1.0 - smoothstep(r - 1.0, r, length(cell));',
      '  vec3 printed = mix(src.rgb, inkColor, ink);',
      '  return vec4(mix(src.rgb, printed, amount), 1.0);',
      '}',
    ].join('\n'),
  },
}

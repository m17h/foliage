import { describe, expect, it } from 'vitest'
import {
  describeCompileErrors,
  filterFragmentSource,
  filterIdOfPath,
  FILTER_EXAMPLES,
  fitUniformValue,
  parseCompileLog,
  parseFilter,
  serializeFilter,
  sortFilters,
  usesTime,
  validateFilter,
} from './format'
import { FILTERS_REFERENCE } from './reference'
import { checkProjectFile } from '../file-check'

const doc = (extra: Record<string, unknown> = {}) => ({ format: 'foliage.filter', label: 'T', fragment: 'vec4 effect(vec2 uv) { return texture(tDiffuse, uv); }', ...extra })

describe('screen filter files', () => {
  it('reads a filter with defaults (on, order 0, no uniforms) and writes it back', () => {
    const parsed = parseFilter(JSON.stringify(doc()))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc).toMatchObject({ enabled: true, order: 0, uniforms: {}, version: 1 })
    expect(parseFilter(serializeFilter(parsed.doc))).toEqual(parsed)
  })

  it('asks for the effect function, by its contract', () => {
    const r = validateFilter(doc({ fragment: 'void main() { gl_FragColor = vec4(1.0); }' }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('vec4 effect(vec2 uv)')
    // Comments do not count; any parameter name and precision do.
    expect(validateFilter(doc({ fragment: '// vec4 effect(vec2 uv)\nvoid main(){}' })).ok).toBe(false)
    expect(validateFilter(doc({ fragment: 'vec4 effect( in highp vec2 p ) { return vec4(p, 0.0, 1.0); }' })).ok).toBe(true)
  })

  it('refuses uniforms named like the engine, GLSL words or built-in functions, and values of the wrong type', () => {
    for (const name of ['time', 'tDiffuse', 'resolution', 'filter', 'dot', 'mix', 'gl_Foo', '9lives']) {
      const r = validateFilter(doc({ uniforms: { [name]: { type: 'number', value: 1 } } }))
      expect(r.ok, name).toBe(false)
    }
    expect(validateFilter(doc({ uniforms: { amount: { type: 'number', value: true } } })).ok).toBe(false)
    expect(validateFilter(doc({ uniforms: { tint: { type: 'color', value: 3 } } })).ok).toBe(false)
    expect(validateFilter(doc({ uniforms: { on: { type: 'switch', value: 1 } } })).ok).toBe(false)
    expect(validateFilter(doc({ uniforms: { amount: { type: 'number', value: 1, min: 2, max: 1 } } })).ok).toBe(false)
    expect(validateFilter(doc({ uniforms: { amount: { type: 'number', value: 0.5, min: 0, max: 1 }, tint: { type: 'color', value: '#ff8800' }, on: { type: 'switch', value: true } } })).ok).toBe(true)
  })

  it('its id comes from its file name under filters/', () => {
    expect(filterIdOfPath('filters/crt.filter.json')).toBe('crt')
    expect(filterIdOfPath('filters\\CRT.filter.json')).toBe('crt')
    expect(filterIdOfPath('assets/crt.filter.json')).toBe(null)
    expect(filterIdOfPath('filters/9.filter.json')).toBe(null)
  })

  it('the shader declares the engine inputs and each uniform, and starts the author code at line 1', () => {
    const source = filterFragmentSource({ fragment: 'vec4 effect(vec2 uv) {\n  return vec4(amount);\n}', uniforms: { amount: { type: 'number', value: 1 }, tint: { type: 'color', value: '#fff' }, on: { type: 'switch', value: true } } })
    expect(source).toContain('uniform sampler2D tDiffuse;')
    expect(source).toContain('uniform vec2 resolution;')
    expect(source).toContain('uniform float time;')
    expect(source).toContain('uniform float amount;')
    expect(source).toContain('uniform vec3 tint;')
    expect(source).toContain('uniform bool on;')
    expect(source).toContain('#define texture2D texture')
    const lines = source.split('\n')
    expect(lines[lines.indexOf('#line 1') + 1]).toBe('vec4 effect(vec2 uv) {')
    expect(source).toContain('foliageColor = vec4(clamp(foliageOut.rgb, 0.0, 1.0), 1.0);')
  })

  it('compile errors come back in the author line numbers, with the line quoted', () => {
    const fragment = 'vec4 effect(vec2 uv) {\n  vec3 c = texture(tDiffuse, uv).rgb;\n  return vec4(c * strenght, 1.0);\n}'
    const log = "ERROR: 0:3: 'strenght' : undeclared identifier\nERROR: 0:3: '' : compilation terminated\nWARNING: 0:1: something\nERROR: 0:9: 'effect' : no matching overloaded function found"
    const errors = parseCompileLog(log, fragment)
    expect(errors[0]).toEqual({ line: 3, message: "'strenght' : undeclared identifier" })
    expect(errors.at(-1)!.line).toBe(null)
    expect(errors.at(-1)!.message).toContain('define vec4 effect(vec2 uv)')
    const text = describeCompileErrors('glow', errors, fragment)
    expect(text).toContain('Screen filter "glow" does not compile, so it is skipped')
    expect(text).toContain('line 3: \'strenght\'')
    expect(text).toContain('return vec4(c * strenght, 1.0);')
  })

  it('a missing ";" reported on the next line: both lines are quoted, with a hint', () => {
    const fragment = 'vec4 effect(vec2 uv) {\n  vec3 c = texture(tDiffuse, uv).rgb;\n  float k = 0.5;\n\n  c = c * k\n  return vec4(c, 1.0);\n}'
    const text = describeCompileErrors('crt', parseCompileLog("ERROR: 0:6: 'return' : syntax error", fragment), fragment)
    expect(text).toContain('line 6:')
    expect(text).toContain('5 | c = c * k')
    expect(text).toContain('6 | return vec4(c, 1.0);')
    expect(text).toContain('line 5 may be missing a ";"')
  })

  it('draws in order, then by id; numbers stay in their range', () => {
    const list = sortFilters([{ id: 'b', doc: { order: 0 } }, { id: 'a', doc: { order: 0 } }, { id: 'z', doc: { order: -5 } }])
    expect(list.map((f) => f.id)).toEqual(['z', 'a', 'b'])
    expect(fitUniformValue({ type: 'number', min: 0, max: 1 }, 3)).toBe(1)
    expect(fitUniformValue({ type: 'color' }, '#abc')).toBe('#abc')
    expect(fitUniformValue({ type: 'switch' }, 'yes')).toBe(null)
    expect(usesTime('vec4 effect(vec2 uv) { return vec4(sin(time)); }')).toBe(true)
    expect(usesTime('// time\nvec4 effect(vec2 uv) { return vec4(1.0); }')).toBe(false)
  })

  it('the reference examples are valid filters, and the file check knows filter files', () => {
    for (const [id, example] of Object.entries(FILTER_EXAMPLES)) {
      expect(validateFilter({ format: 'foliage.filter', ...example }).ok, id).toBe(true)
      expect(FILTERS_REFERENCE).toContain(`"id":"${id}"`)
    }
    expect(checkProjectFile('filters/x.filter.json', JSON.stringify(doc({ fragment: 'nope' })))).toMatch(/not a valid screen filter.*vec4 effect\(vec2 uv\).*engine_reference\("filters"\)/s)
    expect(checkProjectFile('filters/x.filter.json', JSON.stringify(doc()))).toBe(null)
  })
})

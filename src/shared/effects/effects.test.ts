import { describe, expect, it } from 'vitest'
import { curveTable, gradientStops, gradientTable, LUT_SIZE, lut, makeRecolor, hexToRgb, rgbToHsl } from './curves'
import { EffectComponentSchema, parseEffect, validateEffect } from './format'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from './library'

describe('effect files', () => {
  it('parses a minimal effect and fills defaults', () => {
    const r = parseEffect(JSON.stringify({ format: 'foliage.effect', emitters: [{ rate: 5 }] }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.doc.version).toBe(1)
    expect(r.doc.loop).toBe(true)
    expect(r.doc.emitters[0]!.render.shape).toBe('soft')
    expect(r.doc.emitters[0]!.shape.type).toBe('point')
  })

  it('names the field and what is wrong', () => {
    const bad = validateEffect({ emitters: [{ rate: -1 }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toContain('emitters.0.rate')
    const unknown = validateEffect({ emitters: [{ rat: 5 }] })
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.error).toContain('unknown field rat')
    const shape = validateEffect({ emitters: [{ render: { shape: 'blob' } }] })
    expect(shape.ok).toBe(false)
    if (!shape.ok) expect(shape.error).toContain('emitters.0.render.shape')
    expect(parseEffect('{ nope').ok).toBe(false)
  })

  it('checks sub-emitters', () => {
    const missing = validateEffect({ emitters: [{ name: 'a', subEmitters: [{ emitter: 'b' }] }] })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error).toContain('no emitter is named "b"')
    const loop = validateEffect({ emitters: [{ name: 'root' }, { name: 'a', subEmitters: [{ emitter: 'b' }] }, { name: 'b', subEmitters: [{ emitter: 'a' }] }] })
    expect(loop.ok).toBe(false)
    if (!loop.ok) expect(loop.error).toContain('loop')
    const dupes = validateEffect({ emitters: [{ name: 'a' }, { name: 'a' }] })
    expect(dupes.ok).toBe(false)
  })

  it('warns about emitters that never emit', () => {
    const r = validateEffect({ emitters: [{ name: 'quiet', rate: 0 }] })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.warnings[0]).toContain('never emits')
  })

  it('every built-in is a valid effect file and round-trips through its source', () => {
    expect(BUILTIN_EFFECTS.length).toBeGreaterThanOrEqual(25)
    const ids = new Set<string>()
    for (const e of BUILTIN_EFFECTS) {
      expect(ids.has(e.id), e.id).toBe(false)
      ids.add(e.id)
      const doc = builtinEffect(e.id)
      expect(doc, e.id).not.toBeNull()
      const again = validateEffect(JSON.parse(JSON.stringify(builtinEffectSource(e.id))))
      expect(again.ok, `${e.id}: ${again.ok ? '' : again.error}`).toBe(true)
      if (again.ok) expect(again.warnings, e.id).toEqual([])
      expect(doc!.description.length, e.id).toBeGreaterThan(10)
    }
  })

  it('the component has sensible defaults', () => {
    const c = EffectComponentSchema.parse({})
    expect(c).toMatchObject({ effect: 'builtin:campfire', autoplay: true, amount: 1, size: 1, speed: 1, light: true, style: 'auto' })
  })
})

describe('curves and colors', () => {
  it('evenly spaced and keyed curves', () => {
    const t = curveTable([0, 1, 0])
    expect(t[0]).toBeCloseTo(0)
    expect(lut(t, 0.5)).toBeCloseTo(1, 1)
    expect(t[LUT_SIZE - 1]).toBeCloseTo(0)
    const k = curveTable([[0, 2], [1, 4]])
    expect(lut(k, 0)).toBeCloseTo(2)
    expect(lut(k, 1)).toBeCloseTo(4)
    expect(curveTable(3)[7]).toBe(3)
  })

  it('gradients blend, and pixel art keeps few colors', () => {
    const stops = gradientStops(['#000000', '#ffffff'])
    const smooth = gradientTable(stops)
    expect(smooth[0]).toBeCloseTo(0)
    expect(smooth[(LUT_SIZE - 1) * 3]).toBeCloseTo(1)
    const four = gradientStops(['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000', '#808080'])
    const stepped = gradientTable(four, 3)
    const distinct = new Set<string>()
    for (let i = 0; i < LUT_SIZE; i++) distinct.add(`${stepped[i * 3]},${stepped[i * 3 + 1]},${stepped[i * 3 + 2]}`)
    expect(distinct.size).toBeLessThanOrEqual(3)
  })

  it('recolors colorful effects by hue and keeps white cores white', () => {
    const recolor = makeRecolor('#ff7a1f', '#1f7aff')!
    const [h] = rgbToHsl(hexToRgb(recolor('#ff8a2a')))
    expect(h).toBeGreaterThan(0.5)
    expect(h).toBeLessThan(0.7)
    expect(recolor('#ffffff')).toBe('#ffffff')
    expect(makeRecolor('#ff7a1f', '#ff7a1f')).toBeNull()
    expect(makeRecolor('#ff7a1f', undefined)).toBeNull()
  })

  it('tints gray effects', () => {
    const recolor = makeRecolor('#6a6560', '#40a040')!
    const [, s] = rgbToHsl(hexToRgb(recolor('#7c7874')))
    expect(s).toBeGreaterThan(0.2)
  })
})

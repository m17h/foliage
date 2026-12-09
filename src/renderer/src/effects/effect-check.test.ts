/**
 * Claude's numbers and `check` findings for effects (effect-check.ts): each
 * finding comes with a fix, and its `set` patch really fixes it when merged
 * into the file (mergeEffect, as view_effect does). The built-ins stay
 * mostly quiet, so findings mean something.
 */
import { describe, expect, it } from 'vitest'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from '@shared/effects/library'
import { mergeEffect, type EffectRaw } from '@shared/effects/edit'
import { validateEffect, type EffectDoc, type EffectDocInput } from '@shared/effects/format'
import { paletteColors } from '@shared/effects/picture'
import { defaultEffectStyle } from '@shared/effects/style'
import { effectColors, effectFindings, formatFindings, measureEffect, numbersLine, visibleLife, type CheckContext } from './effect-check'

const parse = (raw: EffectRaw): EffectDoc => {
  const checked = validateEffect(raw)
  if (!checked.ok) throw new Error(checked.error)
  return checked.doc
}

const ctx = (raw: EffectRaw | null, extra: Partial<CheckContext> = {}): CheckContext => ({ palette: null, budget: 2000, pixelsPerUnit: null, style: null, builtin: false, raw, ...extra })

/** Applies a finding's fix the way Claude would (view_effect set) and checks again. */
function fixed(raw: EffectRaw, set: Record<string, unknown>): EffectRaw {
  const merged = mergeEffect(raw, set, { force: false })
  if (!merged.ok) throw new Error(merged.error)
  return merged.raw
}

const oneShot = (emitter: Record<string, unknown>, extra: Partial<EffectDocInput> = {}): EffectRaw => ({ format: 'foliage.effect', version: 1, name: 'Test', loop: false, duration: 0.5, emitters: [{ name: 'main', rate: 0, bursts: [{ time: 0, count: 20 }], ...emitter }], ...extra })

describe('measuring', () => {
  it('finds the peak and when a one-shot is over', () => {
    const doc = parse(oneShot({ lifetime: 0.4 }))
    const m = measureEffect(doc)
    expect(m.peak).toBe(20)
    expect(m.lastAlive).toBeGreaterThan(0.35)
    expect(m.lastAlive).toBeLessThan(0.5)
  })

  it('amount multiplies what it emits; loops are measured over cycles', () => {
    const doc = parse(oneShot({ lifetime: 0.4 }))
    expect(measureEffect(doc, { amount: 2 }).peak).toBe(40)
    const loop = measureEffect(builtinEffect('campfire')!)
    expect(loop.peak).toBeGreaterThan(20)
    expect(loop.lastAlive).toBe(Infinity)
  })

  it('built-ins: no budget, lingering or invisible-tail warnings at the default budget except the known hit debris', () => {
    const noisy: string[] = []
    for (const e of BUILTIN_EFFECTS) {
      const doc = builtinEffect(e.id)!
      for (const f of effectFindings(doc, measureEffect(doc), ctx(null))) if (f.severity !== 'info') noisy.push(`${e.id}:${f.id}`)
    }
    expect(noisy).toEqual(['impact:linger'])
  })
})

describe('findings with fixes that fix', () => {
  it('budget: one effect taking most of a scene budget, and its fix brings it down', () => {
    const raw = oneShot({ lifetime: 0.4, bursts: [{ time: 0, count: 900 }], max: 2000 })
    const doc = parse(raw)
    const f = effectFindings(doc, measureEffect(doc), ctx(raw, { budget: 1000 }))
    const budget = f.find((x) => x.id === 'budget')!
    expect(budget.severity).toBe('warn')
    expect(budget.set).toBeTruthy()
    const after = parse(fixed(raw, budget.set!))
    expect(measureEffect(after).peak).toBeLessThanOrEqual(400)
    expect(effectFindings(after, measureEffect(after), ctx(raw, { budget: 1000 })).some((x) => x.id === 'budget')).toBe(false)
  })

  it('linger: a hit whose particles outlive its moment', () => {
    const raw = oneShot({ lifetime: [2.5, 3] })
    const doc = parse(raw)
    const f = effectFindings(doc, measureEffect(doc), ctx(raw))
    const linger = f.find((x) => x.id === 'linger')!
    expect(linger.message).toMatch(/main until/)
    const after = parse(fixed(raw, linger.set!))
    expect(effectFindings(after, measureEffect(after), ctx(raw)).some((x) => x.id === 'linger')).toBe(false)
  })

  it('invisible tail: faded out halfway through life; the fix keeps the look and ends the life there', () => {
    const raw = oneShot({ lifetime: 1, opacity: [[0, 1], [0.4, 0], [1, 0]], duration: 2 }, { duration: 2 })
    const doc = parse(raw)
    expect(visibleLife(doc.emitters[0]!)).toBeLessThan(0.5)
    const tail = effectFindings(doc, measureEffect(doc), ctx(raw)).find((x) => x.id === 'invisible-tail')!
    expect(tail.severity).toBe('info')
    const after = parse(fixed(raw, tail.set!))
    expect(visibleLife(after.emitters[0]!)).toBeGreaterThan(0.72)
    expect(measureEffect(after).lastAlive).toBeLessThan(measureEffect(doc).lastAlive)
  })

  it('off-palette against the project style: every color moves onto it and pixel.palette is set', () => {
    const raw = builtinEffectSource('campfire')!
    const doc = parse(raw)
    const colors = paletteColors('meadow')!
    const c = ctx(raw, { palette: { spec: 'meadow', colors, from: 'style' }, style: { ...defaultEffectStyle(), palette: 'meadow' } })
    const off = effectFindings(doc, measureEffect(doc), c).find((x) => x.id === 'off-palette')!
    expect(off.severity).toBe('warn')
    expect(off.message).toMatch(/effect style palette/)
    const after = parse(fixed(raw, off.set!))
    expect(after.pixel.palette).toBe('meadow')
    const on = new Set(colors)
    expect(effectColors(after).every((x) => on.has(x))).toBe(true)
    expect(effectFindings(after, measureEffect(after), c).some((x) => x.id === 'off-palette')).toBe(false)
  })

  it('sub-pixel in pixel art only, with a size of at least two art pixels as the fix', () => {
    const raw = oneShot({ lifetime: 0.4, size: 0.02 })
    const doc = parse(raw)
    expect(effectFindings(doc, measureEffect(doc), ctx(raw)).some((x) => x.id === 'sub-pixel')).toBe(false)
    const tiny = effectFindings(doc, measureEffect(doc), ctx(raw, { pixelsPerUnit: 16 })).find((x) => x.id === 'sub-pixel')!
    expect(tiny.message).toMatch(/always under one art pixel/)
    const after = parse(fixed(raw, tiny.set!))
    expect(effectFindings(after, measureEffect(after), ctx(raw, { pixelsPerUnit: 16 })).some((x) => x.id === 'sub-pixel')).toBe(false)
  })

  it('the chunky look for the project own effects in pixel art', () => {
    const raw = oneShot({ lifetime: 0.4, size: 0.3 })
    const doc = parse(raw)
    const chunky = { ...defaultEffectStyle(), look: 'chunky' as const }
    const look = effectFindings(doc, measureEffect(doc), ctx(raw, { pixelsPerUnit: 16, style: chunky })).find((x) => x.id === 'style-look')!
    expect(look.set).toEqual({ pixel: { fps: 12, colors: 3 } })
    expect(effectFindings(doc, measureEffect(doc), ctx(raw, { pixelsPerUnit: null, style: chunky })).some((x) => x.id === 'style-look')).toBe(false)
  })

  it('a built-in is noted as fine for background things, with the way to make the game its own', () => {
    const doc = builtinEffect('hit-spark')!
    const f = effectFindings(doc, measureEffect(doc), ctx(null, { builtin: true }))
    expect(f.find((x) => x.id === 'built-in')?.fix).toMatch(/signature moments/)
  })
})

describe('words', () => {
  it('the numbers line names the peak, the budget, the end and what to check', () => {
    const raw = oneShot({ lifetime: [2.5, 3] })
    const doc = parse(raw)
    const m = measureEffect(doc)
    const c = ctx(raw, { pixelsPerUnit: 16 })
    const line = numbersLine(doc, m, c, effectFindings(doc, m, c))
    expect(line).toMatch(/^Numbers: peak 20 particles/)
    expect(line).toMatch(/of the scene budget 2000/)
    expect(line).toMatch(/last particle gone at/)
    expect(line).toMatch(/smallest particle .* art px/)
    expect(line).toMatch(/check: true/)
  })

  it('check lists findings like the pixel craft check, with the set patch', () => {
    const raw = oneShot({ lifetime: [2.5, 3] })
    const doc = parse(raw)
    const text = formatFindings(effectFindings(doc, measureEffect(doc), ctx(raw)))
    expect(text).toMatch(/^Effect checks: 1 finding/)
    expect(text).toMatch(/- \[linger warn\] .* Fix: .* set: \{"emitters"/)
    expect(formatFindings([])).toBe('Effect checks: all clear.')
  })
})

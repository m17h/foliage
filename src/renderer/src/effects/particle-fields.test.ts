/**
 * Every Particles setting on every built-in effect: reads a value, writes a
 * valid effect, and reads back what it wrote.
 */
import { describe, expect, it } from 'vitest'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from '@shared/effects/library'
import { applyOps, pairToRange, rangeToPair, type EffectRaw } from '@shared/effects/edit'
import { paletteColors } from '@shared/effects/picture'
import type { Gradient } from '@shared/effects/format'
import { fieldLabel, fieldOps, fieldValue, PARTICLE_FIELDS, visibleFields, type ParticleField } from './particle-fields'

const gradientStopsHex = (g: Gradient): string[] => (typeof g === 'string' ? [g] : (g as unknown[]).map((v) => (Array.isArray(v) ? (v[1] as string) : (v as string)))).map((c) => c.toLowerCase())

/** A different valid value for a setting (what a person would set). */
function another(field: ParticleField, value: unknown): unknown {
  const c = field.control
  switch (c.kind) {
    case 'slider':
    case 'number': {
      const n = Number(value)
      const max = c.max ?? n + 10
      const min = c.min ?? n - 10
      const next = n + (c.step ?? 1) * 3 <= max ? n + (c.step ?? 1) * 3 : Math.max(min, n - (c.step ?? 1) * 3)
      return Math.round(next * 1000) / 1000
    }
    case 'range': {
      const [lo, hi] = rangeToPair(value as never)
      return pairToRange(Math.max(c.min, lo), Math.min(c.max, hi + c.step * 2))
    }
    case 'switch':
      return !value
    case 'select':
    case 'segmented':
      return c.options.find((o) => o.value !== value)!.value
    case 'vec3':
      return [(value as number[])[0]! + 0.5, (value as number[])[1]!, (value as number[])[2]!]
    case 'color':
      return value === '#123456' ? '#654321' : '#123456'
    case 'text':
      return 'Renamed'
    case 'curve':
      return [0, 0.5, 1]
    case 'gradient':
      return ['#ff0000', '#00ff00']
    case 'picture':
      return c.options.find((o) => o.value !== value)!.value
    case 'palette':
      return value === 'meadow' ? '' : 'meadow'
  }
}

const docOf = (raw: EffectRaw): EffectDoc => {
  const r = validateEffect(raw)
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

describe('Particles settings', () => {
  it('have unique ids and plain-word labels and hints', () => {
    const ids = new Set<string>()
    for (const f of PARTICLE_FIELDS) {
      expect(ids.has(f.id)).toBe(false)
      ids.add(f.id)
      expect(f.label.length).toBeGreaterThan(0)
      expect(f.hint.length).toBeGreaterThan(5)
      expect(f.label).not.toMatch(/emitter|entity|turbulence|blend/i)
    }
  })

  it('common settings cover what people change most', () => {
    const common = new Set(PARTICLE_FIELDS.filter((f) => !f.more).map((f) => f.id))
    for (const id of ['loop', 'rate', 'burst', 'lifetime', 'speed', 'spread', 'gravity', 'size', 'sizeOverLife', 'color', 'opacity', 'shape', 'picture', 'blend']) expect(common.has(id)).toBe(true)
  })

  it('on every built-in: each shown setting writes a valid effect and reads back what it wrote', () => {
    let checked = 0
    for (const b of BUILTIN_EFFECTS) {
      const raw = builtinEffectSource(b.id)!
      const doc = builtinEffect(b.id)!
      for (const emitter of doc.emitters) {
        for (const field of [...visibleFields(doc, emitter, false), ...visibleFields(doc, emitter, true)]) {
          const value = fieldValue(field, doc, emitter)
          expect(value, `${b.id} ${emitter.name} ${field.id}`).not.toBe(undefined)
          // Writing the same value keeps the effect valid and the same.
          const same = applyOps(raw, fieldOps(field, value, raw, emitter.name))
          const sameDoc = docOf(same)
          expect(fieldValue(field, sameDoc, sameDoc.emitters.find((e) => e.name === emitter.name)!)).toEqual(value)
          // A new value is written and read back.
          const next = another(field, value)
          const changed = applyOps(raw, fieldOps(field, next, raw, emitter.name))
          const result = validateEffect(changed)
          expect(result.ok, `${b.id} ${emitter.name} ${field.id}: ${result.ok ? '' : result.error}`).toBe(true)
          if (!result.ok) continue
          const read = fieldValue(field, result.doc, result.doc.emitters.find((e) => e.name === emitter.name)!)
          expect(read, `${b.id} ${emitter.name} ${field.id}`).toEqual(next)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(500)
  })

  it('a burst set to 0 removes it, and one set on an effect without bursts starts the cycle', () => {
    const raw: EffectRaw = { format: 'foliage.effect', emitters: [{ name: 'main', rate: 5 }] }
    const burst = PARTICLE_FIELDS.find((f) => f.id === 'burst')!
    const on = applyOps(raw, fieldOps(burst, 30, raw, 'main'))
    expect((on.emitters as EffectRaw[])[0]!.bursts).toEqual([{ time: 0, count: 30 }])
    const off = applyOps(on, fieldOps(burst, 0, on, 'main'))
    expect((off.emitters as EffectRaw[])[0]).not.toHaveProperty('bursts')
  })

  it('swirl keeps the scale and speed of a turbulence written as an object', () => {
    const raw: EffectRaw = { format: 'foliage.effect', emitters: [{ name: 'main', forces: { turbulence: { strength: 1, scale: 2, speed: 3 } } }] }
    const swirl = PARTICLE_FIELDS.find((f) => f.id === 'swirl')!
    const next = applyOps(raw, fieldOps(swirl, 4, raw, 'main'))
    expect(((next.emitters as EffectRaw[])[0]!.forces as EffectRaw).turbulence).toEqual({ strength: 4, scale: 2, speed: 3 })
  })

  it('a part can draw a picture of the project, and back to an engine shape (how it plays is kept across pictures)', () => {
    const raw: EffectRaw = { format: 'foliage.effect', emitters: [{ name: 'main', rate: 5, render: { shape: 'star' } }] }
    const picture = PARTICLE_FIELDS.find((f) => f.id === 'picture')!
    const own = applyOps(raw, fieldOps(picture, 'art/coin.pixel.json', raw, 'main'))
    const doc = docOf(own)
    expect(doc.emitters[0]!.render.picture).toMatchObject({ file: 'art/coin.pixel.json', play: 'life', tint: false })
    expect(fieldValue(picture, doc, doc.emitters[0]!)).toBe('art/coin.pixel.json')
    // The picture's own settings show only now.
    const more = visibleFields(doc, doc.emitters[0]!, true).map((f) => f.id)
    expect(more).toEqual(expect.arrayContaining(['picturePlay', 'pictureTint', 'frames']))
    expect(more).not.toContain('pictureColumns')
    const fps = applyOps(own, fieldOps(PARTICLE_FIELDS.find((f) => f.id === 'picturePlay')!, 'fps', own, 'main'))
    const swapped = applyOps(fps, fieldOps(picture, 'art/runes.png', fps, 'main'))
    const swappedDoc = docOf(swapped)
    expect(swappedDoc.emitters[0]!.render.picture).toMatchObject({ file: 'art/runes.png', play: 'fps' })
    expect(visibleFields(swappedDoc, swappedDoc.emitters[0]!, true).map((f) => f.id)).toEqual(expect.arrayContaining(['pictureColumns', 'pictureRows', 'pictureFps', 'pictureLoop']))
    const back = applyOps(swapped, fieldOps(picture, 'leaf', swapped, 'main'))
    expect((back.emitters as EffectRaw[])[0]!.render).toEqual({ shape: 'leaf' })
  })

  it('the Palette row moves every color of the effect onto the palette in one change, and clears it again', () => {
    const raw = builtinEffectSource('campfire')!
    const palette = PARTICLE_FIELDS.find((f) => f.id === 'palette')!
    const ops = fieldOps(palette, 'meadow', raw, 'flames')
    const moved = applyOps(raw, ops)
    const doc = docOf(moved)
    expect(doc.pixel.palette).toBe('meadow')
    const colors = new Set(paletteColors('meadow'))
    for (const e of doc.emitters) for (const c of gradientStopsHex(e.color)) expect(colors.has(c), `${e.name} ${c}`).toBe(true)
    expect(colors.has(doc.color.toLowerCase())).toBe(true)
    const cleared = applyOps(moved, fieldOps(palette, '', moved, 'flames'))
    expect(docOf(cleared).pixel.palette).toBeUndefined()
    // Colors stay where the palette put them (one undo step brings the old ones back).
    expect(docOf(cleared).emitters[0]!.color).toEqual(doc.emitters[0]!.color)
  })

  it('pixel steps are a choice of frame rates (smooth by default)', () => {
    const raw: EffectRaw = { format: 'foliage.effect', emitters: [{ name: 'main' }] }
    const steps = PARTICLE_FIELDS.find((f) => f.id === 'pixelFps')!
    expect(fieldValue(steps, docOf(raw), docOf(raw).emitters[0]!)).toBe('0')
    const twelve = applyOps(raw, fieldOps(steps, '12', raw, 'main'))
    expect(docOf(twelve).pixel.fps).toBe(12)
    expect(docOf(applyOps(twelve, fieldOps(steps, '0', twelve, 'main'))).pixel.fps).toBeUndefined()
  })

  it('undo labels say what and to what, by part', () => {
    const rate = PARTICLE_FIELDS.find((f) => f.id === 'rate')!
    expect(fieldLabel(rate, 60, 'flames')).toBe('Effect flames: per second 60')
    const blend = PARTICLE_FIELDS.find((f) => f.id === 'blend')!
    expect(fieldLabel(blend, 'add', 'flames')).toBe('Effect flames: mixing Glow')
    const loop = PARTICLE_FIELDS.find((f) => f.id === 'loop')!
    expect(fieldLabel(loop, 'once', 'flames')).toBe('Effect plays Once')
  })
})

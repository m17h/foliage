/**
 * Bends and picture pieces by hand: the part kinds and settings write valid
 * effects; the sprite's dissolve slider leaves no trace at 0; sequences key it.
 */
import { describe, expect, it } from 'vitest'
import { validateEffect, type EffectDoc } from '@shared/effects/format'
import { applyOps, type EffectRaw } from '@shared/effects/edit'
import { addPart, blankBend, blankPictureBreak } from '@shared/effects/parts'
import { builtinEffect } from '@shared/effects/library'
import { entityValue, keyableProperties, withValue } from '@shared/sequence/scene-values'
import { SequenceComponentSchema } from '@shared/sequence/format'
import { fieldOps, groupFields, kindOps, PARTICLE_FIELDS, visibleFields } from './particle-fields'
import { nextDissolve } from '@shared/sprite-dissolve'
import { breaksPicture, hasBends, testCreature, CREATURE_SIZE } from './stage-bends'

const parseSequenceTracks = (tracks: unknown[]) => SequenceComponentSchema.safeParse({ tracks }).success

const docOf = (raw: EffectRaw): EffectDoc => {
  const r = validateEffect(raw)
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

const base: EffectRaw = { format: 'foliage.effect', version: 1, name: 'Test', emitters: [{ name: 'main', rate: 10 }] }

describe('bending parts by hand', () => {
  it('a new bend and a new picture break are valid parts of their kind', () => {
    const bend = docOf(addPart(base, blankBend('bend')).raw)
    expect(bend.emitters[1]!.distort?.kind).toBe('haze')
    expect(hasBends(bend)).toBe(true)
    const pieces = docOf(addPart(base, blankPictureBreak('pieces')).raw)
    expect(pieces.emitters[1]!.shape.type).toBe('picture')
    expect(breaksPicture(pieces)).toBe(true)
  })

  it('switching a part to a bend and back keeps the file valid', () => {
    const asBend = applyOps(base, kindOps('distort', base, 'main'))
    expect(docOf(asBend).emitters[0]!.distort).toBeDefined()
    const back = applyOps(asBend, kindOps('particles', asBend, 'main'))
    expect(docOf(back).emitters[0]!.distort).toBeUndefined()
    // A part breaking the picture that becomes a beam comes from a point instead (a beam cannot come from a picture).
    const pieces: EffectRaw = { ...base, emitters: [{ name: 'main', rate: 10, shape: { type: 'picture' } }] }
    expect(docOf(applyOps(pieces, kindOps('beam', pieces, 'main'))).emitters[0]!.shape.type).toBe('point')
  })

  it('a bend shows its own settings, never colors or mixing', () => {
    const doc = builtinEffect('shockwave')!
    const part = doc.emitters[0]!
    const ids = [...visibleFields(doc, part, false), ...visibleFields(doc, part, true)].map((f) => f.id)
    expect(ids).toContain('bendKind')
    expect(ids).toContain('bendStrength')
    expect(ids).not.toContain('color')
    expect(ids).not.toContain('blend')
    expect(ids).not.toContain('picture')
    expect(groupFields(doc, part, 'bend').map((f) => f.id)).toEqual(expect.arrayContaining(['bendRing', 'bendSoft', 'bendSplit']))
  })

  it('picture pieces show their piece size, outward and crumbling, and write them', () => {
    const doc = builtinEffect('crumble')!
    const part = doc.emitters.find((e) => e.shape.type === 'picture')!
    const ids = groupFields(doc, part, 'start').map((f) => f.id)
    expect(ids).toEqual(expect.arrayContaining(['pieceSize', 'outward', 'breakOver', 'breakTime']))
    const raw = { format: 'foliage.effect', version: 1, ...(doc as unknown as Record<string, unknown>) } as EffectRaw
    const size = PARTICLE_FIELDS.find((f) => f.id === 'pieceSize')!
    expect(docOf(applyOps(raw, fieldOps(size, '2', raw, part.name))).emitters.find((e) => e.name === part.name)!.shape.chunk).toBe(2)
    expect(docOf(applyOps(raw, fieldOps(size, '0', raw, part.name))).emitters.find((e) => e.name === part.name)!.shape.chunk).toBeUndefined()
    const crumbles = PARTICLE_FIELDS.find((f) => f.id === 'breakOver')!
    expect(docOf(applyOps(raw, fieldOps(crumbles, false, raw, part.name))).emitters.find((e) => e.name === part.name)!.shape.breakTime).toBeUndefined()
  })
})

describe('a sprite\'s dissolve by hand', () => {
  it('goes away from the file when it is back to nothing, so a preview leaves no change', () => {
    expect(nextDissolve(undefined, { amount: 0 })).toBeUndefined()
    expect(nextDissolve(undefined, { amount: 0.4 })?.amount).toBe(0.4)
    expect(nextDissolve({ amount: 0.4, edgeColor: '#ffb347', edgeWidth: 0.08, pattern: 'noise' }, { amount: 0 })).toBeUndefined()
    // Settings of its own stay even at 0 (the game animates it later).
    expect(nextDissolve(undefined, { pattern: 'top' })).toEqual(expect.objectContaining({ amount: 0, pattern: 'top' }))
    expect(nextDissolve(undefined, { amount: 3 })?.amount).toBe(1)
  })

  it('sequences key a sprite\'s dissolve', () => {
    const sprite = { transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, enabled: true, components: { sprite: { image: 'a.png' } } } as never
    expect(keyableProperties(sprite, '2d')).toContain('dissolve')
    expect(entityValue(sprite, 'dissolve')).toBe(0)
    const shown = withValue(sprite, 'dissolve', 0.6) as { components: { sprite: { dissolve: { amount: number } } } }
    expect(shown.components.sprite.dissolve.amount).toBe(0.6)
    expect(parseSequenceTracks([{ target: 'a', property: 'dissolve', keys: [{ time: 0, value: 0 }, { time: 1, value: 1 }] }])).toBe(true)
    expect(parseSequenceTracks([{ target: 'a', property: 'disintegrate', keys: [{ time: 1, value: 1 }] }])).toBe(true)
    expect(parseSequenceTracks([{ target: 'a', property: 'dissolve', keys: [{ time: 1, value: 2 }] }])).toBe(false)
  })
})

describe('the stage\'s test creature', () => {
  it('is a 16 x 16 drawing with an outline, eyes and see-through corners', () => {
    const px = testCreature()
    expect(px.length).toBe(CREATURE_SIZE * CREATURE_SIZE * 4)
    let drawn = 0
    for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) drawn++
    expect(drawn).toBeGreaterThan(120)
    expect(drawn).toBeLessThan(256)
    // A corner is see-through.
    expect(px[(15 * CREATURE_SIZE + 0) * 4 + 3]).toBe(0)
  })
})

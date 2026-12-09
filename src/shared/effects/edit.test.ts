import { describe, expect, it } from 'vitest'
import {
  compactHandFields,
  MAX_HAND_FIELDS,
  rebaseEdit,
  addKey,
  addStop,
  applyOps,
  copyEffectRaw,
  curveToKeys,
  effectHandDropped,
  effectUsers,
  handValues,
  markHand,
  pruneHand,
  unmarkHand,
  freeEffectPathIn,
  gradientToStops,
  inverseOps,
  keysToCurve,
  mergeEffect,
  pairToRange,
  patchOps,
  protectTuned,
  rangeToPair,
  readField,
  sampleGradient,
  stopsToGradient,
  writeField,
  type EffectRaw,
} from './edit'
import { curveTable, gradientStops, gradientTable } from './curves'
import { parseEffect, validateEffect, type Curve, type Gradient } from './format'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from './library'

const fire = (): EffectRaw => ({
  format: 'foliage.effect',
  version: 1,
  name: 'Fire',
  color: '#ff7a1f',
  emitters: [
    { name: 'flames', rate: 40, lifetime: [0.4, 0.8], color: ['#fff2c0', '#ffa040', '#c03010'], forces: { gravity: -2, turbulence: 0.8 }, render: { shape: 'flame' } },
    { name: 'smoke', rate: 4, color: '#5a5652', render: { shape: 'smoke', blend: 'normal' } },
  ],
})

describe('effect field edits', () => {
  it('sets, reads and removes fields of a part and of the effect, leaving the rest as written', () => {
    const raw = fire()
    const a = writeField(raw, { emitter: 'flames', path: ['forces', 'gravity'] }, -3)
    expect(readField(a, { emitter: 'flames', path: ['forces', 'gravity'] })).toBe(-3)
    expect(readField(a, { emitter: 'flames', path: ['forces', 'turbulence'] })).toBe(0.8)
    expect(raw.emitters).not.toBe(a.emitters) // the original is untouched
    expect(readField(raw, { emitter: 'flames', path: ['forces', 'gravity'] })).toBe(-2)
    // A field the file did not have gets its objects made.
    const b = writeField(a, { emitter: 'smoke', path: ['forces', 'wind'] }, 1)
    expect((b.emitters as EffectRaw[])[1]!.forces).toEqual({ wind: 1 })
    // Removing a field that is not there makes no empty object.
    const c = writeField(a, { emitter: 'smoke', path: ['collide', 'bounce'] }, undefined)
    expect((c.emitters as EffectRaw[])[1]).not.toHaveProperty('collide')
    // The effect's own fields.
    const d = writeField(a, { emitter: null, path: ['loop'] }, false)
    expect(d.loop).toBe(false)
    expect(validateEffect(d).ok).toBe(true)
    // Unknown part: nothing changes.
    expect(writeField(a, { emitter: 'nope', path: ['rate'] }, 5)).toBe(a)
  })

  it('takes an unnamed emitter as "main"', () => {
    const raw: EffectRaw = { format: 'foliage.effect', emitters: [{ rate: 5 }] }
    const next = writeField(raw, { emitter: 'main', path: ['rate'] }, 9)
    expect((next.emitters as EffectRaw[])[0]!.rate).toBe(9)
  })

  it('inverse ops put back exactly what was written (or nothing where nothing was)', () => {
    const raw = fire()
    const ops = [
      { emitter: 'flames', path: ['rate'], value: 80 },
      { emitter: 'smoke', path: ['spread'], value: 30 },
      { emitter: null, path: ['light'], value: { color: '#ff9040' } },
    ]
    const after = applyOps(raw, ops)
    const back = applyOps(after, inverseOps(raw, ops))
    expect(back).toEqual(raw)
  })

  it('undoing one field keeps a change made to another field meanwhile', () => {
    const raw = fire()
    const ops = [{ emitter: 'flames', path: ['rate'], value: 80 }]
    const user = applyOps(raw, ops)
    const ai = writeField(user, { emitter: 'smoke', path: ['rate'] }, 12)
    const undone = applyOps(ai, inverseOps(raw, ops))
    expect(readField(undone, { emitter: 'flames', path: ['rate'] })).toBe(40)
    expect(readField(undone, { emitter: 'smoke', path: ['rate'] })).toBe(12)
  })
})

describe('ranges, curves and gradients', () => {
  it('ranges read as pairs and write the shortest form', () => {
    expect(rangeToPair(2)).toEqual([2, 2])
    expect(rangeToPair([1, 3])).toEqual([1, 3])
    expect(pairToRange(2, 2)).toBe(2)
    expect(pairToRange(3, 1)).toEqual([1, 3])
    expect(pairToRange(0.1 + 0.2, 1)).toEqual([0.3, 1])
  })

  it('curves round-trip in the shortest form', () => {
    expect(keysToCurve(curveToKeys(1))).toBe(1)
    expect(keysToCurve(curveToKeys([0, 1, 0]))).toEqual([0, 1, 0])
    expect(keysToCurve(curveToKeys([[0, 0], [0.2, 1], [1, 0]]))).toEqual([[0, 0], [0.2, 1], [1, 0]])
    // Evenly spaced pairs become a plain list; all the same becomes one value.
    expect(keysToCurve([{ t: 0, v: 0 }, { t: 0.5, v: 2 }, { t: 1, v: 1 }])).toEqual([0, 2, 1])
    expect(keysToCurve([{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }])).toBe(0.5)
    // Adding a key keeps the shape.
    const keys = curveToKeys([0, 1, 0])
    const more = addKey(keys, 0.25)
    expect(more).toHaveLength(4)
    // The new key sits on the curve; the curve bends a little around it (keys ease in and out).
    const before = curveTable([0, 1, 0])
    const after = curveTable(keysToCurve(more))
    expect(more.find((k) => k.t === 0.25)!.v).toBeCloseTo(before[Math.round(0.25 * 31)]!, 1)
    for (let i = 0; i < before.length; i++) expect(Math.abs(after[i]! - before[i]!)).toBeLessThan(0.15)
  })

  it('gradients round-trip in the shortest form', () => {
    expect(stopsToGradient(gradientToStops('#fff'))).toBe('#ffffff')
    expect(stopsToGradient(gradientToStops(['#ff0000', '#0000ff']))).toEqual(['#ff0000', '#0000ff'])
    expect(stopsToGradient(gradientToStops([[0, '#ff0000'], [0.3, '#00ff00'], [1, '#0000ff']]))).toEqual([[0, '#ff0000'], [0.3, '#00ff00'], [1, '#0000ff']])
    // A stop added in the middle samples the color there, so the look does not change.
    const stops = gradientToStops(['#ff0000', '#0000ff'])
    const more = addStop(stops, 0.5)
    expect(more).toHaveLength(3)
    const a = gradientTable(gradientStops(['#ff0000', '#0000ff']))
    const b = gradientTable(gradientStops(stopsToGradient(more)))
    for (let i = 0; i < a.length; i++) expect(b[i]).toBeCloseTo(a[i]!, 1)
    expect(sampleGradient(stops, 0)).toBe('#ff0000')
    expect(sampleGradient(stops, 1)).toBe('#0000ff')
  })

  it('every built-in curve and gradient reads and writes back to the same look', () => {
    for (const b of BUILTIN_EFFECTS) {
      for (const e of builtinEffect(b.id)!.emitters) {
        for (const curve of [e.sizeOverLife, e.opacity] as Curve[]) {
          const a = curveTable(curve)
          const c = curveTable(keysToCurve(curveToKeys(curve)))
          for (let i = 0; i < a.length; i++) expect(c[i]).toBeCloseTo(a[i]!, 3)
        }
        const g = e.color as Gradient
        const a = gradientTable(gradientStops(g))
        const c = gradientTable(gradientStops(stopsToGradient(gradientToStops(g))))
        for (let i = 0; i < a.length; i++) expect(c[i]).toBeCloseTo(a[i]!, 3)
      }
    }
  })
})

describe("merging the AI's changes", () => {
  it('merges objects field by field, emitters by name; null removes', () => {
    const raw = fire()
    const r = mergeEffect(raw, { loop: false, emitters: [{ name: 'flames', forces: { gravity: -4 }, size: [0.3, 0.5] }], light: { color: '#ff9040' } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const flames = (r.raw.emitters as EffectRaw[])[0]!
    expect(flames.forces).toEqual({ gravity: -4, turbulence: 0.8 })
    expect(flames.rate).toBe(40)
    expect(flames.size).toEqual([0.3, 0.5])
    expect(r.raw.loop).toBe(false)
    expect(r.raw.light).toEqual({ color: '#ff9040' })
    const removed = mergeEffect(r.raw, { light: null, emitters: [{ name: 'flames', forces: { turbulence: null } }] })
    expect(removed.ok && removed.raw.light).toBe(undefined)
    expect(removed.ok && (removed.raw.emitters as EffectRaw[])[0]!.forces).toEqual({ gravity: -4 })
  })

  it('adds and removes emitters by name, and needs a name when there are several', () => {
    const raw = fire()
    const added = mergeEffect(raw, { emitters: [{ name: 'sparks', rate: 10, render: { shape: 'spark' } }] })
    expect(added.ok && (added.raw.emitters as EffectRaw[]).map((e) => e.name)).toEqual(['flames', 'smoke', 'sparks'])
    const gone = mergeEffect(raw, { emitters: [{ name: 'smoke', remove: true }] })
    expect(gone.ok && (gone.raw.emitters as EffectRaw[]).map((e) => e.name)).toEqual(['flames'])
    const unnamed = patchOps(raw, { emitters: [{ rate: 3 }] })
    expect('error' in unnamed && unnamed.error).toContain('flames, smoke')
    const single = mergeEffect({ format: 'foliage.effect', emitters: [{ rate: 2 }] }, { emitters: [{ rate: 3 }] })
    expect(single.ok && (single.raw.emitters as EffectRaw[])[0]!.rate).toBe(3)
  })

  it('refuses a change that would make the effect invalid, naming the field', () => {
    const r = mergeEffect(fire(), { emitters: [{ name: 'flames', rate: -5 }] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('rate')
  })

  it("keeps the values the user set by hand unless forced", () => {
    const raw = writeField(fire(), { emitter: 'flames', path: ['rate'] }, 60)
    const tuned = [{ target: { emitter: 'flames', path: ['rate'] }, value: 60 }, { target: { emitter: 'flames', path: ['forces', 'gravity'] }, value: -2 }]
    const r = mergeEffect(raw, { emitters: [{ name: 'flames', rate: 30, spread: 20, forces: { gravity: -5 } }] }, { tuned })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const flames = (r.raw.emitters as EffectRaw[])[0]!
    expect(flames.rate).toBe(60)
    expect(flames.spread).toBe(20)
    expect((flames.forces as EffectRaw).gravity).toBe(-2)
    expect(r.kept.map((k) => k.target.path.join('.'))).toEqual(['rate', 'forces.gravity'])
    const forced = mergeEffect(raw, { emitters: [{ name: 'flames', rate: 30 }] }, { tuned, force: true })
    expect(forced.ok && (forced.raw.emitters as EffectRaw[])[0]!.rate).toBe(30)
    // Setting the same value the user chose is no conflict.
    const same = mergeEffect(raw, { emitters: [{ name: 'flames', rate: 60 }] }, { tuned })
    expect(same.ok && same.kept).toEqual([])
    // A value the user set but someone changed since is no longer theirs to keep.
    const changed = writeField(raw, { emitter: 'flames', path: ['rate'] }, 45)
    const later = mergeEffect(changed, { emitters: [{ name: 'flames', rate: 30 }] }, { tuned })
    expect(later.ok && (later.raw.emitters as EffectRaw[])[0]!.rate).toBe(30)
  })

  it('protects a hand-set value inside a replaced object and a removed part', () => {
    const raw = fire()
    const tuned = [{ target: { emitter: 'smoke', path: ['render', 'blend'] }, value: 'normal' }]
    const { ops, kept } = protectTuned(raw, [
      { kind: 'set', target: { emitter: 'smoke', path: ['render'] }, value: undefined },
      { kind: 'remove-emitter', name: 'smoke' },
      { kind: 'set', target: { emitter: 'flames', path: ['rate'] }, value: 1 },
    ], tuned)
    expect(ops).toHaveLength(1)
    expect(kept).toHaveLength(1)
  })
})

describe("the file's record of what the user set by hand", () => {
  it('marks and unmarks fields per part and for the effect itself, and stays a valid effect', () => {
    const raw = markHand(fire(), [
      { emitter: 'flames', path: ['rate'] },
      { emitter: 'flames', path: ['forces', 'gravity'] },
      { emitter: null, path: ['loop'] },
      { emitter: 'flames', path: ['rate'] },
    ])
    expect(raw.hand).toEqual({ flames: ['rate', 'forces.gravity'], '@effect': ['loop'] })
    expect(validateEffect(raw).ok).toBe(true)
    expect(handValues(raw).map((t) => [t.target.emitter, t.target.path.join('.'), t.value])).toEqual([
      ['flames', 'rate', 40],
      ['flames', 'forces.gravity', -2],
      [null, 'loop', undefined],
    ])
    const back = unmarkHand(unmarkHand(raw, [{ emitter: 'flames', path: ['rate'] }, { emitter: 'flames', path: ['forces', 'gravity'] }]), [{ emitter: null, path: ['loop'] }])
    // An empty record leaves the file as it was.
    expect(back).not.toHaveProperty('hand')
    expect(back).toEqual(fire())
  })

  it("the AI's merge keeps the file's hand-set values after a restart, and a forced change takes the mark", () => {
    const raw = markHand(fire(), [{ emitter: 'flames', path: ['rate'] }])
    const merged = mergeEffect(raw, { emitters: [{ name: 'flames', rate: 10, spread: 12 }] })
    expect(merged.ok && (merged.raw.emitters as EffectRaw[])[0]!.rate).toBe(40)
    expect(merged.ok && (merged.raw.emitters as EffectRaw[])[0]!.spread).toBe(12)
    expect(merged.ok && merged.kept.map((k) => k.value)).toEqual([40])
    expect(merged.ok && merged.raw.hand).toEqual({ flames: ['rate'] })
    const forced = mergeEffect(raw, { emitters: [{ name: 'flames', rate: 10 }] }, { force: true })
    expect(forced.ok && (forced.raw.emitters as EffectRaw[])[0]!.rate).toBe(10)
    expect(forced.ok && forced.raw).not.toHaveProperty('hand')
    // The AI cannot write the record itself.
    const sneaky = mergeEffect(raw, { hand: { flames: [] } })
    expect(sneaky.ok && sneaky.raw.hand).toEqual({ flames: ['rate'] })
  })

  it('keeps a field inside a hand-set object, and lets a change that leaves the value alone through', () => {
    const raw = markHand(fire(), [{ emitter: 'flames', path: ['forces', 'turbulence'] }])
    const inner = mergeEffect(raw, { emitters: [{ name: 'flames', forces: { turbulence: 2, gravity: -3 } }] })
    expect(inner.ok && (inner.raw.emitters as EffectRaw[])[0]!.forces).toEqual({ gravity: -3, turbulence: 0.8 })
    const same = mergeEffect(raw, { emitters: [{ name: 'flames', forces: { turbulence: 0.8 } }] })
    expect(same.ok && same.kept).toEqual([])
  })

  it('a removed part takes its marks along', () => {
    const raw = markHand(fire(), [{ emitter: 'smoke', path: ['rate'] }, { emitter: 'flames', path: ['rate'] }])
    const without = { ...raw, emitters: (raw.emitters as EffectRaw[]).slice(0, 1) }
    expect(pruneHand(raw, without, false).hand).toEqual({ flames: ['rate'] })
  })

  it('names what a whole-file write lost: changed values, removed parts and dropped marks', () => {
    const raw = markHand(fire(), [{ emitter: 'flames', path: ['rate'] }, { emitter: 'smoke', path: ['color'] }, { emitter: null, path: ['loop'] }])
    expect(effectHandDropped(raw, raw)).toEqual([])
    // The same values written differently (a default written out) are not a loss.
    expect(effectHandDropped(raw, { ...raw, loop: true })).toEqual([])
    const rewritten = { ...fire(), emitters: [{ ...(fire().emitters as EffectRaw[])[0]!, rate: 90 }] }
    expect(effectHandDropped(raw, rewritten)).toEqual(['flames rate', 'smoke (removed)', 'loop (no longer marked as set by hand)'])
  })
})

describe('many hand-set fields, renaming parts and two changes at once', () => {
  it('a part with more marks than the format allows keeps every one protected, merged into the fields holding them', () => {
    const many = Array.from({ length: MAX_HAND_FIELDS + 5 }, (_, i) => `forces.f${i}`)
    const compact = compactHandFields(many)
    expect(compact.length).toBeLessThanOrEqual(MAX_HAND_FIELDS)
    expect(compact).toEqual(['forces'])
    // Marking past the limit never makes the file invalid, and a field inside a marked one counts as marked.
    let raw = fire()
    for (let i = 0; i < MAX_HAND_FIELDS + 10; i++) raw = markHand(raw, [{ emitter: 'flames', path: ['render', `k${i}`] }])
    expect((raw.hand as Record<string, string[]>).flames!.length).toBeLessThanOrEqual(MAX_HAND_FIELDS)
    expect(validateEffect(raw).ok).toBe(true)
    const kept = mergeEffect(raw, { emitters: [{ name: 'flames', render: { k3: 1 } }] })
    expect(kept.ok && kept.kept.length).toBeGreaterThan(0)
    // Deeper groups merge first, so the protection stays as narrow as it can.
    expect(compactHandFields(['a.b.c', 'a.b.d', 'a.e', 'x'], 3)).toEqual(['a.e', 'x', 'a.b'])
  })

  it('renames a part through set, keeping its hand marks and the chains that start it, then merges its fields', () => {
    const raw = markHand({ ...fire(), emitters: [{ ...(fire().emitters as EffectRaw[])[0]!, subEmitters: [{ on: 'death', emitter: 'smoke' }] }, (fire().emitters as EffectRaw[])[1]!] }, [{ emitter: 'smoke', path: ['rate'] }])
    const merged = mergeEffect(raw, { emitters: [{ name: 'smoke', rename: 'soot', rate: 9, color: '#333333' }] })
    expect(merged.ok).toBe(true)
    if (!merged.ok) return
    const parts = merged.raw.emitters as EffectRaw[]
    expect(parts.map((e) => e.name)).toEqual(['flames', 'soot'])
    expect(parts[0]!.subEmitters).toEqual([{ on: 'death', emitter: 'soot' }])
    expect(merged.raw.hand).toEqual({ soot: ['rate'] })
    // The hand-set rate stays; the color is changed; the rename counts as a change.
    expect(parts[1]!.rate).toBe(4)
    expect(parts[1]!.color).toBe('#333333')
    expect(merged.changed).toBe(2)
    expect(merged.kept.map((k) => k.target.emitter)).toEqual(['soot'])
    // Names in use, missing parts and empty names are refused.
    expect(mergeEffect(raw, { emitters: [{ name: 'smoke', rename: 'flames' }] })).toMatchObject({ ok: false })
    expect(mergeEffect(raw, { emitters: [{ name: 'nope', rename: 'x' }] })).toMatchObject({ ok: false })
    expect(mergeEffect(raw, { emitters: [{ name: 'smoke', rename: ' ' }] })).toMatchObject({ ok: false })
  })

  it("puts the editor's change on top of a whole-file write by someone else", () => {
    const base = fire()
    // The editor: flames rate 60 (marked), a new part, smoke removed.
    const ours = markHand({ ...base, emitters: [{ ...(base.emitters as EffectRaw[])[0]!, rate: 60 }, { name: 'sparks', rate: 5 }] }, [{ emitter: 'flames', path: ['rate'] }])
    // Claude: another color, flames spread, smoke rate.
    const theirs = { ...base, color: '#3080ff', emitters: [{ ...(base.emitters as EffectRaw[])[0]!, spread: 20 }, { ...(base.emitters as EffectRaw[])[1]!, rate: 9 }] }
    const out = rebaseEdit(base, ours, theirs)
    expect(out.color).toBe('#3080ff')
    const parts = out.emitters as EffectRaw[]
    expect(parts.map((e) => e.name)).toEqual(['flames', 'sparks'])
    expect(parts[0]).toMatchObject({ rate: 60, spread: 20 })
    expect(out.hand).toEqual({ flames: ['rate'] })
    expect(validateEffect(out).ok).toBe(true)
    // Nothing of the editor's: theirs as it is.
    expect(rebaseEdit(base, base, theirs)).toEqual(theirs)
  })
})

describe('sharing and copies', () => {
  it('counts the objects playing an effect', () => {
    const entities = [
      { id: 'a', components: { effect: { effect: 'effects/fire.effect.json' } } },
      { id: 'b', components: { effect: { effect: 'effects/fire.effect.json' } } },
      { id: 'c', components: { effect: { effect: 'builtin:campfire' } } },
      { id: 'd', components: {} },
    ]
    expect(effectUsers(entities, 'effects/fire.effect.json')).toEqual(['a', 'b'])
  })

  it('copies an effect under a new name and a free path', () => {
    const raw = fire()
    const copy = copyEffectRaw(raw, 'Fire copy')
    expect(copy.name).toBe('Fire copy')
    expect(copy.emitters).toEqual(raw.emitters)
    expect(copy.emitters).not.toBe(raw.emitters)
    expect(validateEffect(copy).ok).toBe(true)
    const taken = new Set(['effects/fire-copy.effect.json', 'effects/fire-copy-2.effect.json'])
    expect(freeEffectPathIn('effects', 'Fire copy', taken)).toBe('effects/fire-copy-3.effect.json')
  })
})

describe('old effect files', () => {
  it('every built-in source and a minimal old file still load and stay valid after an edit', () => {
    const sources: EffectRaw[] = [...BUILTIN_EFFECTS.map((b) => builtinEffectSource(b.id)!), { format: 'foliage.effect', emitters: [{ rate: 5 }] }]
    for (const source of sources) {
      expect(parseEffect(JSON.stringify(source)).ok).toBe(true)
      const name = Array.isArray(source.emitters) && typeof (source.emitters[0] as EffectRaw).name === 'string' ? ((source.emitters[0] as EffectRaw).name as string) : 'main'
      const edited = writeField(source, { emitter: name, path: ['spread'] }, 12)
      expect(validateEffect(edited).ok).toBe(true)
    }
  })
})

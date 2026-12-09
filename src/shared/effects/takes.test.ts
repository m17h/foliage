import { describe, expect, it } from 'vitest'
import { applyOps, markHand, readField, type EffectRaw, type FieldTarget } from './edit'
import { validateEffect, type Range } from './format'
import { BUILTIN_EFFECT_IDS, builtinEffectSource } from './library'
import { changedFields, hueWord, isPinned, keptTake, makeTakes, MAX_VARIANTS, niceNumber, patchTakes, pathsTouch, pinState, setPinned, TAKE_COUNT, takeTitle } from './takes'

const fire = (): EffectRaw => ({
  format: 'foliage.effect',
  version: 1,
  name: 'Fire',
  color: '#ff7a1f',
  emitters: [
    { name: 'flames', rate: 40, lifetime: [0.4, 0.8], speed: [0.6, 1.2], size: [0.3, 0.5], spread: 12, color: ['#fff2c0', '#ffa040', '#c03010'], forces: { gravity: -2, turbulence: 0.8 }, render: { shape: 'flame' } },
    { name: 'sparks', rate: 0, bursts: [{ time: 0, count: 20 }], lifetime: 0.6, speed: [2, 4], size: 0.05, color: '#ffd080', render: { shape: 'spark' } },
  ],
  light: { color: '#ff9440', intensity: 4 },
})

const builtins = () => BUILTIN_EFFECT_IDS.map((id) => ({ id, raw: builtinEffectSource(id) as EffectRaw }))
const pair = (r: Range): [number, number] => (typeof r === 'number' ? [r, r] : [r[0], r[1]])

describe('takes', () => {
  it('are the same for the same seed and different for another', () => {
    const a = makeTakes(fire(), { seed: 7 })
    const b = makeTakes(fire(), { seed: 7 })
    const c = makeTakes(fire(), { seed: 8 })
    expect(a).toHaveLength(TAKE_COUNT)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(JSON.stringify(a.map((t) => t.raw))).not.toBe(JSON.stringify(c.map((t) => t.raw)))
    // Each take says what it changed, and they differ from each other.
    for (const t of a) expect(t.words.length).toBeGreaterThanOrEqual(1)
    expect(new Set(a.map((t) => JSON.stringify(t.raw))).size).toBe(a.length)
  })

  it('never change the effect they are made from', () => {
    for (const { raw } of builtins()) {
      const before = JSON.stringify(raw)
      makeTakes(raw, { seed: 3, amount: 1 })
      expect(JSON.stringify(raw)).toBe(before)
    }
  })

  it('make valid effects within bounds for every built-in, at every amount', () => {
    for (const { id, raw } of builtins()) {
      const doc = validateEffect(raw)
      expect(doc.ok, id).toBe(true)
      if (!doc.ok) continue
      for (const amount of [0.1, 0.5, 1]) {
        for (const take of makeTakes(raw, { seed: 11, amount })) {
          const next = validateEffect(take.raw)
          expect(next.ok, `${id} take ${take.index}`).toBe(true)
          if (!next.ok) continue
          // Only the aspects takes may change, and within their reach.
          for (const op of take.ops) expect(['color', 'palette', 'colorVariation', 'render', 'beam', 'light', 'forces', 'speed', 'size', 'lifetime', 'rate', 'ratePerMeter', 'bursts', 'max', 'spread'], `${id}: ${op.path.join('.')}`).toContain(op.path[0])
          const reach = 2.4 ** amount + 1e-6
          next.doc.emitters.forEach((e, i) => {
            const was = doc.doc.emitters[i]!
            expect(e.name).toBe(was.name)
            for (const field of ['speed', 'size', 'lifetime'] as const) {
              const [a0, a1] = pair(was[field])
              const [b0, b1] = pair(e[field])
              if (a1 > 0.01) expect(b1 / a1, `${id} ${e.name} ${field}`).toBeLessThanOrEqual(reach * 1.05)
              if (a1 > 0.01) expect(b1 / a1, `${id} ${e.name} ${field}`).toBeGreaterThanOrEqual(1 / reach / 1.05)
              expect(b0).toBeGreaterThanOrEqual(0)
              void a0
            }
            if (was.rate > 2) expect(e.rate / was.rate).toBeLessThanOrEqual(reach * 1.05)
            if (was.rate > 2) expect(e.rate / was.rate).toBeGreaterThanOrEqual(1 / reach / 1.05)
            expect(Math.abs(e.spread - was.spread)).toBeLessThanOrEqual(35 * amount + 0.5)
            expect(e.max).toBeGreaterThanOrEqual(was.max)
            // What a take never touches.
            expect(e.render.shape).toBe(was.render.shape)
            expect(e.render.blend).toBe(was.render.blend)
            expect(e.opacity).toEqual(was.opacity)
            expect(e.subEmitters).toEqual(was.subEmitters)
          })
          expect(next.doc.pixel).toEqual(doc.doc.pixel)
          expect(next.doc.loop).toBe(doc.doc.loop)
          expect(next.doc.duration).toBe(doc.doc.duration)
        }
      }
    }
  })

  it('no two takes in a strip change the same things the same way, for every built-in and several seeds', () => {
    for (const id of BUILTIN_EFFECT_IDS) {
      for (const seed of [1, 7, 12345]) {
        const said = makeTakes(builtinEffectSource(id)!, { seed }).map((t) => [...t.words].sort().join(', '))
        expect(new Set(said).size, `${id} seed ${seed}: ${said.join(' / ')}`).toBe(said.length)
      }
    }
  })

  it('a bigger amount changes more', () => {
    const spread = (amount: number) => {
      let total = 0
      for (let seed = 1; seed <= 20; seed++) {
        for (const t of makeTakes(fire(), { seed, amount })) {
          const size = readField(t.raw, { emitter: 'flames', path: ['size'] }) as [number, number]
          total += Math.abs(Math.log(size[1] / 0.5))
        }
      }
      return total
    }
    expect(spread(1)).toBeGreaterThan(spread(0.2) * 2)
  })

  it('never change fields set by hand or pinned, for every built-in', () => {
    const targets: FieldTarget[] = [
      { emitter: null, path: ['color'] },
      { emitter: null, path: ['light', 'color'] },
    ]
    for (const { id, raw } of builtins()) {
      const doc = validateEffect(raw)
      if (!doc.ok) continue
      // Every second part has everything a take changes pinned; the effect's colors too.
      const pins = [...targets]
      doc.doc.emitters.forEach((e, i) => {
        if (i % 2 === 0) for (const f of ['color', 'palette', 'colorVariation', 'forces', 'speed', 'size', 'lifetime', 'rate', 'ratePerMeter', 'bursts', 'max', 'spread', 'render.trail', 'beam']) pins.push({ emitter: e.name, path: f.split('.') })
      })
      const pinned = markHand(raw, pins)
      for (const take of makeTakes(pinned, { seed: 5, amount: 1 })) {
        for (const op of take.ops) expect(isPinned(pinned, op), `${id}: ${op.emitter}/${op.path.join('.')}`).toBe(false)
        for (const t of pins) expect(JSON.stringify(readField(take.raw, t)), `${id}: ${t.emitter}/${t.path.join('.')}`).toBe(JSON.stringify(readField(pinned, t)))
      }
    }
  })

  it('a pin on an object keeps what is inside it, and one inside it keeps the object', () => {
    const raw = markHand(fire(), [{ emitter: 'flames', path: ['forces'] }])
    expect(isPinned(raw, { emitter: 'flames', path: ['forces', 'turbulence'] })).toBe(true)
    expect(isPinned(raw, { emitter: 'flames', path: ['forces', 'turbulence', 'strength'] })).toBe(true)
    expect(isPinned(raw, { emitter: 'sparks', path: ['forces', 'turbulence'] })).toBe(false)
    const inner = markHand(fire(), [{ emitter: 'flames', path: ['forces', 'turbulence', 'scale'] }])
    expect(isPinned(inner, { emitter: 'flames', path: ['forces', 'turbulence'] })).toBe(true)
    expect(pathsTouch('forces.turbulence', 'forces.turbulenceX')).toBe(false)
    for (let seed = 1; seed < 30; seed++) {
      for (const t of makeTakes(raw, { seed })) expect(readField(t.raw, { emitter: 'flames', path: ['forces'] })).toEqual({ gravity: -2, turbulence: 0.8 })
    }
  })

  it('with everything pinned, there are no takes', () => {
    const all = setPinned(fire(), [
      { emitter: null, path: ['color'] },
      { emitter: null, path: ['light'] },
      ...['flames', 'sparks'].flatMap((e) => ['color', 'forces', 'speed', 'size', 'lifetime', 'rate', 'bursts', 'spread', 'max'].map((f) => ({ emitter: e, path: [f] }))),
    ], true)
    expect(makeTakes(all, { seed: 1 })).toEqual([])
  })

  it('keep to the palette when there is one', () => {
    const palette = ['#000000', '#5a2010', '#c03010', '#ff7a1f', '#ffd080', '#fff2c0', '#2050c0', '#60a0ff', '#c0e0ff']
    const takes = makeTakes(fire(), { seed: 2, amount: 1, palette })
    const recolored = takes.filter((t) => t.ops.some((op) => op.path[0] === 'color'))
    expect(recolored.length).toBeGreaterThan(0)
    for (const t of recolored) {
      for (const op of t.ops.filter((o) => o.path[0] === 'color' || o.path[1] === 'color')) {
        const colors = typeof op.value === 'string' ? [op.value] : (op.value as string[])
        for (const c of colors) expect(palette).toContain(c)
      }
    }
  })

  it('leave a gray effect gray', () => {
    const smoke: EffectRaw = { format: 'foliage.effect', version: 1, name: 'Smoke', color: '#6a6a6c', emitters: [{ name: 'smoke', rate: 6, color: ['#4a4a4c', '#7c7c7e'], render: { shape: 'smoke', blend: 'normal' } }] }
    for (let seed = 1; seed < 20; seed++) for (const t of makeTakes(smoke, { seed })) expect(t.ops.some((op) => op.path[0] === 'color')).toBe(false)
  })

  it('name what changed in plain words', () => {
    expect(hueWord(220)).toBe('bluer')
    expect(hueWord(30)).toBe('more orange')
    expect(hueWord(350)).toBe('redder')
    expect(takeTitle(['bluer', 'faster'])).toBe('Bluer, faster')
    expect(takeTitle([])).toBe('A take')
  })
})

describe('pins', () => {
  it('pin and unpin fields in the hand record, and say how many of a group are pinned', () => {
    const raw = fire()
    const speed = { emitter: 'flames', path: ['speed'] }
    const size = { emitter: 'flames', path: ['size'] }
    const pinned = setPinned(raw, [speed], true)
    expect(pinned.hand).toEqual({ flames: ['speed'] })
    expect(pinState(pinned, [speed, size])).toBe('some')
    expect(pinState(setPinned(pinned, [size], true), [speed, size])).toBe('all')
    expect(pinState(raw, [speed, size])).toBe('none')
    // Unpinning the last one leaves no hand record behind; the file is as it was.
    expect(setPinned(pinned, [speed], false)).toEqual(raw)
    // Unpinning a field takes away a mark on the object holding it.
    const held = markHand(raw, [{ emitter: 'flames', path: ['forces'] }])
    expect(setPinned(held, [{ emitter: 'flames', path: ['forces', 'gravity'] }], false).hand).toBeUndefined()
    // Pinning what a mark already covers adds nothing.
    expect(setPinned(held, [{ emitter: 'flames', path: ['forces', 'gravity'] }], true).hand).toEqual({ flames: ['forces'] })
  })
})

describe('changed fields', () => {
  it('lists the fields that differ, per part, as the editor marks them', () => {
    const raw = fire()
    const next = applyOps(raw, [
      { emitter: 'flames', path: ['forces', 'turbulence'], value: 1.5 },
      { emitter: 'flames', path: ['color'], value: ['#ffffff', '#3060ff'] },
      { emitter: null, path: ['light', 'color'], value: '#4080ff' },
      { emitter: 'sparks', path: ['bursts'], value: [{ time: 0, count: 30 }] },
    ])
    const keys = changedFields(raw, { ...next, emitters: [...(next.emitters as unknown[]), { name: 'new', rate: 3 }], hand: { flames: ['rate'] } }).map((t) => `${t.emitter ?? '@'}/${t.path.join('.')}`)
    expect(keys.sort()).toEqual(['@/light.color', 'flames/color', 'flames/forces.turbulence', 'sparks/bursts'])
  })
})

describe("Claude's takes", () => {
  it('merge each variant on its own, keep hand-set values, write nothing', () => {
    const raw = markHand(fire(), [{ emitter: 'flames', path: ['rate'] }])
    const before = JSON.stringify(raw)
    const takes = patchTakes(raw, [
      { emitters: [{ name: 'flames', rate: 80, color: ['#ffffff', '#3060ff'] }] },
      { emitters: [{ name: 'sparks', speed: [4, 8] }] },
      { emitters: 'nope' },
    ])
    expect(JSON.stringify(raw)).toBe(before)
    expect(takes).toHaveLength(3)
    const [a, b, c] = takes
    expect(a!.ok && readField(a!.raw, { emitter: 'flames', path: ['rate'] })).toBe(40) // set by hand: kept
    expect(a!.ok && a!.kept.length).toBe(1)
    expect(a!.ok && readField(a!.raw, { emitter: 'flames', path: ['color'] })).toEqual(['#ffffff', '#3060ff'])
    expect(b!.ok && readField(b!.raw, { emitter: 'sparks', path: ['speed'] })).toEqual([4, 8])
    expect(c!.ok).toBe(false)
    // At most six.
    expect(patchTakes(raw, Array.from({ length: 9 }, () => ({ duration: 3 })))).toHaveLength(MAX_VARIANTS)
  })

  it('a kept take marks what it changed as set by hand, and keeps the marks already there', () => {
    const raw = markHand(fire(), [{ emitter: 'flames', path: ['rate'] }])
    const take = makeTakes(raw, { seed: 4 })[0]!
    const kept = keptTake(raw, take.raw)
    for (const op of take.ops) expect(isPinned(kept, op)).toBe(true)
    expect(isPinned(kept, { emitter: 'flames', path: ['rate'] })).toBe(true)
    // Its values are the take's.
    expect(JSON.stringify({ ...kept, hand: undefined })).toBe(JSON.stringify({ ...take.raw, hand: undefined }))
  })
})

describe('changed fields of an object a take added', () => {
  it('lists the fields inside it, not the whole object', () => {
    const raw = fire()
    const next = applyOps(raw, [{ emitter: 'sparks', path: ['forces', 'turbulence'], value: 0.4 }])
    expect(changedFields(raw, next)).toEqual([{ emitter: 'sparks', path: ['forces', 'turbulence'] }])
    expect(changedFields(next, raw)).toEqual([{ emitter: 'sparks', path: ['forces', 'turbulence'] }])
  })
})

describe('numbers in takes', () => {
  it('are written as a person would: two significant digits', () => {
    expect(niceNumber(0.03341)).toBe(0.033)
    expect(niceNumber(0.1352)).toBe(0.14)
    expect(niceNumber(2.371)).toBe(2.4)
    expect(niceNumber(45.6)).toBe(46)
    expect(niceNumber(1234.4)).toBe(1234)
    expect(niceNumber(0)).toBe(0)
    for (const t of makeTakes(fire(), { seed: 21, amount: 1 })) {
      for (const op of t.ops) {
        const values = typeof op.value === 'number' ? [op.value] : Array.isArray(op.value) && op.value.every((v) => typeof v === 'number') ? (op.value as number[]) : []
        for (const v of values) expect(v).toBe(niceNumber(v))
      }
    }
  })
})

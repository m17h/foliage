import { describe, expect, it } from 'vitest'
import { applyOps, type EffectRaw } from './edit'
import { validateEffect } from './format'
import { builtinEffectSource } from './library'
import {
  addBurstOps,
  addChainOps,
  addPart,
  addParts,
  blankPart,
  burstsOf,
  chainedOnlyBy,
  chainTargets,
  chainsOf,
  duplicatePart,
  freePartName,
  movePart,
  partNameProblem,
  partNames,
  partWithChain,
  removeBurstOps,
  removeChainOps,
  removePart,
  renamePart,
  setBurstOps,
  setChainOps,
} from './parts'

/** A firework: a rocket that bursts into stars, which leave glitter; plus a separate smoke part. */
const firework = (): EffectRaw => ({
  format: 'foliage.effect',
  name: 'Firework',
  loop: false,
  emitters: [
    { name: 'rocket', rate: 0, bursts: [{ time: 0, count: 1 }], subEmitters: [{ on: 'death', emitter: 'stars', count: 40 }] },
    { name: 'stars', rate: 0, subEmitters: [{ on: 'death', emitter: 'glitter', count: 3 }] },
    { name: 'glitter', rate: 0 },
    { name: 'smoke', rate: 5 },
  ],
  hand: { stars: ['count'], '@effect': ['loop'] },
})

const valid = (raw: EffectRaw | null) => {
  expect(raw).not.toBe(null)
  const result = validateEffect(raw)
  expect(result.ok, result.ok ? '' : result.error).toBe(true)
  return raw!
}

describe('effect parts', () => {
  it('free names count up', () => {
    expect(freePartName(['sparks'], 'sparks')).toBe('sparks 2')
    expect(freePartName(['sparks', 'sparks 2'], 'sparks 2')).toBe('sparks 3')
    expect(freePartName([], '  ')).toBe('part')
  })

  it('adds a blank part after the chosen one, under a free name', () => {
    const { raw, name } = addPart(firework(), blankPart('smoke', '#ff8800'), 'rocket')
    valid(raw)
    expect(name).toBe('smoke 2')
    expect(partNames(raw)).toEqual(['rocket', 'smoke 2', 'stars', 'glitter', 'smoke'])
  })

  it('copies a part from another effect with the parts it starts, links following the new names', () => {
    const source = firework()
    const incoming = partWithChain(source, 'stars')
    expect(incoming.map((p) => p.name)).toEqual(['stars', 'glitter'])
    const target: EffectRaw = { format: 'foliage.effect', emitters: [{ name: 'stars', rate: 3 }] }
    const { raw, names } = addParts(target, incoming)
    valid(raw)
    expect(names).toEqual(['stars 2', 'glitter'])
    expect(chainsOf(raw, 'stars 2')).toEqual([{ on: 'death', emitter: 'glitter', count: 3 }])
  })

  it('copies every built-in part into a blank effect as a valid effect', () => {
    for (const id of ['firework', 'campfire', 'explosion', 'water-splash']) {
      const source = builtinEffectSource(id)!
      for (const name of partNames(source)) valid(addParts({ format: 'foliage.effect', emitters: [{ name: 'main' }] }, partWithChain(source, name)).raw)
    }
  })

  it('duplicates a part right after it, starting the same parts', () => {
    const result = duplicatePart(firework(), 'rocket')!
    valid(result.raw)
    expect(result.name).toBe('rocket 2')
    expect(partNames(result.raw).slice(0, 2)).toEqual(['rocket', 'rocket 2'])
    expect(chainsOf(result.raw, 'rocket 2')).toEqual(chainsOf(result.raw, 'rocket'))
  })

  it('renames a part where other parts start it, and its hand marks', () => {
    const raw = valid(renamePart(firework(), 'stars', 'sparkles'))
    expect(partNames(raw)).toContain('sparkles')
    expect(chainsOf(raw, 'rocket')[0]!.emitter).toBe('sparkles')
    expect(raw.hand).toEqual({ sparkles: ['count'], '@effect': ['loop'] })
    expect(renamePart(firework(), 'stars', 'smoke')).toBe(null)
    expect(partNameProblem(firework(), 'stars', '')).toMatch(/needs a name/)
    expect(partNameProblem(firework(), 'stars', 'smoke')).toMatch(/Another part/)
  })

  it('removing a part that others start drops their links, so the effect stays valid', () => {
    const raw = valid(removePart(firework(), 'stars'))
    expect(partNames(raw)).toEqual(['rocket', 'glitter', 'smoke'])
    expect(chainsOf(raw, 'rocket')).toEqual([])
    expect((raw.emitters as EffectRaw[])[0]).not.toHaveProperty('subEmitters')
  })

  it("removing a part takes away the hand mark of a chain list it emptied, and keeps the others' marks", () => {
    const marked = { ...firework(), hand: { rocket: ['subEmitters', 'rate'], smoke: ['size'] } }
    const raw = valid(removePart(marked, 'stars'))
    expect(raw.hand).toEqual({ rocket: ['rate'], smoke: ['size'] })
    // A chain list that keeps a link keeps its mark.
    const two = applyOps(marked, [{ emitter: 'rocket', path: ['subEmitters'], value: [{ emitter: 'stars' }, { emitter: 'smoke' }] }])
    expect(valid(removePart(two, 'stars')).hand).toEqual({ rocket: ['subEmitters', 'rate'], smoke: ['size'] })
  })

  it('removing a part with its chained parts takes only the parts nothing else starts', () => {
    expect(chainedOnlyBy(firework(), 'rocket')).toEqual(['stars', 'glitter'])
    const raw = valid(removePart(firework(), 'rocket', { withChained: true }))
    expect(partNames(raw)).toEqual(['smoke'])
    // glitter is also started by smoke: it stays.
    const shared = applyOps(firework(), [{ emitter: 'smoke', path: ['subEmitters'], value: [{ emitter: 'glitter' }] }])
    expect(chainedOnlyBy(shared, 'rocket')).toEqual(['stars'])
    expect(partNames(valid(removePart(shared, 'rocket', { withChained: true })))).toEqual(['glitter', 'smoke'])
  })

  it('never removes the last part', () => {
    expect(removePart({ format: 'foliage.effect', emitters: [{ name: 'main' }] }, 'main')).toBe(null)
  })

  it('reorders parts', () => {
    expect(partNames(movePart(firework(), 'smoke', 0))).toEqual(['smoke', 'rocket', 'stars', 'glitter'])
    expect(partNames(movePart(firework(), 'rocket', 99))).toEqual(['stars', 'glitter', 'smoke', 'rocket'])
  })

  it('chains only to parts that do not loop back', () => {
    const raw = firework()
    // glitter is started (through stars) by rocket: it cannot start rocket or stars.
    expect(chainTargets(raw, 'glitter')).toEqual(['smoke'])
    expect(chainTargets(raw, 'smoke')).toEqual(['rocket', 'stars', 'glitter'])
    const added = applyOps(raw, addChainOps(raw, 'smoke', 'collide')!)
    valid(added)
    expect(chainsOf(added, 'smoke')).toEqual([{ on: 'collide', emitter: 'rocket', count: 10 }])
    const changed = applyOps(added, setChainOps(added, 'smoke', 0, { emitter: 'glitter', count: [2, 4], chance: 0.5 }))
    valid(changed)
    expect(chainsOf(changed, 'smoke')).toEqual([{ on: 'collide', emitter: 'glitter', count: [2, 4], chance: 0.5 }])
    const removed = applyOps(changed, removeChainOps(changed, 'smoke', 0))
    expect((removed.emitters as EffectRaw[])[3]).not.toHaveProperty('subEmitters')
    // A part that can start nothing more gets no chain.
    expect(addChainOps({ format: 'foliage.effect', emitters: [{ name: 'main' }] }, 'main')).toBe(null)
  })

  it('edits a part\'s bursts, leaving defaults out of the file', () => {
    let raw = firework()
    raw = applyOps(raw, addBurstOps(raw, 'rocket')!)
    expect(burstsOf(raw, 'rocket')).toEqual([{ time: 0, count: 1 }, { time: 0.25, count: 1 }])
    raw = applyOps(raw, setBurstOps(raw, 'rocket', 1, { count: 30, cycles: 3, interval: 0.2, chance: 1 }))
    valid(raw)
    expect(burstsOf(raw, 'rocket')[1]).toEqual({ time: 0.25, count: 30, cycles: 3, interval: 0.2 })
    raw = applyOps(raw, setBurstOps(raw, 'rocket', 1, { cycles: 1 }))
    expect(burstsOf(raw, 'rocket')[1]).toEqual({ time: 0.25, count: 30, interval: 0.2 })
    raw = applyOps(raw, removeBurstOps(raw, 'rocket', 0))
    raw = applyOps(raw, removeBurstOps(raw, 'rocket', 0))
    expect((raw.emitters as EffectRaw[])[0]).not.toHaveProperty('bursts')
    // A first burst on a part without any starts the cycle with 10.
    expect(burstsOf(applyOps(raw, addBurstOps(raw, 'smoke')!), 'smoke')).toEqual([{ time: 0, count: 10 }])
  })
})

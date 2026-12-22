import { describe, expect, it } from 'vitest'
import { applySets } from './edit'
import { readUiDoc, type UiDoc } from './format'
import { keepHandFields, revertStep } from './merge'
import { ownNodeFor, ownScreen, ownScreenOf } from './own'

const base = (): UiDoc => {
  const r = readUiDoc({
    format: 'foliage.ui',
    version: 1,
    name: 'Shop',
    nodes: [
      { id: 'panel', type: 'panel', place: { at: 'center', x: 0, y: 0, size: 1 }, children: [
        { id: 'title', type: 'text', text: 'Shop' },
        { id: 'buy', type: 'button', text: 'Buy', action: { do: 'event', name: 'buy' } },
        { id: 'close', type: 'button', text: 'Back', action: { do: 'close' } },
      ] },
    ],
  })
  if (!r.ok) throw new Error(r.error)
  return r.doc
}

const byHand = (doc: UiDoc, sets: Parameters<typeof applySets>[1]) => {
  const r = applySets(doc, sets, { byHand: true, force: true })
  expect(r.errors).toEqual([])
  return r.doc
}

describe('keepHandFields', () => {
  it('puts back what the user set by hand over a version from outside, and keeps the rest of it', () => {
    const ours = byHand(base(), [{ node: 'buy', text: 'Buy now' }, { node: 'panel', place: { at: 'top', x: 2, y: -3, size: 1.2 } }])
    // Claude rewrote the file: another title, and (by mistake) the old button text and place.
    const theirs = applySets(base(), [{ node: 'title', text: 'Potion shop' }]).doc
    const merged = keepHandFields(theirs, ours)
    expect(merged).not.toBe(theirs)
    const nodes = merged.nodes[0]!
    expect(nodes.children!.find((n) => n.id === 'title')!.text).toBe('Potion shop')
    expect(nodes.children!.find((n) => n.id === 'buy')!.text).toBe('Buy now')
    expect(nodes.place).toEqual({ at: 'top', x: 2, y: -3, size: 1.2 })
    expect(merged.hand).toEqual({ buy: ['text'], panel: ['place'] })
  })

  it('puts back only the style keys the user set by hand, and keeps the other style keys Claude set', () => {
    const ours = byHand(base(), [{ node: 'buy', style: { textSize: 1.5 } }])
    expect(ours.hand).toEqual({ buy: ['style.textSize'] })
    const theirs = applySets(base(), [{ node: 'buy', style: { accentColor: '#22aa44', textSize: 1 } }]).doc
    const merged = keepHandFields(theirs, ours)
    expect(merged.nodes[0]!.children!.find((n) => n.id === 'buy')!.style).toEqual({ accentColor: '#22aa44', textSize: 1.5 })
    expect(merged.hand).toEqual({ buy: ['style.textSize'] })
    // An older file's whole-style mark keeps the whole style.
    const old = { ...ours, hand: { buy: ['style'] } }
    expect(keepHandFields(theirs, old).nodes[0]!.children!.find((n) => n.id === 'buy')!.style).toEqual({ textSize: 1.5 })
  })

  it('leaves a version alone when nothing was set by hand, and lets removed parts go', () => {
    const theirs = applySets(base(), [{ node: 'buy', remove: true }]).doc
    expect(keepHandFields(theirs, base())).toBe(theirs)
    const ours = byHand(base(), [{ node: 'buy', text: 'Buy now' }])
    const merged = keepHandFields(theirs, ours)
    expect(JSON.stringify(merged)).not.toContain('buy')
  })
})

describe('revertStep', () => {
  it('is the document before the step when nothing changed it since', () => {
    const before = base()
    const after = byHand(before, [{ node: 'buy', text: 'Buy now' }])
    expect(revertStep(after, after, before)).toEqual(before)
    // Redo is the same the other way round.
    expect(revertStep(before, before, after)).toEqual(after)
  })

  it('takes back only what the step changed when Claude changed other things since', () => {
    const before = base()
    const after = byHand(before, [{ node: 'panel', place: { at: 'top', x: 0, y: 0, size: 1.5 } }])
    // Then Claude retitled the shop.
    const now = applySets(after, [{ node: 'title', text: 'Potion shop' }]).doc
    const undone = revertStep(now, after, before)
    expect(undone.nodes[0]!.place).toEqual(before.nodes[0]!.place)
    expect(undone.nodes[0]!.children![0]!.text).toBe('Potion shop')
    expect(undone.hand?.panel).toBeUndefined()
  })

  it('keeps a field changed again since (by someone else) and puts an order back', () => {
    const before = base()
    const after = byHand(before, [{ node: 'buy', text: 'Buy now' }])
    const now = applySets(after, [{ node: 'buy', text: 'Buy one' }], { force: true }).doc
    expect(revertStep(now, after, before).nodes[0]!.children![1]!.text).toBe('Buy one')
    const swapped = JSON.parse(JSON.stringify(before)) as UiDoc
    swapped.nodes[0]!.children!.reverse()
    const back = revertStep(swapped, swapped, before)
    expect(back.nodes[0]!.children!.map((n) => n.id)).toEqual(['title', 'buy', 'close'])
  })
})

describe('making a built-in screen one’s own keeps what was selected', () => {
  const inputs = { rules: { titleText: 'Capsule rings', startText: 'Go!' }, hud: null, style: null, projectName: 'Capsule rings' }
  it('finds the node of the piece clicked on the built-in card', () => {
    const doc = ownScreen('title', inputs)
    expect(ownNodeFor(doc, { part: 'card', param: 'startText' })).toBe('start')
    expect(ownNodeFor(doc, { part: 'card', param: 'titleText' })).toBe('title')
    expect(ownNodeFor(doc, { part: 'card' })).toBe('card')
    expect(ownNodeFor(doc, { part: 'card', param: 'nothingLikeThis' })).toBe('card')
    const pause = ownScreen('pause', inputs)
    expect(ownNodeFor(pause, { part: 'card', param: 'pauseText' })).toBe('title')
    expect(ownNodeFor(pause, { part: 'card', param: 'resumeText' })).toBe('resume')
    expect(ownNodeFor(ownScreen('hud', inputs), { part: 'hud' })).toBe('hud')
  })

  it('knows which screens can be one’s own', () => {
    expect(ownScreenOf({ part: 'card', screen: 'title' })).toBe('title')
    expect(ownScreenOf({ part: 'card', screen: 'lose' })).toBe('lose')
    expect(ownScreenOf({ part: 'card', screen: 'settings' })).toBeNull()
    expect(ownScreenOf({ part: 'hud' })).toBe('hud')
    expect(ownScreenOf({ part: 'prompt' })).toBeNull()
  })
})

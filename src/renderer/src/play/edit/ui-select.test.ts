import { describe, expect, it } from 'vitest'
import type { UiHit } from '@shared/play'
import { outerHit, sameUi, uiClickTarget } from './ui-select'

const rect = { x: 10, y: 10, width: 50, height: 20 }
const start: UiHit = { kind: 'part', part: 'card', screen: 'title', choice: 2, param: 'startText', label: '“Start” button on the title screen', rect, text: 'Start', outer: { part: 'card', label: 'The title screen', rect: { x: 0, y: 0, width: 300, height: 200 } } }
const count: UiHit = { kind: 'node', doc: 'ui/hud.ui.json', node: 'count', label: 'count', rect, outer: { node: 'score', label: 'score', rect: { x: 0, y: 0, width: 200, height: 40 } } }

describe('clicking the game’s UI', () => {
  it('selects a button at once, and words the whole card first, then the words', () => {
    expect(uiClickTarget(start, null)).toBe(start)
    const title: UiHit = { ...start, choice: undefined, param: 'titleText', text: 'Capsule rings' }
    const first = uiClickTarget(title, null)
    expect(first).toMatchObject({ kind: 'part', part: 'card', screen: 'title' })
    expect(first.param).toBeUndefined()
    expect(first.rect.width).toBe(300)
    expect(uiClickTarget(title, first)).toBe(title)
    // Another part of the same card, with one part chosen: that part.
    expect(uiClickTarget(title, start)).toBe(title)
  })

  it('selects a document’s button at once when its document is read', () => {
    const buy: UiHit = { ...count, node: 'buy' }
    expect(uiClickTarget(buy, null, (h) => (h.node === 'buy' ? 'button' : 'text'))).toBe(buy)
    expect(uiClickTarget(count, null, (h) => (h.node === 'buy' ? 'button' : 'text')).node).toBe('score')
    expect(uiClickTarget(buy, null).node).toBe('score')
  })

  it('does the same for a UI document’s top-level node', () => {
    const first = uiClickTarget(count, null)
    expect(first).toMatchObject({ kind: 'node', doc: 'ui/hud.ui.json', node: 'score' })
    expect(uiClickTarget(count, first)).toBe(count)
    // A piece without anything around it is itself.
    const whole: UiHit = { kind: 'part', part: 'hud', label: 'HUD', rect }
    expect(uiClickTarget(whole, null)).toBe(whole)
    expect(outerHit(whole)).toBeNull()
    expect(sameUi(outerHit(count), first)).toBe(true)
  })
})

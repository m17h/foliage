import { describe, expect, it } from 'vitest'
import { evalCondition, fillTemplate, formatValue, parseCondition, parsePath, parseTemplate, type BindPath } from './bind'
import { checkUiDoc, findNode, parseUiDoc, readUiDoc, serializeUiDoc, UI_ACTIONS, upgradeUiDoc, type UiDoc } from './format'
import { applySets, describeRefused, DOC_KEY, freeId, handDropped } from './edit'
import { OWN_SCREENS, ownScreen } from './own'
import { newScreenPath, UI_TEMPLATES, uiTemplate } from './templates'

const values: Record<string, unknown> = {
  'inventory.gold': 7,
  'player.health': 2,
  'player.maxHealth': 5,
  'settings.mode': 'hard',
  'rules.saved': true,
  'rules.checkpoint': false,
  'rules.time': 65,
  'settings.volume.music': 0.55,
  'data.name': 'Ada',
}
const read = (p: BindPath) => values[p.text]
const cond = (text: string) => {
  const c = parseCondition(text)
  if (!c.ok) throw new Error(c.error)
  return evalCondition(c.value, read)
}

const shop: UiDoc = {
  format: 'foliage.ui',
  version: 1,
  name: 'Shop',
  layer: 'screen',
  pauses: true,
  backdrop: '#0b0814aa',
  look: 'game',
  style: { textSize: 1.1 },
  focus: 'buy',
  back: { do: 'close' },
  nodes: [
    {
      id: 'panel',
      type: 'panel',
      place: { at: 'center', x: 0, y: 0, size: 1 },
      width: '40%',
      children: [
        { id: 'title', type: 'text', text: 'Shop', role: 'title', style: { textSize: 1.6, font: 'display' } },
        { id: 'gold', type: 'text', text: 'Gold: {inventory.gold}' },
        { id: 'hp', type: 'bar', value: 'player.health', max: 'player.maxHealth' },
        { id: 'buy', type: 'button', text: 'Buy potion (5)', visible: 'inventory.gold >= 5', action: [{ do: 'event', name: 'buy', payload: 'potion' }, { do: 'sound', id: 'builtin:ui-click' }] },
        { id: 'music', type: 'slider', value: 'settings.volume.music', action: { do: 'set', path: 'settings.volume.music' } },
        { id: 'close', type: 'button', text: 'Back', action: { do: 'close' } },
      ],
    },
  ],
  hand: { buy: ['text', 'place'] },
}

describe('UI document bindings', () => {
  it('reads paths, formats and text with values', () => {
    expect(parsePath('inventory.gold').ok).toBe(true)
    const t = parseTemplate('Gold: {inventory.gold} · {rules.time|clock} · {settings.volume.music|percent} · {{x}}')
    expect(t.ok).toBe(true)
    if (t.ok) expect(fillTemplate(t.value, read)).toBe('Gold: 7 · 1:05 · 55% · {x}')
    expect(formatValue(3.14159, { decimals: 1 })).toBe('3.1')
    expect(formatValue(true, null)).toBe('On')
  })

  it('evaluates conditions: paths, comparisons, !, and/or, parentheses', () => {
    expect(cond('inventory.gold >= 5')).toBe(true)
    expect(cond('inventory.gold > 7')).toBe(false)
    expect(cond("settings.mode == 'hard' and !rules.checkpoint")).toBe(true)
    expect(cond('rules.checkpoint or (player.health < 3 and rules.saved)')).toBe(true)
    expect(cond('not rules.saved')).toBe(false)
    expect(cond('data.missing')).toBe(false)
    expect(cond('data.name == "Ada"')).toBe(true)
  })

  it('refuses anything that is not a path, a literal or the allowed operators (never runs code)', () => {
    for (const bad of ['alert(1)', 'inventory.gold + 1', 'window.close', 'inventory.gold = 5', 'player.health && fetch("x")', '`x`', 'a => b', '(inventory.gold']) {
      const r = parseCondition(bad)
      expect(r.ok, bad).toBe(false)
    }
    const call = parseCondition('inventory.gold >= max(1)')
    expect(!call.ok && call.error).toMatch(/calls are not allowed/)
    const t = parseTemplate('Hi {constructor.constructor("x")()}')
    expect(t.ok).toBe(false)
    expect(parsePath('window.document').ok).toBe(false)
    expect(parsePath('inventory').ok).toBe(false)
  })
})

describe('UI document format', () => {
  it('round-trips: what is written is read back the same', () => {
    const text = serializeUiDoc(shop)
    const first = parseUiDoc(text)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const again = parseUiDoc(serializeUiDoc(first.doc))
    expect(again.ok && again.doc).toEqual(first.doc)
    expect(first.doc.nodes[0]!.children!.map((n) => n.id)).toEqual(['title', 'gold', 'hp', 'buy', 'music', 'close'])
    expect(first.doc.hand).toEqual({ buy: ['text', 'place'] })
  })

  it('accepts boolean totals and showNames on counters only', () => {
    const doc = ownScreen('hud', { rules: null, hud: null, style: null, projectName: '' })
    expect(findNode(doc, 'counters')).toEqual({ id: 'counters', type: 'counters', counters: ['coins', 'keys'] })
    const edit = applySets(doc, [{ node: 'counters', totals: false, showNames: true }])
    expect(edit.changed).toEqual(['counters.totals', 'counters.showNames'])
    const result = parseUiDoc(serializeUiDoc(edit.doc))
    expect(result.ok && result.warnings).toEqual([])
    expect(result.ok && findNode(result.doc, 'counters')).toMatchObject({ totals: false, showNames: true })
    for (const field of ['totals', 'showNames']) {
      expect(applySets(doc, [{ node: 'counters', [field]: 'false' }]).errors.join(' ')).toContain(field)
      expect(readUiDoc({ nodes: [{ id: 'note', type: 'text', text: 'Bag', [field]: false }] })).toMatchObject({ warnings: [expect.stringContaining("doesn't use " + field)] })
    }
  })

  it('validates actions and says what is allowed', () => {
    expect(UI_ACTIONS).toEqual(expect.arrayContaining(['start', 'continue', 'resume', 'restart', 'quit', 'open', 'close', 'back', 'scene', 'event', 'set', 'toggle', 'rebind', 'sound']))
    const bad = readUiDoc({ ...shop, nodes: [{ id: 'b', type: 'button', text: 'x', action: { do: 'explode' } }] })
    expect(bad.ok).toBe(false)
    const notWritable = readUiDoc({ ...shop, nodes: [{ id: 'b', type: 'button', text: 'x', action: { do: 'set', path: 'player.health', value: 5 } }] })
    expect(!notWritable.ok && notWritable.error).toMatch(/can't be changed/)
  })

  it('names the node and field of a problem, and warns about fields a type does not use', () => {
    const r = readUiDoc({ ...shop, nodes: [{ id: 'gold', type: 'text', text: 'Gold {inventory.gold' }] })
    expect(!r.ok && r.error).toMatch(/nodes "gold" text/)
    const dup = readUiDoc({ ...shop, nodes: [{ id: 'a', type: 'spacer' }, { id: 'a', type: 'spacer' }] })
    expect(!dup.ok && dup.error).toMatch(/used twice/)
    const ok = readUiDoc({ ...shop, nodes: [{ id: 't', type: 'text', text: 'x', max: 3 }] })
    expect(ok.ok && ok.warnings.join(' ')).toMatch(/doesn't use max/)
  })

  it('upgrades through the migration hook and refuses newer versions', () => {
    expect(upgradeUiDoc({ nodes: [] }).ok).toBe(true)
    const newer = upgradeUiDoc({ format: 'foliage.ui', version: 9, nodes: [] })
    expect(!newer.ok && newer.error).toMatch(/newer Foliage/)
  })

})

describe('changing a document field by field', () => {
  it('merges, adds and moves nodes, and keeps what the user set by hand', () => {
    const r = applySets(shop, [
      { node: 'buy', text: 'Buy elixir', style: { textColor: '#ff0000' } },
      { node: 'gold', style: { textSize: 1.2 } },
      { node: 'tip', type: 'text', text: 'New stock tomorrow', parent: 'panel', index: 1 },
      { node: DOC_KEY, name: 'Market' },
    ])
    expect(r.errors).toEqual([])
    expect(r.refused).toEqual(['buy.text'])
    const panel = r.doc.nodes[0]!
    expect(panel.children!.map((n) => n.id)).toEqual(['title', 'tip', 'gold', 'hp', 'buy', 'music', 'close'])
    expect(panel.children!.find((n) => n.id === 'buy')!.text).toBe('Buy potion (5)')
    expect(panel.children!.find((n) => n.id === 'buy')!.style).toEqual({ textColor: '#ff0000' })
    expect(r.doc.name).toBe('Market')
    const forced = applySets(shop, [{ node: 'buy', text: 'Buy elixir' }], { force: true })
    expect(forced.refused).toEqual([])
    expect(forced.doc.nodes[0]!.children!.find((n) => n.id === 'buy')!.text).toBe('Buy elixir')
  })

  it('refuses removing hand-set nodes, marks hand edits, and changes nothing when the result is invalid', () => {
    expect(applySets(shop, [{ node: 'panel', remove: true }]).refused).toEqual(['buy.text', 'buy.place'])
    const hand = applySets(shop, [{ node: 'close', text: 'Leave' }], { byHand: true })
    expect(hand.doc.hand?.close).toEqual(['text'])
    const bad = applySets(shop, [{ node: 'gold', text: 'Gold {oops(' }])
    expect(bad.errors.length).toBeGreaterThan(0)
    expect(bad.doc).toBe(shop)
    expect(freeId(shop, 'buy')).toBe('buy-2')
  })

  it('marks a style key set by hand on its own, so Claude can change the rest of the style', () => {
    const hand = applySets(shop, [{ node: 'gold', style: { textSize: 1.4 } }], { byHand: true })
    expect(hand.doc.hand?.gold).toEqual(['style.textSize'])
    const claude = applySets(hand.doc, [{ node: 'gold', style: { accentColor: '#ffcc00', textSize: 0.8 } }])
    expect(claude.errors).toEqual([])
    expect(claude.refused).toEqual(['gold.style.textSize'])
    expect(claude.changed).toEqual(['gold.style.accentColor'])
    const gold = claude.doc.nodes[0]!.children!.find((n) => n.id === 'gold')!
    expect(gold.style).toEqual({ textSize: 1.4, accentColor: '#ffcc00' })
    // Removing the whole style would drop the hand-set size: refused.
    expect(applySets(hand.doc, [{ node: 'gold', style: null }]).refused).toEqual(['gold.style.textSize'])
    // A later hand edit of the whole style replaces the key marks with one.
    const whole = applySets(hand.doc, [{ node: 'gold', style: null }], { byHand: true, force: true })
    expect(whole.doc.hand?.gold).toEqual(['style'])
    expect(describeRefused(['gold.style.textSize', 'gold.text', `${DOC_KEY}.name`])).toBe('style.textSize, text on gold; name on the document')
  })

  it('keeps a whole-style mark from older files covering every key', () => {
    const old = { ...shop, hand: { ...shop.hand, gold: ['style'] } }
    const r = applySets(old, [{ node: 'gold', style: { accentColor: '#ffcc00' } }])
    expect(r.refused).toEqual(['gold.style'])
    expect(r.changed).toEqual([])
    // A hand edit of one key under it adds no second mark.
    expect(applySets(old, [{ node: 'gold', style: { textSize: 2 } }], { byHand: true, force: true }).doc.hand?.gold).toEqual(['style'])
    // A rewrite that keeps the value and marks the whole style keeps a key mark.
    const keyed = { ...shop, hand: { gold: ['style.textSize'] }, nodes: [{ ...shop.nodes[0]!, children: shop.nodes[0]!.children!.map((n) => (n.id === 'gold' ? { ...n, style: { textSize: 2 } } : n)) }] }
    expect(handDropped(keyed, { ...keyed, hand: { gold: ['style'] } })).toEqual([])
  })

  it('finds hand-set values a rewrite dropped', () => {
    const after = { ...shop, hand: {}, nodes: [{ ...shop.nodes[0]!, children: shop.nodes[0]!.children!.map((n) => (n.id === 'buy' ? { ...n, text: 'Potion' } : n)) }] }
    expect(handDropped(shop, after)).toEqual(['buy.text', 'buy.place (no longer marked as set by hand)'])
    expect(handDropped(shop, shop)).toEqual([])
  })
})

describe('templates and "make it my own"', () => {
  it('every template is a valid document', () => {
    for (const kind of UI_TEMPLATES) {
      const doc = uiTemplate(kind)
      const r = readUiDoc(JSON.parse(serializeUiDoc(doc)))
      expect(r.ok, kind).toBe(true)
      expect(checkUiDoc(doc).errors, kind).toEqual([])
    }
    expect(newScreenPath('My Shop!', new Set(['ui/my-shop.ui.json']))).toBe('ui/my-shop-2.ui.json')
  })

  it('every built-in screen converts to a valid document', () => {
    for (const kind of OWN_SCREENS) {
      const doc = ownScreen(kind, { rules: { title: true }, hud: {}, style: null, projectName: 'Lantern platformer' })
      const r = readUiDoc(JSON.parse(serializeUiDoc(doc)))
      expect(r.ok && r.warnings, kind).toEqual([])
    }
  })

  it('spaces a card’s parts as the built-in card does (the in-app check compares the drawn boxes: pauseEdit.compareOwn)', () => {
    const doc = ownScreen('title', { rules: { subtitle: 'A tiny adventure' }, hud: null, style: null, projectName: 'Lantern platformer' })
    const card = doc.nodes[0]!
    expect(card.gap).toBe(0)
    const ids = card.children!.map((n) => n.id)
    expect(ids).toEqual(['title', 'space-subtitle', 'subtitle', 'space-goal', 'goal', 'space-how', 'how', 'space-buttons', 'buttons', 'space-hint', 'hint'])
    const space = (id: string) => card.children!.find((n) => n.id === id)!
    expect([space('space-subtitle').height, space('space-goal').height, space('space-how').height, space('space-buttons').height, space('space-hint').height]).toEqual([0.4025, 0.6, 0.702, 1.2, 0.825])
    // A part that hides takes its space with it.
    expect(space('space-goal').visible).toBe('rules.goal')
    // The HUD follows the game's look (the Hud card's Look keeps working).
    expect(ownScreen('hud', { rules: null, hud: { look: 'storybook' }, style: null, projectName: '' }).look).toBe('game')
  })
})

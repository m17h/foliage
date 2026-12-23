/**
 * UI documents drawn on the stand-in page (gameplay/ui-fake-dom.ts): every
 * template and every "made my own" built-in screen in every look, kept as a
 * snapshot; the kit's look (whole pixels in the pixel look); live values and
 * "shows when"; keys and buttons; and the converted cards equal to the
 * built-in ones.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BindPath } from '@shared/ui-doc/bind'
import { UI_DOC_ANCHORS, UI_DOC_BORDERS, UI_DOC_FONTS, UI_DOC_ROUNDINGS, UI_DOC_SHADOWS, actionList, findNode, walkNodes, type UiAction, type UiDoc, type UiNode } from '@shared/ui-doc/format'
import { ownScreen, OWN_SCREENS, type OwnInputs } from '@shared/ui-doc/own'
import { UI_TEMPLATES, uiTemplate } from '@shared/ui-doc/templates'
import { dump, installFakeDom, FakeElement } from '../gameplay/ui-fake-dom'
import { previewHudSettings, previewScreenSpec } from '../gameplay/ui-preview'
import { DEFAULT_UI_STYLE, UI_ANCHORS, UI_BORDERS, UI_FONTS, UI_ROUNDINGS, UI_SHADOWS } from '../gameplay/ui-style'
import type { HudLook } from '../gameplay/ui'
import { sampleReader } from './read'
import { UiDocView, type RenderHost } from './render'

let remove: () => void
beforeAll(() => {
  remove = installFakeDom()
})
afterAll(() => remove())

type Ran = { actions: UiAction[]; node: string; value?: unknown }

function host(look: HudLook, values: Record<string, unknown> = {}, ran: Ran[] = []): RenderHost {
  const sample = sampleReader({}, 'Lantern platformer')
  return {
    look,
    style: DEFAULT_UI_STYLE,
    read: (p: BindPath) => (Object.hasOwn(values, p.text) ? values[p.text] : sample(p)),
    url: (path) => `game://${path}`,
    run: (actions, node, value) => ran.push({ actions, node: node.id, value }),
    keys: (name) => (name === 'pick' ? ['Space', 'Enter'] : name === 'back' ? ['Esc'] : [name]),
    howToPlay: () => ({ controls: [{ keys: 'Space', label: 'Jump' }] }),
    widget: () => null,
  }
}

function draw(doc: UiDoc, look: HudLook, w = 960, h = 540, values: Record<string, unknown> = {}, ran: Ran[] = []) {
  const container = new FakeElement('div', { left: 0, top: 0, width: w, height: h })
  const view = new UiDocView(container as unknown as HTMLElement, 'ui/test.ui.json', doc, host(look, values, ran))
  return { view, container, root: view.root as unknown as FakeElement }
}

const RULES: OwnInputs = { rules: { title: true }, hud: {}, style: null, projectName: 'Lantern platformer' }

/** Every element under `el` (with itself). */
function all(el: FakeElement, out: FakeElement[] = []): FakeElement[] {
  out.push(el)
  for (const c of el.children) all(c, out)
  return out
}
const shownButtons = (root: FakeElement) =>
  all(root).filter((e) => e.dataset.uiNode && e.style.cursor && !hidden(e)).map((e) => ({ id: e.dataset.uiNode!, text: e.children.find((c) => c.tagName === 'span' && c.textContent)?.textContent ?? '' }))
function hidden(e: FakeElement): boolean {
  for (let at: FakeElement | null = e; at; at = at.parentNode) if (at.style.display === 'none') return true
  return false
}

describe('UI documents look like the kit', () => {
  it('uses the same words as ScreenStyle for places and looks', () => {
    expect([...UI_DOC_ANCHORS]).toEqual([...UI_ANCHORS])
    expect([...UI_DOC_FONTS]).toEqual([...UI_FONTS])
    expect([...UI_DOC_ROUNDINGS]).toEqual([...UI_ROUNDINGS])
    expect([...UI_DOC_BORDERS]).toEqual([...UI_BORDERS])
    expect([...UI_DOC_SHADOWS]).toEqual([...UI_SHADOWS])
  })

  for (const look of ['pixel', 'clean', 'storybook'] as const) {
    it(`draws every template and built-in screen the same in the ${look} look`, () => {
      const docs: Record<string, UiDoc> = {}
      for (const kind of UI_TEMPLATES) docs[kind] = uiTemplate(kind)
      for (const kind of OWN_SCREENS) docs[`own-${kind}`] = ownScreen(kind, RULES)
      const drawn = Object.fromEntries(Object.entries(docs).map(([name, doc]) => [name, dump(draw(doc, look).root)]))
      expect(drawn).toMatchSnapshot()
    })
  }

  it('keeps whole pixels in the pixel look at every view size, and tags every node', () => {
    for (const [w, h] of [
      [420, 760],
      [960, 540],
      [2560, 1080],
    ] as const) {
      for (const kind of UI_TEMPLATES) {
        const { root } = draw(uiTemplate(kind), 'pixel', w, h)
        expect(root.dataset.uiDoc).toBe('ui/test.ui.json')
        // The lengths documents set (sizes, gaps, places); the kit's own shadows and button padding are as on its cards.
        const lengths = all(root).flatMap((e) => ['fontSize', 'gap', 'width', 'height', 'minHeight', 'left', 'right', 'top', 'bottom'].map((k) => e.style[k] ?? ''))
        expect(lengths.join(' ').match(/\d+\.\d+px/g), `${kind} at ${w}×${h}`).toBeNull()
        const tagged = new Set(all(root).map((e) => e.dataset.uiNode).filter(Boolean))
        walkNodes(uiTemplate(kind).nodes, (n) => expect(tagged.has(n.id), `${kind}: ${n.id}`).toBe(true))
      }
    }
  })

  it('places top-level nodes like the kit places its parts (an anchor, a shift, a size)', () => {
    const doc = uiTemplate('hud-panel')
    const { root } = draw(doc, 'clean')
    const panel = root.children[0]!
    expect(panel.style.right).toBe('2.5%')
    expect(panel.style.top).toBe('2.5%')
    const moved = draw({ ...doc, nodes: [{ ...doc.nodes[0]!, place: { at: 'bottom-left', x: 10, y: 5, size: 1.5 } }] }, 'clean')
    const p = moved.root.children[0]!
    expect(p.style.left).toBe('calc(2.5% + 96px)')
    expect(p.style.bottom).toBe('calc(2.5% + 27px)')
    expect(p.style.fontSize).toBe('1.5em')
  })

  it('a button keeps its own background until it is the picked one, which looks picked', () => {
    const doc: UiDoc = {
      ...uiTemplate('hud-panel'),
      nodes: ['a', 'b'].map((id) => ({ id, type: 'button', text: id, style: { background: '#123456' }, place: { at: 'center' } })) as UiDoc['nodes'],
    }
    const grounds = draw(doc, 'clean').root.children.map((e) => e.style.background)
    expect(grounds.filter((g) => g === '#123456')).toHaveLength(1)
  })

  it('a panel with frame "pill" is boxed like the kit HUD counters: a light pill, bare with a text shadow in the pixel look', () => {
    const doc: UiDoc = {
      ...uiTemplate('hud-panel'),
      nodes: [{ id: 'gems', type: 'panel', frame: 'pill', place: { at: 'top-left' }, children: [{ id: 'row', type: 'row', children: [{ id: 'icon', type: 'icon', icon: 'gem' }, { id: 'count', type: 'text', text: '3 / 8' }] }] }],
    }
    for (const look of ['pixel', 'clean', 'storybook'] as const) {
      const pill = draw(doc, look).root.children[0]!
      if (look === 'pixel') {
        expect(pill.style.background ?? '', look).toBe('')
        expect(pill.style.textShadow, look).toMatch(/^\d+(\.\d+)?px \d+(\.\d+)?px 0 #0b0814$/)
        expect(pill.style.padding, look).toMatch(/^\d+px \d+px \d+px \d+px$/)
      } else {
        expect(pill.style.background, look).toBeTruthy()
        expect(pill.style.borderRadius, look).toBeTruthy()
        expect(pill.style.padding, look).toBe('0.15em 0.6em 0.15em 0.35em')
      }
      // Not the HUD's panel frame (its pixel frame, its padding).
      expect(pill.style.boxShadow ?? '', look).not.toContain('#0b0814, 0 0 0')
    }
  })
})

describe('UI documents follow the game', () => {
  it('updates texts, bars and "shows when" when values change, touching only what changed', () => {
    const values: Record<string, unknown> = { 'inventory.coins': 3 }
    const { view, root } = draw(uiTemplate('shop'), 'pixel', 960, 540, values)
    const coins = all(root).find((e) => e.dataset.uiNode === 'coins')!
    expect(coins.textContent).toBe('3')
    const buy = all(root).find((e) => e.dataset.uiNode === 'buy-potion')!
    expect(buy.style.opacity).toBe('0.45')
    values['inventory.coins'] = 12
    view.update()
    expect(coins.textContent).toBe('12')
    expect(buy.style.opacity).toBe('')
    const doc: UiDoc = { ...uiTemplate('menu'), nodes: [{ id: 'note', type: 'text', text: 'Hidden', visible: 'data.show' }] }
    const shown = draw(doc, 'clean', 960, 540, values)
    const note = shown.root.children[0]!
    expect(note.style.display).toBe('none')
    values['data.show'] = true
    shown.view.update()
    expect(note.style.display).not.toBe('none')
  })

  it('moves the pick with the keys and does what a button says', () => {
    const ran: Ran[] = []
    const { view } = draw(uiTemplate('menu'), 'clean', 960, 540, {}, ran)
    expect(view.focused).toBe('play')
    view.move(1)
    expect(view.focused).toBe('settings')
    view.move(1)
    view.move(1)
    expect(view.focused).toBe('play')
    view.move(-1)
    expect(view.focused).toBe('back')
    view.activate()
    expect(ran.at(-1)).toEqual({ actions: [{ do: 'close' }], node: 'back', value: undefined })
  })

  it('sliders and toggles change their value with left and right', () => {
    const ran: Ran[] = []
    const { view } = draw(uiTemplate('settings'), 'pixel', 960, 540, { 'settings.volume.master': 0.5 }, ran)
    expect(view.focused).toBe('master')
    view.adjust(1)
    expect(ran.at(-1)).toEqual({ actions: [{ do: 'set', path: 'settings.volume.master' }], node: 'master', value: 0.6 })
    view.move(1)
    view.move(1)
    view.move(1)
    expect(view.focused).toBe('fullscreen')
    view.activate()
    expect(ran.at(-1)?.value).toBe(true)
  })
})

describe('"make this screen my own" equals the built-in screen', () => {
  const buttonsOf = (doc: UiDoc, values: Record<string, unknown>) => shownButtons(draw(doc, 'pixel', 960, 540, values).root)
  const actionOf = (doc: UiDoc, id: string) => actionList(findNode(doc, id)?.action)

  it('the title card: the same title, line, buttons, words and actions', () => {
    const inputs: OwnInputs = { rules: { title: true, subtitle: 'A cozy night', startText: 'Begin' }, hud: null, style: null, projectName: 'Lantern platformer' }
    const doc = ownScreen('title', inputs)
    const spec = previewScreenSpec('title', { ...inputs, sceneMode: '2d' }, (p) => p)
    const fresh = buttonsOf(doc, { 'rules.saved': false })
    expect(fresh.map((b) => b.text)).toEqual(spec.choices)
    expect(findNode(doc, 'title')?.text).toBe(spec.title)
    expect(findNode(doc, 'subtitle')?.text).toBe(spec.subtitle)
    expect(actionOf(doc, 'start')).toEqual([{ do: 'start' }])
    expect(actionOf(doc, 'settings')).toEqual([{ do: 'open', screen: 'builtin:settings' }])
    // With saved progress the card offers Continue and New game (GameRules' saved list).
    expect(buttonsOf(doc, { 'rules.saved': true }).map((b) => b.text)).toEqual(['Continue', 'New game', 'Settings'])
    expect(actionOf(doc, 'continue')).toEqual([{ do: 'continue' }])
    expect(actionOf(doc, 'newGame')).toEqual([{ do: 'newGame' }])
    expect(doc.style?.accentColor).toBe(spec.accent)
    expect(doc.backdrop).toBe(spec.backdrop)
  })

  it('the pause menu, the win card and the game-over card', () => {
    const inputs: OwnInputs = { rules: { title: true, next: 'scenes/level2.scene.json' }, hud: null, style: null, projectName: 'Lantern platformer' }
    for (const kind of ['pause', 'win', 'lose'] as const) {
      const doc = ownScreen(kind, inputs)
      const spec = previewScreenSpec(kind, { ...inputs, sceneMode: '2d' }, (p) => p)
      expect(findNode(doc, 'title')?.text, kind).toBe(spec.title)
      expect(buttonsOf(doc, { 'rules.next': true, 'rules.checkpoint': false }).map((b) => b.text), kind).toEqual(spec.choices)
    }
    const pause = ownScreen('pause', inputs)
    expect(pause.back).toEqual({ do: 'resume' })
    expect(['resume', 'restart', 'help', 'settings', 'quit'].map((id) => actionOf(pause, id)[0]?.do)).toEqual(['resume', 'restart', 'open', 'open', 'quit'])
    const lose = ownScreen('lose', inputs)
    expect(buttonsOf(lose, { 'rules.checkpoint': true }).map((b) => b.text)).toEqual(['Continue', 'Start over'])
  })

  it('the card keeps its place and size from ScreenStyle', () => {
    const doc = ownScreen('title', { ...RULES, style: { cardAt: 'left', cardX: 4, cardY: -2, cardSize: 120, cardWidth: 40 } })
    expect(doc.nodes[0]!.place).toEqual({ at: 'left', x: 4, y: -2, size: 1.2 })
    expect(doc.nodes[0]!.width).toBe('40%')
  })

  it.each([{}, { totals: true, showNames: true }, { totals: false }, { totals: false, showNames: true }])('matches the built-in counter preview for %j', (options) => {
    const inputs = { ...RULES, hud: { counters: 'coins', ...options } }
    const doc = ownScreen('hud', inputs)
    const expected = previewHudSettings({ ...inputs, sceneMode: '2d' })
    const { root } = draw(doc, 'clean')
    const html = all(root).find((e) => e.dataset.uiNode === 'counters')!.innerHTML
    expect(html).toContain('<span>3')
    expect(html.includes(' / 10')).toBe(expected.totals)
    expect(html.includes('Coins')).toBe(expected.showNames)
  })

  it('shows just the amount held as inventory changes, even for wildcard counters with known totals', () => {
    const doc = ownScreen('hud', { ...RULES, hud: { counters: '*', totals: false, showNames: true } })
    const values = {
      'inventory.items': [{ name: 'letters', count: 3 }],
      'inventory.letters': 3,
      'inventory.letters.total': 6,
    }
    const { root, view } = draw(doc, 'pixel', 960, 540, values)
    const counters = all(root).find((e) => e.dataset.uiNode === 'counters')!
    expect(counters.innerHTML).toContain('Letters')
    expect(counters.innerHTML).toContain('<span>3</span>')
    values['inventory.letters'] = 2
    view.update()
    expect(counters.innerHTML).toContain('<span>2</span>')
    expect(counters.innerHTML).not.toContain(' / 6')
  })

  it('the HUD: hearts and counters in its corner', () => {
    const doc = ownScreen('hud', { rules: null, hud: { corner: 'top-right', health: 'hearts', perHeart: 2, counters: 'coins, gems' }, style: null, projectName: '' })
    const hud = doc.nodes[0]!
    expect(hud.place?.at).toBe('top-right')
    expect(hud.align).toBe('end')
    expect(hud.children!.map((n: UiNode) => [n.type, n.perHeart ?? n.counters])).toEqual([
      ['hearts', 2],
      ['counters', ['coins', 'gems']],
    ])
  })
})

describe('a new version of a document (a hand edit in the paused game)', () => {
  const doc = (nodes: UiNode[]): UiDoc => ({ ...uiTemplate('blank' as never), layer: 'hud', look: 'clean', nodes } as UiDoc)
  const radar: UiNode = { id: 'radar', type: 'widget', widget: 'radar', place: { at: 'top-left', x: 0, y: 0, size: 1 } } as UiNode
  const score = (text: string): UiNode => ({ id: 'score', type: 'text', text, place: { at: 'top', x: 0, y: 0, size: 1 } }) as UiNode

  function open(nodes: UiNode[]) {
    const container = new FakeElement('div', { left: 0, top: 0, width: 960, height: 540 })
    const log: string[] = []
    const widget = (e: HTMLElement) => {
      log.push('drawn')
      e.textContent = 'code drew this'
      return () => void log.push('cleaned')
    }
    const view = new UiDocView(container as unknown as HTMLElement, 'ui/hud.ui.json', doc(nodes), { ...host('clean'), widget: (name) => (name === 'radar' ? (widget as never) : null) })
    return { view, log, root: view.root as unknown as FakeElement }
  }

  it('leaves everything as it is when nothing changed', () => {
    const { view, log } = open([radar, score('1')])
    const [before, text] = [view.element('radar'), view.element('score')]
    text!.textContent = 'set by code'
    view.setDoc(doc([radar, score('1')]))
    expect(view.element('radar')).toBe(before)
    expect(view.element('score')!.textContent).toBe('set by code')
    expect(log).toEqual(['drawn'])
  })

  it('draws again only the part that changed, in the order of the document', () => {
    const { view, log, root } = open([radar, score('1')])
    const before = view.element('radar')
    view.setDoc(doc([score('2'), radar]))
    expect(view.element('radar')).toBe(before)
    expect(log).toEqual(['drawn'])
    expect(root.children.map((c) => c.dataset.uiNode)).toEqual(['score', 'radar'])
    expect(view.element('score')!.textContent).toBe('2')
  })

  it('a part that stays keeps the rules of its own CSS, and a changed one gets its new ones', () => {
    const glow = (id: string, color: string) => ({ ...score('1'), id, style: { css: `&:hover { color: ${color} }` } }) as UiNode
    const { view, root } = open([glow('a', 'gold'), glow('b', 'red')])
    const sheets = () => root.children.filter((c) => c.tagName.toLowerCase() === 'style').map((c) => c.textContent)
    view.setDoc(doc([glow('a', 'gold'), glow('b', 'blue')]))
    expect(sheets()).toHaveLength(1)
    expect(sheets()[0]).toContain('gold')
    expect(sheets()[0]).toContain('blue')
    expect(sheets()[0]).not.toContain('red')
  })

  it('a widget that is moved keeps what code drew in it; other props draw it anew; closing cleans it once', () => {
    const { view, log } = open([radar, score('1')])
    const before = view.element('radar')
    view.setDoc(doc([{ ...radar, place: { at: 'bottom-right', x: 2, y: 0, size: 1 } } as UiNode, score('1')]))
    expect(view.element('radar')).toBe(before)
    expect(before!.style.left).toBe('')
    expect(before!.textContent).toBe('code drew this')
    view.setDoc(doc([{ ...radar, props: { range: 20 } } as UiNode, score('1')]))
    expect(log).toEqual(['drawn', 'cleaned', 'drawn'])
    view.setDoc(doc([score('1')]))
    expect(log).toEqual(['drawn', 'cleaned', 'drawn', 'cleaned'])
    view.dispose()
    expect(log).toHaveLength(4)
  })
})

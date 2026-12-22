/** ScreenStyle's settings → theme values and places (pure), and what the UI draws with them. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  DEFAULT_UI_STYLE,
  HOME_PLACE,
  PART_HOMES,
  SCREEN_STYLE_PARAMS,
  THEMES,
  UI_PARTS,
  anchorAt,
  cardPlaceForRect,
  fadeColor,
  inkOn,
  fontFamilyOf,
  placeBox,
  placeCard,
  placeForRect,
  placeParams,
  styleFromParams,
  styleIsPlain,
  styledTheme,
  type PartPlace,
} from './ui-style'
import { dump, fakeGame, fakeUI, installFakeDom, type FakeElement } from './ui-fake-dom'
import { PREVIEW_PARTS, PREVIEW_SCREENS, previewGoalLine, previewHudSettings, previewLook, previewScreenSpec, screenForPart } from './ui-preview'
import { BehaviorInfoSchema, resolveParams } from '../../shared/behavior'

const ctx = { width: 1000, height: 500, pad: '2.5%', snap: 1 }

describe('styleFromParams', () => {
  it('reads nothing set as the plain default', () => {
    const s = styleFromParams({})
    expect(styleIsPlain(s)).toBe(true)
    expect(s).toEqual(DEFAULT_UI_STYLE)
  })
  it('reads the behavior’s own defaults as plain too', () => {
    const info = BehaviorInfoSchema.parse({ name: 'ScreenStyle', params: SCREEN_STYLE_PARAMS })
    expect(styleIsPlain(styleFromParams(resolveParams(info, {})))).toBe(true)
  })
  it('reads sizes in percent and keeps values in range', () => {
    const s = styleFromParams({ textSize: 150, panelOpacity: 40, hudAt: 'top-right', hudX: -3, hudY: 99, hudSize: 120, cardWidth: 60, font: 'nope', colors: 'own', textColor: 'red' })
    expect(s.textSize).toBe(1.5)
    expect(s.panelOpacity).toBe(0.4)
    expect(s.places.hud).toEqual({ at: 'top-right', x: -3, y: 50, size: 1.2 })
    expect(s.cardWidth).toBe(60)
    expect(s.font).toBe('look')
    expect(s.text).toBe(DEFAULT_UI_STYLE.text)
    expect(styleIsPlain(s)).toBe(false)
  })
  it('writes a place back as the same settings', () => {
    const place: PartPlace = { at: 'bottom-left', x: 2.5, y: -4, size: 1.35 }
    expect(styleFromParams(placeParams('dialog', place)).places.dialog).toEqual(place)
  })
  it('has a place, a shift and a size for every part, in its own More group', () => {
    for (const part of UI_PARTS) for (const k of ['At', 'X', 'Y', 'Size']) expect(SCREEN_STYLE_PARAMS[`${part}${k}`]?.group).toMatch(/^More: /)
  })
})

describe('styledTheme', () => {
  it('is the look itself when nothing is set', () => {
    for (const look of ['pixel', 'clean', 'storybook'] as const) expect(styledTheme(look, DEFAULT_UI_STYLE)).toBe(THEMES[look])
  })
  it('swaps the font family and keeps the weight and line height', () => {
    const t = styledTheme('pixel', { ...DEFAULT_UI_STYLE, font: 'serif' })
    expect(t.font.startsWith('700 1em/1.35 Georgia')).toBe(true)
    const own = styledTheme('clean', { ...DEFAULT_UI_STYLE, fontFile: 'assets/fonts/a.ttf' })
    expect(fontFamilyOf(own.font)).toBe(`"Foliage UI font", ${fontFamilyOf(THEMES.clean.font)}`)
  })
  it('uses own colors with text on accents drawn in the panel color', () => {
    const t = styledTheme('storybook', { ...DEFAULT_UI_STYLE, colors: 'own', text: '#112233', panel: '#ffeedd', accent: '#00aa00' })
    expect([t.text, t.panel, t.accent, t.ink]).toEqual(['#112233', '#ffeedd', '#00aa00', '#ffeedd'])
    expect(t.set.colors).toBe(true)
  })
  it('fades panels, gradients included', () => {
    expect(fadeColor('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)')
    expect(fadeColor('rgba(16, 18, 26, 0.72)', 0.5)).toBe('rgba(16, 18, 26, 0.36)')
    expect(fadeColor('linear-gradient(180deg, #f7ecd2, #ead8b0)', 0)).toBe('linear-gradient(180deg, rgba(247, 236, 210, 0), rgba(234, 216, 176, 0))')
    expect(styledTheme('clean', { ...DEFAULT_UI_STYLE, panelOpacity: 0.5 }).panel).toBe('rgba(16, 18, 26, 0.36)')
  })
  it('picks the text or panel color, whichever reads better, for text on a colored background', () => {
    const dark = styledTheme('clean', { ...DEFAULT_UI_STYLE, colors: 'own', text: '#ffffff', panel: '#202020' })
    expect(inkOn(dark, '#8fd0ff')).toBe('#202020')
    expect(inkOn(dark, '#402060')).toBe('#ffffff')
    expect(inkOn(THEMES.clean, '#8fd0ff')).toBe('')
  })
  it('sets corners, border and shadow', () => {
    const t = styledTheme('pixel', { ...DEFAULT_UI_STYLE, rounding: 'medium', border: 'thick', shadow: 'none' })
    expect([t.radius, t.ring, t.shadow]).toEqual(['0.6em', 2, 'none'])
    expect(styledTheme('clean', { ...DEFAULT_UI_STYLE, border: 'none' }).line).toBe('0')
  })
})

describe('places', () => {
  it('puts a part at its usual place when nothing moved it', () => {
    expect(placeBox(PART_HOMES.message, HOME_PLACE, ctx)).toEqual({ left: '50%', right: '', top: '16%', bottom: '', transform: 'translateX(-50%)' })
    expect(placeBox({ at: 'top-left' }, HOME_PLACE, ctx)).toEqual({ left: '2.5%', right: '', top: '2.5%', bottom: '', transform: '' })
  })
  it('anchors to any corner, edge or the middle, with a shift in whole pixels', () => {
    expect(placeBox(PART_HOMES.dialog, { at: 'top-right', x: -10, y: -4, size: 1 }, ctx)).toEqual({ left: '', right: 'calc(2.5% + 100px)', top: 'calc(2.5% + 20px)', bottom: '', transform: '' })
    expect(placeBox(PART_HOMES.dialog, { at: 'center', x: 1, y: 2, size: 1 }, ctx)).toEqual({ left: 'calc(50% + 10px)', right: '', top: 'calc(50% - 10px)', bottom: '', transform: 'translate(-50%, -50%)' })
    // Its usual anchor keeps its usual distance from the edge.
    expect(placeBox(PART_HOMES.dialog, { at: 'bottom', x: 0, y: 1, size: 1 }, ctx).bottom).toBe('calc(5% + 5px)')
  })
  it('snaps shifts to the pixel look’s unit', () => {
    expect(placeBox({ at: 'top-left' }, { at: 'auto', x: 1.3, y: 0, size: 1 }, { ...ctx, pad: '12px', snap: 4 }).left).toBe('calc(12px + 12px)')
  })
  it('places the cards by the screen’s alignment', () => {
    expect(placeCard(HOME_PLACE, ctx)).toEqual({ justifyContent: 'center', alignItems: 'center', padding: '', left: 0, top: 0 })
    expect(placeCard({ at: 'bottom-left', x: 0, y: 0, size: 1 }, ctx)).toMatchObject({ justifyContent: 'flex-start', alignItems: 'flex-end', padding: '2.5%' })
  })
  it('turns a drop spot into the anchor of its third and the shift that keeps it there', () => {
    expect(anchorAt(10, 10, 300, 300)).toBe('top-left')
    expect(anchorAt(150, 290, 300, 300)).toBe('bottom')
    // The dialog dropped top right: anchored there, and placeBox puts it back at the same spot.
    const rect = { left: 600, top: 40, width: 300, height: 100 }
    const place = placeForRect(PART_HOMES.dialog, rect, ctx, 1)
    expect(place.at).toBe('top-right')
    const box = placeBox(PART_HOMES.dialog, place, ctx)
    expect(box.right).toBe('calc(2.5% + 75px)')
    expect(box.top).toBe('calc(2.5% + 27px)')
    // Dropped back near its usual place: "Usual place" again.
    expect(placeForRect(PART_HOMES.dialog, { left: 350, top: 370, width: 300, height: 100 }, ctx, 1).at).toBe('auto')
  })
  it('keeps a dropped card where it was dropped', () => {
    const place = cardPlaceForRect({ left: 20, top: 300, width: 200, height: 150 }, ctx, 1)
    expect(place.at).toBe('bottom-left')
    expect(place.x).toBeCloseTo(-0.5, 1)
    expect(placeCard(place, ctx).left).toBe(-5)
  })
})

describe('the UI drawn with a style', () => {
  let remove: () => void
  beforeAll(() => {
    remove = installFakeDom()
  })
  afterAll(() => remove())
  const part = (ui: ReturnType<typeof fakeUI>, el: (r: FakeElement) => FakeElement | undefined) => el(ui.root as unknown as FakeElement)!
  it('moves and sizes parts, and draws cards in the style', () => {
    const ui = fakeUI(fakeGame(960, 540))
    ui.configure({ look: 'clean', health: 'hearts', counters: ['coins'] })
    ui.setStyle(styleFromParams({ hudAt: 'bottom-right', hudSize: 150, dialogAt: 'top', colors: 'own', textColor: '#101010', panelColor: '#fafafa', accentColor: '#ff00aa', rounding: 'none', cardAt: 'left', cardWidth: 50 }))
    const hud = part(ui, (r) => r.children[0])
    expect(hud.style.right).toBe('2.5%')
    expect(hud.style.bottom).toBe('2.5%')
    expect(hud.style.fontSize).toBe('1.5em')
    expect(hud.style.alignItems).toBe('flex-end')
    ui.showScreen({ kind: 'pause', title: 'Paused', choices: ['Resume'], selected: 0, accent: '#ffcc00', backdrop: '#000000' })
    const screen = part(ui, (r) => r.children.find((c) => c.style.zIndex === '3'))
    expect(screen.style.justifyContent).toBe('flex-start')
    expect(screen.innerHTML).toContain('width:50%')
    expect(screen.innerHTML).toContain('background:#fafafa')
    expect(screen.innerHTML).toContain('border-radius:0')
    // The picked choice's text: whichever of the text and panel colors reads better on the yellow accent.
    expect(screen.innerHTML).toContain('background:#ffcc00;color:#101010')
    ui.dispose()
  })
  it('scales the pixel look in whole pixels', () => {
    const ui = fakeUI(fakeGame(900, 540))
    ui.configure({ look: 'pixel', health: 'hearts', counters: [] })
    ui.setStyle(styleFromParams({ hudSize: 150, textSize: 120 }))
    const root = ui.root as unknown as FakeElement
    // unit 3 → text 3×5×1.2 = 18px; the HUD's unit 3×1.5 → 5 (rounded): 5×5×1.2 = 30px.
    expect(root.style.fontSize).toBe('18px')
    expect(root.children[0]!.style.fontSize).toBe('30px')
    ;(ui as unknown as { drawHealth(): void }).drawHealth()
    expect(root.children[0]!.children[0]!.innerHTML).toContain('width:45px') // hearts: 9 units of 5px
    ui.dispose()
  })
  it('shows the title card’s picture and subtitle', () => {
    const ui = fakeUI(fakeGame(960, 500))
    ui.showScreen({ kind: 'title', title: '', subtitle: 'A tiny adventure', image: 'game://assets/logo.png', imageHeight: 30, choices: ['Start'], selected: 0, accent: '#ffffff', backdrop: '#000000' })
    const html = (ui.root as unknown as FakeElement).children.find((c) => c.style.zIndex === '3')!.innerHTML
    expect(html).toContain('<img src="game://assets/logo.png"')
    expect(html).toContain('max-height:150px')
    expect(html).toContain('A tiny adventure')
    ui.dispose()
  })
  it('keeps a shown card at full size when settings, the look or the view change (only a new card rises in)', () => {
    const ui = fakeUI(fakeGame(960, 540))
    const screen = () => (ui.root as unknown as FakeElement).children.find((c) => c.style.zIndex === '3')!.innerHTML
    const entering = 'translateY(0.8em) scale(0.96)'
    ui.showScreen({ kind: 'title', title: 'Lantern platformer', choices: ['Start'], selected: 0, accent: '#ffffff', backdrop: '#000000' })
    expect(screen()).toContain(entering)
    // A drag in the paused game (ScreenStyle), the Hud's look, another pick: redrawn where it rests.
    ui.setStyle(styleFromParams({ cardAt: 'left', cardX: 4 }))
    expect(screen()).not.toContain(entering)
    expect(screen()).toContain('translateY(0) scale(1)')
    ui.configure({ look: 'storybook', health: 'hearts', counters: [] })
    expect(screen()).not.toContain(entering)
    ui.showScreen({ kind: 'title', title: 'Lantern platformer', choices: ['Start', 'Settings'], selected: 1, accent: '#ffffff', backdrop: '#000000' })
    expect(screen()).not.toContain(entering)
    // Hidden and shown again: it rises in again.
    ui.hideScreen()
    ui.showScreen({ kind: 'pause', title: 'Paused', choices: ['Resume'], selected: 0, accent: '#ffffff', backdrop: '#000000' })
    expect(screen()).toContain(entering)
    ui.dispose()
  })
  it('goes back to the look exactly when the style is removed', () => {
    const plain = fakeUI(fakeGame())
    plain.configure({ look: 'storybook', health: 'bar', counters: ['coins'] })
    const styled = fakeUI(fakeGame())
    styled.configure({ look: 'storybook', health: 'bar', counters: ['coins'] })
    styled.setStyle(styleFromParams({ font: 'hand', hudAt: 'center', panelOpacity: 20 }))
    styled.setStyle(null)
    expect(dump(styled.root as unknown as FakeElement)).toEqual(dump(plain.root as unknown as FakeElement))
    plain.dispose()
    styled.dispose()
  })
})

describe('preview routing', () => {
  const inputs = { rules: { title: true, titleText: 'Hollow', startText: 'Begin', next: 'scenes/2.scene.json', look: 'auto' }, hud: { look: 'storybook', corner: 'top-right' }, style: null, sceneMode: '2d' as const, projectName: 'P', level: { exit: false, collect: 12, enemies: 0 } }
  it('has a preview for every screen and finds the one for each part', () => {
    for (const s of PREVIEW_SCREENS) expect(PREVIEW_PARTS[s].length).toBeGreaterThan(0)
    for (const p of UI_PARTS) expect(PREVIEW_PARTS[screenForPart(p)]).toContain(p)
  })
  it('builds the cards from the Game rules settings, as GameRules does', () => {
    const url = (p: string) => `x://${p}`
    expect(previewScreenSpec('title', inputs, url)).toMatchObject({ title: 'Hollow', choices: ['Begin', 'Settings'], text: 'Collect all 12 coins' })
    expect(previewScreenSpec('win', inputs, url).choices).toEqual(['Next level', 'Play again'])
    expect(previewScreenSpec('pause', inputs, url).choices).toEqual(['Resume', 'Restart level', 'How to play', 'Settings', 'Quit to title'])
    expect(previewScreenSpec('title', { ...inputs, rules: { ...inputs.rules, titleText: '', titleImage: 'logo.png' } }, url)).toMatchObject({ title: '', image: 'x://logo.png' })
  })
  it('draws in the look the game would', () => {
    expect(previewLook(inputs)).toBe('storybook')
    expect(previewLook({ ...inputs, hud: null })).toBe('pixel')
    expect(previewLook({ ...inputs, hud: null, sceneMode: '3d' })).toBe('clean')
    expect(previewHudSettings(inputs)).toMatchObject({ corner: 'top-right', counters: ['coins', 'keys'] })
    expect(previewGoalLine({ ...inputs, level: { exit: true, collect: 0, enemies: 0 } })).toBe('Reach the exit')
  })
})

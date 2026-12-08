/**
 * The built-in screens and HUD set by hand (the ScreenStyle behavior): a
 * game's own font, text size, colors, rounding, panel see-through, border
 * and shadow over the three looks (pixel, clean, storybook), and a place
 * and size for each part (hearts and counters, lives and time, prompts,
 * messages, the dialog box, the boss bar, how to play, and the title and
 * menu cards).
 *
 * Pure: settings in, theme values and CSS positions out, so the game, the
 * editor's preview and tests all compute the same thing. Nothing here
 * changes how a game looks until a setting differs from its default.
 */
import type { ParamSpecs } from '../api'
import type { HudCorner, HudLook } from './ui'

// --- the looks ------------------------------------------------------------------------------------

export interface Theme {
  font: string
  panel: string
  border: string
  radius: string
  shadow: string
  text: string
  sub: string
  accent: string
  bar: string
  barBack: string
  barBorder: string
  pixel: boolean
  /** Border thickness: in pixel units for the pixel look (1), else a CSS length ("0.08em"); 0 / "0" for none. */
  ring: number
  line: string
  /** Text drawn on a light or accent background (key caps, a picked choice); empty: the look's own. */
  ink: string
  /** Which values were set by hand (cards and pills, which draw their own shapes, follow those). */
  set: { colors: boolean; radius: boolean; border: boolean; shadow: boolean; opacity: number }
}

const UNSET: Theme['set'] = { colors: false, radius: false, border: false, shadow: false, opacity: 1 }

export const THEMES: Readonly<Record<HudLook, Theme>> = {
  pixel: {
    // A real pixel font (Tiny5, OFL, inlined: pixel-font.ts), the system's monospace until it is in.
    font: '700 1em/1.35 "Foliage Pixel", ui-monospace, "Cascadia Mono", Consolas, "Courier New", monospace',
    panel: '#1d1730',
    border: '#f4ecd8',
    radius: '0',
    shadow: '0 0.25em 0 #0b0814',
    text: '#f4ecd8',
    sub: '#b9aee0',
    accent: '#ffd34a',
    bar: '#e8434f',
    barBack: '#3a2f52',
    barBorder: '#f4ecd8',
    pixel: true,
    ring: 1,
    line: '0.08em',
    ink: '',
    set: UNSET,
  },
  clean: {
    font: '600 1em/1.4 system-ui, -apple-system, "Segoe UI", sans-serif',
    panel: 'rgba(16, 18, 26, 0.72)',
    border: 'rgba(255, 255, 255, 0.14)',
    radius: '0.7em',
    shadow: '0 0.4em 1.6em rgba(0, 0, 0, 0.35)',
    text: '#f5f6fa',
    sub: '#a7adc0',
    accent: '#8fd0ff',
    bar: 'linear-gradient(90deg, #ff5b6e, #ff8a5b)',
    barBack: 'rgba(255, 255, 255, 0.12)',
    barBorder: 'rgba(255, 255, 255, 0.2)',
    pixel: false,
    ring: 1,
    line: '0.08em',
    ink: '',
    set: UNSET,
  },
  storybook: {
    font: '600 1.05em/1.45 Georgia, "Palatino Linotype", "Book Antiqua", serif',
    panel: 'linear-gradient(180deg, #f7ecd2, #ead8b0)',
    border: '#5a3d22',
    radius: '0.35em',
    shadow: '0 0.3em 0 rgba(60, 38, 18, 0.45), inset 0 0 0 0.15em #f9f1de',
    text: '#3b2715',
    sub: '#7a5a38',
    accent: '#a8243a',
    bar: 'linear-gradient(90deg, #b3263b, #d9483c)',
    barBack: '#d8c39a',
    barBorder: '#5a3d22',
    pixel: false,
    ring: 1,
    line: '0.08em',
    ink: '',
    set: UNSET,
  },
}

// --- what can be set ------------------------------------------------------------------------------

/** The parts of the screens and HUD that have a place and a size. */
export const UI_PARTS = ['hud', 'status', 'prompt', 'message', 'dialog', 'boss', 'help', 'card'] as const
export type UiPart = (typeof UI_PARTS)[number]

/** What each part is called on the card and in the editor's preview. */
export const UI_PART_LABELS: Readonly<Record<UiPart, string>> = {
  hud: 'Hearts and counters',
  status: 'Lives, time and goal',
  prompt: 'Prompts',
  message: 'Messages',
  dialog: 'Dialog box',
  boss: 'Boss bar',
  help: 'How to play',
  card: 'Title and menu cards',
}

/** Where a part sits: a corner, the middle of an edge, or the middle of the view. */
export const UI_ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export type UiAnchor = (typeof UI_ANCHORS)[number]
export const UI_ANCHOR_LABELS: Readonly<Record<UiAnchor, string>> = {
  'top-left': 'Top left',
  top: 'Top',
  'top-right': 'Top right',
  left: 'Left',
  center: 'Middle',
  right: 'Right',
  'bottom-left': 'Bottom left',
  bottom: 'Bottom',
  'bottom-right': 'Bottom right',
}

export const UI_FONTS = ['look', 'sans', 'rounded', 'serif', 'mono', 'display', 'hand'] as const
export type UiFont = (typeof UI_FONTS)[number]
/** System font stacks (nothing to download; each falls back to one every computer has). */
export const UI_FONT_FAMILIES: Readonly<Record<Exclude<UiFont, 'look'>, string>> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Varela Round", Nunito, "Segoe UI", system-ui, sans-serif',
  serif: 'Georgia, "Palatino Linotype", "Book Antiqua", Palatino, serif',
  mono: 'ui-monospace, "Cascadia Mono", "SF Mono", Consolas, "Courier New", monospace',
  display: 'Impact, Haettenschweiler, "Arial Narrow Bold", "Franklin Gothic Bold", sans-serif',
  hand: '"Segoe Print", "Bradley Hand", "Chalkboard SE", "Comic Sans MS", cursive',
}
/** The name a project's own font file is loaded under. */
export const UI_FONT_FACE = 'Foliage UI font'

export const UI_ROUNDINGS = ['look', 'none', 'small', 'medium', 'large', 'round'] as const
export type UiRounding = (typeof UI_ROUNDINGS)[number]
export const RADII: Record<Exclude<UiRounding, 'look'>, string> = { none: '0', small: '0.25em', medium: '0.6em', large: '1.1em', round: '99px' }
export const UI_BORDERS = ['look', 'none', 'thin', 'thick'] as const
export type UiBorder = (typeof UI_BORDERS)[number]
export const UI_SHADOWS = ['look', 'none', 'soft', 'hard'] as const
export type UiShadow = (typeof UI_SHADOWS)[number]

/** A part's place: its anchor ("auto": where the engine puts it), a shift in % of the view (x right, y up), and its size (1: as it is). */
export interface PartPlace {
  at: UiAnchor | 'auto'
  x: number
  y: number
  size: number
}

export interface UiStyle {
  font: UiFont
  /** A font file in the project ("assets/fonts/title.ttf"); empty: none. */
  fontFile: string
  /** All text, 1: as the look has it. */
  textSize: number
  colors: 'look' | 'own'
  text: string
  panel: string
  accent: string
  /** The panels' see-through, 1: as the look has it, 0: no panel. */
  panelOpacity: number
  rounding: UiRounding
  border: UiBorder
  shadow: UiShadow
  places: Record<UiPart, PartPlace>
  /** The title and menu cards' width in % of the view (0: as wide as their content). */
  cardWidth: number
}

export const HOME_PLACE: Readonly<PartPlace> = Object.freeze({ at: 'auto', x: 0, y: 0, size: 1 })

export const DEFAULT_UI_STYLE: Readonly<UiStyle> = Object.freeze({
  font: 'look',
  fontFile: '',
  textSize: 1,
  colors: 'look',
  text: '#ffffff',
  panel: '#1d1730',
  accent: '#ffd34a',
  panelOpacity: 1,
  rounding: 'look',
  border: 'look',
  shadow: 'look',
  places: Object.fromEntries(UI_PARTS.map((p) => [p, HOME_PLACE])) as Record<UiPart, PartPlace>,
  cardWidth: 0,
})

// --- the behavior's settings ------------------------------------------------------------------------

const option = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((value) => ({ value, label: labels[value] }))

function partParams(part: UiPart): ParamSpecs {
  const group = `More: ${UI_PART_LABELS[part]}`
  const out: ParamSpecs = {
    [`${part}At`]: { type: 'select', default: 'auto', options: [{ value: 'auto', label: 'Usual place' }, ...option(UI_ANCHORS, UI_ANCHOR_LABELS)], label: 'Place', description: 'Which corner, edge or middle of the view it sits at.', group },
    [`${part}X`]: { type: 'number', default: 0, min: -50, max: 50, step: 0.5, unit: '%', label: 'Move right', description: 'From its place, in % of the view’s width (negative: left).', group },
    [`${part}Y`]: { type: 'number', default: 0, min: -50, max: 50, step: 0.5, unit: '%', label: 'Move up', description: 'From its place, in % of the view’s height (negative: down).', group },
    [`${part}Size`]: { type: 'number', default: 100, min: 40, max: 300, step: 5, unit: '%', label: 'Size', group },
  }
  if (part === 'card') out.cardWidth = { type: 'number', default: 0, min: 0, max: 100, step: 1, unit: '%', zero: 'Fits its content', label: 'Width', description: 'In % of the view’s width.', group }
  return out
}

/** ScreenStyle's settings (the behavior's params; the editor's preview reads the same). */
export const SCREEN_STYLE_PARAMS: ParamSpecs = {
  font: {
    type: 'select',
    default: 'look',
    options: option(UI_FONTS, { look: 'From the look', sans: 'Clean', rounded: 'Rounded', serif: 'Book', mono: 'Typewriter', display: 'Bold poster', hand: 'Handwritten' }),
    label: 'Font',
    description: 'Fonts every computer has. A font file of your own goes in “Font file”.',
  },
  textSize: { type: 'number', default: 100, min: 50, max: 250, step: 5, unit: '%', label: 'Text size' },
  colors: { type: 'select', default: 'look', options: [{ value: 'look', label: 'From the look' }, { value: 'own', label: 'My own' }], label: 'Colors' },
  textColor: { type: 'color', default: '#ffffff', label: 'Text', when: { colors: ['own'] } },
  panelColor: { type: 'color', default: '#1d1730', label: 'Panels', when: { colors: ['own'] } },
  accentColor: { type: 'color', default: '#ffd34a', label: 'Highlight', description: 'Names in dialogs, picked choices and the goal line. The screens’ titles keep the Game rules card’s colors.', when: { colors: ['own'] } },
  rounding: { type: 'select', default: 'look', options: option(UI_ROUNDINGS, { look: 'From the look', none: 'Square', small: 'Slight', medium: 'Rounded', large: 'Very rounded', round: 'Pill' }), label: 'Corners' },
  panelOpacity: { type: 'number', default: 100, min: 0, max: 100, step: 5, unit: '%', label: 'Panels show', description: 'How solid the panels behind text are (0: no panel, the text over the game).', group: 'More' },
  border: { type: 'select', default: 'look', options: option(UI_BORDERS, { look: 'From the look', none: 'None', thin: 'Thin', thick: 'Thick' }), label: 'Border', group: 'More' },
  shadow: { type: 'select', default: 'look', options: option(UI_SHADOWS, { look: 'From the look', none: 'None', soft: 'Soft', hard: 'Hard' }), label: 'Shadow', group: 'More' },
  fontFile: { type: 'string', default: '', label: 'Font file', description: 'A font in the project (.ttf, .otf, .woff2: “assets/fonts/title.ttf”); it goes with exported games. Empty: the font above.', group: 'More' },
  ...Object.assign({}, ...UI_PARTS.map(partParams)),
}

const num = (v: unknown, d: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d)
const pick = <T extends string>(v: unknown, values: readonly T[], d: T): T => (typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : d)
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const color = (v: unknown, d: string): string => (typeof v === 'string' && HEX.test(v) ? v : d)

/** The style from ScreenStyle's settings (stored values or what the behavior reads); anything missing or wrong is its default. */
export function styleFromParams(p: Readonly<Record<string, unknown>>): UiStyle {
  const places = {} as Record<UiPart, PartPlace>
  for (const part of UI_PARTS) {
    const place: PartPlace = {
      at: pick(p[`${part}At`], ['auto', ...UI_ANCHORS] as const, 'auto'),
      x: num(p[`${part}X`], 0, -50, 50),
      y: num(p[`${part}Y`], 0, -50, 50),
      size: num(p[`${part}Size`], 100, 40, 300) / 100,
    }
    places[part] = isHome(place) ? HOME_PLACE : place
  }
  return {
    font: pick(p.font, UI_FONTS, 'look'),
    fontFile: typeof p.fontFile === 'string' ? p.fontFile.trim() : '',
    textSize: num(p.textSize, 100, 50, 250) / 100,
    colors: p.colors === 'own' ? 'own' : 'look',
    text: color(p.textColor, DEFAULT_UI_STYLE.text),
    panel: color(p.panelColor, DEFAULT_UI_STYLE.panel),
    accent: color(p.accentColor, DEFAULT_UI_STYLE.accent),
    panelOpacity: num(p.panelOpacity, 100, 0, 100) / 100,
    rounding: pick(p.rounding, UI_ROUNDINGS, 'look'),
    border: pick(p.border, UI_BORDERS, 'look'),
    shadow: pick(p.shadow, UI_SHADOWS, 'look'),
    places,
    cardWidth: num(p.cardWidth, 0, 0, 100),
  }
}

export function isHome(place: PartPlace): boolean {
  return place.at === 'auto' && place.x === 0 && place.y === 0 && place.size === 1
}

/** Nothing is set by hand: the looks draw exactly as they always have. */
export function styleIsPlain(s: UiStyle): boolean {
  return s.font === 'look' && !s.fontFile && s.textSize === 1 && s.colors === 'look' && s.panelOpacity === 1 && s.rounding === 'look' && s.border === 'look' && s.shadow === 'look' && s.cardWidth === 0 && UI_PARTS.every((p) => isHome(s.places[p]))
}

// --- theme values -------------------------------------------------------------------------------

/** "700 1em/1.35 a, b" → its family ("a, b"). */
export function fontFamilyOf(font: string): string {
  const m = /^[^/]*\/\S+\s+(.*)$/.exec(font)
  return m ? m[1]! : font
}

/** The look's font size in em ("1.05em" in storybook), for scaling a part. */
export function fontEmOf(font: string): number {
  const m = /(\d*\.?\d+)em\//.exec(font)
  return m ? Number(m[1]) : 1
}

/** A CSS hex color with an alpha (anything else comes back as it is). */
export function rgba(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return color
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  const n = parseInt(h, 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

/** Every color in a CSS value (hex or rgba, also inside a gradient) made `amount` as solid (1: unchanged). */
export function fadeColor(css: string, amount: number): string {
  if (amount >= 1) return css
  const a = Math.max(0, amount)
  const round = (n: number) => Math.round(n * 1000) / 1000
  return css
    .replace(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/g, (_, r, g, b, al) => `rgba(${r}, ${g}, ${b}, ${round(Number(al) * a)})`)
    .replace(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi, (hex) => rgba(hex, round(a)))
}

/** The look with what was set by hand over it (the look itself when nothing was). */
export function styledTheme(look: HudLook, s: UiStyle): Theme {
  const base = THEMES[look]
  const own = s.colors === 'own'
  const fontSet = s.font !== 'look' || !!s.fontFile
  if (!own && !fontSet && s.panelOpacity === 1 && s.rounding === 'look' && s.border === 'look' && s.shadow === 'look') return base
  const t: Theme = { ...base, set: { colors: own, radius: s.rounding !== 'look', border: s.border !== 'look', shadow: s.shadow !== 'look', opacity: s.panelOpacity } }
  if (fontSet) {
    const family = s.font === 'look' ? fontFamilyOf(base.font) : UI_FONT_FAMILIES[s.font]
    const head = base.font.slice(0, base.font.length - fontFamilyOf(base.font).length)
    t.font = `${head}${s.fontFile ? `"${UI_FONT_FACE}", ` : ''}${family}`
  }
  if (own) {
    t.text = s.text
    t.sub = rgba(s.text, 0.72)
    t.panel = s.panel
    t.accent = s.accent
    t.border = base.pixel ? s.text : rgba(s.text, 0.3)
    t.barBorder = base.pixel ? s.text : rgba(s.text, 0.35)
    t.barBack = rgba(s.text, 0.15)
    t.ink = s.panel
  }
  if (s.panelOpacity !== 1) t.panel = fadeColor(t.panel, s.panelOpacity)
  if (s.rounding !== 'look') t.radius = RADII[s.rounding]
  if (s.border !== 'look') {
    t.ring = s.border === 'none' ? 0 : s.border === 'thick' ? 2 : 1
    t.line = s.border === 'none' ? '0' : s.border === 'thick' ? '0.18em' : '0.08em'
  }
  if (s.shadow !== 'look') t.shadow = s.shadow === 'none' ? 'none' : s.shadow === 'soft' ? '0 0.4em 1.6em rgba(0, 0, 0, 0.35)' : '0 0.25em 0 rgba(0, 0, 0, 0.5)'
  return t
}

/** A pixel-look frame (its border rings and hard drop) in whole pixels of `u`; `drop`: how far the shadow falls (in units). */
export function pixelFrame(t: Theme, u: number, drop: number, sep = ', '): string {
  const parts: string[] = []
  if (t.ring > 0) parts.push(`0 0 0 ${u * t.ring}px ${t.border}`, `0 0 0 ${u * (t.ring + 1)}px #0b0814`)
  if (t.shadow === 'none') return parts.join(sep) || 'none'
  if (t.set.shadow && t.shadow.includes('1.6em')) parts.push(`0 ${u * 2}px ${u * 4}px rgba(0, 0, 0, 0.45)`)
  else parts.push(`0 ${u * drop}px 0 ${u * (t.ring > 0 ? t.ring + 1 : 0)}px #0b0814`)
  return parts.join(sep)
}

// --- places -------------------------------------------------------------------------------------

/** Where a part sits when nothing moved it: its anchor and its distance from that edge (CSS). */
export interface Home {
  at: UiAnchor
  /** Distance from the top or bottom edge for this anchor (else the view's edge margin). */
  margin?: string
}

export const PART_HOMES: Readonly<Record<'prompt' | 'message' | 'dialog' | 'boss' | 'help', Home>> = {
  prompt: { at: 'bottom', margin: '18%' },
  message: { at: 'top', margin: '16%' },
  dialog: { at: 'bottom', margin: '5%' },
  boss: { at: 'bottom', margin: '7%' },
  help: { at: 'bottom', margin: '6%' },
}

/** The HUD's corner as an anchor; the readout (lives, time) goes in the top corner across from it. */
export function hudHome(corner: HudCorner): Home {
  return { at: corner }
}
export function statusHome(hudAt: UiAnchor): Home {
  return { at: hudAt === 'top-right' ? 'top-left' : 'top-right' }
}

export interface PlaceContext {
  /** The view's size in pixels. */
  width: number
  height: number
  /** The margin from the view's edges (CSS: "2.5%", "12px"). */
  pad: string
  /** Shifts are rounded to whole multiples of this many pixels (the pixel look's unit; 1 otherwise). */
  snap: number
}

export interface BoxPlace {
  left: string
  right: string
  top: string
  bottom: string
  transform: string
}

const split = (a: UiAnchor): { v: 'top' | 'middle' | 'bottom'; h: 'left' | 'center' | 'right' } => ({
  v: a.startsWith('top') ? 'top' : a.startsWith('bottom') ? 'bottom' : 'middle',
  h: a.endsWith('left') ? 'left' : a.endsWith('right') ? 'right' : 'center',
})

export function anchorOf(home: Home, place: PartPlace): UiAnchor {
  return place.at === 'auto' ? home.at : place.at
}

const plus = (base: string, px: number): string => (px === 0 ? base : `calc(${base} ${px < 0 ? '-' : '+'} ${Math.abs(px)}px)`)

/** A shift in % of the view as whole pixels (multiples of `snap`). */
function shift(percent: number, of: number, snap: number): number {
  const px = (percent / 100) * of
  return Math.round(px / snap) * snap
}

/** CSS for a part placed in the view (absolute position). */
export function placeBox(home: Home, place: PartPlace, ctx: PlaceContext): BoxPlace {
  const at = anchorOf(home, place)
  const { v, h } = split(at)
  const marginV = at === home.at && home.margin ? home.margin : ctx.pad
  const dx = shift(place.x, ctx.width, ctx.snap)
  const dy = shift(place.y, ctx.height, ctx.snap)
  const out: BoxPlace = { left: '', right: '', top: '', bottom: '', transform: '' }
  if (h === 'left') out.left = plus(ctx.pad, dx)
  else if (h === 'right') out.right = plus(ctx.pad, -dx)
  else out.left = plus('50%', dx)
  if (v === 'top') out.top = plus(marginV, -dy)
  else if (v === 'bottom') out.bottom = plus(marginV, dy)
  else out.top = plus('50%', -dy)
  out.transform = h === 'center' && v === 'middle' ? 'translate(-50%, -50%)' : h === 'center' ? 'translateX(-50%)' : v === 'middle' ? 'translateY(-50%)' : ''
  return out
}

/** CSS for the title and menu cards (inside the full-view screen): the screen's alignment and padding, and the card's shift. */
export function placeCard(place: PartPlace, ctx: PlaceContext): { justifyContent: string; alignItems: string; padding: string; left: number; top: number } {
  const { v, h } = split(place.at === 'auto' ? 'center' : place.at)
  const edge = v !== 'middle' || h !== 'center'
  return {
    justifyContent: h === 'left' ? 'flex-start' : h === 'right' ? 'flex-end' : 'center',
    alignItems: v === 'top' ? 'flex-start' : v === 'bottom' ? 'flex-end' : 'center',
    padding: edge ? ctx.pad : '',
    left: shift(place.x, ctx.width, ctx.snap) || 0,
    top: -shift(place.y, ctx.height, ctx.snap) || 0,
  }
}

/** A CSS length ("2.5%", "12px", "calc(...)" is not read) in pixels of `of`. */
export function cssPixels(css: string, of: number): number {
  const m = /^(-?\d*\.?\d+)(%|px)$/.exec(css.trim())
  if (!m) return 0
  return m[2] === '%' ? (Number(m[1]) / 100) * of : Number(m[1])
}

/** The anchor for a spot in the view: which third across and down it is in. */
export function anchorAt(x: number, y: number, width: number, height: number): UiAnchor {
  const col = x < width / 3 ? 0 : x > (width * 2) / 3 ? 2 : 1
  const row = y < height / 3 ? 0 : y > (height * 2) / 3 ? 2 : 1
  return UI_ANCHORS[row * 3 + col]!
}

/**
 * Where a part dropped at `rect` (in view pixels) is kept: the anchor of the third it is in (or
 * "auto" when that is its usual place) and the shift that puts it back there at this size, so it
 * stays in the same spot relative to that corner or edge at any other window size.
 */
export function placeForRect(
  home: Home,
  rect: { left: number; top: number; width: number; height: number },
  ctx: PlaceContext,
  size: number,
): PartPlace {
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const at = anchorAt(cx, cy, ctx.width, ctx.height)
  const { v, h } = split(at)
  const padX = cssPixels(ctx.pad, ctx.width)
  const marginV = cssPixels(at === home.at && home.margin ? home.margin : ctx.pad, ctx.height)
  const dx = h === 'left' ? rect.left - padX : h === 'right' ? padX - (ctx.width - (rect.left + rect.width)) : cx - ctx.width / 2
  const dy = v === 'top' ? marginV - rect.top : v === 'bottom' ? ctx.height - (rect.top + rect.height) - marginV : ctx.height / 2 - cy
  const round = (n: number) => Math.max(-50, Math.min(50, Math.round(n * 2) / 2))
  return { at: at === home.at ? 'auto' : at, x: round((dx / ctx.width) * 100), y: round((dy / ctx.height) * 100), size }
}

/** The card's drop spot as a place: like `placeForRect`, the anchor by thirds (center is its usual place). */
export function cardPlaceForRect(rect: { left: number; top: number; width: number; height: number }, ctx: PlaceContext, size: number): PartPlace {
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const at = anchorAt(cx, cy, ctx.width, ctx.height)
  const { v, h } = split(at)
  const pad = { x: cssPixels(ctx.pad, ctx.width), y: cssPixels(ctx.pad, ctx.height) }
  // Where the card would sit at this anchor without a shift.
  const baseLeft = h === 'left' ? pad.x : h === 'right' ? ctx.width - pad.x - rect.width : (ctx.width - rect.width) / 2
  const baseTop = v === 'top' ? pad.y : v === 'bottom' ? ctx.height - pad.y - rect.height : (ctx.height - rect.height) / 2
  const round = (n: number) => Math.max(-50, Math.min(50, Math.round(n * 2) / 2))
  return { at: at === 'center' ? 'auto' : at, x: round(((rect.left - baseLeft) / ctx.width) * 100), y: round(((baseTop - rect.top) / ctx.height) * 100), size }
}

/** ScreenStyle settings for a part's place (what the editor writes; sizes in %). */
export function placeParams(part: UiPart, place: PartPlace): Record<string, string | number> {
  return { [`${part}At`]: place.at, [`${part}X`]: place.x, [`${part}Y`]: place.y, [`${part}Size`]: Math.round(place.size * 100) }
}

/** A hex color's relative luminance (0 black .. 1 white), or null for other CSS. */
function luminance(color: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return null
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/**
 * Text on a colored background (a picked choice, a speaker's name) with hand-set colors: the
 * panel or the text color, whichever reads better on it. Empty: the look's own (nothing set).
 */
export function inkOn(t: Theme, background: string): string {
  if (!t.ink) return ''
  const bg = luminance(background)
  const a = luminance(t.ink)
  const b = luminance(t.text)
  if (bg === null || a === null || b === null) return t.ink
  const contrast = (x: number) => (Math.max(x, bg) + 0.05) / (Math.min(x, bg) + 0.05)
  return contrast(a) >= contrast(b) ? t.ink : t.text
}

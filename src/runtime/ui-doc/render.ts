/**
 * Draws a UI document (`ui/*.ui.json`) as plain elements over the game, in
 * the kit's look: the same theme (look + ScreenStyle), the same placement
 * (`placeBox`: an anchor, a shift in % of the view, a size), the same panels,
 * cards, buttons, key caps, hearts and counters as the built-in screens and
 * HUD (gameplay/ui-widgets.ts), whole pixels in the pixel look.
 *
 * Every element made for a node carries `data-ui-doc` (on the root: the
 * file) and `data-ui-node` (its id), so the editor can point at it. Texts,
 * bars and "shows when" follow the game every frame (`update`), touching
 * only what changed. Keys and a controller move between the buttons
 * (`move`, `adjust`, `activate`, `back`), like GameRules' menus; the mouse
 * picks too. The same class draws in a game and in the editor's previews
 * (with sample values).
 */
import { evalCondition, fillTemplate, hasBindings, parseCondition, parseNumberSource, parsePath, parseTemplate, readNumber, type BindPath, type BindReader, type Condition, type TemplatePart } from '@shared/ui-doc/bind'
import { actionList, DEFAULT_UI_PLACE, walkNodes, type UiAction, type UiDoc, type UiLength, type UiNode, type UiStyle } from '@shared/ui-doc/format'
import type { HelpControl, HudLook } from '../gameplay/ui'
import { fontEmOf, placeBox, rgba, type Theme, type UiAnchor, type UiStyle as ScreenStyle } from '../gameplay/ui-style'
import { bossBarHtml, cardChoiceCss, cardChoicePadding, cardFrameCss, cardTitleCss, controlsRowHtml, counterPillHtml, escapeHtml, healthBarHtml, heartsHtml, iconArtHtml, keyCapHtml, panelBoxStyle, pillBoxCss, rowBarHtml, statusPillHtml } from '../gameplay/ui-widgets'
import { docFontFace, docTheme, overlayTheme } from './theme'
import { applyOwnCss, documentSheet, loadDocFont } from './own-css'
import { ensurePixelFont } from '../gameplay/pixel-font'

/** What a widget's render function gets (a widget is drawn by game code: `game.screens.widget`). */
export interface WidgetNode {
  readonly id: string
  readonly text: string
  readonly props: Readonly<Record<string, string | number | boolean>>
}
export interface WidgetContext {
  /** The document's file. */
  readonly file: string
  /** Reads a binding path ("inventory.gold"); undefined when it is not one. */
  read(path: string): unknown
  /** The theme's colors and font, to match the look. */
  readonly theme: Readonly<{ font: string; text: string; sub: string; accent: string; panel: string; pixel: boolean }>
}
/** Draws a widget into `element`; may return a cleanup (called when it is removed). */
export type WidgetRender = (element: HTMLElement, node: WidgetNode, context: WidgetContext) => void | (() => void)

/** What the renderer needs from where it draws (a game, or the editor's preview with sample values). */
export interface RenderHost {
  /** The look of the game's screens (for documents with `look: "game"`). */
  look: HudLook
  /** The project's ScreenStyle. */
  style: ScreenStyle
  read: BindReader
  url(path: string): string
  /** Runs a node's actions (`value`: what a slider, toggle or choice chose). */
  run(actions: UiAction[], node: UiNode, value?: unknown): void
  /** Names of the keys or buttons for an input action, or the menus' "pick", "back", "move", as the player's device shows them. */
  keys(action: string): string[]
  /** How to play (the controls), for `controls` nodes; null: none. */
  howToPlay(): { controls: HelpControl[]; text?: string } | null
  widget(name: string): WidgetRender | null
  /** The pick moved (the menu sound). */
  moved?(): void
}

/** What game code or the editor changed on a node while it shows (`game.screens.node`). */
export interface NodeOverride {
  text?: string
  visible?: boolean
  value?: unknown
  style?: UiStyle
}

/** A node's box in the view (px), for the editor and the lint. */
export interface NodeBox {
  id: string
  left: number
  top: number
  width: number
  height: number
}

interface Scope {
  items: (Focusable | Scope)[]
  updaters: (() => void)[]
  cleanups: (() => void)[]
}

interface Shown {
  on: boolean
  parent: Shown | null
}

interface Focusable {
  node: UiNode
  /** Its node's id, and inside a list which item ("space#3"): each item of a list is picked on its own. */
  key: string
  el: HTMLElement
  shown: Shown
  inRow: boolean
  enabled(): boolean
  paint(on: boolean): void
  activate(): void
  adjust?(by: number): void
}

interface Ctx {
  t: Theme
  /** Inside a list: which item ("#3", "#3#0" in a list in a list), for the keys of what can be picked. */
  item?: string
  /** The pixel unit here (the pixel look; else the view's unit). */
  u: number
  /** Pixels in one em here (the pixel look only, for whole-pixel lengths; 0 otherwise). */
  px: number
  read: BindReader
  scope: Scope
  shown: Shown
  inRow: boolean
  /** It or something around it has a width set: long titles wrap (else they keep one line, as the kit's cards). */
  sized?: boolean
}

/** What the renderer itself sets on a widget's element: put back before it is used again in a new version of the document. */
const PLACED_STYLES = ['position', 'left', 'right', 'top', 'bottom', 'transform', 'transformOrigin', 'maxWidth', 'maxHeight', 'boxSizing', 'width', 'minHeight', 'fontSize', 'textAlign', 'background', 'color', 'pointerEvents', 'display'] as const

/** A widget drawn by game code, kept while the document around it changes (its drawing is the code's, not ours to redo). */
interface KeptWidget {
  key: string
  render: WidgetRender
  element: HTMLElement
  cleanup: (() => void) | null
  /** `PLACED_STYLES` as the code left them. */
  placed: Record<string, string>
}

/** One top-level node as built: kept as it is while its part of the document stays the same. */
interface BuiltTop {
  source: string
  scope: Scope
  element: HTMLElement | null
  elements: Map<string, HTMLElement>
  /** Keys of the widgets in it. */
  widgets: string[]
  /** Style rules its nodes' own CSS needs in the document's stylesheet. */
  rules: string[]
}

function dropWidget(w: KeptWidget): void {
  try {
    w.cleanup?.()
  } catch {
    // A widget's cleanup failing must not stop the rest.
  }
}

const newScope = (): Scope => ({ items: [], updaters: [], cleanups: [] })

const FOCUSABLE = new Set<string>(['button', 'toggle', 'slider', 'choice'])
/** Controls draw their own frame (and hide themselves): what "shows when" calls instead of setting display. */
const repaints = new WeakMap<HTMLElement, () => void>()

function walkScope(scope: Scope, out: Focusable[] = []): Focusable[] {
  for (const item of scope.items) {
    if ('items' in item) walkScope(item, out)
    else out.push(item)
  }
  return out
}

function disposeScope(scope: Scope): void {
  for (const item of scope.items) if ('items' in item) disposeScope(item)
  for (const c of scope.cleanups.splice(0)) {
    try {
      c()
    } catch {
      // A widget's cleanup failing must not stop the rest.
    }
  }
  scope.items = []
  scope.updaters = []
}

const isShown = (s: Shown | null): boolean => {
  for (let at = s; at; at = at.parent) if (!at.on) return false
  return true
}

function el(tag: string, style: Partial<CSSStyleDeclaration> = {}, parent?: HTMLElement): HTMLElement {
  const e = document.createElement(tag)
  Object.assign(e.style, style)
  if (parent) parent.appendChild(e)
  return e
}

/** "a:b;c-d:e" (the kit's CSS) as style properties. */
function cssProps(css: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of css.split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    const key = part.slice(0, i).trim().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    if (key) out[key] = part.slice(i + 1).trim()
  }
  return out
}

/** Sets the kit's CSS on an element, clearing what `before` set (other properties stay); returns what it set. */
function applyCss(e: HTMLElement, css: string, before: readonly string[] = []): string[] {
  const props = cssProps(css)
  const style = e.style as unknown as Record<string, string>
  for (const k of before) if (!(k in props)) style[k] = ''
  Object.assign(style, props)
  return Object.keys(props)
}

function clear(e: HTMLElement): void {
  e.innerHTML = ''
  const kids = (e as unknown as { children?: ArrayLike<unknown> }).children
  // Elements built with appendChild (the stand-in page of tests keeps them apart from the markup).
  if (kids && kids.length) for (const child of [...(kids as unknown as HTMLElement[])]) child.remove()
}

/** Sizes of the view, as last measured. */
interface Measure {
  width: number
  height: number
  unit: number
  /** Root font size in px. */
  font: number
  pad: string
}

const TEXT_ALIGN: Record<string, string> = { start: 'left', center: 'center', end: 'right', stretch: 'center' }
const FLEX_ALIGN: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' }

export interface ViewOptions {
  /** Draws under the menus, takes no input (layer "hud"); else from the document. */
  zIndex?: number
  /** Fade and rise in (screens). Default: screens do. */
  animate?: boolean
  /** The editor's preview: lengths in % of the view become pixels of the element it draws in. */
  preview?: boolean
  /** The view's size in CSS px when the element is drawn scaled (a thumbnail); default: the element's box. */
  size?: { width: number; height: number }
}

/** One document drawn in a container (the game's UI layer, or a preview element). */
export class UiDocView {
  readonly root: HTMLElement
  private doc: UiDoc
  private scope: Scope = newScope()
  private tops: BuiltTop[] = []
  /** Widgets shown now, by node (and list item). */
  private widgets = new Map<string, KeptWidget>()
  /** While the document is drawn again: the widgets of the version before, to take over. */
  private spare: Map<string, KeptWidget> | null = null
  private building: BuiltTop | null = null
  private focusId: string | null = null
  private readonly overrides = new Map<string, NodeOverride>()
  private readonly elements = new Map<string, HTMLElement>()
  /** The stylesheet of this document's own CSS (its nodes' nested rules, then the document's). */
  private sheet: HTMLElement | null = null
  private m: Measure = { width: 960, height: 540, unit: 3, font: 15, pad: '2.5%' }
  private built = ''
  private look: HudLook = 'pixel'
  private theme!: Theme
  private resize: ResizeObserver | null = null
  private disposed = false
  /** While true the keys and the mouse do nothing here (a built-in screen is over it). */
  covered = false

  constructor(
    private readonly container: HTMLElement,
    readonly path: string,
    doc: UiDoc,
    private readonly host: RenderHost,
    private readonly options: ViewOptions = {},
  ) {
    this.doc = doc
    ensurePixelFont()
    this.root = el('div', { position: 'absolute', inset: '0', overflow: 'hidden', userSelect: 'none' }, container)
    this.root.dataset.uiDoc = path
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(() => this.layout())
      this.resize.observe(container)
    }
    this.layout(true)
    if (this.options.animate ?? doc.layer === 'screen') this.animateIn()
  }

  get document(): UiDoc {
    return this.doc
  }

  /** Takes keys and clicks: screens and panels do, HUD documents don't. */
  get takesInput(): boolean {
    return this.doc.layer !== 'hud'
  }

  /**
   * A new version of the document (the editor or Claude changed it), the pick kept. Only the
   * top-level nodes that changed are drawn again: what game code drew into the others (a radar, a
   * message it wrote) stays, which matters most in a paused game, where nothing would draw it again.
   */
  setDoc(doc: UiDoc): void {
    const before = this.doc
    this.doc = doc
    const frame = (d: UiDoc) => JSON.stringify({ ...d, nodes: null })
    if (frame(before) !== frame(doc)) this.layout(true)
    else if (JSON.stringify(before.nodes) !== JSON.stringify(doc.nodes)) this.build(true)
  }

  /** The look, style or the view's size may have changed: draws again when anything did. */
  layout(force = false): void {
    if (this.disposed) return
    const r = this.options.size ?? this.container.getBoundingClientRect()
    const width = r.width || 960
    const height = r.height || 540
    const look: HudLook = this.doc.look === 'game' ? this.host.look : this.doc.look
    const key = `${width}x${height}|${look}|${JSON.stringify(this.host.style)}`
    if (!force && key === this.built) return
    this.built = key
    this.look = look
    const pixel = look === 'pixel'
    const short = Math.max(1, Math.min(width, height))
    const unit = Math.max(2, Math.round(short / 180))
    const textSize = this.host.style.textSize * (this.doc.style?.textSize ?? 1)
    // As the kit measures its own UI (gameplay/ui.ts), so a document and a built-in card are the same size.
    const font = pixel ? Math.max(4, Math.round(unit * 5 * textSize)) : Math.round(Math.round(Math.max(13, Math.min(30, short * 0.032)) * this.host.style.textSize) * (this.doc.style?.textSize ?? 1) * 100) / 100
    this.m = { width, height, unit, font, pad: pixel ? `${unit * 4}px` : '2.5%' }
    const load = (file: string | undefined) => { if (file) loadDocFont(file, docFontFace(file), (path) => resolveUrl(path, this.host.url)) }
    load(this.doc.style?.fontFile)
    walkNodes(this.doc.nodes, (node) => load(node.style?.fontFile))
    this.theme = docTheme(look, this.host.style, this.doc.style)
    this.build()
  }

  /** Draws the document; `changed`: only the top-level nodes that differ from what is drawn. */
  private build(changed = false): void {
    const kept = new Map(changed ? this.tops.map((t) => [t.source, t]) : [])
    const wanted = new Set(this.doc.nodes.map((n) => JSON.stringify(n)))
    this.spare = this.widgets
    this.widgets = new Map()
    for (const top of this.tops) {
      if (kept.has(top.source) && wanted.has(top.source)) {
        for (const id of top.widgets) {
          const w = this.spare.get(id)
          if (w) this.widgets.set(id, w)
          this.spare.delete(id)
        }
        continue
      }
      kept.delete(top.source)
      disposeScope(top.scope)
      top.element?.remove()
    }
    this.tops = []
    this.scope = newScope()
    this.elements.clear()
    if (!kept.size) clear(this.root)
    const t = this.theme
    const doc = this.doc
    const screen = doc.layer === 'screen'
    Object.assign(this.root.style, {
      font: t.font,
      fontSize: `${this.m.font}px`,
      color: t.text,
      zIndex: String(this.options.zIndex ?? (doc.layer === 'hud' ? 4 : 6)),
      pointerEvents: screen ? 'auto' : 'none',
      imageRendering: t.pixel ? 'pixelated' : 'auto',
      background: screen ? backdropCss(doc.backdrop ?? '#0b0814') : '',
    })
    for (const node of doc.nodes) {
      const source = JSON.stringify(node)
      const same = kept.get(source)
      if (same) {
        kept.delete(source)
        this.tops.push(same)
        this.scope.items.push(same.scope)
        if (same.element) {
          same.element.remove()
          this.root.appendChild(same.element)
        }
        for (const [id, e] of same.elements) if (!this.elements.has(id)) this.elements.set(id, e)
        continue
      }
      const scope = newScope()
      const top: BuiltTop = { source, scope, element: null, elements: new Map(), widgets: [], rules: [] }
      this.tops.push(top)
      this.scope.items.push(scope)
      this.building = top
      const root: Ctx = { t, u: this.m.unit, px: t.pixel ? this.m.font : 0, read: this.host.read, scope, shown: { on: true, parent: null }, inRow: false }
      top.element = this.buildTop(node, root)
    }
    this.building = null
    for (const w of this.spare.values()) dropWidget(w)
    this.spare = null
    this.writeSheet()
    this.update()
    const list = this.focusables()
    if (!list.some((f) => f.key === this.focusId)) this.focusId = (doc.focus && list.find((f) => f.node.id === doc.focus)?.key) || list.find((f) => f.enabled())?.key || null
    this.paintFocus()
  }

  private animateIn(): void {
    this.root.style.opacity = '0'
    this.root.style.transition = 'opacity 0.35s ease-out'
    for (const child of this.topElements()) {
      child.style.translate = '0 0.8em'
      child.style.scale = '0.96'
      child.style.transition = 'translate 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.2), scale 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.2)'
    }
    void this.root.offsetWidth
    this.root.style.opacity = '1'
    for (const child of this.topElements()) {
      child.style.translate = '0 0'
      child.style.scale = '1'
    }
  }

  private topElements(): HTMLElement[] {
    return this.doc.nodes.map((n) => this.elements.get(n.id)).filter((e): e is HTMLElement => !!e)
  }

  // --- building ------------------------------------------------------------------------------

  private buildTop(node: UiNode, ctx: Ctx): HTMLElement | null {
    const place = { ...DEFAULT_UI_PLACE, ...node.place }
    const pixel = ctx.t.pixel
    const size = place.size
    const u = pixel ? Math.max(1, Math.round(this.m.unit * size)) : this.m.unit
    const px = pixel ? Math.max(4, Math.round(u * 5 * this.host.style.textSize * (this.doc.style?.textSize ?? 1))) : 0
    const home = { at: (place.at === 'auto' ? 'center' : place.at) as UiAnchor }
    const box = placeBox(home, { at: place.at, x: place.x, y: place.y, size }, { width: this.m.width, height: this.m.height, pad: this.m.pad, snap: pixel ? this.m.unit : 1 })
    const e = this.buildNode(node, { ...ctx, u, px }, null, true)
    if (!e) return null
    // Its own width (max-content, up to 94% of the view), never squeezed by where it is anchored (a box
    // at 50% from the left would otherwise wrap at half the view), as the kit's cards.
    Object.assign(e.style, { position: 'absolute', ...box, maxWidth: '94%', maxHeight: '96%', boxSizing: 'border-box', ...(node.width === undefined ? { width: 'max-content' } : {}) })
    const own = { ...node.style, ...this.overrides.get(node.id)?.style }.textSize ?? 1
    // A panel's text is the look's own size (a storybook panel's is a little larger), as the kit's panels.
    const panelEm = node.type === 'panel' ? fontEmOf(ctx.t.font) : 1
    if (!pixel && (size !== 1 || own !== 1 || panelEm !== 1)) e.style.fontSize = `${+(size * own * panelEm).toFixed(3)}em`
    if (this.doc.layer !== 'screen' && this.takesInput) e.style.pointerEvents = 'auto'
    this.ownCss(node, e)
    this.root.appendChild(e)
    return e
  }

  /** A length as CSS: % of the view (as pixels), em, or a number of em; whole pixel units in the pixel look. */
  private length(v: UiLength, ctx: Ctx, axis: 'w' | 'h'): string {
    const pct = typeof v === 'string' && v.endsWith('%')
    const n = typeof v === 'number' ? v : parseFloat(v)
    if (pct) {
      const px = ((axis === 'w' ? this.m.width : this.m.height) * n) / 100
      return ctx.t.pixel ? `${Math.round(px / ctx.u) * ctx.u}px` : `${Math.round(px * 10) / 10}px`
    }
    return this.em(n, ctx)
  }

  /** A font `n` times the one around it (whole pixels in the pixel look, as the kit's cards). */
  private scaled(n: number, ctx: Ctx): string {
    return ctx.t.pixel && ctx.px ? `${Math.max(4, Math.round(ctx.px * n))}px` : `${n}em`
  }

  /** `n` em, as whole pixel units in the pixel look. */
  private em(n: number, ctx: Ctx): string {
    if (!ctx.t.pixel || !ctx.px) return `${+n.toFixed(3)}em`
    return `${Math.round((n * ctx.px) / ctx.u) * ctx.u}px`
  }

  private buildNode(node: UiNode, parentCtx: Ctx, parent: HTMLElement | null, top = false): HTMLElement | null {
    let ctx = parentCtx
    const style = node.style
    const nodeStyle = this.overrides.get(node.id)?.style
    const merged = nodeStyle ? { ...style, ...nodeStyle } : style
    if (merged) ctx = { ...ctx, t: overlayTheme(ctx.t, this.look, merged) }
    const textSize = merged?.textSize ?? 1
    if (ctx.t.pixel && ctx.px && textSize !== 1) ctx = { ...ctx, px: Math.max(4, Math.round(ctx.px * textSize)) }
    const shown: Shown = { on: true, parent: parentCtx.shown }
    ctx = { ...ctx, shown, sized: ctx.sized || node.width !== undefined }
    const e = this.make(node, ctx, merged)
    if (!e) return null
    e.dataset.uiNode = node.id
    if (!this.elements.has(node.id)) this.elements.set(node.id, e)
    if (this.building && !this.building.elements.has(node.id)) this.building.elements.set(node.id, e)
    if (ctx.t.pixel && ctx.px && (textSize !== 1 || top)) e.style.fontSize = `${ctx.px}px`
    else if (!ctx.t.pixel && textSize !== 1 && !top) e.style.fontSize = `${+textSize.toFixed(3)}em`
    if (merged?.align) e.style.textAlign = merged.align
    // (A button paints its own: it gives way to the look of the picked one.)
    if (merged?.background && !FOCUSABLE.has(node.type)) e.style.background = merged.background === 'none' ? 'transparent' : merged.background
    if (merged?.textColor && !FOCUSABLE.has(node.type) && node.role !== 'title' && node.role !== 'highlight') e.style.color = merged.textColor
    if (node.width !== undefined) e.style.width = this.length(node.width, ctx, 'w')
    if (node.height !== undefined && node.type !== 'image') e.style[node.type === 'spacer' ? 'height' : 'minHeight'] = this.length(node.height, ctx, 'h')
    // Shows when: the condition (and what code set) decides each frame.
    const cond = node.visible !== undefined ? compile(parseCondition(node.visible)) : null
    const display = e.style.display
    let last: boolean | null = null
    ctx.scope.updaters.push(() => {
      const o = this.overrides.get(node.id)?.visible
      const on = o !== undefined ? o : cond ? evalCondition(cond, ctx.read) : true
      if (on === last) return
      last = on
      shown.on = on
      const repaint = repaints.get(e)
      if (repaint) repaint()
      else {
        e.style.display = on ? display : 'none'
        // A display of its own (grid, flex) comes back with it.
        if (on && !top) this.ownCss(node, e)
      }
    })
    if (!top) this.ownCss(node, e)
    if (parent) parent.appendChild(e)
    return e
  }

  /** The node's `style.css`, over everything the look and its place gave it. */
  private ownCss(node: UiNode, e: HTMLElement): void {
    const css = this.overrides.get(node.id)?.style?.css ?? node.style?.css
    if (!css) return
    const rules = applyOwnCss(e, css, `[data-ui-doc=${JSON.stringify(this.path)}] [data-ui-node="${node.id}"]`, (path) => resolveUrl(path, this.host.url))
    if (!rules) return
    // Drawn after the stylesheet was written (a list's new rows): it goes to the top-level node it is in.
    const top = this.building ?? this.tops[this.doc.nodes.findIndex((n) => { let inside = false; walkNodes([n], (m) => (inside ||= m.id === node.id)); return inside })]
    if (!top || top.rules.includes(rules)) return
    top.rules.push(rules)
    if (!this.building) this.writeSheet()
  }

  /** The document's own CSS on the page: what its nodes need now, those that were kept too. */
  private writeSheet(): void {
    const { style, nodes } = this.doc
    const rules = [...new Set(this.tops.flatMap((top) => top.rules))]
    if (style?.css) {
      const ids = new Set<string>()
      walkNodes(nodes, (node) => ids.add(node.id))
      rules.push(documentSheet(style.css, this.path, ids, (path) => resolveUrl(path, this.host.url)))
    }
    this.sheet?.remove()
    this.sheet = rules.length ? el('style', {}, this.root) : null
    if (this.sheet) this.sheet.textContent = rules.join('\n')
  }

  private make(node: UiNode, ctx: Ctx, style: UiStyle | undefined): HTMLElement | null {
    const t = ctx.t
    switch (node.type) {
      case 'panel':
      case 'column':
      case 'row':
      case 'grid':
        return this.container_(node, ctx, style)
      case 'text':
        return this.text(node, ctx, style)
      case 'button':
      case 'toggle':
      case 'slider':
      case 'choice':
        return this.control(node, ctx)
      case 'image': {
        // A picture from what is shown ("{item.picture}" in a list of game data): follows it.
        if (node.image?.includes('{')) {
          const parts = template(node.image)
          const img = el('img', { display: 'block', maxWidth: '100%', objectFit: node.fit ?? 'contain', imageRendering: t.pixel ? 'pixelated' : 'auto', margin: '0 auto' }) as HTMLImageElement
          img.setAttribute?.('alt', '')
          img.setAttribute?.('draggable', 'false')
          if (node.height !== undefined) img.style.height = this.length(node.height, ctx, 'h')
          let last: string | null = null
          const draw = () => {
            const path = fillTemplate(parts, ctx.read)
            if (path === last) return
            last = path
            img.style.visibility = path ? '' : 'hidden'
            if (path) img.setAttribute?.('src', resolveUrl(path, this.host.url))
          }
          draw()
          ctx.scope.updaters.push(draw)
          return img
        }
        const src = node.image ? resolveUrl(node.image, this.host.url) : ''
        if (!src) return el('div')
        const img = el('img', { display: 'block', maxWidth: '100%', objectFit: node.fit ?? 'contain', imageRendering: t.pixel ? 'pixelated' : 'auto', margin: '0 auto' }) as HTMLImageElement
        img.setAttribute?.('src', src)
        img.setAttribute?.('alt', '')
        img.setAttribute?.('draggable', 'false')
        if (node.height !== undefined) img.style.height = this.length(node.height, ctx, 'h')
        return img
      }
      case 'icon': {
        const size = t.pixel ? `${ctx.u * 9}px` : '1.35em'
        const e = el('div', { width: size, height: size, flex: 'none', display: 'inline-block' })
        if (node.icon?.includes('{')) {
          // An item's picture in a list ("{item.picture}"): empty spaces show nothing.
          // Project pictures (an item's) keep their pixels.
          if (t.pixel) e.style.imageRendering = 'pixelated'
          const parts = template(node.icon)
          let last: string | null = null
          const draw = () => {
            const icon = fillTemplate(parts, ctx.read)
            if (icon === last) return
            last = icon
            e.innerHTML = icon ? iconArtHtml(t, icon, this.host.url) : ''
          }
          draw()
          ctx.scope.updaters.push(draw)
          return e
        }
        e.innerHTML = iconArtHtml(t, node.icon ?? 'star', this.host.url)
        return e
      }
      case 'spacer':
        return el('div', { height: this.em(1, ctx), flex: 'none' })
      case 'bar':
        return this.bar(node, ctx)
      case 'keys':
        return this.keysNode(node, ctx)
      case 'controls': {
        const e = el('div', { fontSize: this.scaled(0.78, ctx), color: t.text })
        const draw = () => {
          const how = this.host.howToPlay()
          const text = node.text !== undefined ? this.textNow(node, ctx) : how?.text
          const html = how || text ? controlsRowHtml(t, this.look, how?.controls ?? [], text, ctx.u) : ''
          if (e.innerHTML !== html) e.innerHTML = html
        }
        draw()
        ctx.scope.updaters.push(draw)
        return e
      }
      case 'hearts':
        return this.hearts(node, ctx)
      case 'counters':
        return this.counters(node, ctx)
      case 'bossBar': {
        const e = el('div', { display: 'flex', flexDirection: 'column', gap: '0.25em', alignItems: 'center', width: `min(${Math.round(this.m.width * 0.6)}px, 34em)` })
        const value = source(node.value ?? 1)
        const max = source(node.max ?? 1)
        const text = template(node.text ?? 'Boss')
        let last = ''
        const draw = () => {
          const m = readNumber(max, ctx.read)
          const f = m > 0 ? Math.max(0, Math.min(1, readNumber(value, ctx.read) / m)) : 0
          const html = bossBarHtml(t, this.look, fillTemplate(text, ctx.read), f, ctx.u)
          if (html !== last) e.innerHTML = last = html
        }
        draw()
        ctx.scope.updaters.push(draw)
        return e
      }
      case 'status': {
        const e = el('div', { display: 'flex', flexDirection: 'column', gap: '0.3em', alignItems: 'flex-end' })
        let last = ''
        const draw = () => {
          const lives = ctx.read(path('rules.lives'))
          const left = ctx.read(path('rules.timeLeft'))
          let html = ''
          if (typeof lives === 'number') html += statusPillHtml(t, this.look, 'life', `× ${lives}`, ctx.u)
          if (typeof left === 'number') html += statusPillHtml(t, this.look, 'clock', clockOf(left), ctx.u, left <= 10 ? '#ff7a7a' : '', 'Time')
          if (html !== last) e.innerHTML = last = html
        }
        draw()
        ctx.scope.updaters.push(draw)
        return e
      }
      case 'list':
        return this.list(node, ctx)
      case 'widget':
        return this.widget(node, ctx)
    }
  }

  private container_(node: UiNode, ctx: Ctx, style: UiStyle | undefined): HTMLElement {
    const t = ctx.t
    const row = node.type === 'row'
    const align = node.align ?? 'center'
    const e = el('div', { boxSizing: 'border-box' })
    if (node.type === 'grid') Object.assign(e.style, { display: 'grid', gridTemplateColumns: `repeat(${node.columns ?? 2}, auto)`, gap: this.em(node.gap ?? 0.5, ctx), justifyItems: FLEX_ALIGN[align], alignItems: 'center', justifyContent: 'center' })
    else Object.assign(e.style, { display: 'flex', flexDirection: row ? 'row' : 'column', flexWrap: row ? 'wrap' : '', gap: this.em(node.gap ?? (row ? 0.6 : 0.55), ctx), alignItems: row ? 'center' : FLEX_ALIGN[align], justifyContent: row ? FLEX_ALIGN[align] === 'stretch' ? 'space-between' : FLEX_ALIGN[align] : 'flex-start' })
    if (!row && !style?.align) e.style.textAlign = TEXT_ALIGN[align]!
    if (node.type === 'panel') {
      const frame = node.frame ?? 'panel'
      if (frame === 'card') applyCss(e, cardFrameCss(t, this.look, ctx.u))
      // A HUD readout like the kit's counters, lives and time: a light pill (bare, with a text shadow, in the pixel look).
      else if (frame === 'pill') applyCss(e, pillBoxCss(t, this.look, ctx.u))
      else if (frame === 'panel') {
        Object.assign(e.style, panelBoxStyle(t, this.look, ctx.u))
        e.style.padding = t.pixel ? `${ctx.u * 3}px ${ctx.u * 5}px` : '0.75em 1.1em'
      }
      if (node.padding !== undefined) e.style.padding = this.em(node.padding, ctx)
      // The look's font and its own size (a storybook panel's text is a little larger), as the kit's panels.
      e.style.font = t.font
      if (ctx.px) e.style.fontSize = `${ctx.px}px`
      else e.style.fontSize = ''
    } else if (node.padding !== undefined) e.style.padding = this.em(node.padding, ctx)
    const inner: Ctx = { ...ctx, inRow: row }
    for (const child of node.children ?? []) {
      const c = this.buildNode(child, inner, e)
      // In a row, things wrap to the next line whole rather than squeezing their text.
      if (c && row) c.style.flexShrink = '0'
    }
    return e
  }

  private textNow(node: UiNode, ctx: Ctx): string {
    const o = this.overrides.get(node.id)?.text
    if (o !== undefined) return o
    return fillTemplate(template(node.text ?? ''), ctx.read)
  }

  /** Keeps `apply(text)` in step with a node's text (with values, or what code set). */
  private bindText(node: UiNode, ctx: Ctx, apply: (text: string) => void, field: 'text' | 'empty' = 'text'): void {
    const parts = template((field === 'text' ? node.text : node.empty) ?? '')
    let last: string | null = null
    const draw = () => {
      const o = field === 'text' ? this.overrides.get(node.id)?.text : undefined
      const text = o !== undefined ? o : fillTemplate(parts, ctx.read)
      if (text === last) return
      last = text
      apply(text)
    }
    draw()
    if (hasBindings(parts) || field === 'text') ctx.scope.updaters.push(draw)
  }

  private text(node: UiNode, ctx: Ctx, style: UiStyle | undefined): HTMLElement {
    const t = ctx.t
    const role = node.role ?? 'body'
    const e = el('div', { whiteSpace: 'pre-line' })
    // A title keeps one line like the kit's cards; with a width set around it, it wraps (balanced).
    if (role === 'title') applyCss(e, ctx.sized ? `${cardTitleCss(t, this.look, style?.textColor ?? t.accent, ctx.u).replace('white-space:nowrap', 'white-space:pre-line')};text-wrap:balance` : cardTitleCss(t, this.look, style?.textColor ?? t.accent, ctx.u))
    else if (role === 'subtitle') Object.assign(e.style, { fontSize: this.scaled(1.15, ctx), color: t.sub })
    else if (role === 'line') e.style.color = t.sub
    else if (role === 'small') Object.assign(e.style, { fontSize: this.scaled(0.75, ctx), color: t.sub })
    else if (role === 'highlight') e.style.color = style?.textColor ?? t.accent
    this.bindText(node, ctx, (text) => {
      e.textContent = text
    })
    return e
  }

  private control(node: UiNode, ctx: Ctx): HTMLElement {
    const t = ctx.t
    const kind = node.type
    const button = kind === 'button'
    const e = el('div', { cursor: 'pointer', boxSizing: 'border-box' })
    // A button with a width and a height set is a tile (an inventory's space): its picture fills it, its text sits under it.
    const tile = button && node.width !== undefined && node.height !== undefined
    if (button && node.icon) {
      const icon = el('span', tile ? { display: 'block', width: '100%', flex: '1 1 0', minHeight: '0', imageRendering: t.pixel ? 'pixelated' : 'auto' } : { display: 'inline-block', width: t.pixel ? `${ctx.u * 7}px` : '1.1em', height: t.pixel ? `${ctx.u * 7}px` : '1.1em', verticalAlign: '-0.15em', marginRight: '0.45em' }, e)
      const parts = node.icon.includes('{') ? template(node.icon) : null
      let last: string | null = null
      const draw = () => {
        const art = parts ? fillTemplate(parts, ctx.read) : node.icon!
        if (art === last) return
        last = art
        icon.innerHTML = art ? iconArtHtml(t, art, this.host.url) : ''
      }
      draw()
      if (parts) ctx.scope.updaters.push(draw)
    }
    const label = el('span', { whiteSpace: 'nowrap' }, e)
    const side = button ? null : el('span', { display: 'inline-flex', alignItems: 'center', gap: '0.6em', whiteSpace: 'nowrap' }, e)
    this.bindText(node, ctx, (text) => {
      label.textContent = text
    })
    const disabled = node.disabled !== undefined ? compile(parseCondition(node.disabled)) : null
    const valuePath = typeof node.value === 'string' ? parsePath(node.value) : null
    const valueSource = node.value !== undefined ? source(node.value) : null
    const current = (): unknown => {
      const o = this.overrides.get(node.id)?.value
      if (o !== undefined) return o
      if (valuePath?.ok) return ctx.read(valuePath.value)
      return node.value
    }
    const min = node.min ?? 0
    const max = typeof node.max === 'number' ? node.max : node.max !== undefined ? null : 1
    const maxSource = node.max !== undefined ? source(node.max) : null
    const maxNow = () => (max !== null ? max : maxSource ? readNumber(maxSource, ctx.read) : 1)
    const step = node.step ?? (maxNow() - min > 10 ? 1 : 0.1)
    const writes = (value: unknown) => {
      const list = actionList(node.action)
      const actions: UiAction[] = list.length ? list : valuePath?.ok ? [{ do: 'set', path: valuePath.value.text }] : []
      this.host.run(actions, node, value)
    }
    let on = false
    let painted: string[] = []
    let lastSide = ''
    const drawSide = () => {
      if (!side) return
      let html = ''
      const v = current()
      if (kind === 'toggle') html = `<span style="min-width:3.2em;text-align:right">${v ? 'On' : 'Off'}</span>`
      else if (kind === 'slider') {
        const n = valueSource ? readNumber(valueSource, ctx.read) : 0
        const f = maxNow() > min ? (n - min) / (maxNow() - min) : 0
        html = rowBarHtml(t, f, (by) => `data-ui-adjust="${by}"`, 'data-ui-bar') + `<span style="min-width:3.2em;text-align:right">${escapeHtml(maxNow() <= 1 && min >= 0 ? `${Math.round(n * 100)}%` : String(Math.round(n * 100) / 100))}</span>`
      } else if (kind === 'choice') {
        const opt = (node.options ?? []).find((o) => o.value === v || String(o.value) === String(v))
        html = `<span data-ui-adjust="-1" style="cursor:pointer;padding:0 0.25em;opacity:0.85">◀</span><span style="min-width:4em;text-align:center">${escapeHtml(opt?.label ?? String(v ?? ''))}</span><span data-ui-adjust="1" style="cursor:pointer;padding:0 0.25em;opacity:0.85">▶</span>`
      }
      if (html === lastSide) return
      lastSide = html
      side.innerHTML = html
      for (const a of (side.querySelectorAll?.('[data-ui-adjust]') ?? []) as unknown as HTMLElement[]) {
        a.onclick = (ev) => {
          ev.stopPropagation()
          if (!this.covered && focusable.enabled()) focusable.adjust?.(Number(a.dataset.uiAdjust))
        }
      }
      const bar = side.querySelector?.('[data-ui-bar]') as HTMLElement | null
      if (bar)
        bar.onclick = (ev) => {
          ev.stopPropagation()
          if (this.covered || !focusable.enabled()) return
          const r = bar.getBoundingClientRect()
          const f = r.width ? Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) : 0
          writes(snap(min + f * (maxNow() - min), step, min))
        }
    }
    const paint = (focused: boolean) => {
      on = focused
      const enabled = focusable.enabled()
      const pad = cardChoicePadding(t, ctx.u, !button)
      const base = cardChoiceCss(t, this.look, t.accent, focused && enabled, ctx.u)
      const own = !(focused && enabled) && node.style?.background
      const ground = own ? `;background:${own === 'none' ? 'transparent' : own}` : ''
      // A button is at least 9em wide inside its padding, as the kit's card buttons (never wider than a box whose width was set); its icon and words stay on one line.
      const padX = t.pixel ? `${ctx.u * 6}px` : '1.6em'
      const layout = tile
        ? `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.1em;width:${this.length(node.width!, ctx, 'w')};height:${this.length(node.height!, ctx, 'h')};min-width:0;text-align:center;white-space:nowrap;font-size:0.8em`
        : button
        ? `display:${ctx.inRow ? 'inline-block' : 'block'};min-width:${ctx.inRow ? '6em' : ctx.sized ? `min(calc(9em + 2 * ${padX}), 100%)` : `calc(9em + 2 * ${padX})`};text-align:center;white-space:nowrap`
        : `display:flex;align-items:center;justify-content:space-between;gap:1.2em;text-align:left;width:${node.width === undefined ? '100%' : e.style.width};min-width:min(22em, ${Math.round(this.m.width * 0.8)}px)`
      painted = applyCss(e, `cursor:${enabled ? 'pointer' : 'default'};padding:${tile ? `${t.pixel ? ctx.u : 3}px` : pad};${layout};${base}${ground};opacity:${enabled ? '' : '0.45'}${ctx.shown.on ? '' : ';display:none'}`, painted)
      // Its own CSS stays on top, focused or not; "&[data-ui-focus] { … }" is its look while picked.
      e.toggleAttribute?.('data-ui-focus', focused && enabled)
      this.ownCss(node, e)
      if (!ctx.shown.on) e.style.setProperty?.('display', 'none', 'important')
    }
    const key = `${node.id}${ctx.item ?? ''}`
    const focusable: Focusable = {
      node,
      key,
      el: e,
      shown: ctx.shown,
      inRow: ctx.inRow,
      enabled: () => !(disabled && evalCondition(disabled, ctx.read)),
      paint,
      activate: () => {
        if (kind === 'button') this.host.run(boundActions(actionList(node.action), ctx.read), node)
        else if (kind === 'toggle') writes(!current())
        else focusable.adjust?.(1)
      },
      adjust:
        kind === 'slider'
          ? (by) => writes(snap(Math.max(min, Math.min(maxNow(), (valueSource ? readNumber(valueSource, ctx.read) : 0) + by * step)), step, min))
          : kind === 'choice'
            ? (by) => {
                const opts = node.options ?? []
                if (!opts.length) return
                const v = current()
                const i = opts.findIndex((o) => o.value === v || String(o.value) === String(v))
                writes(opts[(Math.max(0, i) + by + opts.length) % opts.length]!.value)
              }
            : kind === 'toggle'
              ? () => writes(!current())
              : undefined,
    }
    ctx.scope.items.push(focusable)
    repaints.set(e, () => paint(on))
    ctx.scope.updaters.push(() => {
      drawSide()
      // A disabled button looks it (and loses the pick).
      const enabled = focusable.enabled()
      if ((e.style.opacity === '0.45') === enabled) paint(on)
    })
    paint(false)
    drawSide()
    e.onclick = () => {
      if (this.covered || !focusable.enabled()) return
      this.setFocus(key)
      focusable.activate()
    }
    e.onmouseenter = () => {
      if (this.covered || !focusable.enabled() || this.focusId === key) return
      this.setFocus(key)
      this.host.moved?.()
    }
    return e
  }

  private bar(node: UiNode, ctx: Ctx): HTMLElement {
    const t = ctx.t
    const e = el('div', { display: 'flex', flexDirection: 'column', gap: '0.25em', alignItems: 'stretch' })
    let label: HTMLElement | null = null
    if (node.text !== undefined) {
      label = el('div', { fontSize: '0.85em', color: t.sub }, e)
      this.bindText(node, ctx, (text) => {
        label!.textContent = text
      })
    }
    const holder = el('div', {}, e)
    const value = source(node.value ?? 0)
    const max = source(node.max ?? 1)
    const width = node.width !== undefined ? '100%' : undefined
    let last = ''
    const draw = () => {
      const o = this.overrides.get(node.id)?.value
      const m = readNumber(max, ctx.read)
      const v = typeof o === 'number' ? o : readNumber(value, ctx.read)
      const html = healthBarHtml(t, m > 0 ? Math.max(0, Math.min(1, v / m)) : 0, ctx.u, width)
      if (html !== last) holder.innerHTML = last = html
    }
    draw()
    ctx.scope.updaters.push(draw)
    return e
  }

  private keysNode(node: UiNode, ctx: Ctx): HTMLElement {
    const t = ctx.t
    const e = el('div', { display: 'inline-flex', alignItems: 'center', gap: this.em(0.45, ctx), whiteSpace: 'nowrap', justifyContent: 'center' })
    const caps = el('span', { display: 'inline-flex', alignItems: 'center', gap: this.em(0.45, ctx) }, e)
    const label = node.text !== undefined ? el('span', { color: t.sub }, e) : null
    let last = ''
    const draw = () => {
      const names = this.host.keys(node.key ?? 'pick')
      const html = names.map((k) => keyCapHtml(t, this.look, k, ctx.u)).join('<span style="opacity:0.7">or</span>')
      if (html !== last) caps.innerHTML = last = html
    }
    draw()
    ctx.scope.updaters.push(draw)
    if (label)
      this.bindText(node, ctx, (text) => {
        label.textContent = text
      })
    return e
  }

  private hearts(node: UiNode, ctx: Ctx): HTMLElement {
    const t = ctx.t
    const e = el('div', { display: 'flex', alignItems: 'center', gap: '0.15em' })
    const value = source(node.value ?? 'player.health')
    const max = source(node.max ?? 'player.maxHealth')
    let last = ''
    const draw = () => {
      const amount = readNumber(value, ctx.read)
      const m = readNumber(max, ctx.read)
      if (node.health === 'bar') {
        const html = healthBarHtml(t, m > 0 ? Math.max(0, Math.min(1, amount / m)) : 0, ctx.u)
        if (html !== last) e.innerHTML = last = html
        return
      }
      const hearts = heartsHtml(t, this.look, { amount, max: Math.max(0, m) }, node.perHeart ?? 1, ctx.u)
      if (hearts.html === last) return
      e.innerHTML = last = hearts.html
      e.style.gap = hearts.gap
    }
    draw()
    ctx.scope.updaters.push(draw)
    return e
  }

  private counters(node: UiNode, ctx: Ctx): HTMLElement {
    const t = ctx.t
    const e = el('div', { display: 'flex', flexDirection: 'column', gap: '0.3em', alignItems: 'inherit' })
    let last = ''
    const draw = () => {
      const wanted = node.counters ?? ['coins']
      const items = ctx.read(path('inventory.items'))
      const all = Array.isArray(items) ? (items as { name: string; count: number; icon?: string }[]) : []
      const names = wanted.includes('*') ? all.filter((i) => i.count > 0).map((i) => i.name) : wanted
      const html = names
        .map((n) => {
          const key = n.trim().replace(/\s+/g, '_')
          const count = Number(ctx.read(path(`inventory.${key}`)) ?? 0)
          const total = node.totals === false ? null : ctx.read(path(`inventory.${key}.total`))
          const icon = String(ctx.read(path(`inventory.${key}.icon`)) || 'coin')
          return counterPillHtml(t, this.look, iconArtHtml(t, icon, this.host.url), count, typeof total === 'number' ? total : null, ctx.u, node.showNames ? n : undefined)
        })
        .join('')
      if (html !== last) e.innerHTML = last = html
    }
    draw()
    ctx.scope.updaters.push(draw)
    return e
  }

  private list(node: UiNode, ctx: Ctx): HTMLElement {
    const e = el('div', { boxSizing: 'border-box' })
    if (node.columns && node.columns > 1) Object.assign(e.style, { display: 'grid', gridTemplateColumns: `repeat(${node.columns}, auto)`, gap: this.em(node.gap ?? 0.4, ctx), justifyItems: FLEX_ALIGN[node.align ?? 'stretch'] })
    else Object.assign(e.style, { display: 'flex', flexDirection: 'column', gap: this.em(node.gap ?? 0.4, ctx), alignItems: FLEX_ALIGN[node.align ?? 'stretch'] })
    const items = node.items ? compilePath(node.items) : null
    const empty = node.empty !== undefined ? template(node.empty) : null
    let child = newScope()
    ctx.scope.items.push(child)
    let key: string | null = null
    const draw = () => {
      const value = items ? ctx.read(items) : null
      const list = Array.isArray(value) ? value.slice(0, 2000) : []
      const next = JSON.stringify(list)
      if (next === key) {
        for (const u of child.updaters) u()
        return
      }
      key = next
      disposeScope(child)
      clear(e)
      const scopeIndex = ctx.scope.items.indexOf(child)
      child = newScope()
      if (scopeIndex >= 0) ctx.scope.items[scopeIndex] = child
      if (!list.length && empty) {
        const note = el('div', { color: ctx.t.sub, fontSize: '0.85em' }, e)
        note.textContent = fillTemplate(empty, ctx.read)
      }
      list.forEach((item, index) => {
        const read: BindReader = (p) => {
          if (p.root === 'index') return index
          if (p.root === 'item') return p.keys.reduce<unknown>((at, k) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[k] : undefined), item)
          return ctx.read(p)
        }
        if (node.template) this.buildNode({ ...node.template, id: `${node.template.id}` }, { ...ctx, read, scope: child, inRow: (node.columns ?? 1) > 1, item: `${ctx.item ?? ''}#${index}` }, e)
      })
      for (const u of child.updaters) u()
      this.paintFocus()
    }
    draw()
    ctx.scope.updaters.push(draw)
    return e
  }

  private widget(node: UiNode, ctx: Ctx): HTMLElement {
    const render = node.widget ? this.host.widget(node.widget) : null
    if (!render) {
      const e = el('div', {})
      e.textContent = ''
      return e
    }
    const t = ctx.t
    const theme = { font: t.font, text: t.text, sub: t.sub, accent: t.accent, panel: t.panel, pixel: t.pixel }
    const at = `${node.id}${ctx.item ?? ''}`
    const key = JSON.stringify([this.built, node.widget, node.text, node.props, theme])
    if (this.building && !this.building.widgets.includes(at)) this.building.widgets.push(at)
    const spare = this.spare?.get(at)
    this.spare?.delete(at)
    if (spare && (spare.key !== key || spare.render !== render)) dropWidget(spare)
    else if (spare) {
      this.widgets.set(at, spare)
      this.dropWith(ctx.scope, at, spare)
      Object.assign(spare.element.style, spare.placed)
      return spare.element
    }
    const e = el('div', {})
    let cleanup: (() => void) | null = null
    try {
      const done = render(
        e,
        { id: node.id, text: this.textNow(node, ctx), props: node.props ?? {} },
        {
          file: this.path,
          read: (p) => {
            const parsed = parsePath(p)
            return parsed.ok ? ctx.read(parsed.value) : undefined
          },
          theme,
        },
      )
      if (typeof done === 'function') cleanup = done
    } catch (error) {
      console.warn(`The widget "${node.widget}" in ${this.path} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    const style = e.style as unknown as Record<string, string>
    const made: KeptWidget = { key, render, element: e, cleanup, placed: Object.fromEntries(PLACED_STYLES.map((k) => [k, style[k] ?? ''])) }
    this.widgets.set(at, made)
    this.dropWith(ctx.scope, at, made)
    return e
  }

  /** A widget goes with the part it is in, unless that part is only being drawn again (it may be taken over). */
  private dropWith(scope: Scope, at: string, w: KeptWidget): void {
    scope.cleanups.push(() => {
      if (this.spare?.get(at) === w) return
      if (this.widgets.get(at) === w) this.widgets.delete(at)
      dropWidget(w)
    })
  }

  // --- each frame -----------------------------------------------------------------------------

  /** Follows the game: texts, bars and what shows (only what changed is touched). */
  update(): void {
    if (this.disposed) return
    for (const top of this.tops) for (const u of top.scope.updaters) u()
    // The pick never stays on something hidden or turned off.
    const f = this.current()
    if (this.focusId && (!f || !isShown(f.shown) || !f.enabled())) {
      const list = this.focusables()
      const next = list.find((x) => x.enabled())
      if (next?.key !== this.focusId) {
        this.focusId = next?.key ?? null
        this.paintFocus()
      }
    } else if (!this.focusId && this.takesInput) {
      const next = this.focusables().find((x) => x.enabled())
      if (next) {
        this.focusId = next.key
        this.paintFocus()
      }
    }
  }

  /** What the keys can pick now, in order (shown ones). */
  private focusables(): Focusable[] {
    return walkScope(this.scope).filter((f) => isShown(f.shown))
  }

  private current(): Focusable | null {
    return this.focusId ? (walkScope(this.scope).find((f) => f.key === this.focusId) ?? null) : null
  }

  private paintFocus(): void {
    for (const f of walkScope(this.scope)) f.paint(f.key === this.focusId)
  }

  /** The picked node's id (inside a list, its node's id: what the document names). */
  get focused(): string | null {
    return this.focusId === null ? null : (walkScope(this.scope).find((f) => f.key === this.focusId)?.node.id ?? this.focusId.split('#')[0]!)
  }

  /** Picks a node by id (inside a list, its first item), or by its key ("space#3"). */
  setFocus(id: string | null): void {
    const key = id === null ? null : walkScope(this.scope).some((f) => f.key === id) ? id : (walkScope(this.scope).find((f) => f.node.id === id)?.key ?? id)
    if (key === this.focusId) return
    this.focusId = key
    this.paintFocus()
  }

  /** Up/down: the previous or next thing to pick (wraps). */
  move(step: -1 | 1): boolean {
    const list = this.focusables().filter((f) => f.enabled())
    if (!list.length) return false
    const i = list.findIndex((f) => f.key === this.focusId)
    const from = i < 0 ? (step > 0 ? -1 : list.length) : i
    const next = list[(from + step + list.length) % list.length]!
    if (next.key === this.focusId) return false
    this.setFocus(next.key)
    return true
  }

  /** Left/right: changes a slider or a choice; in a row of buttons, moves along it. */
  adjust(by: -1 | 1): boolean {
    const f = this.current()
    if (!f) return false
    if (f.adjust && f.node.type !== 'toggle') {
      f.adjust(by)
      return true
    }
    if (f.inRow || f.node.type === 'toggle') return f.node.type === 'toggle' ? (f.adjust?.(by), true) : this.move(by)
    return false
  }

  /** Space, Enter or a controller's A: does what the picked thing does. */
  activate(): boolean {
    const f = this.current()
    if (!f || !f.enabled() || !isShown(f.shown)) return false
    f.activate()
    return true
  }

  // --- what code and the editor read and change ---------------------------------------------------

  element(id: string): HTMLElement | null {
    return this.elements.get(id) ?? null
  }

  /** Every node's box in the view (px), for the editor's handles and the lint. */
  boxes(): NodeBox[] {
    const base = this.root.getBoundingClientRect()
    const out: NodeBox[] = []
    for (const [id, e] of this.elements) {
      if (e.style.display === 'none') continue
      const r = e.getBoundingClientRect()
      if (!r.width && !r.height) continue
      out.push({ id, left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height })
    }
    return out
  }

  override(id: string): NodeOverride | undefined {
    return this.overrides.get(id)
  }

  /** Sets (or with undefined fields clears) what code changed on a node; a style change draws again. */
  setOverride(id: string, change: NodeOverride): void {
    const next = { ...this.overrides.get(id), ...change }
    for (const k of Object.keys(next) as (keyof NodeOverride)[]) if (next[k] === undefined) delete next[k]
    if (Object.keys(next).length) this.overrides.set(id, next)
    else this.overrides.delete(id)
    if ('style' in change) this.build()
    else this.update()
  }

  /** Fades out (screens), then removes itself. */
  close(): void {
    if (this.disposed) return
    if (this.doc.layer !== 'screen' || typeof setTimeout === 'undefined') return this.dispose()
    this.covered = true
    this.root.style.transition = 'opacity 0.2s ease-in'
    this.root.style.opacity = '0'
    this.root.style.pointerEvents = 'none'
    setTimeout(() => this.dispose(), 220)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resize?.disconnect()
    disposeScope(this.scope)
    this.root.remove()
  }
}

// --- helpers ------------------------------------------------------------------------------------

const templates = new Map<string, TemplatePart[]>()
/** Actions with what is shown filled in (a button in a list: "{index}", "{item.item}"). */
function boundActions(actions: UiAction[], read: BindReader): UiAction[] {
  const fill = (s: string | undefined) => (s !== undefined && s.includes('{') ? fillTemplate(template(s), read) : s)
  return actions.map((a) => {
    if (a.do === 'item') return { ...a, at: fill(a.at), item: fill(a.item) }
    if (a.do === 'event' && typeof a.payload === 'string' && a.payload.includes('{')) return { ...a, payload: fill(a.payload) }
    return a
  })
}

function template(text: string): TemplatePart[] {
  let t = templates.get(text)
  if (!t) {
    const parsed = parseTemplate(text)
    t = parsed.ok ? parsed.value : [text]
    if (templates.size > 2000) templates.clear()
    templates.set(text, t)
  }
  return t
}

function compile(parsed: { ok: true; value: Condition } | { ok: false; error: string }): Condition | null {
  return parsed.ok ? parsed.value : { kind: 'literal', value: false }
}

function compilePath(text: string): BindPath | null {
  const p = parsePath(text)
  return p.ok ? p.value : null
}

const paths = new Map<string, BindPath>()
function path(text: string): BindPath {
  let p = paths.get(text)
  if (!p) {
    const parsed = parsePath(text)
    p = parsed.ok ? parsed.value : { root: 'data', keys: ['_'], text }
    if (paths.size > 2000) paths.clear()
    paths.set(text, p)
  }
  return p
}

function source(v: string | number): number | BindPath {
  const parsed = parseNumberSource(v)
  return parsed.ok ? parsed.value : 0
}

function snap(v: number, step: number, min: number): number {
  const n = Math.round((v - min) / step) * step + min
  return Math.round(n * 1e6) / 1e6
}

function clockOf(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** A backdrop like the kit's cards: the color dimming toward the edges. */
export function backdropCss(color: string): string {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color.trim()) ?? /^#([0-9a-f]{3})$/i.exec(color.trim())
  if (!hex) return color
  const rgb = hex[1]!.length === 3 ? `#${hex[1]}` : `#${hex[1]}`
  const alpha = hex[2] !== undefined ? parseInt(hex[2], 16) / 255 : 1
  if (alpha <= 0.01) return ''
  return `radial-gradient(ellipse at center, ${rgba(rgb, +(0.4 * alpha).toFixed(3))} 0%, ${rgba(rgb, +(0.88 * alpha).toFixed(3))} 80%)`
}

/** A project image path as a URL (URLs and data: as they are). */
function resolveUrl(src: string, url: (path: string) => string): string {
  return /^(?:https?:|data:|blob:|age-game:)/.test(src) ? src : url(src)
}

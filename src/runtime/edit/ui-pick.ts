/**
 * Clicking the game's own UI in the paused game (menus, HUD parts, what game
 * code drew with `game.addUI`). The UI layer lets every click through to the
 * game (`pointer-events: none`), so for one synchronous moment a class turns
 * pointer events on for everything in it and the page is asked what is
 * under the point; then it is turned off again. Of what is there, front to
 * back, elements that draw nothing at that point (empty layout boxes, fully
 * faded ones) are passed over; the first that draws something counts, as
 * the nearest tagged element at or above it (`data-ui-*`, see
 * gameplay/ui.ts, gameplay/ui-place.ts and the UI documents' `data-ui-doc`
 * / `data-ui-node`). Nothing tagged there: the click goes on to the world.
 */
import type { UiHit, UiRect, UiRef } from '@shared/play'
import { UI_PART_LABELS, type UiPart } from '../gameplay/ui-style'

/** The class that lets the UI layer be hit for a moment (the exported game never has it). */
export const PICK_CLASS = 'foliage-edit-pick'
const STYLE_ID = 'foliage-edit-pick-style'

/** What tags a piece of UI the editor can select. */
const TAG_KEYS = ['uiPart', 'uiParam', 'uiOwner', 'uiNode', 'uiDoc', 'screenChoice'] as const
const TAG_SELECTOR = '[data-ui-part],[data-ui-param],[data-ui-owner],[data-ui-node],[data-ui-doc],[data-screen-choice]'
/** What names a piece (UiRef) for finding it again; `source` (who speaks) is only information. */
const IDENTITY = ['part', 'screen', 'choice', 'param', 'doc', 'node', 'owner', 'behavior', 'index'] as const

/** The few style values the pick reads (a real `CSSStyleDeclaration` has them). */
export interface UiStyleLike {
  opacity?: string
  visibility?: string
  backgroundColor?: string
  backgroundImage?: string
  borderTopWidth?: string
  borderTopStyle?: string
  boxShadow?: string
}

/** An element as the pick sees it (a DOM element; tests use stand-ins). */
export interface UiElementLike {
  tagName: string
  classList?: ArrayLike<string>
  dataset: Record<string, string | undefined>
  textContent: string | null
  parentElement?: UiElementLike | null
  parentNode?: unknown
  childNodes?: ArrayLike<{ nodeType: number; textContent: string | null }>
  children?: ArrayLike<unknown>
  getBoundingClientRect(): { left: number; top: number; width: number; height: number }
}

export interface UiPickEnv {
  /** The game's UI layer (`game.ui`). */
  root: UiElementLike
  /** Elements under a point (client pixels), front to back, with the UI layer hittable. */
  elementsAt(x: number, y: number): UiElementLike[]
  style(element: UiElementLike): UiStyleLike
  /** An object's name, for labels ("UI made by ScoreDisplay on “Game”"). */
  entityName(id: string): string | null
}

/** The page's own: elements from the browser, styles as computed. */
export function domPickEnv(root: HTMLElement, entityName: (id: string) => string | null): UiPickEnv {
  return {
    root: root as unknown as UiElementLike,
    elementsAt: (x, y) => {
      ensurePickStyle(root.ownerDocument)
      root.classList.add(PICK_CLASS)
      try {
        return root.ownerDocument.elementsFromPoint(x, y) as unknown as UiElementLike[]
      } finally {
        root.classList.remove(PICK_CLASS)
      }
    },
    style: (element) => getComputedStyle(element as unknown as Element),
    entityName,
  }
}

function ensurePickStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return
  const style = doc.createElement('style')
  style.id = STYLE_ID
  style.textContent = `.${PICK_CLASS}, .${PICK_CLASS} * { pointer-events: auto !important; }`
  doc.head.appendChild(style)
}

const parentOf = (e: UiElementLike): UiElementLike | null => (e.parentElement ?? (e.parentNode as UiElementLike | null | undefined) ?? null) as UiElementLike | null

/** The UI piece on top at a point of the game view (CSS pixels from its top-left corner), or null. */
export function pickUi(env: UiPickEnv, x: number, y: number): UiHit | null {
  const origin = env.root.getBoundingClientRect()
  let stack: UiElementLike[]
  try {
    stack = env.elementsAt(origin.left + x, origin.top + y)
  } catch {
    return null
  }
  for (const element of stack) {
    if (element === env.root || !inside(env.root, element)) continue
    if (!paints(env, element) || faded(env, element)) continue
    const tagged = taggedAt(env.root, element)
    if (tagged) {
      const hit = hitOf(env, tagged)
      const said = saidAt(tagged, element)
      if (said.length) hit.said = said
      const classes = classesAt(tagged, element)
      if (classes.length) hit.classes = classes
      const spot = spotOf(env, tagged, element)
      if (spot) hit.spot = spot
      if (isVeil(env, element)) hit.veil = true
      return hit
    }
    // Drawn but untagged (a fade, a backdrop): the world behind it is what was meant.
  }
  return null
}

/** The element of a piece the editor selected, or null when it is not shown now. */
export function findUi(root: UiElementLike & { querySelectorAll?(selector: string): ArrayLike<unknown> }, ref: UiRef): UiElementLike | null {
  if (typeof root.querySelectorAll !== 'function') return null
  const list = root.querySelectorAll(TAG_SELECTOR) as ArrayLike<UiElementLike>
  for (let i = 0; i < list.length; i++) {
    const element = list[i]!
    if (sameRef(refOf(root, element), ref)) return element
  }
  return null
}

/** An element's box; for one with no size of its own (everything in it is placed absolutely), the box around what is in it. */
function around(element: UiElementLike, depth = 3): { left: number; top: number; width: number; height: number } {
  const own = element.getBoundingClientRect()
  const inner = element.children
  if ((own.width > 0 && own.height > 0) || !inner?.length || depth <= 0) return own
  const boxes = Array.from(inner as ArrayLike<UiElementLike>).slice(0, 60).map((e) => around(e, depth - 1)).filter((b) => b.width > 0 && b.height > 0)
  if (!boxes.length) return own
  const [left, top] = [Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top))]
  return { left, top, width: Math.max(...boxes.map((b) => b.left + b.width)) - left, height: Math.max(...boxes.map((b) => b.top + b.height)) - top }
}

/** The box of an element on the game view, or null when it shows nothing (hidden, or no size). */
export function uiRectOf(root: UiElementLike, element: UiElementLike): UiRect | null {
  const box = around(element)
  if (!(box.width > 0) && !(box.height > 0)) return null
  const origin = root.getBoundingClientRect()
  const r = (n: number) => Math.round(n * 100) / 100
  return { x: r(box.left - origin.left), y: r(box.top - origin.top), width: r(box.width), height: r(box.height) }
}

/** The piece an element names: its own tags and those of what it is inside (nearest first). */
export function refOf(root: UiElementLike, element: UiElementLike): UiRef {
  const ref: UiRef = {}
  for (let e: UiElementLike | null = element; e && e !== root; e = parentOf(e)) {
    const d = e.dataset
    if (ref.part === undefined && d.uiPart !== undefined) ref.part = d.uiPart
    if (ref.screen === undefined && d.uiScreen !== undefined) ref.screen = d.uiScreen
    if (ref.param === undefined && d.uiParam !== undefined) ref.param = d.uiParam
    if (ref.choice === undefined && d.screenChoice !== undefined && Number.isFinite(Number(d.screenChoice))) ref.choice = Number(d.screenChoice)
    if (ref.source === undefined && d.uiSource) ref.source = d.uiSource
    if (ref.doc === undefined && d.uiDoc !== undefined) ref.doc = d.uiDoc
    if (ref.node === undefined && d.uiNode !== undefined) ref.node = d.uiNode
    if (ref.owner === undefined && d.uiOwner !== undefined) {
      ref.owner = d.uiOwner
      if (d.uiBehavior !== undefined) ref.behavior = d.uiBehavior
      if (Number.isFinite(Number(d.uiIndex))) ref.index = Number(d.uiIndex)
    }
  }
  return ref
}

/** Two refs name the same piece. */
export function sameRef(a: UiRef, b: UiRef): boolean {
  return IDENTITY.every((key) => (a[key] ?? null) === (b[key] ?? null))
}

function inside(root: UiElementLike, element: UiElementLike): boolean {
  for (let e: UiElementLike | null = element; e; e = parentOf(e)) if (e === root) return true
  return false
}

/** The words in an element as they read, without the styles and scripts code put in it. */
function wordsIn(element: UiElementLike): string {
  let text = ''
  const visit = (node: UiElementLike): void => {
    if (/^(?:STYLE|SCRIPT)$/i.test(node.tagName ?? '')) return
    const list = node.childNodes as ArrayLike<UiElementLike & { nodeType: number }> | undefined
    if (!list) text += node.textContent ?? ''
    else for (let i = 0; i < list.length; i++) {
      if (list[i]!.nodeType === 3) text += list[i]!.textContent ?? ''
      else if (list[i]!.nodeType === 1) visit(list[i]!)
    }
  }
  visit(element)
  return text.replace(/\s+/g, ' ').trim()
}

/** The words at a point, nearest first: the element's own, then those of what it is in, up to the tagged piece. */
function saidAt(tagged: UiElementLike, element: UiElementLike): string[] {
  const out: string[] = []
  for (let e: UiElementLike | null = element; e && out.length < 4; e = e === tagged ? null : parentOf(e)) {
    const words = wordsIn(e)
    if (words.length > 600) break
    if (words && out.at(-1) !== words) out.push(words)
  }
  return out
}

/** The classes of the element at a point, then of what it is in, up to the tagged piece (those without any left out). */
function classesAt(tagged: UiElementLike, element: UiElementLike): string[][] {
  const out: string[][] = []
  for (let e: UiElementLike | null = element; e && out.length < 6; e = e === tagged ? null : parentOf(e)) {
    const classes = Array.from(e.classList ?? []).filter((c) => c.length <= 80).slice(0, 12)
    if (classes.length) out.push(classes)
  }
  return out
}

const areaOf = (r: { width: number; height: number }) => Math.max(0, r.width) * Math.max(0, r.height)
/** A piece covering this much of the view is a layer, not a thing on the screen. */
const LAYER_COVER = 0.6
/** A gradient that fades out is a shade from this much of the view up; a smaller one is a bar or a glow someone may want. */
const SHADE_COVER = 0.12

/** In a layer that covers the view: the box of the thing clicked in it (the largest around the click that is not such a layer). */
function spotOf(env: UiPickEnv, tagged: UiElementLike, element: UiElementLike): UiRect | null {
  const view = areaOf(env.root.getBoundingClientRect())
  if (!(view > 0) || element === tagged || areaOf(tagged.getBoundingClientRect()) < view * LAYER_COVER) return null
  let thing: UiElementLike | null = null
  for (let e: UiElementLike | null = element; e && e !== tagged; e = parentOf(e)) if (areaOf(e.getBoundingClientRect()) < view * LAYER_COVER) thing = e
  return thing ? uiRectOf(env.root, thing) : null
}

/** It draws only a shade that fades to nothing, or a see-through color over most of the view: no words, border or picture. */
function isVeil(env: UiPickEnv, element: UiElementLike): boolean {
  if (SHOWS.has(element.tagName.toUpperCase()) || ownText(element)) return false
  const s = env.style(element)
  if (s.borderTopStyle && s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth ?? '0') > 0) return false
  const color = s.backgroundColor ?? ''
  const solid = !!color && !transparent(color) && !/^rgba\(/.test(color.replace(/\s+/g, ''))
  if (solid) return false
  const image = s.backgroundImage && s.backgroundImage !== 'none' ? s.backgroundImage : ''
  if (image && !/gradient\(/.test(image)) return false
  if (/url\(/.test(image)) return false
  const view = areaOf(env.root.getBoundingClientRect())
  const cover = view > 0 ? areaOf(element.getBoundingClientRect()) / view : 0
  if (cover >= SHADE_COVER && /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)|rgb\([^)]*\/\s*0%?\)/.test(image)) return true
  return cover >= LAYER_COVER && (!image || /rgba\(/.test(image))
}

/** The nearest tagged element at or above `element` (below the root), or null. */
function taggedAt(root: UiElementLike, element: UiElementLike): UiElementLike | null {
  for (let e: UiElementLike | null = element; e && e !== root; e = parentOf(e)) {
    if (TAG_KEYS.some((key) => e!.dataset[key] !== undefined)) return e
  }
  return null
}

const SHOWS = new Set(['IMG', 'CANVAS', 'SVG', 'VIDEO', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'PROGRESS', 'METER'])

/** It draws something itself: words, a picture, a background, a border or a shadow. */
function paints(env: UiPickEnv, element: UiElementLike): boolean {
  if (SHOWS.has(element.tagName.toUpperCase())) return true
  if (ownText(element)) return true
  const s = env.style(element)
  if (s.visibility === 'hidden' || s.visibility === 'collapse') return false
  if (s.backgroundImage && s.backgroundImage !== 'none') return true
  if (s.backgroundColor && !transparent(s.backgroundColor)) return true
  if (s.borderTopStyle && s.borderTopStyle !== 'none' && parseFloat(s.borderTopWidth ?? '0') > 0) return true
  if (s.boxShadow && s.boxShadow !== 'none') return true
  return false
}

/** Words of its own (not only its children's). */
function ownText(element: UiElementLike): string {
  const nodes = element.childNodes
  if (nodes) {
    let text = ''
    for (let i = 0; i < nodes.length; i++) if (nodes[i]!.nodeType === 3) text += nodes[i]!.textContent ?? ''
    return text.trim()
  }
  return element.children && element.children.length ? '' : (element.textContent ?? '').trim()
}

function transparent(color: string): boolean {
  const c = color.replace(/\s+/g, '').toLowerCase()
  if (c === 'transparent' || c === '') return true
  const m = /^rgba\([^)]*,([\d.]+)\)$/.exec(c)
  return !!m && Number(m[1]) < 0.05
}

/** Faded out (it and what it is in, together, under 5% opaque) or hidden. */
function faded(env: UiPickEnv, element: UiElementLike): boolean {
  let opacity = 1
  for (let e: UiElementLike | null = element; e; e = parentOf(e)) {
    const s = env.style(e)
    if (s.visibility === 'hidden') return true
    const o = parseFloat(s.opacity ?? '1')
    if (Number.isFinite(o)) opacity *= o
    if (opacity < 0.05) return true
    if (e === env.root) break
  }
  return false
}

const SCREENS: Record<string, string> = {
  title: 'the title screen',
  pause: 'the pause menu',
  win: 'the win screen',
  lose: 'the game-over screen',
  help: 'How to play',
  confirm: 'the “New game?” question',
  settings: 'Settings',
  controls: 'Controls',
}
const capped = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function hitOf(env: UiPickEnv, element: UiElementLike): UiHit {
  const ref = refOf(env.root, element)
  const kind: UiHit['kind'] = ref.doc !== undefined || ref.node !== undefined ? 'node' : ref.owner !== undefined ? 'code' : 'part'
  // Words only for small pieces (a button, a title), not whole panels.
  const words = ref.param !== undefined || ref.choice !== undefined || ref.node !== undefined ? capped(wordsIn(element), 200) : ''
  const hit: UiHit = { kind, ...ref, label: '', rect: uiRectOf(env.root, element) ?? { x: 0, y: 0, width: 0, height: 0 } }
  if (words) hit.text = words
  hit.label = capped(labelOf(env, hit), 200)
  const outer = outerOf(env, element, hit)
  if (outer) hit.outer = outer
  return hit
}

/**
 * The whole piece a hit is part of, when that is not itself: a UI document's top-level node (the
 * node right inside the document's root), or the built-in card a button or a title is on.
 */
function outerOf(env: UiPickEnv, element: UiElementLike, hit: UiHit): UiHit['outer'] | undefined {
  if (hit.kind === 'node') {
    let top: UiElementLike | null = null
    for (let e: UiElementLike | null = element; e && e !== env.root; e = parentOf(e)) {
      if (e.dataset.uiDoc !== undefined) break
      if (e.dataset.uiNode !== undefined) top = e
    }
    const node = top?.dataset.uiNode
    if (!top || node === undefined || node === hit.node) return undefined
    const rect = uiRectOf(env.root, top)
    return rect ? { node, label: capped(`${node} (${hit.doc ?? 'a UI file'})`, 200), rect } : undefined
  }
  if (hit.kind === 'part' && hit.part === 'card' && (hit.choice !== undefined || hit.param !== undefined)) {
    for (let e: UiElementLike | null = element; e && e !== env.root; e = parentOf(e)) {
      if (e.dataset.uiPart !== 'card') continue
      const rect = uiRectOf(env.root, e)
      return rect ? { part: 'card', label: upper(SCREENS[hit.screen ?? ''] ?? 'a menu'), rect } : undefined
    }
  }
  return undefined
}

function labelOf(env: UiPickEnv, hit: UiHit): string {
  const text = hit.text ? `“${hit.text}”` : ''
  if (hit.kind === 'node') return hit.node === undefined && !text ? `The whole screen (${hit.doc ?? 'a UI file'})` : `${text || hit.node} (${hit.doc ?? 'a UI file'})`
  if (hit.kind === 'code') {
    const owner = hit.owner ? env.entityName(hit.owner) : null
    return hit.behavior ? `UI made by ${hit.behavior}${owner ? ` on “${owner}”` : ''}` : 'UI made by the game’s code'
  }
  if (hit.part === 'card') {
    const screen = SCREENS[hit.screen ?? ''] ?? 'a menu'
    if (hit.choice !== undefined) return `${text || 'A'} button on ${screen}`
    if (hit.param !== undefined) return `${text || 'Words'} on ${screen}`
    return upper(screen)
  }
  const part = UI_PART_LABELS[hit.part as UiPart] ?? 'Part of the game’s UI'
  if (hit.part === 'dialog' && hit.source) {
    const name = env.entityName(hit.source)
    if (name) return `${part} (“${name}” speaks)`
  }
  return part
}

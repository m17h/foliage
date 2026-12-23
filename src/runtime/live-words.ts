/**
 * Words changed in the game's code while it runs (Play in the editor): the
 * ones on the screen now change too, in the texts of the game's UI and in what
 * code gave its screens (`game.screens.data`), so a line of speech or a hint
 * reads as typed even in a paused game, where the code that wrote it does not
 * run again. What fills the holes ("Steer with WASD.") stays as it is.
 */
import { swapWords } from '@shared/live-numbers/words'

interface TextNodeLike {
  nodeType: number
  data?: string
  childNodes?: ArrayLike<TextNodeLike>
  nodeName?: string
}

/** Every text under `root` that says `from` says `to`; returns how many changed. */
export function swapShownWords(root: TextNodeLike, from: string, to: string): number {
  let changed = 0
  const visit = (node: TextNodeLike): void => {
    if (node.nodeType === 3) {
      const next = node.data ? swapWords(node.data, from, to) : null
      if (next !== null && next !== node.data) {
        node.data = next
        changed++
      }
      return
    }
    if (node.nodeName === 'STYLE' || node.nodeName === 'SCRIPT') return
    const list = node.childNodes
    if (list) for (let i = 0; i < list.length; i++) visit(list[i]!)
  }
  visit(root)
  return changed
}

/** Where a color stands in the CSS of the game: the rule it is in (absent: any) and its property. */
export interface StyleSpot {
  property: string
  selector?: string
}

const tight = (selector: string) => selector.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim()
const sixDigits = (hex: string) => (hex.length < 7 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex.slice(0, 7)).toLowerCase()

/** The CSS with that color of that rule changed (`.scrap { background: #fbf3e1 }`), or null when it is not in it. */
export function swapCssColor(css: string, spot: StyleSpot, from: string, to: string): string | null {
  let changed = false
  const out = css.replace(/([^{}]*)\{([^{}]*)\}/g, (rule, selector: string, body: string) => {
    if (spot.selector !== undefined && tight(selector) !== spot.selector) return rule
    const next = body.replace(/([\w-]+)(\s*:)([^;]*)/g, (decl, property: string, colon: string, value: string) => {
      if (property.toLowerCase() !== spot.property) return decl
      return property + colon + value.replace(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])/gi, (hex) => {
        if (sixDigits(hex) !== from.toLowerCase()) return hex
        changed = true
        return to + (hex.length === 9 ? hex.slice(7) : '')
      })
    })
    return `${selector}{${next}}`
  })
  return changed ? out : null
}

/** A color of the game's CSS changed: its style sheets on the page say the new one. */
export function swapShownColors(sheets: Iterable<{ textContent: string | null }>, spot: StyleSpot, from: string, to: string): number {
  let changed = 0
  for (const sheet of sheets) {
    const next = sheet.textContent ? swapCssColor(sheet.textContent, spot, from, to) : null
    if (next === null || next === sheet.textContent) continue
    sheet.textContent = next
    changed++
  }
  return changed
}

/** The same in plain data (strings in lists and records, a few levels deep), as a new value only when something changed. */
export function swapDataWords(value: unknown, from: string, to: string, depth = 4): unknown {
  if (typeof value === 'string') return swapWords(value, from, to) ?? value
  if (!value || typeof value !== 'object' || depth <= 0) return value
  if (Array.isArray(value)) {
    const next = value.map((v) => swapDataWords(v, from, to, depth - 1))
    return next.some((v, i) => v !== value[i]) ? next : value
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  const entries = Object.entries(value)
  const next = entries.map(([k, v]) => [k, swapDataWords(v, from, to, depth - 1)] as const)
  return next.some(([, v], i) => v !== entries[i]![1]) ? Object.fromEntries(next) : value
}

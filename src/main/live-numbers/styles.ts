/**
 * Colors inside styling text that game code writes: the CSS of a speech
 * bubble (`.scrap { background: #fbf3e1 }`), the style of a tag in some HTML
 * (`<b style="color:#fff">`), a shadow (`'0 0 8px #ffaa00'`). Each is one
 * color value with the property and the rule it belongs to, so the editor can
 * show "Background" next to the bubble someone clicked.
 *
 * Anchors: `<path>@s<n>_<k>`: the n-th string under that path (every string
 * counts), the k-th color in it.
 */
import type { ColorStyle } from '@shared/live-numbers/format'
import { readColorString } from '@shared/live-numbers/format'
import { SKIP_KEYS, anchorPath, contextName, isNode, mayCut, placeName, type Frame, type N } from './ast'
import type { CodeEdit } from './words'

export interface FoundStyleColor {
  anchor: string
  value: string
  raw: string
  colorStyle: ColorStyle
  span: [number, number]
  /** `background`, `border-color`, `--ink`. */
  property: string
  /** The rule it is in (`.scrap.loud::after`), or the classes of the tag it is on. */
  selector?: string
  section: string
  place?: string
  /** How a Play build reads it live (absent: the text is not one code can go into). */
  live?: (slot: number) => CodeEdit[]
}

/** Colors per file at most. */
const MOST = 200
const COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z_-])/gi
/** Names whose whole text is one style value (`el.style.boxShadow = '0 0 8px #fa0'`). */
const STYLE_NAME = /(?:shadow|border|background|outline|gradient|filter)$/i

/** The property a color at `at` belongs to, and the rule or tag around it; null: not styling. */
function whereOf(css: string, at: number): { property: string; selector?: string } | null {
  // Back to the start of its declaration.
  let from = at
  while (from > 0 && !/[;{}"'<>]/.test(css[from - 1]!)) from--
  const decl = css.slice(from, at)
  const property = /^\s*(--[\w-]+|[a-z][a-z-]*)\s*:/i.exec(decl)?.[1]?.toLowerCase()
  if (!property) {
    // `<path fill="#fff">`
    const attribute = /([a-z][a-z-]*)=["']$/i.exec(css.slice(Math.max(0, at - 40), at))?.[1]
    return attribute && css.lastIndexOf('<', at) > css.lastIndexOf('>', at) ? { property: attribute.toLowerCase(), ...tagClasses(css, at) } : null
  }
  const open = css.lastIndexOf('{', at)
  if (open > css.lastIndexOf('}', at)) {
    let start = open
    while (start > 0 && !/[{};>]/.test(css[start - 1]!)) start--
    const selector = css.slice(start, open).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim()
    return selector ? { property, selector: selector.slice(0, 160) } : { property }
  }
  return { property, ...tagClasses(css, at) }
}

function tagClasses(css: string, at: number): { selector?: string } {
  const tag = css.lastIndexOf('<', at)
  if (tag < 0 || css.lastIndexOf('>', at) > tag) return {}
  const end = css.indexOf('>', at)
  const classes = /\bclass=["']?([\w -]+)/.exec(css.slice(tag, end < 0 ? undefined : end))?.[1]?.trim()
  return classes ? { selector: `.${classes.split(/\s+/).join('.')}` } : {}
}

export function findStyleColors(program: N, text: string, taken: ReadonlySet<number>, sectionOf: (stack: readonly Frame[]) => string): FoundStyleColor[] {
  const out: FoundStyleColor[] = []
  const counts = new Map<string, number>()

  const look = (node: N, stack: Frame[]): void => {
    const base = `${anchorPath(stack).join('.') || 'top'}@s`
    const order = counts.get(base) ?? 0
    counts.set(base, order + 1)
    const quote = text[node.start]!
    const from = node.start + 1
    // The code in the holes of a template is not its text (offsets stay the file's).
    let css = text.slice(from, node.end - 1)
    if (!css.includes('#')) return
    if (node.type === 'TemplateLiteral') {
      const quasis = node.quasis as N[]
      for (let i = 0; i + 1 < quasis.length; i++) css = css.slice(0, quasis[i]!.end - from) + '_'.repeat(quasis[i + 1]!.start - quasis[i]!.end) + css.slice(quasis[i + 1]!.start - from)
    }
    // A tagged template gets its text as written; code in it would be another thing.
    // One shown as a whole text already is read live as that: its colors show at the next start.
    const live = taken.has(node.start) ? false : quote === '`' ? stack.at(-1)?.node.type !== 'TaggedTemplateExpression' : mayCut(stack)
    const named = contextName(stack, node)?.name ?? ''
    let k = 0
    for (const m of css.matchAll(COLOR)) {
      const nth = k++
      const color = readColorString(m[0])
      const where = whereOf(css, m.index) ?? (STYLE_NAME.test(named) && /[\s(,]/.test(css[m.index - 1] ?? '') ? { property: named.replace(/^.*\./, '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase() } : null)
      if (!color || !where) continue
      const span: [number, number] = [from + m.index, from + m.index + m[0].length]
      const [open, close] = quote === '`' ? ['${', '}'] : [`${quote}+`, `+${quote}`]
      const place = placeName(stack)
      out.push({
        anchor: `${base}${order}_${nth}`,
        value: color.hex,
        raw: m[0],
        colorStyle: color.style,
        span,
        ...where,
        section: sectionOf(stack),
        ...(place ? { place } : {}),
        ...(!live ? {} : { live: (slot: number) => [{ start: span[0], end: span[1], text: `${open}__flv(${slot}, "${m[0]}")${close}` }] }),
      })
    }
  }

  const visit = (node: N, stack: Frame[]): void => {
    if (/^(?:ImportDeclaration|TS.*(?:Type|Keyword|Declaration)|Directive)$/.test(node.type)) return
    if (node.type === 'StringLiteral' || node.type === 'TemplateLiteral') look(node, stack)
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key) || key === 'quasis') continue
      if (/^(?:Object|Class)/.test(node.type) && key === 'key') continue
      const value = node[key]
      if (Array.isArray(value)) value.forEach((child, index) => isNode(child) && visit(child, [...stack, { node, key, index }]))
      else if (isNode(value)) visit(value, [...stack, { node, key, index: -1 }])
    }
  }
  visit(program, [])
  return out.slice(0, MOST)
}

const PROPERTIES: Record<string, string> = { color: 'text color', 'background-color': 'background', 'border-color': 'border', 'border-top-color': 'border top', 'border-bottom-color': 'border bottom', 'box-shadow': 'shadow', stroke: 'line', '-webkit-text-stroke': 'text outline', 'accent-color': 'accent' }

/** "Scrap loud background" from `.scrap.loud` and `background`. */
export function styleLabel(c: Pick<FoundStyleColor, 'property' | 'selector'>): string {
  const what = PROPERTIES[c.property] ?? c.property.replace(/^--/, '').replace(/-/g, ' ')
  const whose = (c.selector ?? '').split(',')[0]!.replace(/::?(?:before|after)\b/g, ' added shape').replace(/:(hover|active|focus)\b/g, ' $1').replace(/:[\w-]+(?:\([^)]*\))?/g, '').replace(/[^\w]+/g, ' ').trim()
  const said = `${whose} ${what}`.trim()
  return said.charAt(0).toUpperCase() + said.slice(1)
}

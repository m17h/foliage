/**
 * Turns a typed or pasted list into connected cards, so a plan written as
 * text becomes a board in one step:
 *
 *   1. Fade into the scene
 *   2. Player escapes the castle
 *      - if the player has the key: through the gate
 *      - otherwise: climbs the wall
 *   3. Fade out and back in: the castle is gone
 *
 * becomes a chain 1 -> 2 -> 3 where 2 branches into the two indented
 * cards (arrows labelled with their conditions), and both lead on to 3.
 * One-line forms work too: "1. a 2. b 3. c", "#1 a -> #2 b -> #3 c",
 * "a -> b -> c".
 */

export interface ListItem {
  title: string
  text?: string
  /** Condition on the arrow leading to this item ("if the player has the key"). */
  label?: string
  children: ListItem[]
}

export interface ListChain {
  cards: { title: string; text?: string }[]
  /** Arrows between `cards` by index. */
  arrows: { from: number; to: number; label?: string }[]
}

const MARKER = /^(?:[-*•+▪◦]|\d{1,3}[.)]|#\d{1,3}[.:)]?|\(\d{1,3}\)|[a-z][.)](?=\s))\s+/i
const ARROW = /\s*(?:->|→|=>|⟶)\s*/
const CONDITION = /^(if\b[^:]{1,120}?|when\b[^:]{1,120}?|unless\b[^:]{1,120}?|otherwise|else|or else)\s*[:—–]\s*(.+)$/i
const BRACKET = /^[[(]((?:if|when|unless|otherwise|else)[^\])]{0,120})[\])]\s*(.+)$/i

function splitCondition(text: string): { title: string; label?: string } {
  const match = CONDITION.exec(text) ?? BRACKET.exec(text)
  if (match && match[2]!.trim()) return { label: match[1]!.trim(), title: match[2]!.trim() }
  return { title: text.trim() }
}

function stripMarker(text: string): string {
  return text.replace(MARKER, '').replace(/^#\d{1,3}\s*/, '').trim()
}

/** Splits "1. a 2. b 3. c" written on one line. */
function splitInlineNumbers(line: string): string[] | null {
  const matches = [...line.matchAll(/(?:^|\s)(?:#?(\d{1,3})[.):]|#(\d{1,3}))\s+/g)]
  if (matches.length < 2) return null
  const numbers = matches.map((m) => Number(m[1] ?? m[2]))
  // Only a real sequence (1, 2, 3...) counts, so "Act 2. The castle" is left alone.
  if (numbers.some((n, i) => i > 0 && n !== numbers[i - 1]! + 1)) return null
  if (matches[0]!.index! > 0 && line.slice(0, matches[0]!.index).trim()) return null
  const parts: string[] = []
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]!.index! + matches[i]![0].length
    const end = i + 1 < matches.length ? matches[i + 1]!.index! : line.length
    parts.push(line.slice(start, end).replace(/\s*(?:->|→|=>|,|;)\s*$/, '').trim())
  }
  return parts.filter(Boolean)
}

/**
 * Reads a list. Returns null when the text is a single item (plain text
 * should stay one card).
 */
export function parseCardList(text: string): ListItem[] | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim())
  if (lines.length === 0) return null
  if (lines.length === 1) {
    const line = lines[0]!.trim()
    const parts = splitInlineNumbers(line) ?? (ARROW.test(line) ? line.split(ARROW).map(stripMarker).filter(Boolean) : null)
    if (!parts || parts.length < 2) return null
    return parts.map((part) => ({ ...splitCondition(stripMarker(part)), children: [] }))
  }

  // Several lines: indentation and markers give the structure.
  const width = (line: string) => {
    const lead = /^[ \t]*/.exec(line)![0]
    return [...lead].reduce((n, ch) => n + (ch === '\t' ? 4 : 1), 0)
  }
  const marked = lines.filter((line) => MARKER.test(line.trim()) || /^#\d/.test(line.trim())).length
  const roots: ListItem[] = []
  const stack: { width: number; item: ListItem }[] = []
  for (const raw of lines) {
    const w = width(raw)
    const trimmed = raw.trim()
    const hasMarker = MARKER.test(trimmed) || /^#\d/.test(trimmed)
    // An unmarked, deeper line in a marked list continues the previous item's text.
    if (marked >= 2 && !hasMarker && stack.length && w > stack[stack.length - 1]!.width) {
      const item = stack[stack.length - 1]!.item
      item.text = item.text ? `${item.text}\n${trimmed}` : trimmed
      continue
    }
    const content = stripMarker(trimmed)
    if (!content) continue
    // "a -> b" inside a line: a short chain at this level.
    const pieces = content.split(ARROW).map((p) => p.trim()).filter(Boolean)
    while (stack.length && stack[stack.length - 1]!.width >= w) stack.pop()
    const parent = stack[stack.length - 1]?.item
    const siblings = parent ? parent.children : roots
    let last: ListItem | null = null
    for (const piece of pieces) {
      const item: ListItem = { ...splitCondition(piece), children: [] }
      if (last) last.children.push(item)
      else siblings.push(item)
      last = item
    }
    // Indented lines below continue from the end of the chain.
    if (last) stack.push({ width: w, item: last })
  }
  const count = (items: ListItem[]): number => items.reduce((n, item) => n + 1 + count(item.children), 0)
  return count(roots) >= 2 ? roots : null
}

/**
 * Cards and arrows for a parsed list. Top-level items follow each other;
 * indented items are branches of the item above them, and the ends of
 * every branch lead on to the next top-level item.
 */
export function listToChain(items: readonly ListItem[]): ListChain {
  const chain: ListChain = { cards: [], arrows: [] }
  const add = (item: ListItem) => {
    chain.cards.push(item.text ? { title: item.title, text: item.text } : { title: item.title })
    return chain.cards.length - 1
  }
  /** Adds an item (connected from every card in `from`) and its branches; returns the branch ends. */
  const build = (item: ListItem, from: readonly number[], label: string | undefined): number[] => {
    const index = add(item)
    for (const source of from) chain.arrows.push(label ? { from: source, to: index, label } : { from: source, to: index })
    if (!item.children.length) return [index]
    const ends: number[] = []
    for (const child of item.children) ends.push(...build(child, [index], child.label))
    return ends
  }
  let previousEnds: number[] = []
  for (const item of items) previousEnds = build(item, previousEnds, item.label)
  return chain
}

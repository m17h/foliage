/**
 * Tags inside a message being written. The message box is a plain text field, so a tag is a stretch
 * of its text, `[ Crate 3]`, which the layer over the field (TagLayer.tsx) paints as a chip. Typing,
 * undo, copy and dictation work as in any text field.
 *
 * In the field a tag is written with characters that keep it on one line and leave room for its
 * icon, and that nobody types: words in square brackets never turn into a tag by themselves. A sent
 * message has them as plain `[Crate 3]`.
 */
import { tagText, type AgentTag } from '@shared/agent-tags'

/** A digit's width and a little more, where lines never break: the icon's room, and what marks a tag. */
const ROOM = '    '
const NBSP = ' '
/** Nothing to see; keeps "platform-1" on one line. */
const JOIN = '⁠'
const TOKEN = /\[    ([^[\]\n]*)\]/g

/** Characters of a token before its name. */
export const TOKEN_LEAD = 1 + ROOM.length

const MAX_LABEL = 28

export const draftToken = (label: string): string =>
  `[${ROOM}${[...label].map((c) => (c === ' ' ? NBSP : /[A-Za-z0-9]/.test(c) ? c : c + JOIN)).join('')}]`

const labelOf = (inside: string): string => inside.replaceAll(JOIN, '').replaceAll(NBSP, ' ')

/** A short name that is not `taken` in this message yet: two crates become "Crate" and "Crate (2)". */
export function tagLabel(name: string, taken: Iterable<string>): string {
  const clean = name.replace(/[\s ⁠]+/g, ' ').replaceAll('[', '(').replaceAll(']', ')').trim() || 'this'
  const chars = [...clean]
  const base = chars.length > MAX_LABEL ? `${chars.slice(0, MAX_LABEL - 1).join('').trimEnd()}…` : clean
  const used = new Set(taken)
  let label = base
  for (let n = 2; used.has(label); n++) label = `${base} (${n})`
  return label
}

export interface TagSpan {
  start: number
  end: number
  tag: AgentTag
}

/** Where the tags are in a draft, in order. */
export function tagSpans(text: string, tags: readonly AgentTag[]): TagSpan[] {
  if (!tags.length || !text.includes(ROOM)) return []
  const byLabel = new Map(tags.map((t) => [t.label, t]))
  return [...text.matchAll(TOKEN)].flatMap((m) => {
    const tag = byLabel.get(labelOf(m[1]!))
    return tag ? [{ start: m.index, end: m.index + m[0].length, tag }] : []
  })
}

/** The draft as it is sent: tags as `[name]`, nothing left of the field's own characters. */
export function plainText(draft: string): string {
  return draft.replace(TOKEN, (_, inside: string) => tagText(labelOf(inside))).replaceAll(ROOM, '').replaceAll(JOIN, '')
}

/** A sent or waiting message back in the field. */
export function draftText(text: string, tags: readonly AgentTag[] | undefined): string {
  return (tags ?? []).reduce((t, tag) => t.replaceAll(tagText(tag.label), draftToken(tag.label)), text)
}

/** The tags the text still has, each once, in the order they are first named. */
export function usedTags(draft: string, tags: readonly AgentTag[]): AgentTag[] {
  return [...new Set(tagSpans(draft, tags).map((s) => s.tag))]
}

export interface TextPart {
  text: string
  tag?: AgentTag
}

/** A sent message's text in parts: words, and the tags named in them. */
export function textParts(text: string, tags: readonly AgentTag[] | undefined): TextPart[] {
  if (!tags?.length) return [{ text }]
  const parts: TextPart[] = []
  let from = 0
  while (from < text.length) {
    let next: { at: number; tag: AgentTag } | null = null
    for (const tag of tags) {
      const at = text.indexOf(tagText(tag.label), from)
      if (at >= 0 && (!next || at < next.at)) next = { at, tag }
    }
    if (!next) break
    if (next.at > from) parts.push({ text: text.slice(from, next.at) })
    parts.push({ text: next.tag.label, tag: next.tag })
    from = next.at + tagText(next.tag.label).length
  }
  if (from < text.length) parts.push({ text: text.slice(from) })
  return parts
}

/**
 * What a key does next to a tag: it is one character to the caret. Null: nothing special.
 * `select`: the new caret; `remove`: the stretch to delete.
 */
export function tagKey(key: string, shift: boolean, at: { start: number; end: number; backward?: boolean }, spans: readonly TagSpan[]): { select: [number, number] } | { remove: [number, number] } | null {
  const { start, end } = at
  if (key === 'Backspace' || key === 'Delete') {
    if (start !== end) return null
    const span = spans.find((s) => (key === 'Backspace' ? s.end === start : s.start === start))
    return span ? { remove: [span.start, span.end] } : null
  }
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
  const left = key === 'ArrowLeft'
  if (!shift) {
    if (start !== end) return null
    const span = spans.find((s) => (left ? s.end === start : s.start === start))
    return span ? { select: left ? [span.start, span.start] : [span.end, span.end] } : null
  }
  // Shift moves the selection's free end over the whole tag.
  const free = at.backward ? start : end
  const fixed = at.backward ? end : start
  const span = spans.find((s) => (left ? s.end === free : s.start === free))
  return span ? { select: [fixed, left ? span.start : span.end] } : null
}

/** A caret or selection that landed inside a tag, moved out of it; null when it is fine. */
export function outsideTags(start: number, end: number, spans: readonly TagSpan[]): [number, number] | null {
  const inside = (at: number) => spans.find((s) => at > s.start && at < s.end)
  const a = inside(start)
  const b = inside(end)
  if (!a && !b) return null
  if (start === end) {
    const at = start - a!.start < a!.end - start ? a!.start : a!.end
    return [at, at]
  }
  return [a ? a.start : start, b ? b.end : end]
}

/** A waiting message taken back into the field, on top of what is written there; a name both use gets a number in the message. */
export function withDraft(message: { text: string; tags?: readonly AgentTag[] }, draft: string, draftTags: readonly AgentTag[]): { text: string; tags: AgentTag[] } {
  const mine = draft ? usedTags(draft, draftTags) : []
  const taken = new Set(mine.map((t) => t.label))
  let { text } = message
  const back = (message.tags ?? []).map((tag) => {
    if (!taken.has(tag.label)) return tag
    const label = tagLabel(tag.label, [...taken, ...(message.tags ?? []).map((t) => t.label)])
    text = text.replaceAll(tagText(tag.label), tagText(label))
    return { ...tag, id: `${tag.id}-b`, label }
  })
  text = draftText(text, back)
  return { text: draft ? `${text}\n\n${draft}` : text, tags: [...back, ...mine] }
}

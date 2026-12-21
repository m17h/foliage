/** "@cra" while writing: things of the project by name, for tagging without the mouse (pure). */
export interface MentionItem {
  key: string
  kind: string
  ref: Record<string, unknown>
  name: string
  /** A second line's worth: its folder or "Object". */
  note: string
}

/** The "@words" the caret is right after, or null. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|[\s(])@([^\s@[\]]{0,40})$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : null
}

/** The best matches: names that start with it first, then words inside a name, then letters anywhere. */
export function matchMentions(items: readonly MentionItem[], query: string, max = 7): MentionItem[] {
  const q = query.toLowerCase()
  if (!q) return items.slice(0, max)
  const score = (name: string) => {
    const n = name.toLowerCase()
    if (n.startsWith(q)) return 0
    if (n.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) return 1
    return n.includes(q) ? 2 : n.replace(/[^\p{L}\p{N}]+/gu, '').includes(q) ? 3 : -1
  }
  return items.map((item, i) => ({ item, i, s: score(item.name) })).filter((x) => x.s >= 0).toSorted((a, b) => a.s - b.s || a.i - b.i).slice(0, max).map((x) => x.item)
}

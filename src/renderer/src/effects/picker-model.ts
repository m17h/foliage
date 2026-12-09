/**
 * What the effect picker shows, as data (EffectPicker.tsx draws it): every
 * effect from every source as one kind of item, search that ranks them,
 * quick filters, versions of one effect (`family`) as one card, and the
 * cards in groups laid out as rows for a virtual list, so hundreds of
 * effects scroll smoothly. Pure and unit tested.
 *
 * Sources: the built-ins, the project's own effects ("This project") and any
 * other source (the user's personal collection, "My effects", my-effects.ts) give items;
 * each item names its group, and groups come in `PICKER_GROUP_ORDER` (a
 * group not listed goes before "Other").
 */
import { EFFECT_CATEGORIES, type EffectCategory } from '@shared/effects/format'
import { CATEGORY_LABELS } from '@shared/effects/library'

export interface PickerItem {
  /** What a pick gives: `builtin:<id>`, a project `*.effect.json`, or another source's ref. */
  ref: string
  name: string
  /** The effect's about text (a project effect without one: its path). */
  description: string
  category: EffectCategory
  tags: readonly string[]
  /** Versions of one effect share a family: one card. */
  family: string | null
  /** Plays once; null: not known yet (a project effect not read yet). */
  once: boolean | null
  /** The heading it is listed under while browsing. */
  group: string
}

/** The project's own effects. */
export const PROJECT_GROUP = 'This project'
/** The user's personal collection (shown in every project). */
export const MINE_GROUP = 'My effects'

/** Groups in picker order: the person's own first, then the built-ins by kind, Other last. */
export const PICKER_GROUP_ORDER: readonly string[] = [PROJECT_GROUP, MINE_GROUP, ...EFFECT_CATEGORIES.filter((c) => c !== 'other').map((c) => CATEGORY_LABELS[c]), CATEGORY_LABELS.other]

export type PlayFilter = 'all' | 'loops' | 'once'

export function playFilter(items: readonly PickerItem[], filter: PlayFilter): PickerItem[] {
  if (filter === 'all') return [...items]
  // Not known yet: shown under both until it is read.
  return items.filter((i) => i.once === null || i.once === (filter === 'once'))
}

// --- search -----------------------------------------------------------------------------------------

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** How well one typed word matches a piece of text (0 none). */
function wordScore(term: string, text: string, exact: number, prefix: number, inside: number): number {
  const lower = text.toLowerCase()
  if (!lower.includes(term)) return 0
  const list = words(lower)
  if (list.includes(term) || lower === term) return exact
  if (list.some((w) => w.startsWith(term)) || lower.startsWith(term)) return prefix
  return inside
}

/**
 * How well an item matches a search (0: it does not). Every typed word must match somewhere:
 * the name counts most, then tags, the kind and family, then the about text. Words match from
 * their start ("hit" finds "Hit spark" and "hits", not "white smoke"); only a name is also found
 * by a piece inside one of its words ("ball" finds "Fireball"), and below every word-start match.
 */
export function searchScore(item: PickerItem, query: string): number {
  const terms = words(query)
  if (!terms.length) return 1
  let total = 0
  for (const term of terms) {
    const best = Math.max(
      wordScore(term, item.name, 100, 80, 12),
      ...item.tags.map((t) => wordScore(term, t, 70, 55, 0)),
      wordScore(term, CATEGORY_LABELS[item.category] ?? item.category, 40, 35, 0),
      item.family ? wordScore(term, item.family, 40, 35, 0) : 0,
      wordScore(term, item.description, 20, 15, 0),
    )
    if (best === 0) return 0
    total += best
  }
  // A name that starts with what was typed comes before one that has it later.
  if (item.name.toLowerCase().startsWith(terms[0]!)) total += 10
  // The whole name typed: first.
  if (item.name.toLowerCase() === query.trim().toLowerCase()) total += 200
  return total
}

/** The items matching a search, best first (ties by name). An empty search keeps them all, as they were. */
export function rankEffects(items: readonly PickerItem[], query: string): PickerItem[] {
  if (!words(query).length) return [...items]
  return items
    .map((item) => ({ item, score: searchScore(item, query) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .map((s) => s.item)
}

// --- cards and groups ---------------------------------------------------------------------------------

export interface PickerCard {
  key: string
  /** The card's effect (the first of its family as listed); `versions` has all of them, it first. */
  lead: PickerItem
  versions: PickerItem[]
}

/**
 * Items of one family (in the same group) become one card at the first one's place; the rest stay
 * single. Browsing, the card leads with the family's plain version (named like the family, else the
 * shortest name); `ranked` (search results) leads with the best match.
 */
export function familyCards(items: readonly PickerItem[], ranked = false): PickerCard[] {
  const cards: PickerCard[] = []
  const byFamily = new Map<string, PickerCard>()
  for (const item of items) {
    const family = item.family?.trim().toLowerCase()
    const key = family ? `${item.group}|family:${family}` : null
    const card = key ? byFamily.get(key) : undefined
    if (card) {
      card.versions.push(item)
      continue
    }
    const made: PickerCard = { key: key ?? `ref:${item.ref}`, lead: item, versions: [item] }
    if (key) byFamily.set(key, made)
    cards.push(made)
  }
  if (!ranked) {
    for (const card of cards) {
      if (card.versions.length < 2) continue
      const family = card.lead.family!.trim().toLowerCase()
      const plain = card.versions.find((v) => v.name.trim().toLowerCase() === family) ?? [...card.versions].sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name))[0]!
      card.lead = plain
      card.versions = [plain, ...card.versions.filter((v) => v !== plain)]
    }
  }
  return cards
}

export interface PickerGroup {
  group: string
  cards: PickerCard[]
}

const groupRank = (group: string) => {
  const i = PICKER_GROUP_ORDER.indexOf(group)
  // Unknown groups go before Other.
  return i >= 0 ? i : PICKER_GROUP_ORDER.length - 1.5
}

/** Cards under their group headings, groups in picker order (`ranked`: the items are search results, best first). */
export function groupCards(items: readonly PickerItem[], ranked = false): PickerGroup[] {
  const groups = new Map<string, PickerItem[]>()
  for (const item of items) {
    const list = groups.get(item.group) ?? []
    list.push(item)
    groups.set(item.group, list)
  }
  return [...groups.entries()].sort(([a], [b]) => groupRank(a) - groupRank(b) || a.localeCompare(b)).map(([group, list]) => ({ group, cards: familyCards(list, ranked) }))
}

export type PickerRow = { kind: 'header'; key: string; group: string; count: number } | { kind: 'cards'; key: string; cards: PickerCard[] }

/** Groups as rows of a virtual list: a heading, then rows of `columns` cards. */
export function pickerRows(groups: readonly PickerGroup[], columns: number): PickerRow[] {
  const per = Math.max(1, Math.floor(columns))
  const rows: PickerRow[] = []
  for (const g of groups) {
    // As many as the cards under it (a family of versions is one card).
    rows.push({ kind: 'header', key: `h:${g.group}`, group: g.group, count: g.cards.length })
    for (let i = 0; i < g.cards.length; i += per) rows.push({ kind: 'cards', key: `r:${g.group}:${i}`, cards: g.cards.slice(i, i + per) })
  }
  return rows
}

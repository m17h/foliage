/**
 * Tags: real things of the game or project a person points at, inside the words of a message
 * ("make [Crate 3] look like [barrel.png]"). Design: docs/design/2026-12-21-tags.md.
 *
 * A tag's `label` is its identity in the text: it is written there in square brackets, and no two
 * tags of one message share a label. The message carries what each tag is (`facts`), and a small
 * picture of the thing in its surroundings when there is one. Kinds are open (`kind` is a word, not
 * a fixed list): src/renderer/src/tags registers what each one can do in the editor.
 */

/** A small picture of the tagged thing in its surroundings, the thing outlined. */
export interface AgentTagPicture {
  mimeType: 'image/jpeg' | 'image/png'
  base64: string
  width: number
  height: number
  /** It shows the thing outlined among its surroundings (else the thing alone: an image file). */
  marked?: true
}

export interface AgentTag {
  /** Unique within a message. */
  id: string
  /** What the text calls it, without the brackets. */
  label: string
  /** object, made, ui, asset, place, code, ... (tags/registry.ts). */
  kind: string
  /** What the editor needs to find it again (its own format per kind). */
  ref: Record<string, unknown>
  /** What the agent is told: exact ids, file paths, places, values. */
  facts: Record<string, unknown>
  picture?: AgentTagPicture
}

export const MAX_TAGS = 20
/** Pictures sent with one message (the first ones; further tags go without). */
export const MAX_TAG_PICTURES = 6
export const MAX_TAG_LABEL = 60
/** Base64 characters of one picture (they are about 480 pixels wide, far below this). */
export const MAX_TAG_PICTURE = 600_000
/** Characters of one tag's facts as JSON. */
export const MAX_TAG_FACTS = 6_000

/** How a sent message writes a tag. */
export const tagText = (label: string): string => `[${label}]`

/** The first `max` pictures of a message's tags, in order. */
export const tagPictures = (tags: readonly AgentTag[] | undefined, max = MAX_TAG_PICTURES): { label: string; picture: AgentTagPicture }[] =>
  (tags ?? []).flatMap((t) => (t.picture ? [{ label: t.label, picture: t.picture }] : [])).slice(0, max)

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Tags read back from disk or the clipboard: anything that is not one is left out. */
export function parseTags(value: unknown): AgentTag[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((t): AgentTag[] => {
    if (!isRecord(t) || typeof t.id !== 'string' || typeof t.kind !== 'string' || typeof t.label !== 'string' || !t.label || t.label.length > MAX_TAG_LABEL || seen.has(t.label)) return []
    seen.add(t.label)
    const p = t.picture
    const picture = isRecord(p) && (p.mimeType === 'image/jpeg' || p.mimeType === 'image/png') && typeof p.base64 === 'string' && p.base64.length <= MAX_TAG_PICTURE && typeof p.width === 'number' && typeof p.height === 'number'
      ? { mimeType: p.mimeType, base64: p.base64, width: p.width, height: p.height, ...(p.marked === true ? { marked: true } : {}) } as AgentTagPicture
      : undefined
    return [{ id: t.id, label: t.label, kind: t.kind, ref: isRecord(t.ref) ? t.ref : {}, facts: isRecord(t.facts) ? t.facts : {}, ...(picture ? { picture } : {}) }]
  }).slice(0, MAX_TAGS)
}

/** The same tags without their pictures (for the conversation's file and the transcript). */
export const withoutPictures = (tags: readonly AgentTag[]): AgentTag[] => tags.map(({ picture: _picture, ...tag }) => tag)

/** Facts within MAX_TAG_FACTS: the longest values are cut first, then left out. */
export function fitFacts(facts: Record<string, unknown>, max = MAX_TAG_FACTS): Record<string, unknown> {
  const size = (v: unknown) => JSON.stringify(v)?.length ?? 0
  const out = { ...facts }
  while (size(out) > max) {
    const [key, value] = Object.entries(out).toSorted((a, b) => size(b[1]) - size(a[1]))[0]!
    const over = size(out) - max
    if (typeof value === 'string' && value.length > over + 200) out[key] = `${value.slice(0, value.length - over - 40)}… (cut)`
    else delete out[key]
  }
  return out
}

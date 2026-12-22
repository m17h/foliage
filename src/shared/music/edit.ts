/**
 * Changes to a song by place, on the file's own JSON, so everything else in it stays as written.
 * Places read like a path with names: "tempo", "tracks/Piano/gain", "tracks/Piano/parts/2/notes"
 * (parts count from 1), "sections/bridge/on", "tracks/+" (add to a list). The agent's tool and the
 * editor's hand controls both use this.
 */

export interface SongChange {
  at: string
  /** The new value; null or left out removes what is there. */
  to?: unknown
}

type Json = Record<string, unknown> | unknown[]

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null
/** Lists whose items have names. */
const nameOf = (item: unknown): string => (isJson(item) && !Array.isArray(item) && typeof item.name === 'string' ? item.name : '')

function indexIn(list: readonly unknown[], step: string, at: string): number {
  if (step === '+') return list.length
  const byName = list.findIndex((item) => nameOf(item) === step)
  if (byName >= 0) return byName
  const loose = list.findIndex((item) => nameOf(item).toLowerCase() === step.toLowerCase())
  if (loose >= 0) return loose
  const number = Number(step)
  if (Number.isInteger(number) && number >= 1 && number <= list.length) return number - 1
  const names = list.map((item, i) => nameOf(item) || String(i + 1))
  throw new Error(`${at}: there is no "${step}" here (there is: ${names.join(', ') || 'nothing yet'}). "+" adds one.`)
}

function change(node: Json, steps: readonly string[], value: unknown, at: string): Json {
  const [step, ...rest] = steps as [string, ...string[]]
  if (Array.isArray(node)) {
    const index = indexIn(node, step, at)
    if (rest.length === 0) {
      if (value === undefined || value === null) return node.filter((_, i) => i !== index)
      return index === node.length ? [...node, value] : node.map((item, i) => (i === index ? value : item))
    }
    const child = node[index]
    if (!isJson(child)) throw new Error(`${at}: "${step}" has nothing inside it to change.`)
    return node.map((item, i) => (i === index ? change(child, rest, value, at) : item))
  }
  if (rest.length === 0) {
    const { [step]: _gone, ...others } = node
    if (value === undefined || value === null) return others
    return step in node ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === step ? value : v])) : { ...node, [step]: value }
  }
  const child = node[step] ?? (rest[0] === '+' ? [] : {})
  if (!isJson(child)) throw new Error(`${at}: "${step}" has nothing inside it to change.`)
  const next = change(child, rest, value, at)
  return step in node ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === step ? next : v])) : { ...node, [step]: next }
}

/** Applies changes in order. Throws, naming the place, when one does not fit. */
export function changeSong<T extends Record<string, unknown>>(song: T, changes: readonly SongChange[]): T {
  let out: Json = song
  for (const { at, to } of changes) {
    const steps = at.split('/').map((s) => s.trim()).filter(Boolean)
    if (!steps.length) throw new Error('A change needs "at": the place to change, like "tempo" or "tracks/Piano/gain".')
    out = withPart(out as Record<string, unknown>, steps, to)
    out = change(out, steps, to, at)
  }
  return renameEverywhere(song, out as Record<string, unknown>) as T
}

/**
 * Parts of a sound made by a program are listed in its file only once something is set for them:
 * setting the first thing ("parts/Drums/gain") adds the entry.
 */
function withPart(doc: Record<string, unknown>, [list, name, field]: readonly string[], to: unknown): Record<string, unknown> {
  if (list !== 'parts' || name === undefined || field === undefined || name === '+' || to === undefined || to === null || doc.tracks !== undefined) return doc
  const parts = Array.isArray(doc.parts) ? (doc.parts as unknown[]) : []
  return parts.some((p, i) => nameOf(p).toLowerCase() === name.toLowerCase() || String(i + 1) === name) ? doc : { ...doc, parts: [...parts, { name }] }
}

/** A renamed section, layer or track keeps its uses: `in`, `order`, `loopFrom`, `levels`, `layer` and the ducking key follow. */
function renameEverywhere(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const renamed = (key: string): Map<string, string> => {
    const a = Array.isArray(before[key]) ? (before[key] as unknown[]).map(nameOf) : []
    const b = Array.isArray(after[key]) ? (after[key] as unknown[]).map(nameOf) : []
    const map = new Map<string, string>()
    if (a.length === b.length) a.forEach((name, i) => name && b[i] && name !== b[i] && !b.includes(name) && map.set(name, b[i]!))
    return map
  }
  const sections = renamed('sections')
  const layers = renamed('layers')
  const tracks = renamed('tracks')
  const score = renamed('score')
  const parts = renamed('parts')
  if (!sections.size && !layers.size && !tracks.size && !score.size && !parts.size) return after
  const walk = (value: unknown, key: string): unknown => {
    if (Array.isArray(value)) return value.map((item) => walk(item, key))
    if (isJson(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [key === 'levels' ? (sections.get(k) ?? k) : k, walk(v, k)]))
    if (typeof value !== 'string') return value
    if (key === 'in' || key === 'order' || key === 'loopFrom') return sections.get(value) ?? value
    if (key === 'layer') return layers.get(value) ?? value
    if (key === 'key') return tracks.get(value) ?? value
    return value
  }
  const lists: Record<string, Map<string, string>> = { sections, layers, tracks, score, parts }
  const hand = handPlaces(after).map((at) => {
    const [list, name, ...rest] = at.split('/')
    const now = name === undefined ? undefined : lists[list ?? '']?.get(name)
    const place = now ? [list, now, ...rest] : [list, ...(name === undefined ? [] : [name]), ...rest]
    if ((list === 'tracks' || list === 'parts') && rest[0] === 'levels' && rest[1] !== undefined) place[3] = sections.get(rest[1]) ?? rest[1]
    return place.join('/')
  })
  // The song's own "key" is musical, not a track.
  return { ...(walk(after, '') as Record<string, unknown>), ...(after.key !== undefined ? { key: after.key } : {}), ...(hand.length ? { hand } : {}) }
}

// --- what the person set by hand ----------------------------------------------------------------

function handPlaces(song: Record<string, unknown>): string[] {
  return Array.isArray(song.hand) ? song.hand.filter((at): at is string => typeof at === 'string') : []
}

/** What a song holds at a place (undefined: nothing, or the place is gone). */
export function songValue(song: unknown, at: string): unknown {
  let node: unknown = song
  for (const step of at.split('/')) {
    if (Array.isArray(node)) node = node.find((item) => nameOf(item) === step) ?? node[Number(step) - 1]
    else if (isJson(node)) node = (node as Record<string, unknown>)[step]
    else return undefined
  }
  return node
}

/** A change the person makes by hand: like `changeSong`, and the places are remembered as theirs. */
export function changeSongByHand<T extends Record<string, unknown>>(song: T, changes: readonly SongChange[]): T {
  const next = changeSong(song, changes)
  const hand = [...new Set([...handPlaces(next), ...changes.map((c) => c.at).filter((at) => songValue(next, at) !== undefined || songValue(song, at) !== undefined)])]
  return hand.length ? { ...next, hand } : next
}

/** Places the person set that `after` changed or lost, with the value they had set. */
export function handChanged(before: Record<string, unknown>, after: Record<string, unknown>): { at: string; was: unknown }[] {
  return handPlaces(before).flatMap((at) => {
    const was = songValue(before, at)
    return JSON.stringify(was) === JSON.stringify(songValue(after, at)) ? [] : [{ at, was }]
  })
}

/**
 * The agent's new version of a song with the person's own settings put back into it. `kept` names
 * them; `lost` names those whose track, section or layer is gone.
 */
export function keepHand<T extends Record<string, unknown>>(before: Record<string, unknown>, after: T): { song: T; kept: string[]; lost: string[] } {
  let song = after
  const kept: string[] = []
  const lost: string[] = []
  for (const { at, was } of handChanged(before, after)) {
    try {
      song = changeSong(song, [{ at, to: was }])
      kept.push(at)
    } catch {
      lost.push(at)
    }
  }
  const places = handPlaces(before).filter((at) => !lost.includes(at))
  return { song: places.length ? { ...song, hand: [...new Set([...places, ...handPlaces(after)])] } : song, kept, lost }
}

/** Song JSON as it is written to disk: readable, one short thing per line. */
export function songText(song: unknown): string {
  const flat = (value: unknown): string => JSON.stringify(value)
  const write = (value: unknown, indent: string): string => {
    const short = flat(value)
    if (!isJson(value) || short.length + indent.length <= 110) return short.replace(/^\{(.+)\}$/, '{ $1 }')
    const inner = `${indent}  `
    if (Array.isArray(value)) return `[\n${value.map((v) => inner + write(v, inner)).join(',\n')}\n${indent}]`
    return `{\n${Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `${inner}${flat(k)}: ${write(v, inner)}`).join(',\n')}\n${indent}}`
  }
  return `${write(song, '')}\n`
}

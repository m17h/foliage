/**
 * Undo that never takes back someone else's work: `revertChange(current, from,
 * to)` moves `current` from `from` to `to` only where that step changed
 * something and nobody changed it since. Claude may rewrite a table between a
 * hand edit and its undo; the undo then puts back the user's cell and keeps
 * Claude's other rows and fields. Lists of records with an `id` (rows, slots)
 * or a `key` (fields) are matched by it, so a row moved or added elsewhere
 * stays where it is; so are lists whose records all have a name of their own
 * (a song's tracks and sections).
 */

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The id of a record in a list (rows and slots by `id`, fields by `key`, others by `name`), or null. */
function idOf(v: unknown): string | null {
  if (!isRecord(v)) return null
  if (typeof v.id === 'string') return `id:${v.id}`
  if (typeof v.key === 'string') return `key:${v.key}`
  if (typeof v.name === 'string') return `name:${v.name}`
  return null
}

/** Every record has an id, and no two the same: only then does it say which is which. */
const allKeyed = (v: unknown[]): boolean => v.every((x) => idOf(x) !== null) && new Set(v.map(idOf)).size === v.length
const keyedList = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0 && allKeyed(v)

/** `current` moved from `from` to `to` where nothing else changed it (undefined: absent). */
export function revertChange(current: unknown, from: unknown, to: unknown): unknown {
  if (same(current, from)) return to
  if (same(from, to)) return current
  if (isRecord(current) && isRecord(from) && isRecord(to)) {
    const out: Record<string, unknown> = { ...current }
    for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (same(from[k], to[k])) continue
      const v = revertChange(current[k], from[k], to[k])
      if (v === undefined) delete out[k]
      else out[k] = v
    }
    return out
  }
  if (Array.isArray(current) && Array.isArray(from) && Array.isArray(to) && (keyedList(from) || keyedList(to)) && [current, from, to].every(allKeyed)) {
    return revertList(current, from, to)
  }
  // Changed by someone else since: theirs stays.
  return current
}

function revertList(current: unknown[], from: unknown[], to: unknown[]): unknown[] {
  const map = (list: unknown[]) => new Map(list.map((x) => [idOf(x)!, x]))
  const cur = map(current)
  const a = map(from)
  const b = map(to)
  const result = new Map(cur)
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    if (same(a.get(id), b.get(id))) continue
    const v = revertChange(cur.get(id), a.get(id), b.get(id))
    if (v === undefined) result.delete(id)
    else result.set(id, v)
  }
  // The order: the step's order when the list was in the step's "from" order; else the current order,
  // with things the step brings back placed after what came before them in `to`.
  const fromOrder = from.map((x) => idOf(x)!)
  const curOrder = current.map((x) => idOf(x)!)
  let order: string[]
  if (same(fromOrder, curOrder)) order = to.map((x) => idOf(x)!).filter((id) => result.has(id))
  else {
    order = curOrder.filter((id) => result.has(id))
    const toOrder = to.map((x) => idOf(x)!)
    for (const [i, id] of toOrder.entries()) {
      if (order.includes(id) || !result.has(id)) continue
      const before = toOrder.slice(0, i).reverse().find((x) => order.includes(x))
      order.splice(before ? order.indexOf(before) + 1 : 0, 0, id)
    }
  }
  for (const id of result.keys()) if (!order.includes(id)) order.push(id)
  return order.map((id) => result.get(id))
}

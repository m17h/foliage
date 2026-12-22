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

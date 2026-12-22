/**
 * The words the game's code writes on the screen, found from what is on the
 * screen: click a speech bubble or a hint in the paused game, and these are
 * the lines of code that say it (shared/live-numbers/words.ts does the
 * matching). The code files of the running game are read when they are first
 * needed.
 */
import { useEffect, useState } from 'react'
import type { UiHit } from '@shared/play'
import type { LiveNumber } from '@shared/live-numbers/format'
import { matchWords } from '@shared/live-numbers/words'
import { findNode } from '@shared/ui-doc/format'
import { useUiDocs } from '@/ui-docs/store'
import { loadLiveScan, useLiveNumbers, type LiveNumbersState } from './store'

/** The code files the running game is made of. */
function gameFiles(state: Pick<LiveNumbersState, 'session'>): string[] {
  return Object.keys(state.session?.files ?? {})
}

/** Reads the running game's code files (those not read yet). */
export async function loadGameWords(): Promise<void> {
  const state = useLiveNumbers.getState()
  await Promise.all(gameFiles(state).filter((f) => state.scans[f] === undefined).map((f) => loadLiveScan(f)))
}

/** Every word value of the code files read, files of behaviors first. */
export function gameWords(state: Pick<LiveNumbersState, 'session' | 'scans'> = useLiveNumbers.getState()): LiveNumber[] {
  return gameFiles(state).flatMap((f) => state.scans[f]?.numbers.filter((n) => n.words) ?? [])
}

/** The words a UI document itself has for a piece (what the person changes there), or null when code or data writes them. */
function ownWords(hit: UiHit): boolean {
  if (hit.kind === 'part') return true
  if (hit.kind !== 'node' || !hit.doc || !hit.node) return false
  const doc = useUiDocs.getState().docs[hit.doc]?.doc
  const text = doc ? findNode(doc, hit.node)?.text : undefined
  if (!text || /^\s*\{[^{}]*\}\s*$/.test(text)) return false
  const fixed = text.split(/\{[^{}]*\}/).filter((p) => /\p{L}/u.test(p)).map((p) => p.replace(/\s+/g, ' ').trim().toLowerCase())
  const said = (hit.said?.[0] ?? hit.text ?? '').toLowerCase()
  return fixed.length > 0 && fixed.every((p) => said.includes(p))
}

/** The words of the game's code that a piece of the screen shows, best first (empty: the piece has words of its own, or code draws them another way). */
export function wordsOnScreen(hit: UiHit, items: readonly LiveNumber[] = gameWords()): LiveNumber[] {
  if (ownWords(hit)) return []
  const levels = hit.said?.length ? hit.said : hit.text ? [hit.text] : []
  for (const said of levels) {
    const found = matchWords(said, items)
    if (found.length) return found
  }
  return []
}

/**
 * The words behind the selected piece of UI. Found once per pick: they stay the same lines of code
 * while the person changes what they say.
 */
export function useWordsOnScreen(hit: UiHit): LiveNumber[] {
  const [ids, setIds] = useState<{ hit: UiHit; ids: string[] }>({ hit, ids: [] })
  const scans = useLiveNumbers((s) => s.scans)
  useEffect(() => {
    let alive = true
    void loadGameWords().then(() => {
      if (alive) setIds({ hit, ids: wordsOnScreen(hit).map((n) => n.id) })
    })
    return () => {
      alive = false
    }
  }, [hit])
  if (ids.hit !== hit) return []
  return ids.ids.flatMap((id) => {
    const file = id.slice(0, id.indexOf('#'))
    const n = scans[file]?.numbers.find((x) => x.id === id)
    return n ? [n] : []
  })
}

/** Lines that belong with this one (the same list in the code), in the code's order, without it. */
export function linesBeside(n: LiveNumber): LiveNumber[] {
  const m = /^(.*)\.\[\d+\](?:\.[^[\]@]+)?@/.exec(n.anchor)
  if (!m) return []
  const list = `${m[1]}.[`
  return (useLiveNumbers.getState().scans[n.file]?.numbers ?? []).filter((x) => x.words && x.id !== n.id && x.anchor.startsWith(list) && !x.anchor.slice(list.length).includes('.[')).sort((a, b) => a.start - b.start)
}

/**
 * The words the game's code writes on the screen, found from what is on the
 * screen: click a speech bubble or a hint in the paused game, and these are
 * the lines of code that say it (shared/live-numbers/words.ts does the
 * matching). The code files of the running game are read when they are first
 * needed.
 */
import { useEffect, useMemo, useState } from 'react'
import type { UiHit } from '@shared/play'
import type { LiveNumber } from '@shared/live-numbers/format'
import { matchWords } from '@shared/live-numbers/words'
import { findNode } from '@shared/ui-doc/format'
import { useUiDocs } from '@/ui-docs/store'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { useOriginals } from '@/world/originals'
import { commitSettingWords, inOriginal, isSettingWords, settingNow, settingWords, type SettingWords } from './setting-words'
import { commitLive, loadLiveScan, useLiveNumbers, type LiveNumbersState } from './store'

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

/** Words shown on the screen, wherever they are written: in the code, or in a setting of an object. */
export type ScreenWords = LiveNumber | SettingWords

/** The words a UI document itself has for a piece (what the person changes there), or null when code or data writes them. */
function ownWords(hit: UiHit): boolean {
  // The built-in cards' words are on their own card; what is said in the dialog box is set on who says it.
  if (hit.kind === 'part') return hit.part !== 'dialog'
  if (hit.kind !== 'node' || !hit.doc || !hit.node) return false
  const doc = useUiDocs.getState().docs[hit.doc]?.doc
  const text = doc ? findNode(doc, hit.node)?.text : undefined
  if (!text || /^\s*\{[^{}]*\}\s*$/.test(text)) return false
  const fixed = text.split(/\{[^{}]*\}/).filter((p) => /\p{L}/u.test(p)).map((p) => p.replace(/\s+/g, ' ').trim().toLowerCase())
  const said = (hit.said?.[0] ?? hit.text ?? '').toLowerCase()
  return fixed.length > 0 && fixed.every((p) => said.includes(p))
}

const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * The words of the game's code and of its objects' settings that a piece of the screen shows, best
 * first (empty: the piece has words of its own, or code draws them another way).
 */
export function wordsOnScreen(hit: UiHit, items: readonly LiveNumber[] = gameWords(), settings: readonly SettingWords[] = settingWords(useSceneStore.getState().doc, usePlayStore.getState().behaviors)): ScreenWords[] {
  if (ownWords(hit)) return []
  const levels = hit.said?.length ? hit.said : hit.text ? [hit.text] : []
  for (const said of levels) {
    // A setting of one word ("Bean") is what is said only when nothing else is.
    const set = settings.filter((s) => /\s/.test(s.value.trim()) || plain(s.value) === plain(said))
    const found = matchWords<ScreenWords>(said, [...set, ...items])
    // On an object of the scene, and in the original it is a copy of: the one in the scene.
    const here = found.filter((w) => !isSettingWords(w) || !inOriginal(w) || !found.some((o) => isSettingWords(o) && !inOriginal(o) && o.value === w.value))
    // The object that drew it first.
    if (here.length) return here.sort((a, b) => Number(isSettingWords(b) && b.entity === hit.owner) - Number(isSettingWords(a) && a.entity === hit.owner))
  }
  return []
}

/** One of them as it is now, by id (null: it is gone). */
export function wordsById(id: string): ScreenWords | null {
  if (id.startsWith('setting:')) return settingNow(id, usePlayStore.getState().behaviors)
  const file = id.slice(0, id.indexOf('#'))
  return useLiveNumbers.getState().scans[file]?.numbers.find((x) => x.id === id) ?? null
}

/** Retypes them where they are written (one undo step). */
export function commitWords(words: ScreenWords, text: string): void {
  if (isSettingWords(words)) commitSettingWords(words, text, usePlayStore.getState().behaviors)
  else void commitLive(words, text)
}

/**
 * The words behind the selected piece of UI. Found once per pick: they stay the same lines of code
 * while the person changes what they say.
 */
export function useWordsOnScreen(hit: UiHit): ScreenWords[] {
  const [ids, setIds] = useState<{ hit: UiHit; ids: string[] }>({ hit, ids: [] })
  useLiveNumbers((s) => s.scans)
  useSceneStore((s) => s.doc)
  useOriginals((s) => s.version)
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
  return ids.ids.flatMap((id) => wordsById(id) ?? [])
}

/** What a CSS selector is about, as classes: `.wish.done, #hud .scrap:hover` → [[wish, done], [scrap]]. */
function classesOf(selector: string): string[][] {
  return selector.split(',').map((one) => [...(one.trim().split(/[\s>+~]+/).at(-1) ?? '').replace(/:[\w-]+\([^)]*\)/g, '').matchAll(/\.([\w-]+)/g)].map((m) => m[1]!)).filter((c) => c.length > 0)
}

/** The colors the game's CSS gives what was clicked, nearest first (those of the piece itself before those around it). */
export function colorsOnScreen(hit: Pick<UiHit, 'classes'>, items: readonly LiveNumber[]): LiveNumber[] {
  const out: LiveNumber[] = []
  for (const classes of hit.classes ?? []) {
    for (const n of items) if (n.css?.selector && !out.includes(n) && classesOf(n.css.selector).some((c) => c.every((x) => classes.includes(x)))) out.push(n)
  }
  return out
}

/** Their names without the words they all start with, which only say what was clicked ("Scrap background" → "Background"). */
export function colorNames(found: readonly LiveNumber[]): string[] {
  const names = found.map((n) => n.label.split(' '))
  let same = 0
  while (names.every((words) => words.length > same + 1 && words[same]!.toLowerCase() === names[0]![same]!.toLowerCase())) same++
  return names.map((words) => words.slice(same).join(' ')).map((s) => s.charAt(0).toUpperCase() + s.slice(1))
}

/** The colors behind the selected piece of UI. */
export function useColorsOnScreen(hit: UiHit): LiveNumber[] {
  const scans = useLiveNumbers((s) => s.scans)
  const session = useLiveNumbers((s) => s.session)
  useEffect(() => {
    if (hit.classes?.length) void loadGameWords()
  }, [hit])
  return useMemo(() => (hit.classes?.length ? colorsOnScreen(hit, gameFiles({ session }).flatMap((f) => scans[f]?.numbers.filter((n) => n.css) ?? [])) : []), [hit, scans, session])
}

/** Lines that belong with this one (the same list in the code), in the code's order, without it. */
export function linesBeside(n: LiveNumber): LiveNumber[] {
  const m = /^(.*)\.\[\d+\](?:\.[^[\]@]+)?@/.exec(n.anchor)
  if (!m) return []
  const list = `${m[1]}.[`
  return (useLiveNumbers.getState().scans[n.file]?.numbers ?? []).filter((x) => x.words && x.id !== n.id && x.anchor.startsWith(list) && !x.anchor.slice(list.length).includes('.[')).sort((a, b) => a.start - b.start)
}

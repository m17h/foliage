/**
 * What can be tagged for the AI (docs/design/2026-12-21-tags.md). A kind of thing registers itself
 * once and then works everywhere tags do: in the message box and the conversation (chips that
 * highlight the thing and go to it), and in what the agent is told.
 *
 *   registerTagKind({
 *     kind: 'song', word: 'Song', icon: Music,
 *     look: (ref) => ({ now: 'here', name: song.title, facts: { is: 'a song of the game', name: song.title, file, bpm } }),
 *     open: (ref) => openSoundsPage(ref.path),
 *   })
 *   tagForAi({ kind: 'song', ref: { path }, name: song.title })   // tags/draft.ts; or aiTag(...) on its row, to be pointed at
 *
 * Kept free of the editor's stores, so the conversation store can use it.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { AtSign, type LucideIcon } from 'lucide-react'
import { fitFacts, type AgentTag, type AgentTagPicture } from '@shared/agent-tags'
import type { Box } from './boxes'

export type TagRef = Record<string, unknown>

/** A tagged thing as it is now. */
export type TagLook =
  | { now: 'here'; name: string; facts: Record<string, unknown> }
  /** It was deleted or ended. `why`: plain words for the chip and the agent. */
  | { now: 'gone'; why: string }
  /** Can't be told from here (another scene, a game that no longer runs): what was noted when it was tagged holds. */
  | { now: 'unknown'; why?: string }

export interface TagKind<R extends TagRef = TagRef> {
  kind: string
  /** What it is, for people: "Object", "Image". May depend on the thing. */
  word: string | ((ref: R) => string)
  icon: LucideIcon
  /** Its icon when it depends on the thing (an image, a sound). */
  iconFor?(ref: R): LucideIcon
  /** The thing now, told to the agent. `facts.is` says what it is in a few words. Without it, what was noted when tagged is told. */
  look?(ref: R): TagLook | Promise<TagLook>
  /** The same at a glance, for the chip (no facts, no waiting). Without it chips never warn. */
  state?(ref: R): TagState
  /** Calls back when `state` may have changed. */
  watch?(changed: () => void): () => void
  /** Where the thing is on the page now (its chip outlines it there while pointed at, and its picture shows it). Null: not on screen. */
  where?(ref: R): Promise<Box | null> | Box | null
  /** The place itself matters, not a box around it: drawn as a target. */
  spot?: boolean
  /** A picture of the thing itself, for when it was not pointed at in a view (then that is the picture). */
  picture?(ref: R): Promise<AgentTagPicture | undefined>
  /** Goes to the thing. */
  open?(ref: R): void
}

export interface TagState {
  now: 'here' | 'gone' | 'unknown'
  /** Its name now, when it is not what it was called when tagged. */
  name?: string
  why?: string
}

const kinds = new Map<string, TagKind>()

export function registerTagKind<R extends TagRef>(kind: TagKind<R>): void {
  kinds.set(kind.kind, kind as unknown as TagKind)
}

export const tagKind = (kind: string): TagKind | undefined => kinds.get(kind)

const HERE: TagState = { now: 'here' }

export function tagState(tag: AgentTag): TagState {
  try {
    return kinds.get(tag.kind)?.state?.(tag.ref) ?? HERE
  } catch {
    return HERE
  }
}

/** Whether the thing is called something else than when it was tagged (labels are cut and numbered). */
export const renamedTo = (tag: AgentTag, state: TagState): string | null =>
  state.now === 'here' && state.name !== undefined && typeof tag.facts.name === 'string' && tag.facts.name !== state.name ? state.name : null

/** The thing's state for a chip, live. */
export function useTagState(tag: AgentTag): TagState {
  const { kind } = tag
  const subscribe = useCallback((changed: () => void) => kinds.get(kind)?.watch?.(changed) ?? (() => undefined), [kind])
  const key = useSyncExternalStore(subscribe, () => JSON.stringify(tagState(tag)))
  return JSON.parse(key) as TagState
}

const HOW_LONG_MS = 4000

async function lookAt(tag: AgentTag): Promise<TagLook> {
  const kind = kinds.get(tag.kind)
  if (!kind?.look) return { now: 'here', name: '', facts: {} }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // A message never waits long for this (a file that can't be read, a game that hangs).
    return await Promise.race([kind.look(tag.ref), new Promise<TagLook>((r) => { timer = setTimeout(() => r({ now: 'unknown' }), HOW_LONG_MS) })])
  } catch {
    return { now: 'unknown' }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A message's tags as they are now, right before it is sent: places and values are current, and a
 * thing renamed or deleted since is said to the agent instead of sent as if nothing happened.
 * `inView`: the editor shows the game the conversation works in (else what was noted holds).
 */
export async function refreshTags(tags: readonly AgentTag[], inView = true): Promise<AgentTag[]> {
  if (!inView) return tags.map((t) => ({ ...t, facts: { ...t.facts, noted: 'when the user tagged it' } }))
  return Promise.all(tags.map(async (tag): Promise<AgentTag> => {
    const look = await lookAt(tag)
    if (look.now === 'gone') return { ...tag, facts: { ...tag.facts, gone: `${look.why} What is told here is from when the user tagged it. Say so if the request depends on it.` } }
    if (look.now === 'unknown') return { ...tag, facts: { ...tag.facts, noted: look.why ?? 'when the user tagged it' } }
    const was = tag.facts.name
    // Things a look can't know (where the pointer was, what the thing did in the paused game) stay.
    const facts = { ...tag.facts, ...look.facts, ...(typeof was === 'string' && look.facts.name !== undefined && was !== look.facts.name ? { renamedFrom: was } : {}) }
    return { ...tag, facts: fitFacts(facts) }
  }))
}

/** What the outline on the page marks now (tags/point/TagMark.tsx draws it). */
export const useTagMark = create<{ box: Box | null; spot: boolean }>(() => ({ box: null, spot: false }))

let marking = 0
/** Outlines a tag's thing on screen while its chip is pointed at; returns what ends that. */
export function highlightTag(tag: AgentTag): () => void {
  const turn = ++marking
  const kind = kinds.get(tag.kind)
  void Promise.resolve().then(() => kind?.where?.(tag.ref) ?? null).catch(() => null).then((box) => {
    if (turn === marking) useTagMark.setState({ box, spot: kind?.spot === true })
  })
  return () => {
    if (turn !== marking) return
    marking++
    useTagMark.setState({ box: null })
  }
}

export const tagIcon = (tag: Pick<AgentTag, 'kind' | 'ref'>): LucideIcon => {
  const kind = kinds.get(tag.kind)
  return kind?.iconFor?.(tag.ref) ?? kind?.icon ?? AtSign
}
export const tagWord = (tag: Pick<AgentTag, 'kind' | 'ref'>): string => {
  const word = kinds.get(tag.kind)?.word
  return typeof word === 'function' ? word(tag.ref) : (word ?? 'Tag')
}

export function openTag(tag: AgentTag): void {
  kinds.get(tag.kind)?.open?.(tag.ref)
}

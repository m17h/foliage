/**
 * Putting a tag into the message being written: at the caret, as if it had been typed, so "make "
 * then a click on a crate then " bigger" reads as one sentence. Undo in the message box takes it out.
 */
import { MAX_TAGS, type AgentTag } from '@shared/agent-tags'
import { useAgentUi } from '@/panels/agent/lib/ui-store'
import { focusAgentInput } from '@/shell/commands'
import { agentStore } from '@/store/agent'
import { toast } from '@/components/ui'
import { linesOf, linesWords } from './kinds/files'
import { objectFacts } from './kinds/scene'
import { sceneStore } from '@/store/scene'
import { findEntity } from '@shared/scene-ops'
import { refreshTags, tagKind, type TagRef } from './registry'
import { takePicture } from './picture'
import { worldView } from './surfaces'
import { draftToken, tagLabel, tagSpans, usedTags } from './tokens'

export interface NewTag {
  kind: string
  ref: TagRef
  /** What to call it in the message. */
  name: string
  /** What the agent is told, beyond what the kind's `look` finds by itself. */
  facts?: Record<string, unknown>
  picture?: AgentTag['picture'] | Promise<AgentTag['picture']>
}

export interface TagOptions {
  /** Words that go around the tag: "Fix " and " please". */
  before?: string
  after?: string
  /** Name it once more when the message already does (pointing at it again in one sentence). */
  again?: boolean
  /** Leave the keyboard where it is (more things are being pointed at). */
  keepFocus?: boolean
}

/** Longer stretches of code are told by their line numbers: the agent reads the file. */
const MAX_CODE_LINES = 40

/** Where the caret was last in the message box (it loses focus while one points at things). */
const carets = new Map<string, number>()
export const noteCaret = (threadId: string, at: number): void => { carets.set(threadId, at) }

/** The message box on screen (Composer.tsx), typing into it as a person would. */
let field: { threadId: string; insert(text: string, at: number): boolean } | null = null
export function connectField(next: typeof field): () => void {
  field = next
  return () => { if (field === next) field = null }
}

const sameThing = (a: { kind: string; ref: TagRef }, b: { kind: string; ref: TagRef }) => a.kind === b.kind && key(a) === key(b)
/** What makes two tags the same thing: the ids and files in its ref, not the box it was seen in. */
const key = ({ ref }: { ref: TagRef }) => JSON.stringify(Object.entries(ref).filter(([k]) => k !== 'rect' && k !== 'text').toSorted((a, b) => (a[0] < b[0] ? -1 : 1)))

let nextId = 0

/** Adds a thing to the message of the conversation in front. Nothing is sent. */
export function tagForAi(thing: NewTag, options: TagOptions = {}): AgentTag | null {
  return tagAll([thing], options)[0] ?? null
}

export function tagAll(things: readonly NewTag[], options: TagOptions = {}): AgentTag[] {
  const threadId = agentStore.getState().activeThreadId
  const ui = useAgentUi.getState()
  const draft = ui.drafts[threadId] ?? ''
  const known = ui.tags[threadId] ?? []
  const used = usedTags(draft, known)
  const added: AgentTag[] = []
  const named: AgentTag[] = []
  for (const thing of things) {
    const again = used.find((t) => sameThing(t, thing)) ?? added.find((t) => sameThing(t, thing))
    if (again) {
      if (options.again || options.before || options.after) named.push(again)
      continue
    }
    if (used.length + added.length >= MAX_TAGS) {
      toast.info(`One message takes ${MAX_TAGS} tags`, { description: 'Send this one, or remove a tag first.' })
      break
    }
    const tag: AgentTag = {
      id: `tag-${Date.now().toString(36)}-${(nextId++).toString(36)}`,
      label: tagLabel(thing.name, [...known, ...added].map((t) => t.label)),
      kind: thing.kind,
      ref: thing.ref,
      facts: thing.facts ?? {},
    }
    added.push(tag)
    named.push(tag)
    void complete(threadId, tag, thing)
  }
  // Tags taken out of the text stay a while: undo brings them back.
  if (added.length) ui.setTags(threadId, [...known, ...added])
  const words = `${options.before ?? ''}${named.map((t) => draftToken(t.label)).join(' ')}${options.after ?? ''}`
  // A button pressed twice asks for the same thing once.
  if (named.length && (options.again || !draft.includes(words))) insert(threadId, words)
  if (!options.keepFocus) {
    focusAgentInput()
    // A menu gives the keyboard back to where it was opened as it closes: the message box has it after that.
    setTimeout(focusAgentInput, 120)
  }
  return named
}

/** What the kind knows about the thing, and its picture, join the tag as they come. */
async function complete(threadId: string, tag: AgentTag, thing: NewTag): Promise<void> {
  const patch = (change: (t: AgentTag) => AgentTag) => {
    const ui = useAgentUi.getState()
    const tags = ui.tags[threadId]
    if (tags?.some((t) => t.id === tag.id)) ui.setTags(threadId, tags.map((t) => (t.id === tag.id ? change(t) : t)))
  }
  const work = Promise.all([
    refreshTags([tag]).then(([now]) => patch((t) => ({ ...t, facts: { ...now!.facts, noted: undefined } }))),
    Promise.resolve(thing.picture).then((picture) => picture ?? tagKind(thing.kind)?.picture?.(thing.ref) ?? inViewPicture(thing)).then((picture) => { if (picture) patch((t) => ({ ...t, picture })) }, () => undefined),
  ])
  pending.set(tag.id, work)
  await work.finally(() => pending.delete(tag.id))
}

/** A thing named from a menu, a list or by typing: its picture where the view shows it now. */
async function inViewPicture({ kind, ref }: NewTag): Promise<AgentTag['picture']> {
  const area = worldView()?.area
  const box = area && (await tagKind(kind)?.where?.(ref))
  const inside = area && box && box.width > 0 && box.x >= area.x - 1 && box.y >= area.y - 1 && box.x + box.width <= area.x + area.width + 1 && box.y + box.height <= area.y + area.height + 1
  // The menu it was chosen from may cover it: that is hidden for the moment it takes.
  return inside ? takePicture(box, area, { overlays: true }) : undefined
}

const pending = new Map<string, Promise<unknown>>()

/** The tags of a message about to be sent, once their pictures are taken (never waits long). */
export async function readyTags(threadId: string, draft: string): Promise<AgentTag[]> {
  const now = () => usedTags(draft, useAgentUi.getState().tags[threadId] ?? [])
  const waiting = now().flatMap((t) => pending.get(t.id) ?? [])
  if (waiting.length) await Promise.race([Promise.allSettled(waiting), new Promise((r) => setTimeout(r, 1500))])
  return now()
}

function insert(threadId: string, words: string): void {
  const ui = useAgentUi.getState()
  const draft = ui.drafts[threadId] ?? ''
  let at = Math.min(carets.get(threadId) ?? draft.length, draft.length)
  // Never into the middle of another tag.
  const inside = tagSpans(draft, ui.tags[threadId] ?? []).find((s) => at > s.start && at < s.end)
  if (inside) at = inside.end
  const before = at > 0 && !/\s$/.test(draft.slice(0, at)) ? ' ' : ''
  const after = /^\s/.test(draft.slice(at)) ? '' : ' '
  const text = `${before}${words}${after}`
  carets.set(threadId, at + text.length + (after ? 0 : 1))
  if (field?.threadId === threadId && field.insert(text, at)) return
  ui.setDraft(threadId, draft.slice(0, at) + text + draft.slice(at))
}

/** Objects of the open scene. `seen`: what the person saw in the paused game, when it differs from the file. */
export function objectTag(id: string, extra: { facts?: Record<string, unknown>; picture?: NewTag['picture'] } = {}): NewTag | null {
  const { doc, path } = sceneStore.getState()
  const entity = doc && path ? findEntity(doc, id) : undefined
  if (!doc || !path || !entity) return null
  return { kind: 'object', ref: { id, scene: path }, name: entity.name, facts: { ...objectFacts(doc, path, entity), ...extra.facts }, picture: extra.picture }
}

const fileName = (path: string) => path.split('/').pop() ?? path
export const assetTag = (path: string): NewTag => ({ kind: 'asset', ref: { path }, name: fileName(path), facts: { file: path, name: fileName(path) } })

/** Lines of a code file, or the whole file. `engine`: built-in code, which is no file of the project. */
export function codeTag(path: string, lines?: { from: number; to: number; text: string }, engine?: string): NewTag {
  const short = lines && lines.text.split('\n').length <= MAX_CODE_LINES ? lines.text : undefined
  return {
    kind: 'code',
    ref: { path: engine ? `engine:${engine}` : path, ...(lines ? { from: lines.from, to: lines.to, ...(short === undefined ? {} : { text: short }) } : {}) },
    name: lines ? `${fileName(path)} ${linesWords(lines.from, lines.to)}` : fileName(path),
    facts: {
      is: `${lines ? 'lines of ' : ''}${engine ? `the engine's built-in ${engine} behavior (read only)` : lines ? 'code' : 'a code file'}`,
      name: fileName(path), file: path,
      ...(lines ? { lines: linesOf(lines.from, lines.to), ...(short === undefined ? {} : { code: short }) } : {}),
    },
  }
}

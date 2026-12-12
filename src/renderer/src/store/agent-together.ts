/**
 * Conversations that work on the same things, from the user's side of it:
 * nothing to do, but always visible.
 *
 * Main tells each of them when they changed the same file or object (the
 * `together` event; any number may join): a card in the chat says so. Once all
 * are done, a fresh conversation checks the result as a whole, fixes small
 * clashes or asks the user (shared/agent-review.ts), and the cards show what
 * came of it. It is an ordinary conversation: it has a tab, can be stopped,
 * and its changes can be undone.
 *
 * It starts by itself unless the user turned that off, stopped one of the
 * conversations, or the app was closed meanwhile: then the card has a button.
 *
 * Also here: what the user changes by hand while conversations work is told to
 * them within a moment, so no one works against it.
 */
import { isQuestion, reviewPrompt, reviewResult } from '@shared/agent-review'
import { bridge } from '@/lib/bridge'
import { agentStore, createThread, currentProviderItems, localId } from './agent'
import type { AgentState, AgentThread, ChatItem } from './agent'
import { flushEditorSaves } from './flush-editor'
import { takeHandEdits } from './hand-edits'
import { sceneStore } from './scene'

export type TogetherItem = Extract<ChatItem, { kind: 'together' }>

const cardOf = (thread: AgentThread, group: string) => thread.items.find((i): i is TogetherItem => i.kind === 'together' && i.id === group)
const idle = (t: AgentThread) => !t.running && !t.finishing && (t.queue.length === 0 || t.queueHeld)

/** The conversations of a group that are still here. */
export const groupMembers = (state: AgentState, group: string): AgentThread[] => state.threads.filter((t) => cardOf(t, group))

function updateCards(group: string, patch: Partial<TogetherItem>): void {
  agentStore.setState((state) => ({
    threads: state.threads.map((t) => (cardOf(t, group) ? { ...t, items: t.items.map((i) => (i.kind === 'together' && i.id === group ? { ...i, ...patch } : i)) } : t)),
  }))
}

/** What a group needs now: nothing, a check, or the user's word first. */
export function nextStep(state: AgentState, group: string): 'wait' | 'check' | 'ask' | 'drop' {
  const members = groupMembers(state, group)
  const card = members.map((t) => cardOf(t, group)!)[0]
  if (!card || (card.state !== 'working' && card.state !== 'ready')) return 'wait'
  if (members.length < 2) return 'drop'
  if (!members.every(idle)) return 'wait'
  if (members.some(t => t.provider !== members[0]!.provider) || !state.checkTogether || card.manual || members.some((t) => t.outcome !== 'completed')) return card.state === 'ready' ? 'wait' : 'ask'
  return 'check'
}

/** What the user changed by hand while each conversation worked (latest last). */
const byHand = new Map<string, string[]>()

const lastSaid = (thread: AgentThread) => {
  const item = currentProviderItems(thread).findLast((i) => i.kind === 'text' && i.text.trim() !== '')
  return item?.kind === 'text' ? item.text.trim() : ''
}

/** Starts the check of a group (also from its card's button). */
export async function checkTogether(group: string): Promise<void> {
  const members = groupMembers(agentStore.getState(), group)
  const cards = members.map((t) => cardOf(t, group)!)
  if (members.length < 2 || cards[0]!.state === 'checking') return
  const { things } = cards[0]!
  const newest = members.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a))
  // A combined review may compare the project files, but another provider's chat is private.
  const titles = members.map((t, i) => t.provider === newest.provider && !t.previousProviderEnd ? t.title : 'Conversation ' + (i + 1))
  const review: AgentThread = { ...createThread(newest.provider, newest.settings), title: `Check: ${titles.map((t) => (t.length > 24 ? `${t.slice(0, 23).trimEnd()}…` : t)).join(' + ')}`.slice(0, 80), renamed: true, review: group }
  agentStore.setState((state) => ({ threads: [...state.threads, review] }))
  updateCards(group, { state: 'checking', check: { threadId: review.id, result: null } })

  // What they started from: the earliest restore point of their replies (ids sort by time).
  await flushEditorSaves().catch(() => undefined)
  const turns = new Set(cards.flatMap((c) => c.turns))
  const before = members.flatMap((t) => t.items.flatMap((i) => (i.kind === 'reply-end' && turns.has(i.turnId) ? [i.before] : []))).sort()[0]
  const scene = sceneStore.getState()
  const objects = new Set(scene.doc?.entities.map((e) => e.id))
  const files = [...things, ...(scene.path && things.some((t) => objects.has(t)) ? [scene.path] : [])]
  const base = before ? await bridge.invoke('agent:prepareReview', before, [...new Set(files)]).catch(() => null) : null

  const prompt = reviewPrompt({
    members: members.map((t, i) => ({
      title: titles[i]!,
      asks: t.provider === newest.provider ? currentProviderItems(t).flatMap(item => item.kind === 'user' ? [item.text] : []).slice(-4) : [],
      said: t.provider === newest.provider ? lastSaid(t) : '',
    })),
    things: things.map((id) => { const entity = scene.doc?.entities.find((e) => e.id === id); return entity ? `${entity.name} (${id})` : id }),
    base: base ?? null,
    byHand: [...new Set(members.flatMap((t) => byHand.get(t.id) ?? []))].slice(-25),
  })
  for (const t of members) byHand.delete(t.id)
  const sent = await agentStore.getState().send(prompt, { threadId: review.id, limit: null, review: { members: titles } })
  if (!sent) updateCards(group, { state: 'ready', manual: true, check: null })
}

/** A check ended: its result goes to the conversations it was about. */
function finishCheck(thread: AgentThread): void {
  const group = thread.review!
  if (thread.outcome !== 'completed') {
    updateCards(group, { state: 'ready', manual: true })
    return
  }
  const result = reviewResult(lastSaid(thread)) ?? 'Checked together'
  updateCards(group, { state: 'checked', check: { threadId: thread.id, result } })
  if (isQuestion(result)) {
    agentStore.setState((state) => ({ threads: state.threads.map((t) => (t.id === thread.id ? { ...t, question: result } : t)) }))
    return
  }
  // Nothing changed and nothing to read there: its tab goes, the card still leads to it.
  const changed = thread.items.some((i) => i.kind === 'reply-end' && i.changed !== 0)
  if (!changed && agentStore.getState().activeThreadId !== thread.id) agentStore.getState().closeThread(thread.id)
}

/** How often hand edits are looked for while conversations work. */
const HAND_MS = 1500

/** Starts following. Returns a function that stops it. */
export function startTogether(): () => void {
  let looking = false
  const stop = agentStore.subscribe((state, previous) => {
    if (looking || (state.threads === previous.threads && state.checkTogether === previous.checkTogether)) return
    looking = true
    // After the store has settled: a queue that goes on starts its next reply first.
    queueMicrotask(() => {
      looking = false
      const now = agentStore.getState()
      const groups = new Set(now.threads.flatMap((t) => t.items.flatMap((i) => (i.kind === 'together' ? [i.id] : []))))
      for (const group of groups) {
        const step = nextStep(now, group)
        if (step === 'check') void checkTogether(group)
        else if (step === 'ask') updateCards(group, { state: 'ready', manual: !now.checkTogether })
        else if (step === 'drop') updateCards(group, { state: 'off' })
      }
      for (const thread of now.threads) {
        if (!thread.review || !idle(thread) || thread.outcome === null) continue
        const card = groupMembers(now, thread.review).map((t) => cardOf(t, thread.review!)!)[0]
        if (card?.state === 'checking' && card.check?.threadId === thread.id) finishCheck(thread)
      }
    })
  })

  const timer = setInterval(() => {
    // Mid-drag: told when it is done.
    if (sceneStore.getState().gestureBase) return
    for (const thread of agentStore.getState().threads) {
      if (!thread.running || !thread.turnId) continue
      const { lines } = takeHandEdits(thread.id)
      if (!lines.length) continue
      byHand.set(thread.id, [...(byHand.get(thread.id) ?? []), ...lines].slice(-25))
      void bridge.invoke('agent:userEdits', thread.id, lines)?.catch?.(() => undefined)
    }
  }, HAND_MS)

  return () => {
    stop()
    clearInterval(timer)
    byHand.clear()
  }
}

/** A card for a group (the reducer's). */
export const togetherCard = (event: { group: string; members: { id: string; title: string }[]; things: string[] }, turn: string | null): TogetherItem =>
  ({ kind: 'together', id: event.group || localId('together'), members: event.members, things: event.things, turns: turn ? [turn] : [], state: 'working', manual: false, check: null })

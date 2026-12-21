/**
 * What the buttons of experiments do (docs/design/2026-12-10-experiments.md): try a message
 * separately (one, two or three versions), move a conversation into one, throw one away, and
 * have Claude finish bringing one in.
 */
import type { AgentTag } from '@shared/agent-tags'
import type { MergePart, PartChoice } from '@shared/experiments/merge'
import type { ExperimentInfo } from '@shared/experiments/types'
import { toast } from '@/components/ui'
import { agentStore, createThread, currentProviderItems, localId } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { shellStore } from '@/shell/shell-store'
import { addThreads, discardExperiment, experimentName, experimentOfThread, makeExperiment, moveToExperiment, useExperiments, viewExperiment } from '@/store/experiments'

/** A note in a conversation (not said to Claude). */
function note(threadId: string, text: string): void {
  agentStore.setState((state) => ({
    threads: state.threads.map((t) => (t.id === threadId ? { ...t, items: [...t.items, { kind: 'notice', id: localId('notice'), tone: 'info', text }] } : t)),
  }))
}

/** True while an experiment's conversations work. */
export const experimentWorking = (e: ExperimentInfo, threads: readonly AgentThread[]): boolean => threads.some((t) => e.threads.includes(t.id) && t.running)

/**
 * Sends a message as an experiment: the conversation goes into a new copy of the game and the
 * message is sent there. With more versions, each further one is a new conversation in a copy of
 * its own, sent the same message, to compare. False when nothing was sent.
 */
export async function sendSeparately(thread: AgentThread, text: string, versions: number, tags?: AgentTag[]): Promise<boolean> {
  // Named without the tags' brackets.
  const name = experimentName(tags?.length ? text.replace(/[[\]]/g, '') : text)
  const first = await moveToExperiment(thread.id, name, currentProviderItems(thread))
  if (!first) return false
  if (thread.items.length) note(thread.id, `Moved into the experiment “${first.name}”: from here on ${thread.provider === 'codex' ? 'Codex' : 'Claude'} works in a copy of your game.`)
  const others: AgentThread[] = []
  for (let n = 2; n <= Math.min(3, versions); n++) {
    const other: AgentThread = { ...createThread(thread.provider, thread.settings), title: `${name} (${n})`, renamed: true }
    agentStore.setState((state) => ({ threads: [...state.threads, other] }))
    const made = await makeExperiment(name, [other.id])
    if (!made) {
      agentStore.setState((state) => ({ threads: state.threads.filter((t) => t.id !== other.id) }))
      break
    }
    others.push(other)
  }
  const sent = await agentStore.getState().send(text, { threadId: thread.id, tags })
  for (const other of others) void agentStore.getState().send(text, { threadId: other.id, tags })
  if (others.length) toast.success(`${others.length + 1} versions are being made`, { description: 'Switch between them at the top of the window to compare.' })
  return sent
}

/** The conversation goes on in a new experiment (from its tab, its menu, or Claude's suggestion). */
export async function moveConversation(thread: AgentThread): Promise<ExperimentInfo | null> {
  if (thread.running || thread.finishing || experimentOfThread(thread.id)) return null
  // Named for what was asked last (the change it is moved for).
  const asked = currentProviderItems(thread).findLast((i) => i.kind === 'user')
  const name = experimentName(asked?.kind === 'user' ? asked.text : thread.title)
  const made = await moveToExperiment(thread.id, name, currentProviderItems(thread))
  if (made) note(thread.id, `Moved into the experiment “${made.name}”: from here on ${thread.provider === 'codex' ? 'Codex' : 'Claude'} works in a copy of your game. Your game stays as it is.`)
  return made
}

/** Throws an experiment away with its conversations (the user confirmed). */
export async function throwAway(id: string): Promise<void> {
  const e = useExperiments.getState().list.find((x) => x.id === id)
  if (!e) return
  for (const threadId of e.threads) if (agentStore.getState().threads.some((t) => t.id === threadId && t.running)) await agentStore.getState().interrupt(threadId)
  if (!(await discardExperiment(id))) return
  for (const threadId of e.threads) if (agentStore.getState().threads.some((t) => t.id === threadId)) agentStore.getState().deleteThread(threadId)
  toast.success(`“${e.name}” was thrown away`, { description: 'Your game stays exactly as it is.' })
}

/** Opens "Bring into my game" (the window shows the game first: that is where the parts go). */
export async function openBringIn(id: string): Promise<void> {
  if (useExperiments.getState().viewing && !(await viewExperiment(null))) return
  useExperiments.setState({ bringing: id })
  shellStore.getState().setScreen('bringIn')
}

const line = (p: MergePart) => `- ${p.where}: ${p.title} (${p.change === 'changed' ? p.words : p.change})`

/** Whether Claude should finish: code came in, parts were left out, or the user kept theirs where both changed. */
export function needsFinishing(parts: readonly MergePart[], choices: Record<string, PartChoice | 'out'>): boolean {
  const brought = parts.filter((p) => choices[p.id] === 'experiment')
  if (!brought.length) return false
  return brought.some((p) => p.group === 'code') || parts.some((p) => choices[p.id] !== 'experiment')
}

/** Starts the conversation that makes the game work as a whole with what was brought in. */
export async function finishBringIn(e: ExperimentInfo, parts: readonly MergePart[], choices: Record<string, PartChoice | 'out'>): Promise<void> {
  const brought = parts.filter((p) => choices[p.id] === 'experiment')
  const left = parts.filter((p) => choices[p.id] === 'out')
  const mine = parts.filter((p) => choices[p.id] === 'mine')
  const prompt = `<bring-in-experiment>
Foliage starts this by itself; the user did not write it. The user brought parts of their experiment "${e.name}" into the game. An experiment is a copy of the game where another conversation worked; the user picked the parts they liked. Make the game work as a whole with what was brought in.

Brought in:
${brought.map(line).join('\n')}
${left.length ? `\nLeft out (the user did not want these; never bring them in):\n${left.map(line).join('\n')}\n` : ''}${mine.length ? `\nThe user changed these in the game too and kept their own version:\n${mine.map(line).join('\n')}\n` : ''}
The experiment as it is, for comparing only (don't change anything there): ${e.dir}

How:
1. Look at what was brought in. Code or objects that use a part that was left out or kept as the user's must not break: adapt them so the game works without it. Keep to that: no new features, no redesign.
2. Run check_game_code if code is involved, and play-test what came in, once.
3. If everything already works, change nothing.

Then tell the user in one to three plain sentences what you found and did. End with one line, exactly in this form, in at most twelve plain words:
Result: <what they should know>
</bring-in-experiment>`
  const thread: AgentThread = { ...createThread(agentStore.getState().defaultProvider, agentStore.getState().defaults), title: `Bring in: ${e.name}`.slice(0, 80), renamed: true }
  agentStore.setState((state) => ({ threads: [...state.threads, thread], activeThreadId: thread.id }))
  const sent = await agentStore.getState().send(prompt, { threadId: thread.id, limit: null, shown: `Make the game work with what was brought in from “${e.name}”` })
  if (!sent) toast.error('Could not start the final check', { description: 'The parts are in your game. Ask the assistant to check them.' })
}

/** Adds a conversation to an experiment (a new one started while it is in view). */
export const joinExperiment = (id: string, threadId: string) => addThreads(id, [threadId])

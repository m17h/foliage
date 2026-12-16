/**
 * Experiments from the user's side ("Try it separately"; docs/design/2026-12-10-experiments.md):
 * the game's experiments, which one the window shows, going between them, starting one from a
 * message or a conversation, and throwing one away.
 *
 * The conversations always belong to the game (`home`), whichever is in view: a conversation of
 * an experiment works in its copy, wherever that is open (the window, or a hidden editor that main
 * starts for it). This store says where each conversation works (`dirOfThread`).
 */
import { create } from 'zustand'
import type { AgentRestoreRequest } from '@shared/agent'
import type { ExperimentInfo } from '@shared/experiments/types'
import { experimentName } from '@shared/experiments/merge'

export { experimentName }
import { bridge } from '@/lib/bridge'
import { toast } from '@/components/ui'
import { agentStore } from './agent'
import { projectStore } from './project'
import { sceneStore } from './scene'
import { flushEditorSaves, describeUnsaved } from './flush-editor'

export interface ExperimentsState {
  /** The game whose conversations and experiments these are (null: no project). */
  home: string | null
  /** Its name, for "My game" tooltips. */
  homeName: string | null
  list: ExperimentInfo[]
  /** The experiment in view (its id); null: the game itself. */
  viewing: string | null
  /** Going from one to the other. */
  switching: boolean
  /** Making a copy (the name it will have). */
  making: string | null
  /** The experiment whose "Bring into my game" screen is open. */
  bringing: string | null
  /** The experiment about to be thrown away, until the user confirms. */
  discarding: string | null
}

export const useExperiments = create<ExperimentsState>(() => ({ home: null, homeName: null, list: [], viewing: null, switching: false, making: null, bringing: null, discarding: null }))
export const experimentsStore = useExperiments

const caseless = typeof navigator !== 'undefined' && /Win|Mac/i.test(navigator.platform)
export const samePath = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && (caseless ? a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase() : a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, ''))

/** The experiment a conversation works in (null: the game). */
export function experimentOfThread(threadId: string, state: ExperimentsState = useExperiments.getState()): ExperimentInfo | null {
  return state.list.find((e) => e.threads.includes(threadId)) ?? null
}

/** The folder a conversation works in: its experiment's copy, or the game. */
export function dirOfThread(threadId: string): string | null {
  const state = useExperiments.getState()
  return experimentOfThread(threadId, state)?.dir ?? state.home
}

/** The folder the window shows now. */
export const shownDir = (): string | null => projectStore.getState().project?.path ?? null

/** The conversation's folder is the one in view (its editor is this window). */
export function threadInView(threadId: string): boolean {
  const state = useExperiments.getState()
  const experiment = experimentOfThread(threadId, state)
  if (experiment) return samePath(experiment.dir, shownDir())
  // The game's own conversations: in view unless an experiment is.
  return !state.home || samePath(state.home, shownDir()) || !shownDir()
}

/** The scene each folder had open when the window left it (shown again on the way back). */
const scenes = new Map<string, string>()
/** Recaps of conversations moved into an experiment: sent with their next message (Claude starts a new session there). */
const recaps = new Map<string, string>()
/** The folder the window is on its way to (its opening must not be taken for another game). */
let expected: string | null = null
/** Replies that ran (partly) while their folder was not in view: what the editor did for them is asked of every editor (store/agent.ts). */
const awayTurns = new Set<string>()

export const takeRecap = (threadId: string): string | null => {
  const recap = recaps.get(threadId) ?? null
  recaps.delete(threadId)
  return recap
}

/** A reply starts; `inView`: its folder is the window's. */
export function noteTurnStart(threadId: string, inView: boolean): void {
  if (inView) awayTurns.delete(threadId)
  else awayTurns.add(threadId)
}
/** True when the editor of this window did not follow the conversation's whole reply. */
export const turnWasAway = (threadId: string): boolean => awayTurns.has(threadId)

export async function refreshExperiments(): Promise<void> {
  const home = useExperiments.getState().home
  if (!home) return
  try {
    const list = await bridge.invoke('experiments:list', home)
    if (useExperiments.getState().home !== home) return
    const viewing = list.find((e) => samePath(e.dir, shownDir()))?.id ?? null
    useExperiments.setState({ list, viewing })
  } catch { /* the list stays as it was */ }
}

/** Makes an experiment of the game for these conversations (the editor saves first). */
export async function makeExperiment(name: string, threads: string[], source?: string | AgentRestoreRequest): Promise<ExperimentInfo | null> {
  const home = useExperiments.getState().home
  if (!home) return null
  if (!samePath(shownDir(), home)) {
    toast.error('Switch to your game first', { description: 'An experiment is a copy of your game as it is now.' })
    return null
  }
  const saves = await flushEditorSaves().catch(() => ({ ok: false, unsaved: [] }))
  if (!saves.ok) {
    toast.error('Your game could not be saved', { description: `${describeUnsaved(saves)} The experiment would start from something else than what you see.` })
    return null
  }
  useExperiments.setState({ making: name })
  try {
    const origin = typeof source === 'string' ? { fromVersion: source } : source ? { fromReply: source } : {}
    const made = await bridge.invoke('experiments:create', { home, name, threads, ...origin })
    if (!made.ok) {
      toast.error('Could not make a copy of your game', { description: made.error })
      return null
    }
    useExperiments.setState((s) => ({ list: [...s.list.filter((e) => e.id !== made.value.id), made.value] }))
    return made.value
  } finally {
    useExperiments.setState({ making: null })
  }
}

/** What was said in a conversation, short, for the AI in a new session (by default: in the copy). `why`: what is different now. */
export function recapOf(items: readonly { kind: string; text?: string }[], why = 'This conversation was moved into an experiment (a copy of the game). What was said before, in the game itself:'): string | null {
  const said = items.flatMap((i) => (i.kind === 'user' ? [`The user: ${i.text}`] : i.kind === 'text' && i.text?.trim() ? [`You: ${i.text}`] : []))
  if (!said.length) return null
  let text = said.join('\n\n')
  if (text.length > 6000) text = `…${text.slice(-6000)}`
  return `<earlier-in-this-conversation>\n${why}\n\n${text}\n</earlier-in-this-conversation>`
}

/**
 * The conversation goes on in a new experiment (a copy of the game as it is now). Claude starts a
 * new session there and is told what was said. Resolves the experiment, or null.
 */
export async function moveToExperiment(threadId: string, name: string, items: readonly { kind: string; text?: string }[]): Promise<ExperimentInfo | null> {
  const made = await makeExperiment(name, [threadId])
  if (!made) return null
  const recap = recapOf(items)
  if (recap) recaps.set(threadId, recap)
  return made
}

/** Adds conversations to an experiment (another version's conversation, a check). */
export async function addThreads(id: string, threads: string[]): Promise<void> {
  const e = useExperiments.getState().list.find((x) => x.id === id)
  if (!e) return
  const result = await bridge.invoke('experiments:update', id, { threads: [...new Set([...e.threads, ...threads])] })
  if (result.ok) useExperiments.setState((s) => ({ list: s.list.map((x) => (x.id === id ? result.value : x)) }))
}

export async function renameExperiment(id: string, name: string): Promise<void> {
  const result = await bridge.invoke('experiments:update', id, { name })
  if (result.ok) useExperiments.setState((s) => ({ list: s.list.map((x) => (x.id === id ? result.value : x)) }))
  else toast.error('Could not rename it', { description: result.error })
}

/** Throws an experiment away (asked first by the caller). Its conversations are the caller's to forget. */
export async function discardExperiment(id: string): Promise<boolean> {
  if (useExperiments.getState().viewing === id && !(await viewExperiment(null))) return false
  const result = await bridge.invoke('experiments:discard', id)
  if (!result.ok) {
    toast.error('Could not throw it away', { description: result.error })
    return false
  }
  useExperiments.setState((s) => ({ list: s.list.filter((x) => x.id !== id) }))
  return true
}

/**
 * Shows an experiment in the window (null: the game). The hidden editor that has it lets it go
 * first; the conversations stay as they are. Resolves false when it could not.
 */
export async function viewExperiment(id: string | null): Promise<boolean> {
  const state = useExperiments.getState()
  const target = id ? state.list.find((e) => e.id === id) : null
  const dir = id ? target?.dir : state.home
  if (!dir || (id && !target)) return false
  const from = shownDir()
  if (samePath(from, dir)) return true
  if (state.switching || projectStore.getState().busy) return false
  useExperiments.setState({ switching: true })
  // Replies working now no longer have this window's editor for the whole of their reply.
  for (const thread of agentStore.getState().threads) if (thread.running) awayTurns.add(thread.id)
  try {
    if (from && sceneStore.getState().path) scenes.set(from.toLowerCase(), sceneStore.getState().path!)
    const released = await bridge.invoke('experiments:release', dir)
    if (!released.ok) {
      toast.error('Could not switch', { description: released.error })
      return false
    }
    expected = dir
    const opened = await projectStore.getState().open(dir, { name: target ? target.name : (state.homeName ?? 'My game') })
    const scene = scenes.get(dir.toLowerCase())
    if (opened && scene && sceneStore.getState().path !== scene) await projectStore.getState().openScene(scene)
    useExperiments.setState({ viewing: opened ? id : useExperiments.getState().viewing })
    return opened
  } finally {
    expected = null
    await bridge.invoke('experiments:shown', shownDir()).catch(() => undefined)
    useExperiments.setState({ switching: false })
  }
}

/** Follows the window's project: another game is another home; the game's own experiments are not. */
export function startExperiments(): () => void {
  const offProject = projectStore.subscribe((state, previous) => {
    const path = state.project?.path ?? null
    if (path === (previous.project?.path ?? null)) return
    const { home, list } = useExperiments.getState()
    if (path && (samePath(path, expected) || samePath(path, home) || list.some((e) => samePath(e.dir, path)))) {
      if (samePath(path, home)) useExperiments.setState({ viewing: null, homeName: state.project?.name ?? null })
      return
    }
    useExperiments.setState({ home: path, homeName: state.project?.name ?? null, list: [], viewing: null, bringing: null })
    scenes.clear()
    if (path) void refreshExperiments()
  })
  const offChanged = bridge.on('experiments:changed', ({ home }) => {
    if (samePath(home, useExperiments.getState().home)) void refreshExperiments()
  })
  return () => {
    offProject()
    offChanged()
  }
}

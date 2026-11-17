/**
 * What changed in the editor during one of Claude's replies, and for whom:
 * documents Claude changed through engine calls (by action), and documents
 * the user changed by hand meanwhile. Reported when the reply ends
 * (store/agent.ts `finishReply`), so "Undo Claude's changes" restores only
 * what was Claude's and offers files both changed as conflicts
 * (main/agent/reply-ledger.ts).
 *
 * How it knows: by stamps, not by timing. Every engine call carries its
 * reply and action ids, and every history step it makes is stamped with them
 * (scene, terrain and tile maps, sliders: history-stamp.ts; pixel art,
 * characters, plan boards, controls: the step's `origin`), as is every file
 * the editor writes for it (lib/bridge.ts). A step with no stamp is the
 * user's. Steps that only load a file changed on disk are no one's here.
 *
 * The histories are looked at as AI calls start and end (and when the reply
 * ends), so steps that later fall off a history are still counted.
 */
import type { EditOrigin } from '@shared/agent'
import { CONTROLS_FILE } from '@shared/controls'
import { SLIDERS_FILE } from '@shared/sliders/format'
import { observeProjectWrites } from '@/lib/bridge'
import { terrainStore } from '@/terrain/store'
import { slidersStore } from '@/sliders/store'
import { currentAiOrigin, isAiEdit, observeAiCalls } from './ai-edits'
import { isAiStamp, stampOrigin } from './history-stamp'
import { sceneStore } from './scene'
import { pixelStore } from './pixel'
import { rigsStore } from './rig'
import { boardsStore } from './boards'
import { controlsStore } from './controls'

export interface Step {
  path: string
  /** The history entry itself: a step is new when this object was not seen before. */
  entry: object
  /** Made by an AI call (with or without an identity). */
  ai: boolean
  /** The reply and action that made it, when stamped. */
  origin: EditOrigin | null
  /** It only brought in a change made to the file on disk. */
  external: boolean
  /** In effect now (in the history's past, not undone). */
  done: boolean
  /** Its undo label. */
  label: string
}

const EXTERNAL = /^(?:External change|Changes? (?:sliders )?from (?:the )?file|Remove sliders\.json|Remove controls\.json|Broken controls\.json)/i

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')

/** Every step in the editor's histories now (done and undone), with who made it. */
export function editorSteps(): Step[] {
  const out: Step[] = []
  // `past` (in order) is in effect, `future` is undone.
  const add = (path: string | null | undefined, past: readonly object[], future: readonly object[], who: (entry: never) => { ai: boolean; origin: EditOrigin | null }, label: (entry: never) => string) => {
    if (!path) return
    for (const [entries, done] of [[past, true], [future, false]] as const) {
      for (const entry of entries) {
        const text = label(entry as never)
        out.push({ path: normalize(path), entry, ...who(entry as never), external: EXTERNAL.test(text), done, label: text })
      }
    }
  }
  const stamped = (e: { stamp: number }) => ({ ai: isAiStamp(e.stamp), origin: stampOrigin(e.stamp) })
  const marked = (e: { origin?: EditOrigin | null }) => ({ ai: !!e.origin, origin: e.origin ?? null })
  const labelled = (e: { label: string }) => e.label
  const scene = sceneStore.getState()
  add(scene.path, scene.past, scene.future, stamped, labelled)
  const terrain = terrainStore.getState()
  for (const item of terrain.past) add(item.path, [item], [], stamped, labelled)
  for (const item of terrain.future) add(item.path, [], [item], stamped, labelled)
  const sliders = slidersStore.getState()
  add(SLIDERS_FILE, sliders.past, sliders.future, stamped, labelled)
  for (const [path, file] of Object.entries(pixelStore.getState().files)) {
    add(path, file.past, file.future, (e: { source: string; origin?: EditOrigin | null }) => ({ ai: e.source === 'ai' || !!e.origin, origin: e.origin ?? null }),
      (e: { source: string; label: string }) => (e.source === 'file' ? 'External change' : e.label))
  }
  for (const [path, file] of Object.entries(rigsStore.getState().files)) add(path, file.past, file.future, marked, labelled)
  for (const [path, file] of Object.entries(boardsStore.getState().files)) add(path, file.past, file.future, marked, labelled)
  const controls = controlsStore.getState()
  add(CONTROLS_FILE, controls.past, controls.future, marked, labelled)
  return out
}

interface Tracking {
  /** The conversation whose reply this is (one reply changes a project at a time). */
  threadId: string
  seen: WeakSet<object>
  /** Steps made during the reply. */
  steps: Step[]
  /** Files the editor wrote inside AI calls, with the call's identity. */
  writes: { path: string; origin: EditOrigin | null }[]
}

export interface TurnEdits {
  /** Documents Claude's calls changed. */
  ai: string[]
  /** Documents the user changed by hand. */
  user: string[]
  /** Documents each of Claude's actions changed (action id: paths). */
  actions: Record<string, string[]>
}

let tracking: Tracking | null = null

/** Notes the steps not seen yet (`baseline`: they came before the reply). */
function look(baseline = false): void {
  const t = tracking
  if (!t) return
  let steps: Step[]
  try { steps = editorSteps() } catch { return }
  for (const step of steps) {
    if (t.seen.has(step.entry)) continue
    t.seen.add(step.entry)
    if (!baseline && !step.external) t.steps.push(step)
  }
}

/** A reply in `threadId` starts: what is in the histories now is from before it. */
export function beginTurnEdits(threadId: string): void {
  tracking = { threadId, seen: new WeakSet(), steps: [], writes: [] }
  look(true)
}

/**
 * The reply (`replyId`, its turn id) ended: what Claude's calls and the user
 * changed during it (project-relative paths). Steps stamped for another reply
 * are neither. Null when it was not tracked.
 */
export function finishTurnEdits(threadId: string, replyId: string): TurnEdits | null {
  const t = tracking
  if (!t || t.threadId !== threadId) return null
  look()
  tracking = null
  const ai = new Set<string>()
  const user = new Set<string>()
  const actions = new Map<string, Set<string>>()
  const claude = (path: string, origin: EditOrigin | null) => {
    ai.add(path)
    if (origin) actions.set(origin.action, (actions.get(origin.action) ?? new Set()).add(path))
  }
  for (const step of t.steps) {
    if (step.origin) {
      if (step.origin.reply === replyId) claude(step.path, step.origin)
    } else if (step.ai) claude(step.path, null)
    else user.add(step.path)
  }
  for (const write of t.writes) {
    if (!write.origin) claude(write.path, null)
    else if (write.origin.reply === replyId) claude(write.path, write.origin)
  }
  return {
    ai: [...ai].sort(),
    user: [...user].sort(),
    actions: Object.fromEntries([...actions].map(([id, paths]) => [id, [...paths].sort()])),
  }
}

/** The message was not sent after all. */
export function cancelTurnEdits(threadId: string): void {
  if (tracking?.threadId === threadId) tracking = null
}

/** Starts watching AI calls and editor writes. Returns a function that stops it. */
export function startTurnEdits(): () => void {
  const stopCalls = observeAiCalls(() => look())
  const stopWrites = observeProjectWrites((path) => {
    if (tracking && isAiEdit()) tracking.writes.push({ path: normalize(path), origin: currentAiOrigin() })
  })
  return () => {
    stopCalls()
    stopWrites()
    tracking = null
  }
}

/**
 * "Compare": hold it to see the paused game as it was before the changes made
 * since Play was pressed; let go and they are back. Only what the running game
 * is shown changes: no file, no undo step and no setting moves, so nothing can
 * be lost by looking (Claude may even be working meanwhile).
 *
 * What was before comes from the histories Ctrl+Z uses: for the scene, each
 * UI document and each value or words in the code, the oldest step made since
 * Play knows how it was. Objects moved by hand go back to where the game had
 * them (undo-memory.ts). Not shown: a reusable object's own file, terrain and
 * tile strokes (undo those to see them).
 */
import type { SceneDoc } from '@shared/scene'
import type { UiDoc } from '@shared/ui-doc/format'
import { create } from 'zustand'
import { showSettingWordsOf } from '@/live-numbers/setting-words'
import { liveChangedSince, showLiveOf, useLiveNumbers } from '@/live-numbers/store'
import { currentHistoryStamp } from '@/store/history-stamp'
import { sceneStore, useSceneStore } from '@/store/scene'
import { uiDocsStore, useUiDocs } from '@/ui-docs/store'
import { rememberedPosesSince, sceneIsLive } from './session'
import type { LocalPose } from './undo-memory'

export interface CompareLink {
  /** Shows the game this scene instead of that one; `poses`: where moved objects were in the game. */
  scene(from: SceneDoc, to: SceneDoc, poses: ReadonlyMap<string, LocalPose> | undefined): void
  ui(path: string, doc: UiDoc): void
}

interface CompareState {
  /** The clock of the histories when Play started: steps after it are compared. */
  since: number
  /** The game shows how it was. */
  before: boolean
}

export const useCompare = create<CompareState>(() => ({ since: Number.MAX_SAFE_INTEGER, before: false }))

let link: CompareLink | null = null
/** What the game was shown when it went to before, to come back from. */
let shown: { scene: SceneDoc | null; now: SceneDoc | null; ui: string[] } | null = null

/** The game started (its link) or stopped (null). */
export function connectCompare(next: CompareLink | null): void {
  link = next
  shown = null
  useCompare.setState({ since: next ? currentHistoryStamp() : Number.MAX_SAFE_INTEGER, before: false })
}

const changedScene = (since: number): SceneDoc | null => {
  const scene = sceneStore.getState()
  return sceneIsLive(scene.path) ? (scene.past.find((e) => e.stamp > since)?.doc ?? null) : null
}

/** Whether something was changed since Play that Compare can show. */
export function useCanCompare(): boolean {
  const since = useCompare((s) => s.since)
  const scene = useSceneStore((s) => s.past.some((e) => e.stamp > since) && sceneIsLive(s.path))
  const ui = useUiDocs((s) => s.past.some((e) => e.stamp > since))
  const live = useLiveNumbers((s) => liveChangedSince(s, since))
  return scene || ui || live
}

export function showBefore(): void {
  const { since, before } = useCompare.getState()
  if (before || !link) return
  const now = sceneStore.getState().doc
  const scene = changedScene(since)
  const ui = new Map<string, UiDoc>()
  for (const step of uiDocsStore.getState().past) if (step.stamp > since && !ui.has(step.path)) ui.set(step.path, step.before)
  shown = { scene, now, ui: [...ui.keys()] }
  useCompare.setState({ before: true })
  if (scene && now) {
    link.scene(now, scene, rememberedPosesSince(sceneStore.getState().past.filter((e) => e.stamp > since).map((e) => e.id)))
    showSettingWordsOf(scene)
  }
  for (const [path, doc] of ui) link.ui(path, doc)
  showLiveOf('before', since)
}

/** Everything as it is now (also what changed meanwhile). */
export function showAfter(): void {
  const { since, before } = useCompare.getState()
  const was = shown
  shown = null
  if (!before) return
  useCompare.setState({ before: false })
  if (!link || !was) return
  if (was.scene && was.now) {
    // From `was.now`, not from the scene as it is: changes made meanwhile were sent when they were made.
    link.scene(was.scene, was.now, undefined)
    showSettingWordsOf(sceneStore.getState().doc)
  }
  for (const path of was.ui) {
    const doc = uiDocsStore.getState().docs[path]?.doc
    if (doc) link.ui(path, doc)
  }
  showLiveOf('now', since)
}

/**
 * "Your edit opened a way out" (blind quality review round 2, Q9): after a
 * hand edit that moves, resizes, turns, deletes or otherwise changes what
 * holds the player in (3D scenes with a third- or first-person player), the
 * editor walks the play area again (the placement lint's walk, in a worker)
 * and, when the area was closed before the edit and is open after it, shows
 * one calm notice with Show me and Dismiss. It never changes the scene: the
 * edit is the user's.
 *
 * Only a way out that edit newly made, in an area that was closed: levels
 * that are open by design (open worlds, tracks, terrain to the horizon,
 * levels with exits) were never closed, so nothing they do raises it, and
 * neither does anything Claude, Undo or a file change does. Dismissing keeps
 * that spot quiet; Undo (or anything that closes it) takes it away.
 * Claude hears of it with the next message (store/way-outs.ts).
 *
 * 2D scenes are not walked (the lint's way-out walk is 3D): no notice there.
 */
import { create } from 'zustand'
import type { Entity, SceneDoc } from '@shared/scene'
import { ownerOf } from '@shared/placement'
import { sceneStore, type SceneState } from '@/store/scene'
import { userChange } from '@/store/user-change'
import { keepOpenWays, markWayDismissed, noteOpenedWay } from '@/store/way-outs'
import type { Vec3, WayExitFound, WayReply, WayResult, WayScene } from './protocol'

export interface WayNotice {
  key: string
  path: string
  text: string
  edge: Vec3
  from: Vec3
}

interface WayOutState {
  notice: WayNotice | null
  /** Checks done (for scripted checks). */
  checks: number
  /** The last check's answer and time (for scripted checks). */
  last: { state: WayResult['state'] | 'none'; exits: number; ms: number } | null
}

export const wayOutStore = create<WayOutState>(() => ({ notice: null, checks: 0, last: null }))

/** How long after the last change the walk runs (a drag ends, typing settles). */
const SETTLE_MS = 350
/** Two ways out this close (m) are the same spot. */
const SAME_SPOT = 2.5

const spotKey = (p: Vec3) => `${Math.round(p[0])},${Math.round(p[2])}`
const near = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]) < SAME_SPOT

// --- the worker ----------------------------------------------------------------------------------

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, (reply: WayReply) => void>()

function ask(scene: WayScene): Promise<WayReply> {
  if (!worker) {
    worker = new Worker(new URL('./way-out.worker.ts', import.meta.url), { type: 'module', name: 'way-out' })
    worker.onmessage = (event: MessageEvent<WayReply>) => {
      const done = waiting.get(event.data.id)
      waiting.delete(event.data.id)
      done?.(event.data)
    }
    worker.onerror = () => {
      for (const [id, done] of waiting) done({ id, result: null, error: 'worker failed', ms: 0 })
      waiting.clear()
      worker?.terminate()
      worker = null
    }
  }
  const id = nextId++
  const transfer = scene.terrains.flatMap((t) => [t.positions.buffer, t.indices.buffer]) as Transferable[]
  return new Promise((resolve) => {
    waiting.set(id, resolve)
    worker!.postMessage({ id, scene }, transfer)
  })
}

// --- what changed ----------------------------------------------------------------------------------

/** The objects whose collision, place or player settings may have changed (empty: nothing that matters). */
function collisionChanges(prev: SceneDoc, next: SceneDoc): string[] {
  if (prev.entities === next.entities && prev.gravity === next.gravity) return []
  const before = new Map(prev.entities.map((e) => [e.id, e]))
  const out: string[] = []
  const differs = (a: Entity, b: Entity) => {
    if (a.transform !== b.transform || a.enabled !== b.enabled || a.parent !== b.parent) return true
    const ca = a.components as Record<string, unknown>
    const cb = b.components as Record<string, unknown>
    return ['collider', 'body', 'mesh', 'model', 'copyOf', 'terrain', 'behaviors'].some((k) => ca[k] !== cb[k])
  }
  for (const e of next.entities) {
    const old = before.get(e.id)
    before.delete(e.id)
    if (!old || (old !== e && differs(old, e))) out.push(e.id)
  }
  // Deleted.
  out.push(...before.keys())
  return out
}

/** What the notice says about a way out, from what the edit changed. */
function describe(exit: WayExitFound, edited: { id: string; name: string; gone: boolean }[]): string {
  const ids = new Set(edited.map((e) => e.id))
  const mine = edited.find((e) => exit.near.some((n) => n.id === e.id) || exit.over?.id === e.id) ?? null
  if (exit.over) {
    return mine && exit.over.id === mine.id
      ? `"${mine.name}" is low enough now for the player to jump over and leave here.`
      : `The player can now jump over "${exit.over.name}" and leave here.`
  }
  const other = exit.near.find((n) => !ids.has(n.id)) ?? null
  const gone = edited.find((e) => e.gone) ?? null
  if (gone && !mine) return other ? `Without "${gone.name}" there is a gap by "${other.name}": the player can leave here.` : `Without "${gone.name}" the player can leave here.`
  if (mine && other) return `"${mine.name}" no longer meets "${other.name}": the player can leave here.`
  if (mine) return `There is a gap by "${mine.name}" now: the player can leave here.`
  if (edited.length === 1) return `Since the change to "${edited[0]!.name}", the player can leave the play area here.`
  return 'Since your change, the player can leave the play area here.'
}

// --- following the scene -----------------------------------------------------------------------------

export interface WayOutSource {
  /** The scene's collision as the viewport has it now (null: nothing to walk, or not ready yet). */
  scene(): WayScene | 'loading' | null
  /** The document the viewport shows (the check waits until it shows the store's). */
  doc(): SceneDoc | null
  /** Runs the check (default: in the worker); tests run check.ts here. */
  check?(scene: WayScene): Promise<WayReply>
}

/** Starts the notices for a viewport. Returns a function that stops them. */
export function startWayOutNotices(source: WayOutSource): () => void {
  /** The last answer, for the scene and document it was for. */
  let baseline: { path: string; result: WayResult | null } | null = null
  /** The user changed what holds the player in since the last check: these objects. */
  let edited = new Map<string, { id: string; name: string; gone: boolean }>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let tries = 0
  let stopped = false

  const schedule = (ms = SETTLE_MS) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void run(), ms)
  }

  const run = async () => {
    timer = null
    if (stopped) return
    if (running) return schedule()
    const state = sceneStore.getState()
    const path = state.path
    const doc = state.doc
    // While dragging, after it ends; until the viewport shows this document (and its models), a moment later.
    if (!doc || !path || state.gestureBase || source.doc() !== doc) return schedule()
    const found = doc.mode === '3d' ? source.scene() : null
    if (found === 'loading' && tries++ < 60) return schedule(500)
    tries = 0
    const scene = found === 'loading' ? null : found
    running = true
    const changes = [...edited.values()]
    edited = new Map()
    let result: WayResult | null = null
    let ms = 0
    try {
      if (scene) {
        const reply = await (source.check ?? ask)(scene)
        result = reply.result
        ms = reply.ms
      }
    } finally {
      running = false
    }
    if (stopped) return
    // The scene moved on meanwhile: check again (what the user changed still counts).
    if (sceneStore.getState().doc !== doc) {
      for (const c of changes) if (!edited.has(c.id)) edited.set(c.id, c)
      return schedule()
    }
    wayOutStore.setState((s) => ({ checks: s.checks + 1, last: { state: result?.state ?? 'none', exits: result?.exits.length ?? 0, ms: Math.round(ms) } }))
    const before = baseline?.path === path ? baseline.result : null
    baseline = { path, result }
    const exits = result?.state === 'open' ? result.exits : []

    // A way out told is gone when it closes again (an undo, the wall put back).
    const shown = wayOutStore.getState().notice
    if (shown && (shown.path !== path || !exits.some((e) => near(e.edge, shown.edge)))) wayOutStore.setState({ notice: null })
    keepOpenWays(path, (w) => exits.some((e) => near(e.edge, w.at)))

    // New: the user's edit, an area closed before and open now, at a spot not dismissed.
    if (!changes.length || before?.state !== 'closed' || result?.state !== 'open') return
    const quiet = dismissedSpots.get(path) ?? []
    const exit = exits.find((e) => !quiet.some((d) => near(d, e.edge)))
    if (!exit) return
    const text = describe(exit, changes)
    const key = spotKey(exit.edge)
    wayOutStore.setState({ notice: { key, path, text, edge: exit.edge, from: exit.from } })
    const owner = ownerOf(doc)
    const main = changes.find((c) => exit.near.some((n) => n.id === owner(c.id).id) || exit.over?.id === owner(c.id).id) ?? changes[0] ?? null
    noteOpenedWay({ key, path, text, edited: main ? { id: main.id, name: main.name } : null, at: exit.edge, openedAt: Date.now(), dismissed: false })
  }

  const onScene = (next: SceneState, prev: SceneState) => {
    if (next.path !== prev.path || (next.doc && !prev.doc)) {
      // Another scene (or one loaded): its first walk is the baseline.
      baseline = null
      edited = new Map()
      if (wayOutStore.getState().notice) wayOutStore.setState({ notice: null })
      if (next.doc) schedule()
      return
    }
    if (!next.doc || !prev.doc || next.doc === prev.doc) return
    const user = userChange(next, prev)
    if (user === null) {
      // Loaded again from disk with a fresh history: a new baseline.
      baseline = null
      edited = new Map()
      schedule()
      return
    }
    const ids = collisionChanges(prev.doc, next.doc)
    if (!ids.length) return
    if (user) {
      const owner = ownerOf(next.doc)
      const oldOwner = ownerOf(prev.doc)
      const now = new Set(next.doc.entities.map((e) => e.id))
      for (const id of ids) {
        const gone = !now.has(id)
        const who = gone ? oldOwner(id) : owner(id)
        // A part of a copy counts as the copy.
        if (!edited.has(who.id)) edited.set(who.id, { id: who.id, name: who.name, gone })
      }
    }
    schedule()
  }

  const stop = sceneStore.subscribe(onScene)
  if (sceneStore.getState().doc) schedule()
  return () => {
    stopped = true
    stop()
    if (timer) clearTimeout(timer)
    worker?.terminate()
    worker = null
    waiting.clear()
    wayOutStore.setState({ notice: null })
  }
}

/** Spots the user dismissed, by scene (kept while the app runs). */
const dismissedSpots = new Map<string, Vec3[]>()

/** Dismiss: the notice goes, and that spot stays quiet in this scene. */
export function dismissWayOut(): void {
  const notice = wayOutStore.getState().notice
  if (!notice) return
  dismissedSpots.set(notice.path, [...(dismissedSpots.get(notice.path) ?? []), notice.edge])
  markWayDismissed(notice.path, notice.key)
  wayOutStore.setState({ notice: null })
}


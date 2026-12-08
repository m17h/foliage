/**
 * What can be done with what is selected in the paused game (the edit bar,
 * the object menu, the inspector's cards and the agent): Start here, select
 * the maker of a spawned object, view its code, Ask AI about this with the
 * exact identity of what was clicked (G5, design §7).
 */
import type { PickHit, SpawnOrigin, UiHit } from '@shared/play'
import type { SceneDoc, Transform, Vec3 } from '@shared/scene'
import { findEntity, updateEntity } from '@shared/scene-ops'
import { bridge as ipc } from '@/lib/bridge'
import { openCodeView } from '@/panels/code/code-store'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { sceneStore } from '@/store/scene'
import { worldMatrix } from '@/world/transforms'
import { currentSession } from '../controller'
import { sceneIsLive } from './session'
import { movedDuringPlay, startFromGame } from './start-pose'
import { noteSaved, pauseEditStore } from './store'

const num = (n: number) => {
  const v = Math.round(n * 10) / 10
  return String(v === 0 ? 0 : v)
}
/** "12.3, 0, 4.1" */
export const formatPoint = (v: readonly number[]) => v.map(num).join(', ')

/** The scene file's transform that would make where the object is in the game its start, or null (not in the game, or not moved). */
export function liveStart(doc: SceneDoc | null, id: string): Transform | null {
  const pose = pauseEditStore.getState().poses[id]
  const entity = doc ? findEntity(doc, id) : undefined
  if (!pose || !entity || !doc) return null
  return startFromGame(pose, entity.parent ? worldMatrix(doc, entity.parent) : null)
}

/** Where an object is in the paused game when that differs from its saved start (else null). */
export function movedTo(id: string): Transform | null {
  const doc = sceneStore.getState().doc
  const entity = doc ? findEntity(doc, id) : undefined
  const live = liveStart(doc, id)
  return entity && live && movedDuringPlay(entity.transform, live) ? live : null
}

/** "Start here": the object's place in the game becomes its start (one undo step). */
export function startHere(ids: readonly string[]): number {
  const store = sceneStore.getState()
  const doc = store.doc
  if (!doc || !sceneIsLive(store.path)) return 0
  const moves = ids.map((id) => [id, liveStart(doc, id)] as const).filter((m): m is readonly [string, Transform] => !!m[1])
  if (!moves.length) return 0
  const name = moves.length === 1 ? (findEntity(doc, moves[0]![0])?.name ?? 'object') : `${moves.length} objects`
  store.commit(`${name} starts here`, (d) => moves.reduce((next, [id, t]) => updateEntity(next, id, { transform: t }), d))
  noteSaved(`${name} starts here now`, { undo: true })
  return moves.length
}

// --- spawned objects --------------------------------------------------------------------------------

/** "behaviors/Bow.ts:42" for what made an object, mapped from its call stack (null: unknown). */
const sourceCache = new Map<string, Promise<string | null>>()

export function madeAt(origin: SpawnOrigin | undefined): Promise<string | null> {
  if (!origin) return Promise.resolve(null)
  const fallback = origin.by?.source ?? null
  const stack = origin.stack
  const session = currentSession()
  if (!stack || !session) return Promise.resolve(fallback)
  const key = `${session.buildId}\n${stack}`
  let found = sourceCache.get(key)
  if (!found) {
    found = ipc
      .invoke('game:mapStacks', session.buildId, [stack])
      .then((mapped) => {
        const location = mapped[0]?.location
        if (!location) return fallback
        // The first frame in the project's own code (the engine's frames map to nothing).
        return location.line !== undefined ? `${location.file}:${location.line}` : location.file
      })
      .catch(() => fallback)
    sourceCache.set(key, found)
  }
  return found
}

/** Opens what made a spawned object in the code view ("behaviors/Bow.ts:42"). */
export function viewCodeAt(where: string | null): void {
  if (!where) return
  const match = /^(.*?):(\d+)$/.exec(where)
  if (match) openCodeView(match[1]!, { line: Number(match[2]) })
  else openCodeView(where)
}

/** Selects the object whose behavior made a spawned one. */
export function selectMaker(hit: PickHit): boolean {
  const maker = hit.madeBy?.by?.entityId
  const store = sceneStore.getState()
  if (!maker || !store.doc || !findEntity(store.doc, maker)) return false
  pauseEditStore.setState({ spawned: null, ui: null, uiRect: null })
  store.select(maker, 'replace')
  return true
}

/** "Arrow, made by Bow on Player" (no code location). */
export function makerLine(hit: PickHit): string {
  const by = hit.madeBy?.by
  if (!by) return hit.madeBy?.tilemap ? `placed by the tile map ${hit.madeBy.tilemap}` : "made by the game's own code"
  return `made by ${by.behavior} on ${by.entityName || by.entityId}`
}

// --- Ask AI about this (G5) ---------------------------------------------------------------------------

/** What the request starts with for objects of the scene: exact names, ids and places. */
export function askAboutObjects(ids: readonly string[]): string {
  const doc = sceneStore.getState().doc
  const named = ids.slice(0, 6).map((id) => {
    const entity = doc ? findEntity(doc, id) : undefined
    return `“${entity?.name ?? id}” (${id})`
  })
  const more = ids.length > 6 ? ` and ${ids.length - 6} more` : ''
  if (ids.length !== 1) return `About ${named.join(', ')}${more} in the paused game: `
  const id = ids[0]!
  const entity = doc ? findEntity(doc, id) : undefined
  const moved = movedTo(id)
  const start = entity ? (entity.transform.position as Vec3) : null
  const where = moved ? ` · now at ${formatPoint(moved.position)}` : ''
  const starts = start ? ` · starts at ${formatPoint(start)}` : ''
  return `About ${named[0]} in the paused game${where}${starts}: `
}

/** For an object the game made while running: what made it and where in the code. */
export async function askAboutSpawned(hit: PickHit): Promise<string> {
  const where = await madeAt(hit.madeBy)
  if (hit.inScene) return `About “${hit.name}” (${hit.id}) in the paused game, in another scene than the one open: `
  const by = hit.madeBy?.by
  const maker = by ? ` by ${by.behavior} on “${by.entityName || by.entityId}”` : hit.madeBy?.tilemap ? ` by the tile map ${hit.madeBy.tilemap}` : " by the game's own code"
  const template = hit.madeBy?.template ? `, a copy of ${hit.madeBy.template}` : ''
  return `About an “${hit.name}” made while playing${maker}${template}${where ? ` (${where})` : ''}: `
}

/** For a piece of the game's UI: what it is and which setting or file says what it shows. */
export function askAboutUi(ui: UiHit): string {
  const label = ui.label.replace(/^the /i, '')
  if (ui.kind === 'node') return `About the ${label} (${ui.doc ?? 'a UI file'}${ui.node ? ` · node ${ui.node}` : ''}) in the paused game: `
  if (ui.kind === 'code') {
    const owner = ui.owner ? sceneStore.getState().doc?.entities.find((e) => e.id === ui.owner)?.name ?? ui.owner : null
    return `About the ${label}, UI made by ${ui.behavior ?? 'game code'}${owner ? ` on “${owner}”` : ''} in the paused game: `
  }
  const setting = ui.param ? ` (${ui.screen ? 'Game rules' : 'Screen style'} · ${ui.param})` : ''
  return `About the ${label}${setting} in the paused game: `
}

/** Ask AI about this: the composer gets the request's beginning with exactly what is selected in the paused game. */
export async function askAboutSelection(): Promise<void> {
  const store = pauseEditStore.getState()
  if (store.ui) return draftAgentRequest(askAboutUi(store.ui))
  if (store.spawned) return draftAgentRequest(await askAboutSpawned(store.spawned))
  const selection = sceneStore.getState().selection
  if (selection.length) draftAgentRequest(askAboutObjects(selection))
}

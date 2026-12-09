/**
 * What the agent learns with every message about the editor beyond the
 * selection: the screen in front, whether the game plays, the user's latest
 * undo steps (what they just did) and console errors. Only what differs from
 * the usual (world, stopped, nothing) is sent, so it costs little.
 *
 * While the user has the game paused to change it (BUILD-PLAN 4g), also what
 * they picked there (`pausedGame`): objects with where they are in the game,
 * an object the game made and what made it, or a piece of the game's UI.
 */
import type { AgentEditorContext, AgentPausedGameContext } from '@shared/agent'
import type { PickHit, SpawnOrigin } from '@shared/play'
import type { Vec3 } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { bridge } from '@/lib/bridge'
import { shellStore } from '@/shell/shell-store'
import { movedDuringPlay, movedOptionsOf, startFromGame } from '@/play/edit/start-pose'
import { pauseEditStore } from '@/play/edit/store'
import { worldMatrix } from '@/world/transforms'
import { playStore } from './play'
import { sceneStore } from './scene'

export function editorStateContext(): Pick<AgentEditorContext, 'screen' | 'play' | 'recent' | 'consoleErrors' | 'pausedGame'> {
  const screen = shellStore.getState().screen
  const play = playStore.getState()
  // The agent's own steps are labelled "Agent: ..."; it knows those.
  const recent = sceneStore.getState().past.map((entry) => entry.label).filter((label) => !label.startsWith('Agent:')).slice(-5)
  const pausedGame = play.status === 'paused' ? pausedGameContext() : null
  return {
    ...(screen !== 'world' ? { screen } : {}),
    ...(play.status !== 'stopped' ? { play: play.status } : {}),
    ...(pausedGame ? { pausedGame } : {}),
    ...(recent.length ? { recent } : {}),
    ...(play.errorCount > 0 ? { consoleErrors: play.errorCount } : {}),
  }
}

/** Selected objects told at most. */
const MAX_SELECTED = 20

const round = (n: number) => {
  const r = Math.round(n * 100) / 100
  return Object.is(r, -0) ? 0 : r
}
const point = (v: readonly number[]): Vec3 => [round(v[0] ?? 0), round(v[1] ?? 0), round(v[2] ?? 0)]

/** What the user picked in the paused game (null: not changing the paused game). */
export function pausedGameContext(): AgentPausedGameContext | null {
  const edit = pauseEditStore.getState()
  const scene = sceneStore.getState()
  const gameScene = edit.gameScene ?? playStore.getState().scene
  if (!edit.editing || !gameScene) return null
  const out: AgentPausedGameContext = { scene: gameScene }
  if (edit.ui) {
    const ui = edit.ui
    const owner = ui.kind === 'code' ? (ui.owner && scene.doc ? findEntity(scene.doc, ui.owner)?.name ?? ui.owner : ui.owner) : undefined
    out.ui = {
      label: ui.label,
      ...(ui.param ? { param: ui.param } : {}),
      ...(ui.doc ? { doc: ui.doc } : {}),
      ...(ui.node ? { node: ui.node } : {}),
      ...(ui.kind === 'code' ? { madeBy: `${ui.behavior ?? 'game code'}${owner ? ` on “${owner}”` : ''}` } : {}),
    }
  } else if (edit.spawned) {
    // A spawned effect says which effect it is (the id lasts only while it plays).
    const name = edit.spawned.effect && !edit.spawned.inScene ? `${edit.spawned.name} effect (${edit.spawned.effect})` : edit.spawned.name
    out.spawned = { id: edit.spawned.id, name, madeBy: makerText(edit.spawned) }
  } else if (scene.doc && scene.path === gameScene && scene.selection.length) {
    const doc = scene.doc
    out.selected = scene.selection.slice(0, MAX_SELECTED).flatMap((id) => {
      const entity = findEntity(doc, id)
      if (!entity) return []
      const pose = edit.poses[id]
      const live = pose ? startFromGame(pose, entity.parent ? worldMatrix(doc, entity.parent) : null) : null
      const moved = live && movedDuringPlay(entity.transform, live, movedOptionsOf(entity, pose))
      return [{ id, name: entity.name, ...(moved ? { at: point(live.position) } : {}), startsAt: point(entity.transform.position) }]
    })
  }
  return out
}

// --- what made a spawned object ------------------------------------------------------------------

/** Code lines of spawned objects' makers ("behaviors/Bow.ts:42"), found while the user looks at one (messages are built at once). */
const codeLines = new Map<string, string>()

const stackKey = (origin: SpawnOrigin, buildId: number) => `${buildId}\n${origin.stack}`

/** "Bow on “Player” · behaviors/Bow.ts:42". */
export function makerText(hit: PickHit): string {
  const origin = hit.madeBy
  const by = origin?.by
  const who = by ? `${by.behavior} on “${by.entityName || by.entityId}”` : origin?.tilemap ? `the tile map ${origin.tilemap}` : "the game's own code"
  const buildId = playStore.getState().build?.id
  const code = (origin?.stack && buildId !== undefined ? codeLines.get(stackKey(origin, buildId)) : undefined) ?? by?.source
  const template = origin?.template ? ` · a copy of ${origin.template}` : ''
  return `${who}${code ? ` · ${code}` : ''}${template}`
}

/** Maps the maker's call stack of a selected spawned object to its code line (the game's build; not after a code change it has not restarted for). */
function findCodeLine(hit: PickHit | null): void {
  const origin = hit?.madeBy
  const buildId = playStore.getState().build?.id
  if (!origin?.stack || buildId === undefined || pauseEditStore.getState().pendingRestart) return
  const key = stackKey(origin, buildId)
  if (codeLines.has(key)) return
  void bridge
    .invoke('game:mapStacks', buildId, [origin.stack])
    .then((mapped) => {
      const location = mapped[0]?.location
      if (location) codeLines.set(key, location.line !== undefined ? `${location.file}:${location.line}` : location.file)
      if (codeLines.size > 200) codeLines.delete(codeLines.keys().next().value!)
    })
    .catch(() => undefined)
}

pauseEditStore.subscribe((state, previous) => {
  if (state.spawned !== previous.spawned) findCodeLine(state.spawned)
})

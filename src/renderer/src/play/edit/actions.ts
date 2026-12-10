/**
 * What can be done with what is selected in the paused game (the edit bar,
 * the object menu, the inspector's cards and the agent): Start here, select
 * the maker of a spawned object, view its code, Ask AI about this with the
 * exact identity of what was clicked (G5, design §7).
 */
import type { PickHit, SpawnOrigin, UiHit } from '@shared/play'
import type { SceneDoc, Transform, Vec3 } from '@shared/scene'
import { Matrix3, Quaternion, Vector3 } from 'three'
import { duplicateEntities, findEntity, topLevelOnly, updateEntity } from '@shared/scene-ops'
import { bridge as ipc } from '@/lib/bridge'
import { openCodeView } from '@/panels/code/code-store'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { sceneStore } from '@/store/scene'
import { findBehavior, playStore } from '@/store/play'
import { worldMatrix } from '@/world/transforms'
import { currentSession } from '../controller'
import { sceneIsLive } from './session'
import { scenePixelsPerUnit } from '@/world/placed-art'
import { movedDuringPlay, movedOptionsOf, roundedStart, startFromGame } from './start-pose'
import { startKey } from './store'
import { noteSaved, pauseEditStore } from './store'
import { loadUiDoc } from '@/ui-docs/store'
import { nodeLabelOf } from '@/ui-docs/ui-edit'
import { effectDisplayName, effectRefOf } from '@shared/effects/refs'
import { isBuiltinEffect } from '@shared/effects/format'
import { copyBuiltin, flushEffectSaves } from '@/effects/effect-files'
import { setParamPatch } from '@/panels/inspector/behavior-model'
import { assetsStore } from '@/panels/assets/assets-store'
import { editorStore } from '@/store/editor'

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
  if (!entity || !live) return null
  const options = movedOptionsOf(entity, pauseEditStore.getState().poses[id])
  if (!movedDuringPlay(entity.transform, live, options)) return null
  // Where the game put it right after its start last changed (it may stand it a little apart, e.g. a
  // character just above the ground): that is "at its start", not moved.
  const settled = pauseEditStore.getState().settled[id]
  if (settled && settled.start === startKey(entity.transform) && !movedDuringPlay(settled.live, live, options)) return null
  return live
}

/** One art pixel (world units) when the paused game is pixel-art 2D (a pixel-perfect camera), else 0. */
export function artPixel(): number {
  if (!pauseEditStore.getState().view?.flat) return 0
  const ppu = scenePixelsPerUnit(sceneStore.getState().doc)
  return ppu ? 1 / ppu : 0
}

/** The step the scene keeps hand-made starts on: whole art pixels in pixel-art 2D, else centimeters. */
export function startStep(): number {
  return artPixel() || 0.01
}

/** "Start here": the object's place in the game becomes its start (one undo step). */
export function startHere(ids: readonly string[]): number {
  const store = sceneStore.getState()
  const doc = store.doc
  if (!doc || !sceneIsLive(store.path)) return 0
  const step = startStep()
  const moves = ids.map((id) => [id, liveStart(doc, id)] as const).filter((m): m is readonly [string, Transform] => !!m[1]).map(([id, t]) => [id, roundedStart(t, step)] as const)
  if (!moves.length) return 0
  const name = moves.length === 1 ? (findEntity(doc, moves[0]![0])?.name ?? 'object') : `${moves.length} objects`
  store.commit(`${name} starts here`, (d) => moves.reduce((next, [id, t]) => updateEntity(next, id, { transform: t }), d))
  noteSaved(`${name} starts here now`, { undo: true })
  return moves.length
}

/**
 * The scene with duplicates of objects made while paused: they stand where the originals are in the
 * game now, a little to the side (to the right of the view), and that is their start. Null: not live.
 */
export function copiesInPausedGame(doc: SceneDoc, tops: readonly string[]): { doc: SceneDoc; newIds: string[] } | null {
  if (!sceneIsLive(sceneStore.getState().path)) return null
  const result = duplicateEntities(doc, tops)
  if (!result.newIds.length) return null
  const edit = pauseEditStore.getState()
  const flat = !!edit.view?.flat
  const step = startStep()
  // To the view's right, on the ground plane in 3D.
  const right = new Vector3(1, 0, 0)
  if (!flat && edit.view) {
    right.applyQuaternion(new Quaternion(...edit.view.camera.quaternion))
    right.y = 0
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
    right.normalize()
  }
  let next = result.doc
  tops.forEach((id, i) => {
    const copyId = result.newIds[i]
    const pose = edit.poses[id]
    const original = findEntity(doc, id)
    if (!copyId || !pose || !original) return
    const b = pose.bounds
    const width = b ? (flat ? b.max[0] - b.min[0] : Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2])) : 1
    const shift = right.clone().multiplyScalar(Math.min(4, Math.max(flat ? 0.25 : 0.5, width * 0.6)))
    const live = startFromGame(pose, original.parent ? worldMatrix(doc, original.parent) : null)
    // The shift is in the world: into the parent's terms.
    if (original.parent) shift.applyMatrix3(new Matrix3().setFromMatrix4(worldMatrix(doc, original.parent).invert()))
    const position: Vec3 = [live.position[0] + shift.x, live.position[1] + shift.y, flat ? live.position[2] : live.position[2] + shift.z]
    next = updateEntity(next, copyId, { transform: roundedStart({ ...live, position }, step) })
  })
  return { doc: next, newIds: result.newIds }
}

/** Duplicate while paused (`copiesInPausedGame`): one undo step, the copies selected. */
export function duplicateInPausedGame(): number {
  const store = sceneStore.getState()
  const result = store.doc ? copiesInPausedGame(store.doc, topLevelOnly(store.doc, store.selection)) : null
  if (!result) return 0
  store.commit(result.newIds.length === 1 ? 'Duplicate object' : 'Duplicate objects', () => result.doc)
  store.select(result.newIds)
  return result.newIds.length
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

/** "Arrow, made by Bow on Player" (no code location); an effect is "played by" what spawned it. */
export function makerLine(hit: PickHit): string {
  const by = hit.madeBy?.by
  const verb = spawnedEffect(hit) ? 'played' : 'made'
  if (!by) return hit.madeBy?.tilemap ? `placed by the tile map ${hit.madeBy.tilemap}` : `${verb} by the game's own code`
  return `${verb} by ${by.behavior} on ${by.entityName || by.entityId}`
}

// --- effects the game spawned ------------------------------------------------------------------------

/** An effect game code spawned (not an object's own effect): the effect it plays, or null. */
export function spawnedEffect(hit: PickHit): string | null {
  return !hit.inScene && hit.effect ? effectRefOf(hit.effect) : null
}

/** The maker's setting that chose a spawned effect, when the maker is in the open scene: its entity id, behavior and setting. */
export function effectSetting(hit: PickHit): { entityId: string; behavior: string; param: string; label: string } | null {
  const by = hit.madeBy?.by
  const param = hit.madeBy?.param
  const doc = sceneStore.getState().doc
  if (!by || !param || !doc || !findEntity(doc, by.entityId)) return null
  const spec = findBehavior(playStore.getState().behaviors, by.behavior)?.params[param]
  if (!spec || (spec.type !== 'effect' && spec.type !== 'string')) return null
  return { entityId: by.entityId, behavior: by.behavior, param, label: spec.label ?? param }
}

/** Shows a project effect file in Assets (opens the panel). */
export function showEffectFile(path: string): void {
  editorStore.getState().showBottomTab('assets')
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  assetsStore.getState().revealFiles(folder, [path])
}

/**
 * "Make my own from this" on a built-in effect the game spawned: the project gets its own copy and the
 * maker's setting that chose it points at the copy (one undo step), so every later one plays the copy.
 * Returns the copy's path.
 */
export async function ownSpawnedEffect(hit: PickHit): Promise<string | null> {
  const ref = spawnedEffect(hit)
  const setting = effectSetting(hit)
  if (!ref || !isBuiltinEffect(ref) || !setting) return null
  const spec = findBehavior(playStore.getState().behaviors, setting.behavior)?.params[setting.param]
  const path = copyBuiltin(ref)
  if (!path || !spec) return null
  await flushEffectSaves(path)
  sceneStore.getState().commit(`Use my own ${effectDisplayName(ref).toLowerCase()} (${setting.behavior} · ${setting.label})`, (doc) => {
    const entity = findEntity(doc, setting.entityId)
    const patch = entity ? setParamPatch(entity, setting.behavior, setting.param, spec, path) : null
    return entity && patch ? updateEntity(doc, setting.entityId, patch) : doc
  })
  return path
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
  const effect = spawnedEffect(hit)
  if (effect) {
    const setting = hit.madeBy?.param ? `, chosen by its “${hit.madeBy.param}” setting` : ''
    return `About the “${effectDisplayName(effect)}” effect (${effect}) the game played while running, spawned${maker}${setting}${where ? ` (${where})` : ''}: `
  }
  const template = hit.madeBy?.template ? `, a copy of ${hit.madeBy.template}` : ''
  return `About an “${hit.name}” made while playing${maker}${template}${where ? ` (${where})` : ''}: `
}

/** "171 × 29 px at 394, 284 in a 960 × 540 view": where a UI piece is now (empty: not known). */
function uiBoxWords(rect: { x: number; y: number; width: number; height: number } | null): string {
  const view = pauseEditStore.getState().view?.size
  if (!rect || rect.width <= 0) return ''
  const r = (n: number) => Math.round(n)
  return `${r(rect.width)} × ${r(rect.height)} px at ${r(rect.x)}, ${r(rect.y)}${view ? ` in a ${r(view.width)} × ${r(view.height)} view` : ''}`
}

/** For a piece of the game's UI: what it is, what it says, where it is, and which setting or file says what it shows. */
export function askAboutUi(ui: UiHit): string {
  const box = uiBoxWords(pauseEditStore.getState().uiRect ?? ui.rect)
  const says = ui.text ? `says “${ui.text.length > 80 ? `${ui.text.slice(0, 79)}…` : ui.text}”` : ''
  const facts = (...parts: string[]) => parts.filter(Boolean).join(' · ')
  if (ui.kind === 'node') {
    const name = (ui.node && ui.doc ? nodeLabelOf(ui.doc, ui.node) : null) ?? ui.node ?? 'part'
    return `About the ${name} in ${ui.doc ?? 'a UI file'} (${facts(ui.node ? `node “${ui.node}”` : '', says, box)}) in the paused game: `
  }
  if (ui.kind === 'code') {
    const owner = ui.owner ? (sceneStore.getState().doc?.entities.find((e) => e.id === ui.owner)?.name ?? ui.owner) : null
    const source = ui.behavior ? findBehavior(playStore.getState().behaviors, ui.behavior)?.source : undefined
    const file = source && !source.startsWith('engine:') ? source : null
    return `About the UI drawn by ${ui.behavior ?? 'game code'}${owner ? ` on “${owner}”` : ''} (${facts(file ?? '', says, box, 'placed and sized by hand with uiPlace')}) in the paused game: `
  }
  const label = ui.label.replace(/^the /i, '')
  const setting = ui.param ? `${ui.screen ? 'Game rules' : 'Screen style'} · ${ui.param}` : ui.part ? `built-in ${ui.part === 'card' ? `${ui.screen ?? ''} card`.trim() : `HUD part “${ui.part}”`}; place and size: Screen style` : ''
  return `About the ${label} (${facts(setting, ui.text && !label.includes(ui.text) ? says : '', box)}) in the paused game: `
}

const PARTS = ['hud', 'status', 'prompt', 'message', 'dialog', 'boss', 'help', 'card']

/**
 * Selects a piece of the paused game's UI by name (the agent's `select_entities ui`): "ui/shop.ui.json#buy"
 * (a UI document's node), "hud" (a built-in part), "card:title" (a built-in card) or "card:title#startText"
 * (words on it). Its box comes from the game. Returns what was selected, in words.
 */
export function selectPausedUi(name: string): string {
  if (!pauseEditStore.getState().editing) throw new Error('UI pieces can be selected only while the game is paused (play_game pause first).')
  const text = name.trim()
  const rect = { x: 0, y: 0, width: 0, height: 0 }
  let hit: UiHit
  const doc = /^(.+\.ui\.json)#([A-Za-z0-9][A-Za-z0-9_-]*)$/i.exec(text)
  const card = /^card(?::(title|pause|win|lose|help|confirm|settings|controls))?(?:#(\w+))?$/.exec(text)
  if (doc) hit = { kind: 'node', doc: doc[1]!.replaceAll('\\', '/'), node: doc[2]!, label: doc[2]!, rect }
  else if (card) {
    if (!card[1]) throw new Error('Name the card\'s screen: "card:title", "card:pause", "card:win" or "card:lose".')
    hit = { kind: 'part', part: 'card', screen: card[1], ...(card[2] ? { param: card[2] } : {}), label: card[2] ? `${card[2]} on the ${card[1]} card` : `The ${card[1]} card`, rect }
  } else if (PARTS.includes(text)) hit = { kind: 'part', part: text, label: text, rect }
  else throw new Error(`"${name}" is not a UI piece: "ui/<file>.ui.json#<node>", ${PARTS.filter((p) => p !== 'card').map((p) => `"${p}"`).join(', ')}, "card:<screen>" or "card:<screen>#<words setting>".`)
  sceneStore.getState().clearSelection()
  pauseEditStore.setState({ ui: hit, uiRect: null, spawned: null, uiOffer: null, uiTyping: false })
  if (hit.doc && hit.node) {
    const { doc: path, node } = hit
    // Its document is read for its name and for the handles.
    void loadUiDoc(path).then(() => {
      const label = nodeLabelOf(path, node)
      const now = pauseEditStore.getState().ui
      if (label && now?.doc === path && now.node === node) pauseEditStore.setState({ ui: { ...now, label } })
    })
  }
  return hit.label
}

/** Ask AI about this: the composer gets the request's beginning with exactly what is selected in the paused game. */
export async function askAboutSelection(): Promise<void> {
  const store = pauseEditStore.getState()
  if (store.ui) return draftAgentRequest(askAboutUi(store.ui))
  if (store.spawned) return draftAgentRequest(await askAboutSpawned(store.spawned))
  const selection = sceneStore.getState().selection
  if (selection.length) draftAgentRequest(askAboutObjects(selection))
}

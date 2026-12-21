/** Tags of the paused game: things it made while running, and pieces of its own UI. */
import { Rocket, Sparkles, SquareMousePointer } from 'lucide-react'
import type { PickHit, UiHit, UiRect } from '@shared/play'
import { effectDisplayName } from '@shared/effects/refs'
import { findEntity } from '@shared/scene-ops'
import { madeAt, selectPausedUi, spawnedEffect, viewCodeAt } from '@/play/edit/actions'
import * as session from '@/play/edit/session'
import { pauseEditStore } from '@/play/edit/store'
import { getFileIndex } from '@/panels/assets/file-index'
import { findBehavior, playStore } from '@/store/play'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { readProjectText } from '@/lib/project-files'
import { nodeLabelOf } from '@/ui-docs/ui-edit'
import { point } from '../facts'
import { openTag, registerTagKind, type TagLook } from '../registry'
import { objectBox, worldView } from '../surfaces'

export type MadeRef = { id: string; /** The run of the game it was in. */ run: string; effect?: string; code?: string }
export type UiTagRef = { label: string; doc?: string; node?: string; part?: string; screen?: string; param?: string; code?: string; rect: UiRect }

/** What the agent is told about something the game made: it is in no scene file, so what made it matters most. */
export async function madeFacts(hit: PickHit): Promise<{ facts: Record<string, unknown>; code: string | null }> {
  const { madeBy } = hit
  const effect = spawnedEffect(hit)
  const code = await madeAt(madeBy)
  return {
    code,
    facts: {
      is: effect ? 'an effect the game played while running' : 'something the game made while running (not in the scene file; its id lasts only for that run)',
      name: effect ? effectDisplayName(effect) : hit.name,
      id: hit.id,
      scene: pauseEditStore.getState().gameScene,
      ...(effect ? { effect } : {}),
      madeBy: madeBy?.by ? { behavior: madeBy.by.behavior, on: madeBy.by.entityName || madeBy.by.entityId, id: madeBy.by.entityId } : madeBy?.tilemap ? `the tile map ${madeBy.tilemap}` : "the game's own code",
      ...(code ? { code } : {}),
      ...(madeBy?.template ? { copyOf: madeBy.template } : {}),
      ...(madeBy?.param ? { chosenBySetting: madeBy.param } : {}),
      ...(madeBy?.clonedFrom ? { clonedFrom: madeBy.clonedFrom } : {}),
      ...(hit.behaviors.length ? { behaviors: hit.behaviors } : {}),
      at: point(hit.pose.world.position),
    },
  }
}

let runs = 0
/** Names the run of the game now: what a run made is gone after it, and its ids are used again. */
export const thisRun = (): string => `${Math.round(performance.timeOrigin)}-${runs}`
playStore.subscribe((s, p) => { if (s.status === 'stopped' && p.status !== 'stopped') runs++ })

const stillRuns = (run: string) => run === thisRun() && playStore.getState().status !== 'stopped'

registerTagKind<MadeRef>({
  kind: 'made',
  word: ({ effect }) => (effect ? 'Effect in the game' : 'Made while playing'),
  icon: Rocket,
  iconFor: ({ effect }) => (effect ? Sparkles : Rocket),
  // Nothing the game makes outlives its run; that is no reason for a warning, the agent looks at what made it.
  async look({ id, run }): Promise<TagLook> {
    if (!stillRuns(run)) return { now: 'unknown', why: 'when the user tagged it; that run of the game has ended' }
    if (worldView()?.kind !== 'game') return { now: 'unknown' }
    const poses = await session.poses([id])
    return poses && !poses[id] ? { now: 'unknown', why: 'when the user tagged it; the game has removed it since' } : { now: 'here', name: '', facts: {} }
  },
  where: ({ id, run }) => (stillRuns(run) && worldView()?.kind === 'game' ? objectBox(id) : null),
  open: ({ code }) => viewCodeAt(code ?? null),
})

const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** A UI piece's name in plain words ("Start", "Health bar"). */
export function uiName(ui: UiHit): string {
  const node = ui.doc && ui.node ? (nodeLabelOf(ui.doc, ui.node) ?? ui.node) : null
  return node ?? (ui.text ? shorten(ui.text, 40) : ui.label.replace(/^the /i, ''))
}

export function uiTag(ui: UiHit): { ref: UiTagRef; facts: Record<string, unknown> } {
  const view = pauseEditStore.getState().view?.size
  const source = ui.behavior ? findBehavior(playStore.getState().behaviors, ui.behavior)?.source : undefined
  const code = source && !source.startsWith('engine:') ? source : undefined
  const doc = sceneStore.getState().doc
  const owner = ui.owner ? ((doc && findEntity(doc, ui.owner)?.name) ?? ui.owner) : null
  const r = Math.round
  return {
    ref: { label: ui.label, rect: ui.rect, ...pick(ui, ['doc', 'node', 'part', 'screen', 'param']), ...(code ? { code } : {}) },
    facts: {
      is: "a piece of the game's UI",
      name: uiName(ui),
      ...(ui.kind === 'node' ? { file: ui.doc, node: ui.node } : ui.kind === 'code' ? { drawnBy: `${ui.behavior ?? 'game code'}${owner ? ` on ${owner} (${ui.owner})` : ''}`, ...(code ? { file: code } : {}), placedByHandWith: 'uiPlace' } : { builtIn: ui.label, ...pick(ui, ['part', 'screen']), ...(ui.param ? { setting: `${ui.screen ? 'GameRules' : 'Screen style'} · ${ui.param}` } : { placeAndSizeIn: 'Screen style' }) }),
      ...(ui.text ? { says: shorten(ui.text, 120) } : {}),
      box: { x: r(ui.rect.x), y: r(ui.rect.y), width: r(ui.rect.width), height: r(ui.rect.height), ...(view ? { ofView: [r(view.width), r(view.height)] } : {}) },
    },
  }
}

const pick = <T extends object, K extends keyof T>(from: T, keys: readonly K[]): Partial<Pick<T, K>> =>
  Object.fromEntries(keys.flatMap((k) => (from[k] === undefined ? [] : [[k, from[k]]]))) as Partial<Pick<T, K>>

const hasNode = (value: unknown, id: string): boolean =>
  !!value && typeof value === 'object' && ((value as { id?: unknown }).id === id || Object.values(value).some((v) => hasNode(v, id)))

registerTagKind<UiTagRef>({
  kind: 'ui',
  word: 'Game screen',
  icon: SquareMousePointer,
  async look({ doc, node }): Promise<TagLook> {
    if (!doc || !node) return { now: 'here', name: '', facts: {} } // Built-in or drawn by code: as it was.
    const text = await readProjectText(doc)
    if (text === null) return getFileIndex(projectStore.getState().files).byPath.has(doc) ? { now: 'unknown' } : { now: 'gone', why: `Its file (${doc}) was renamed or deleted.` }
    try {
      return hasNode(JSON.parse(text), node) ? { now: 'here', name: '', facts: {} } : { now: 'gone', why: `It was deleted from ${doc}.` }
    } catch {
      return { now: 'unknown' }
    }
  },
  async where({ doc, node, rect }) {
    const view = worldView()
    if (view?.kind !== 'game') return null
    // A UI file's part where it is drawn now; others where they were when tagged.
    const box = doc && node ? (await session.uiBoxes(doc, [node]))?.[node] : rect
    return box && box.width > 0 ? { x: view.area.x + box.x, y: view.area.y + box.y, width: box.width, height: box.height } : null
  },
  open({ doc, node, part, screen, param, code }) {
    if (pauseEditStore.getState().editing && (part || (doc && node))) {
      selectPausedUi(doc && node ? `${doc}#${node}` : part === 'card' && screen ? `card:${screen}${param ? `#${param}` : ''}` : part!)
    } else if (doc) openTag({ id: '', label: '', kind: 'asset', ref: { path: doc }, facts: {} })
    else viewCodeAt(code ?? null)
  },
})

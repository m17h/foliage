/**
 * What is under the pointer while pointing at things for the AI: something of the paused game, of
 * the editor's view of the world, or a row or tile of a panel that stands for a thing
 * (`data-ai-tag`). Where there is only sky or ground, the spot itself.
 */
import type { PickHit } from '@shared/play'
import type { Vec3 } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { clickTarget } from '@/play/edit/click'
import { lockedIds, pick, sceneIsLive } from '@/play/edit/session'
import { pauseEditStore } from '@/play/edit/store'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { objectTag, type NewTag } from '../draft'
import { point } from '../facts'
import { madeFacts, thisRun, uiName, uiTag } from '../kinds/game'
import { tagWord } from '../registry'
import { boundsInGame, gamePlaceAt, readElementTag, spotBox, worldView } from '../surfaces'
import type { Box } from '../boxes'
import { loadUiDoc } from '@/ui-docs/store'

export interface PointTarget {
  name: string
  /** "Object", "Spot on Ground": what it is, for the pill. */
  word: string
  box: Box
  /** The view it is in (its picture stays inside it); null: part of a panel, no picture. */
  area: Box | null
  spot?: boolean
  make(): NewTag | null | Promise<NewTag | null>
}

/** Things of the editor over the view that keep working while pointing. */
const CONTROLS = 'button, input, textarea, select, a, [role=toolbar], [role=menu], [role=dialog], [data-editor-overlay]'

/** Whether a click here would point at something (else it does what it always does). */
export function pointable(x: number, y: number): 'view' | 'element' | null {
  const el = document.elementFromPoint(x, y)
  if (!el) return null
  if (el.closest('[data-ai-tag]')) return 'element'
  const view = worldView()
  if (!view || el.closest(CONTROLS)) return null
  return el.closest(view.kind === 'game' ? '[data-pause-edit]' : '[data-world-view]') ? 'view' : null
}

/** `behind`: Alt, for what a plain click goes through (the sky, the ground itself). */
export async function targetAt(x: number, y: number, behind = false): Promise<PointTarget | null> {
  const where = pointable(x, y)
  if (where === 'element') {
    const el = document.elementFromPoint(x, y)!.closest<HTMLElement>('[data-ai-tag]')!
    const tag = readElementTag(el)
    if (!tag) return null
    const r = el.getBoundingClientRect()
    return {
      name: tag.name, word: tagWord(tag), box: { x: r.x, y: r.y, width: r.width, height: r.height }, area: null,
      make: () => (tag.kind === 'object' && typeof tag.ref.id === 'string' ? objectTag(tag.ref.id) : { kind: tag.kind, ref: tag.ref, name: tag.name, facts: { name: tag.name } }),
    }
  }
  const view = where === 'view' ? worldView() : null
  if (!view) return null
  return view.kind === 'game' ? inGame(x - view.area.x, y - view.area.y, view.area, behind) : inEditor(x - view.area.x, y - view.area.y, view.area, behind)
}

const spotAt = (x: number, y: number, area: Box): Box => ({ x: area.x + x - 14, y: area.y + y - 14, width: 28, height: 28 })
const fraction = (n: number) => Math.round(n * 1000) / 1000

function spot(x: number, y: number, area: Box, at: Vec3 | null, on: { id: string; name: string } | null, scene: string | null, paused: boolean): PointTarget {
  const onScreen: [number, number] = [fraction(x / area.width), fraction(y / area.height)]
  const place = at ? point(at) : null
  return {
    name: 'Spot', word: on ? `On ${on.name}` : 'Here', box: spotAt(x, y, area), area, spot: true,
    make: () => ({
      kind: 'place', name: 'this spot', ref: { at: place, scene, onScreen },
      facts: {
        is: place ? 'a spot in the world' : 'a spot on the screen', scene, ...(place ? { at: place } : {}), ...(on ? { on } : {}),
        onScreen: `${Math.round(onScreen[0] * 100)}% from the left, ${Math.round(onScreen[1] * 100)}% from the top of the view`,
        ...(paused ? { seenIn: 'the paused game' } : {}),
      },
    }),
  }
}

async function inGame(x: number, y: number, area: Box, behind: boolean): Promise<PointTarget | null> {
  const answer = await pick(x, y)
  if (!answer) return null
  const scene = sceneStore.getState()
  const gameScene = pauseEditStore.getState().gameScene
  const doc = sceneIsLive(scene.path) ? scene.doc : null
  const locked = new Set(lockedIds(doc))
  // Alt points at what a click passes through: the frontmost thing, backdrop or not.
  const first = answer.hits[0]
  const target = behind && first ? ({ kind: doc && first.inScene && findEntity(doc, first.id) ? 'scene' : 'game', id: first.id, hit: first } as const)
    : clickTarget(answer, { doc, selection: [], spawned: null, behind: false, locked: (id) => locked.has(id) })
  if (target.kind === 'ui') {
    const { ui } = target
    if (ui.doc) void loadUiDoc(ui.doc).catch(() => null)
    const { ref, facts } = uiTag(ui)
    return {
      name: uiName(ui), word: 'Game screen', area,
      box: { x: area.x + ui.rect.x, y: area.y + ui.rect.y, width: ui.rect.width, height: ui.rect.height },
      make: async () => {
        // Its document says what the part is called.
        if (ui.doc) await loadUiDoc(ui.doc).catch(() => null)
        return { kind: 'ui', ref, facts: { ...facts, name: uiName(ui), ...(ui.outer ? { partOf: ui.outer.node ?? ui.outer.label } : {}) }, name: uiName(ui) }
      },
    }
  }
  if (target.kind === 'none') {
    const { backdrop } = target
    // 2D: the place in the plane of the game, not on the sky far behind it.
    const at = pauseEditStore.getState().view?.flat ? gamePlaceAt(x, y) : (backdrop?.point ?? gamePlaceAt(x, y))
    return spot(x, y, area, at, backdrop ? { id: backdrop.id, name: backdrop.name } : null, gameScene, true)
  }
  const { hit } = target
  const pose = hit.pose
  const box = boundsInGame(pose.bounds ?? { min: pose.world.position, max: pose.world.position }, area) ?? spotAt(x, y, area)
  const seen = { whenTagged: { game: 'paused', at: point(pose.world.position), pointedAt: point(hit.point) } }
  if (target.kind === 'scene') {
    const id = target.id
    const name = (doc && findEntity(doc, id)?.name) || hit.name
    return { name, word: 'Object', box, area, make: () => objectTag(id, { facts: id === hit.id ? seen : { whenTagged: { ...seen.whenTagged, pointedAtPart: `${hit.name} (${hit.id})` } } }) }
  }
  if (hit.inScene && gameScene) {
    return { name: hit.name, word: `In ${gameScene.split('/').pop()}`, box, area, make: () => ({ kind: 'object', ref: { id: hit.id, scene: gameScene }, name: hit.name, facts: { name: hit.name, id: hit.id, scene: gameScene, ...seen } }) }
  }
  return { name: hit.name, word: hit.effect ? 'Effect' : 'Made while playing', box, area, make: () => madeTag(hit) }
}

export async function madeTag(hit: PickHit): Promise<NewTag> {
  const { facts, code } = await madeFacts(hit)
  return { kind: 'made', ref: { id: hit.id, run: thisRun(), ...(hit.effect ? { effect: hit.effect } : {}), ...(code ? { code } : {}) }, name: String(facts.name), facts }
}

/** Covers this much of the view: a click on it means the spot, not the thing. */
const GROUND = 0.7

function inEditor(x: number, y: number, area: Box, behind: boolean): PointTarget | null {
  const handle = getViewportHandle()
  const { doc, path } = sceneStore.getState()
  const hit = handle?.pointAt?.(x, y)
  if (!handle || !hit || !doc) return null
  const entity = hit.id ? findEntity(doc, hit.id) : undefined
  const on = handle.screenBox?.(hit.id ?? '') ?? null
  if (!entity || (!behind && isGround(entity.components, on, area))) return spot(x, y, area, hit.at, entity ? { id: entity.id, name: entity.name } : null, path, false)
  const box = on ? { ...on, x: on.x + area.x, y: on.y + area.y } : (spotBox(hit.at ?? [0, 0, 0]) ?? spotAt(x, y, area))
  return { name: entity.name, word: 'Object', box, area, make: () => objectTag(entity.id, hit.at ? { facts: { pointedAt: point(hit.at) } } : {}) }
}

function isGround(components: object, box: Box | null, area: Box): boolean {
  const parts = components as { backdrop?: unknown; terrain?: unknown; tilemap?: unknown }
  if (parts.backdrop === false) return false
  return parts.backdrop === true || !!parts.terrain || !!parts.tilemap || (!!box && box.width * box.height > GROUND * area.width * area.height)
}

/**
 * Where things are on the screen: the editor's view of the world, and the paused game over it. Both
 * answer in CSS pixels of the page, so highlights, pictures and pointing work the same in either.
 */
import { Quaternion, Vector3 } from 'three'
import type { Vec3 } from '@shared/scene'
import { getPauseEditHandle } from '@/play/edit/handle'
import * as session from '@/play/edit/session'
import { pauseEditStore } from '@/play/edit/store'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { getViewportHandle } from '@/viewport/handle'
import { boxOnView, within, type Box } from './boxes'

const rectOf = (selector: string): Box | null => {
  const r = document.querySelector(selector)?.getBoundingClientRect()
  return r && r.width > 1 && r.height > 1 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
}

/** The view of the world when it is in front: the paused game, or the editor's own view. */
export function worldView(): { kind: 'game' | 'editor'; area: Box } | null {
  if (shellStore.getState().screen !== 'world') return null
  const { status } = playStore.getState()
  if (status === 'paused' && pauseEditStore.getState().editing) {
    const area = rectOf('[data-pause-edit=canvas]')
    return area && { kind: 'game', area }
  }
  // A game that runs covers the editor's view, and can't be asked where things are.
  if (status !== 'stopped') return null
  const area = rectOf('[data-world-view]')
  return area && { kind: 'editor', area }
}

const onPage = (box: Box | null, area: Box): Box | null => box && within({ ...box, x: box.x + area.x, y: box.y + area.y }, area)

const project = (p: readonly [number, number, number]) => {
  const at = getPauseEditHandle()?.screenOf([...p])
  return at && !at.behind ? at : null
}

/** World bounds on the paused game. */
export const boundsInGame = (bounds: { min: Vec3; max: Vec3 }, area: Box): Box | null => onPage(boxOnView(bounds, project, area.width, area.height), area)

/** Where an object is on the page now (in the paused game: where the game has it), or null. */
export async function objectBox(id: string): Promise<Box | null> {
  const view = worldView()
  if (!view) return null
  if (view.kind === 'editor') return onPage(getViewportHandle()?.screenBox?.(id) ?? null, view.area)
  const pose = (await session.poses([id]))?.[id]
  if (!pose) return null
  return boundsInGame(pose.bounds ?? { min: pose.world.position, max: pose.world.position }, view.area)
}

const SPOT = 28

/** A place in the world on the page: a small box around it. */
export function spotBox(at: Vec3): Box | null {
  const view = worldView()
  if (!view) return null
  const p = view.kind === 'game' ? project(at) : (getViewportHandle()?.screenPoint?.(at) ?? null)
  if (!p || p.x < 0 || p.y < 0 || p.x > view.area.width || p.y > view.area.height) return null
  return { x: view.area.x + p.x - SPOT / 2, y: view.area.y + p.y - SPOT / 2, width: SPOT, height: SPOT }
}

/** The page box of an element that stands for a tagged thing (`data-ai-tag`), or null when none shows. */
export function elementBox(match: (kind: string, ref: Record<string, unknown>) => boolean): Box | null {
  for (const el of document.querySelectorAll<HTMLElement>('[data-ai-tag]')) {
    const tag = readElementTag(el)
    if (!tag || !match(tag.kind, tag.ref)) continue
    const r = el.getBoundingClientRect()
    if (r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight) return { x: r.x, y: r.y, width: r.width, height: r.height }
  }
  return null
}

export interface ElementTag {
  kind: string
  ref: Record<string, unknown>
  name: string
}

/** Marks an element of the editor as standing for a thing that can be pointed at: `<li {...aiTag('song', { path }, title)}>`. */
export const aiTag = (kind: string, ref: Record<string, unknown>, name: string): { 'data-ai-tag': string } => ({ 'data-ai-tag': JSON.stringify({ kind, ref, name } satisfies ElementTag) })

export function readElementTag(el: HTMLElement): ElementTag | null {
  try {
    const value = JSON.parse(el.dataset.aiTag ?? '') as ElementTag
    return typeof value.kind === 'string' && typeof value.name === 'string' && value.ref && typeof value.ref === 'object' ? value : null
  } catch {
    return null
  }
}

/** The place in the world under a point of the paused game where nothing was hit: the 2D plane, or the ground (y = 0). */
export function gamePlaceAt(x: number, y: number): Vec3 | null {
  const { view } = pauseEditStore.getState()
  if (!view) return null
  const { camera, size } = view
  const ndc = { x: (x / size.width) * 2 - 1, y: 1 - (y / size.height) * 2 }
  const aspect = size.width / Math.max(1, size.height)
  const turn = new Quaternion(...camera.quaternion)
  const from = new Vector3(...camera.position)
  if (camera.projection === 'orthographic') {
    const half = camera.orthoHeight / 2 / (camera.zoom || 1)
    const p = new Vector3(ndc.x * half * aspect, ndc.y * half, 0).applyQuaternion(turn).add(from)
    if (view.flat) return [p.x, p.y, 0]
    return onGround(p, new Vector3(0, 0, -1).applyQuaternion(turn))
  }
  const t = Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom || 1)
  return onGround(from, new Vector3(ndc.x * t * aspect, ndc.y * t, -1).normalize().applyQuaternion(turn))
}

function onGround(from: Vector3, dir: Vector3): Vec3 | null {
  if (dir.y > -1e-3) return null
  const t = -from.y / dir.y
  return t > 0 && t < 2000 ? [from.x + dir.x * t, 0, from.z + dir.z * t] : null
}

/**
 * Moving and sizing a piece of the game's UI by hand, wherever it was picked
 * (the paused game, Preview screens). What a piece is decides where the
 * change is written:
 *
 * - a built-in HUD part or card (`part`): ScreenStyle's place and size
 *   settings (a scene gesture; the game follows through `set-params`);
 * - a button or title on a built-in card (`inner`): it can't move on its
 *   own, so the caller offers "Make this screen my own";
 * - a node of a UI document (`node`): its `place` (top-level) or text size /
 *   width (inside a container), through the UI-document store (marked as set
 *   by hand);
 * - UI made by game code (`code`): the owner's `uiPlace` component.
 *
 * Each drag is one undo step. Boxes and pointers are in view pixels.
 */
import type { UiRect, UiRef } from '@shared/play'
import type { Entity, SceneDoc } from '@shared/scene'
import { findEntity, updateEntity } from '@shared/scene-ops'
import { uiPlaceKey, uiPlaceOf, type UiPlace as CodePlace } from '@shared/gameplay/ui-place'
import { findNode, walkNodes, type UiDoc, type UiNode } from '@shared/ui-doc/format'
import { OWN_FILES, ownScreenOf, type OwnScreen } from '@shared/ui-doc/own'
import { UI_PART_LABELS, UI_PARTS, anchorAt, anchorOf, styleFromParams, type UiPart } from '@runtime/gameplay/ui-style'
import { previewLook, type PreviewInputs } from '@runtime/gameplay/ui-preview'
import { makeGesture } from '@/panels/inspector/edit'
import { dropPlace, homeOf, placeContext, previewInputs, storedStyle, writeStyle } from '@/screens-preview/model'
import { findBehavior, playStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { beginUiGesture, cancelUiGesture, endUiGesture, getUiDoc, updateUiGesture } from './store'
import { docPlaceContext, docPlaceForRect, fixedSides, padPixels, scaleRatio, scaledRect, snapMove, steppedSize, widenedRect, widthAt, type Guide, type Side } from './box-math'

export type UiEditTarget =
  | { kind: 'part'; part: UiPart }
  /** A button or words on a built-in card: part of the card. */
  | { kind: 'inner'; screen: string | null; own: OwnScreen | null; what: 'button' | 'words' }
  | { kind: 'node'; path: string; node: string; top: boolean; doc: UiDoc }
  | { kind: 'code'; owner: string; key: string }
  | { kind: 'none' }

export type UiEditMode = 'move' | 'size' | 'width'

/** What a picked UI piece is, for changing it by hand. */
export function editTarget(ui: UiRef & { kind?: 'part' | 'node' | 'code' }): UiEditTarget {
  if (ui.doc !== undefined && ui.node !== undefined) {
    const doc = getUiDoc(ui.doc)
    if (!doc || !findNode(doc, ui.node)) return { kind: 'none' }
    return { kind: 'node', path: ui.doc, node: ui.node, top: doc.nodes.some((n) => n.id === ui.node), doc }
  }
  if (ui.owner !== undefined && ui.behavior !== undefined && ui.index !== undefined) return ui.owner ? { kind: 'code', owner: ui.owner, key: uiPlaceKey(ui.behavior, ui.index) } : { kind: 'none' }
  if (ui.part === 'card' && (ui.choice !== undefined || ui.param !== undefined)) return { kind: 'inner', screen: ui.screen ?? null, own: ownScreenOf(ui), what: ui.choice !== undefined ? 'button' : 'words' }
  if (ui.part && (UI_PARTS as readonly string[]).includes(ui.part)) return { kind: 'part', part: ui.part as UiPart }
  return { kind: 'none' }
}

/** The scene's screen inputs (GameRules, Hud and ScreenStyle as their behaviors read them). */
export function sceneInputs(doc: SceneDoc | null = sceneStore.getState().doc): PreviewInputs {
  const infos = playStore.getState().behaviors
  return previewInputs(doc, { rules: findBehavior(infos, 'GameRules') ?? null, hud: findBehavior(infos, 'Hud') ?? null }, useProjectStore.getState().project?.name ?? '')
}

/** The look a document draws in ("game": the project's, from the scene). */
export function docLook(doc: UiDoc, inputs: PreviewInputs = sceneInputs()): string {
  return doc.look === 'game' ? previewLook(inputs, doc.layer === 'hud' ? 'hud' : 'screens') : doc.look
}

/**
 * Where code-made UI grows from: the anchor set by hand, else the corner or edge of the view nearest
 * its middle (`rect`, `view`: where it is now).
 */
export function codeAnchor(target: Extract<UiEditTarget, { kind: 'code' }>, rect: UiRect | null, view: { width: number; height: number } | null): CodePlace['at'] {
  const before = codePlace(target) ?? { at: 'auto' as const, x: 0, y: 0, size: 1 }
  if (before.at !== 'auto' || before.size !== 1 || !rect || !view) return before.at === 'auto' ? 'center' : before.at
  return anchorAt(rect.x + rect.width / 2, rect.y + rect.height / 2, view.width, view.height)
}

/** The sides that stay put while it is sized (its anchor); the size handle sits across from them. `rect`, `view`: where it is (code-made UI). */
export function sizeSides(target: UiEditTarget, inputs: PreviewInputs = sceneInputs(), rect: UiRect | null = null, view: { width: number; height: number } | null = null): { h: Side; v: Side } {
  switch (target.kind) {
    case 'part': {
      const place = styleFromParams(inputs.style ?? {}).places[target.part]
      return fixedSides(target.part === 'card' ? place.at : anchorOf(homeOf(target.part, inputs), place))
    }
    case 'node': {
      if (!target.top) return { h: 'start', v: 'start' }
      return fixedSides(findNode(target.doc, target.node)?.place?.at ?? 'center')
    }
    case 'code':
      return fixedSides(codeAnchor(target, rect, view))
    default:
      return { h: 'start', v: 'start' }
  }
}

/** Node types whose width can be set by hand (a width handle on their side). */
export const WIDTH_TYPES: ReadonlySet<string> = new Set(['panel', 'column', 'row', 'grid', 'text', 'button', 'bar', 'toggle', 'slider', 'choice', 'image', 'list', 'bossBar', 'counters'])

export function canWiden(target: UiEditTarget): boolean {
  if (target.kind !== 'node') return false
  const node = findNode(target.doc, target.node)
  return !!node && WIDTH_TYPES.has(node.type)
}

/** A top-level node of a document moves freely; a node inside a container follows it. */
export function canMove(target: UiEditTarget): boolean {
  return target.kind === 'part' || target.kind === 'code' || (target.kind === 'node' && target.top)
}

export function canSize(target: UiEditTarget): boolean {
  return target.kind === 'part' || target.kind === 'code' || target.kind === 'node'
}

/** The name of a node for people: its own name, else its words, else its id. */
export function nodeLabel(node: UiNode): string {
  if (node.name) return node.name
  const kind = node.type === 'text' ? 'Text' : node.type === 'button' ? 'button' : node.type
  if (node.text && node.text.length <= 40 && !node.text.includes('{')) return node.type === 'text' ? `“${node.text}”` : `“${node.text}” ${kind}`
  return node.id.charAt(0).toUpperCase() + node.id.slice(1).replace(/[-_]+/g, ' ')
}

/** "Ring count", "“Start” button" for a node of a document (null: not in it). */
export function nodeLabelOf(path: string, id: string): string | null {
  const doc = getUiDoc(path)
  const node = doc ? findNode(doc, id) : null
  return node ? nodeLabel(node) : null
}

/** The type of the document node a picked piece is (null: not a node, or its document is not read yet). */
export function uiNodeType(ui: { doc?: string; node?: string }): string | null {
  if (ui.doc === undefined || ui.node === undefined) return null
  const doc = getUiDoc(ui.doc)
  return (doc && findNode(doc, ui.node)?.type) ?? null
}

/** The top-level node a node is in (itself when it is one). */
export function topNodeOf(doc: UiDoc, id: string): string | null {
  for (const top of doc.nodes) {
    let found = false
    walkNodes([top], (n) => {
      if (n.id === id) found = true
    })
    if (found) return top.id
  }
  return null
}

function codePlace(target: Extract<UiEditTarget, { kind: 'code' }>): CodePlace | null {
  const doc = sceneStore.getState().doc
  const owner = doc ? findEntity(doc, target.owner) : undefined
  return uiPlaceOf(owner?.components as Record<string, unknown> | undefined)?.[target.key] ?? null
}

/** Writes one code-made element's place on its owner (null: as the code made it). */
export function writeCodePlace(doc: SceneDoc, owner: string, key: string, place: CodePlace | null): SceneDoc {
  const entity = findEntity(doc, owner)
  if (!entity) return doc
  const all = { ...(uiPlaceOf(entity.components as Record<string, unknown>) ?? {}) }
  if (place && (place.x !== 0 || place.y !== 0 || place.size !== 1)) all[key] = place
  else delete all[key]
  const components = { ...(entity.components as Record<string, unknown>) }
  if (Object.keys(all).length) components.uiPlace = all
  else delete components.uiPlace
  return updateEntity(doc, owner, { components: components as Entity['components'] })
}

export interface UiEditDrag {
  /** The undo step's name ("Place HUD", "Size “Start” button"). */
  readonly label: string
  /** The pointer is here (view px); `free`: no snapping (Ctrl). Returns the box drawn now and the guides. `exact`: the box is where the game will draw it. */
  update(pointer: { x: number; y: number }, free: boolean): { rect: UiRect; guides: Guide[]; exact: boolean }
  /** Kept: one undo step (none when nothing changed). */
  end(): void
  /** Esc: back to where it was. */
  cancel(): void
}

const r2 = (n: number) => Math.round(n * 2) / 2

/**
 * Starts moving or sizing a piece from its box `rect` and the pointer where the drag began. Null when
 * this piece can't do that (the caller explains, or offers to make the screen one's own).
 */
export function startUiEdit(target: UiEditTarget, mode: UiEditMode, rect: UiRect, view: { width: number; height: number }, start: { x: number; y: number }): UiEditDrag | null {
  if (mode === 'move' && !canMove(target)) return null
  if (mode === 'size' && !canSize(target)) return null
  if (mode === 'width' && !canWiden(target)) return null
  const inputs = sceneInputs()
  const sides = sizeSides(target, inputs)
  const moved = (pointer: { x: number; y: number }, free: boolean, pad: { x: number; y: number }) =>
    snapMove({ ...rect, x: rect.x + pointer.x - start.x, y: rect.y + pointer.y - start.y }, view, pad, free)
  // The size handle may have been grabbed a little off its corner: measure from where the corner was.
  const corner = { x: start.x, y: start.y }

  if (target.kind === 'part') {
    const part = target.part
    const label = `${mode === 'move' ? 'Place' : 'Size'} ${UI_PART_LABELS[part]}`
    const ctx = placeContext(view.width, view.height, inputs, part)
    const startSize = Number(storedStyle(sceneStore.getState().doc)[`${part}Size`] ?? 100)
    const gesture = makeGesture<Record<string, string | number>>({ label: () => label, apply: (d, values) => writeStyle(d, values) })
    let begun = false
    let last: Record<string, string | number> | null = null
    return {
      label,
      update(pointer, free) {
        let shown: UiRect
        let guides: Guide[] = []
        if (mode === 'move') {
          const snapped = moved(pointer, free, padPixels(ctx))
          guides = snapped.guides
          shown = snapped.rect
          last = dropPlace(part, { left: shown.x, top: shown.y, width: shown.width, height: shown.height }, ctx, inputs)
          shown = { ...shown, x: Math.max(0, Math.min(view.width - shown.width, shown.x)), y: Math.max(0, Math.min(view.height - shown.height, shown.y)) }
        } else {
          const ratio = scaleRatio(rect, sides, { x: rect.x + rect.width * (sides.h === 'end' ? 0 : 1) + pointer.x - corner.x, y: rect.y + rect.height * (sides.v === 'end' ? 0 : 1) + pointer.y - corner.y })
          const size = steppedSize(startSize, ratio, 5, 40, 300)
          last = { [`${part}Size`]: size }
          shown = scaledRect(rect, sides, size / startSize)
        }
        if (!begun) {
          begun = true
          gesture.begin()
        }
        gesture.live(last)
        return { rect: shown, guides, exact: mode === 'move' }
      },
      end() {
        if (begun && last) gesture.end(last)
      },
      cancel() {
        if (begun) sceneStore.getState().cancelGesture()
      },
    }
  }

  if (target.kind === 'code') {
    const before = codePlace(target) ?? { at: 'auto' as const, x: 0, y: 0, size: 1 }
    const what = target.key.replace(/#\d+$/, '')
    const label = `${mode === 'move' ? 'Place' : 'Size'} ${what}’s UI`
    const gesture = makeGesture<CodePlace>({ label: () => label, apply: (d, place) => writeCodePlace(d, target.owner, target.key, place) })
    // Sized from the corner or edge of the view it is nearest to, unless one was chosen (the handle shows the same).
    const at: CodePlace['at'] = before.at !== 'auto' || before.size !== 1 ? before.at : codeAnchor(target, rect, view)
    const codeSides = fixedSides(at)
    let begun = false
    let last: CodePlace | null = null
    return {
      label,
      update(pointer, free) {
        let shown: UiRect
        let guides: Guide[] = []
        if (mode === 'move') {
          const snapped = moved(pointer, free, padPixels(docPlaceContext(view.width, view.height, false)))
          guides = snapped.guides
          shown = snapped.rect
          const dx = shown.x - rect.x
          const dy = shown.y - rect.y
          last = { ...before, x: Math.max(-100, Math.min(100, Math.round((before.x + (dx / view.width) * 100) * 10) / 10)), y: Math.max(-100, Math.min(100, Math.round((before.y - (dy / view.height) * 100) * 10) / 10)) }
        } else {
          const ratio = scaleRatio(rect, codeSides, { x: rect.x + rect.width * (codeSides.h === 'end' ? 0 : 1) + pointer.x - corner.x, y: rect.y + rect.height * (codeSides.v === 'end' ? 0 : 1) + pointer.y - corner.y })
          const size = steppedSize(before.size, ratio, 0.05, 0.1, 10)
          last = { ...before, at, size }
          shown = scaledRect(rect, codeSides, size / before.size)
        }
        if (!begun) {
          begun = true
          gesture.begin()
        }
        gesture.live(last)
        return { rect: shown, guides, exact: true }
      },
      end() {
        if (begun && last) gesture.end(last)
      },
      cancel() {
        if (begun) sceneStore.getState().cancelGesture()
      },
    }
  }

  if (target.kind === 'node') {
    const node = findNode(target.doc, target.node)
    if (!node) return null
    const name = nodeLabel(node)
    const label = `${mode === 'move' ? 'Place' : mode === 'width' ? 'Widen' : 'Size'} ${name}`
    const pixel = docLook(target.doc, inputs) === 'pixel'
    const ctx = docPlaceContext(view.width, view.height, pixel)
    const place = { at: 'center' as const, x: 0, y: 0, size: 1, ...node.place }
    const startText = node.style?.textSize ?? 1
    let begun = false
    const begin = () => {
      if (!begun) begun = beginUiGesture(target.path, label)
      return begun
    }
    return {
      label,
      update(pointer, free) {
        let shown: UiRect
        let guides: Guide[] = []
        let exact = true
        if (mode === 'move') {
          const snapped = moved(pointer, free, padPixels(ctx))
          guides = snapped.guides
          shown = snapped.rect
          const next = docPlaceForRect(shown, ctx, place.size)
          shown = { ...shown, x: Math.max(0, Math.min(view.width - shown.width, shown.x)), y: Math.max(0, Math.min(view.height - shown.height, shown.y)) }
          if (begin()) updateUiGesture([{ node: target.node, place: next }])
        } else if (mode === 'size') {
          const ratio = scaleRatio(rect, sides, { x: rect.x + rect.width * (sides.h === 'end' ? 0 : 1) + pointer.x - corner.x, y: rect.y + rect.height * (sides.v === 'end' ? 0 : 1) + pointer.y - corner.y })
          if (target.top) {
            const size = steppedSize(place.size, ratio, 0.05, 0.2, 5)
            shown = scaledRect(rect, sides, size / place.size)
            if (begin()) updateUiGesture([{ node: target.node, place: { ...place, size } }])
          } else {
            const textSize = steppedSize(startText, ratio, 0.05, 0.3, 5)
            shown = scaledRect(rect, sides, textSize / startText)
            exact = false
            if (begin()) updateUiGesture([{ node: target.node, style: { textSize } }])
          }
        } else {
          const width = widthAt(rect, sides.h, rect.x + (sides.h === 'end' ? 0 : rect.width) + pointer.x - corner.x)
          const percent = Math.max(2, Math.min(100, r2((width / view.width) * 100)))
          shown = widenedRect(rect, sides.h, (percent / 100) * view.width)
          exact = target.top
          if (begin()) updateUiGesture([{ node: target.node, width: `${percent}%` }])
        }
        return { rect: shown, guides, exact }
      },
      end() {
        if (begun) endUiGesture(label)
      },
      cancel() {
        if (begun) cancelUiGesture()
      },
    }
  }
  return null
}

/** Why a piece doesn't move or size on its own, and the screen that could be made one's own for it. */
export function offerFor(target: UiEditTarget): { text: string; own: OwnScreen | null } | null {
  if (target.kind === 'inner') {
    const thing = target.what === 'button' ? 'This button' : 'These words'
    if (target.own) return { text: `${thing} ${target.what === 'button' ? 'is' : 'are'} part of the built-in ${OWN_FILES[target.own].label}.`, own: target.own }
    return { text: `${thing} ${target.what === 'button' ? 'is' : 'are'} part of a built-in card that always follows Screen style. Click the card to move or size all of it.`, own: null }
  }
  if (target.kind === 'node' && !target.top) {
    return { text: 'Parts inside a panel follow its layout: drag it among the others to change the order, or move the whole panel.', own: null }
  }
  return null
}

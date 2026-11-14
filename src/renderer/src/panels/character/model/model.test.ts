import { describe, expect, it } from 'vitest'
import { RigComposer } from '@shared/rig/compose'
import { restPose, evaluate } from '@shared/rig/evaluate'
import { readRig, type RigDoc } from '@shared/rig/format'
import { sameImage } from '@shared/rig/image'
import { updatePart } from '@shared/rig/ops'
import { art } from '@shared/rig/testing'
import { buildCharacterContext } from '../agent-context'
import { defaultUi } from '../character-store'
import { changeSummary, diffDocs } from './changes'
import { editTarget, FrameSource, animationList } from './frames'
import { characterStem, partNameFromFile, relativeTo } from './paths'
import { cyclePick, inQuad, ownerAt, partQuad, partsUnder, pickInPartsView, type PickPart } from './picking'
import { dragTurn, movedOffset, movedPivot, movedRest, reachChain, reachValue, smartDragKind, snapDelta, toParentFrame, turnedValue } from './pose-math'
import { animateRequest, fixChecksRequest, focusLine, heavierRequest, reuseRequest, selectionRequest, variantRequest } from './requests'

const BAR = art(['cc', 'cc', 'cc', 'cc', 'ss'], { c: '#3b8f86', s: '#f4c9a0' })
const BIG = art(['cccc', 'cccc', 'cccc', 'cccc'], { c: '#c8d0e0' })

function rig(raw: Record<string, unknown>): RigDoc {
  const parsed = readRig(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

/** A side-view person: a one-bone arm on the body and a two-bone leg with a foot. */
const HERO = rig({
  name: 'Hero',
  size: [24, 24],
  origin: [12, 24],
  parts: [
    { name: 'torso', image: 'big', pivot: [2, 2], at: [0, -12], order: 30 },
    { name: 'head', parent: 'torso', image: 'bar', pivot: [1, 5], at: [0, -2], order: 40 },
    { name: 'armFront', parent: 'torso', image: 'bar', pivot: [1, 0], at: [1, -1], order: 60 },
    { name: 'thighFront', parent: 'torso', image: 'bar', pivot: [1, 0], at: [0, 2], order: 20 },
    { name: 'shinFront', parent: 'thighFront', image: 'bar', pivot: [1, 0], at: [0, 4], order: 20 },
    { name: 'footFront', parent: 'shinFront', image: 'bar', pivot: [1, 0], at: [0, 4], order: 21 },
  ],
  animations: { walk: { fps: 10, frames: 4, poses: [{ f: 0, parts: { armFront: 0 } }] }, 'walk@up': { fps: 10, frames: 4 } },
  views: { down: {}, up: {}, right: {}, left: { mirror: 'right' } },
})
const lookup = (s: unknown) => (s === 'big' ? BIG : BAR)

function picks(doc: RigDoc): { parts: PickPart[]; owner: Int16Array } {
  const composer = new RigComposer(lookup)
  const pose = restPose(doc)
  const frame = composer.compose(doc, pose, { normals: false })
  return {
    owner: frame.owner,
    parts: doc.parts.map((p, index) => ({ name: p.name, order: p.order, index, placed: frame.parts[p.name]!, image: lookup(p.image), pivot: composer.pivotOf(p, null, undefined, lookup(p.image)) })),
  }
}

describe('posing math', () => {
  it('knows which parts reach, turn or move', () => {
    expect(reachChain(HERO, 'footFront')).toEqual({ lower: 'shinFront', grab: 'child' })
    expect(reachChain(HERO, 'shinFront')).toEqual({ lower: 'shinFront', grab: 'end' })
    // A one-bone arm hanging from the body turns: reaching would turn the body.
    expect(reachChain(HERO, 'armFront')).toBeNull()
    expect(reachChain(HERO, 'thighFront')).toBeNull()
    expect(smartDragKind(HERO, 'torso', 'animate')).toBe('move')
    expect(smartDragKind(HERO, 'footFront', 'animate')).toBe('reach')
    expect(smartDragKind(HERO, 'armFront', 'animate')).toBe('turn')
    expect(smartDragKind(HERO, 'armFront', 'rest')).toBe('move')
  })

  it('moves by whole screen pixels, in the parent’s turned frame', () => {
    expect(snapDelta(1.4, -2.6)).toEqual([1, -3])
    const parent = { pivot: [0, 0] as [number, number], angle: 90, matrix: [0, -1, 1, 0] as [number, number, number, number], visible: true, points: {} }
    expect(toParentFrame(parent, [1, 0])).toEqual([0, -1])
    expect(movedOffset({ x: 2, y: 0 }, parent, [0, 2])).toEqual({ x: 4, y: 0 })
    expect(movedRest({ at: [1, 1] }, null, [2, -1])).toEqual([3, 0])
    // The composer lands the moved part exactly where the pointer went.
    const composer = new RigComposer(lookup)
    const before = composer.place(HERO, restPose(HERO)).head!.pivot
    const placed = composer.place(HERO, restPose(HERO))
    const moved = movedRest(HERO.parts[1]!, placed.torso!, [3, -2])
    const after = composer.place(updatePart(HERO, 'head', { at: moved }), restPose(HERO)).head!.pivot
    expect([after[0] - before[0], after[1] - before[1]]).toEqual([3, -2])
  })

  it('turns by the angle swept around the joint, snapped to degrees or 15° steps', () => {
    expect(dragTurn([0, 0], [0, 4], [-4, 0])).toBe(90)
    expect(dragTurn([0, 0], [0, 4], [-4, 1], 15)).toBe(75)
    expect(dragTurn([0, 0], [4, 0.01], [4, -0.01])).toBe(0)
    expect(turnedValue({ rot: 10, worldRot: null }, 25)).toEqual({ rot: 35 })
    expect(turnedValue({ rot: 10, worldRot: 0 }, 25)).toEqual({ worldRot: 25 })
  })

  it('reaches with whole-pixel offsets from the rest end', () => {
    expect(reachValue([10, 20], [2.4, -1.6], [10.5, 21])).toEqual([2, -3])
    const composer = new RigComposer(lookup)
    const pose = restPose(HERO)
    pose.shinFront!.reach = [3, -2]
    const rest = composer.restEnd(HERO, HERO.parts[4]!)
    const ankle = composer.place(HERO, pose).footFront!.pivot
    expect(Math.round(ankle[0] - rest[0])).toBe(3)
    expect(Math.round(ankle[1] - rest[1])).toBe(-2)
  })

  it('moves a joint without moving any pixel', () => {
    const composer = new RigComposer(lookup)
    const before = composer.compose(HERO, restPose(HERO), { normals: false }).color
    const placed = composer.place(HERO, restPose(HERO))
    const moved = movedPivot(HERO, 'thighFront', placed.thighFront!, [1, 0], [0, 2])
    expect(moved.pivot).toEqual([1, 2])
    let doc = updatePart(HERO, 'thighFront', { pivot: moved.pivot, at: moved.at })
    for (const [child, at] of Object.entries(moved.children)) doc = updatePart(doc, child, { at })
    const after = composer.compose(doc, restPose(doc), { normals: false }).color
    expect(sameImage(before, after)).toBe(true)
  })
})

describe('picking', () => {
  it('picks the part on top, and steps through covered parts', () => {
    const { parts, owner } = picks(HERO)
    const names = HERO.parts.map((p) => p.name)
    const arm = parts.find((p) => p.name === 'armFront')!.placed.pivot
    const point: [number, number] = [arm[0], arm[1] + 1]
    expect(ownerAt(owner, 24, 24, point[0], point[1], names)).toBe('armFront')
    const under = partsUnder(parts, point, 'armFront')
    expect(under[0]).toBe('armFront')
    expect(under).toContain('torso')
    expect(cyclePick(under, 'armFront')).toBe(under[1])
    expect(cyclePick(under, under[under.length - 1]!)).toBe('armFront')
    expect(ownerAt(owner, 24, 24, -1, 3, names)).toBeNull()
  })

  it('grabs whole image rectangles in the parts view, topmost first, else the nearest joint', () => {
    const { parts } = picks(HERO)
    const arm = parts.find((p) => p.name === 'armFront')!
    const quad = partQuad(arm)
    expect(inQuad(quad, [arm.placed.pivot[0], arm.placed.pivot[1] + 2])).toBe(true)
    expect(pickInPartsView(parts, [arm.placed.pivot[0], arm.placed.pivot[1] + 2])).toBe('armFront')
    expect(pickInPartsView(parts, [0.2, 0.2])).toBeNull()
  })
})

describe('frames shown', () => {
  it('lists animations once, finds where edits of a facing go, and composes ticks with holds', () => {
    expect(animationList(HERO.animations)).toEqual(['walk'])
    expect(editTarget(HERO, HERO.animations, 'walk', 'up')).toEqual({ key: 'walk@up', own: true, perFacing: true })
    expect(editTarget(HERO, HERO.animations, 'walk', 'down')).toEqual({ key: 'walk', own: true, perFacing: false })
    expect(editTarget(HERO, HERO.animations, 'walk', 'left').key).toBe('walk')
    const doc = { ...HERO, animations: { ...HERO.animations, walk: { ...HERO.animations.walk!, holds: [1, 3, 1, 1] } } }
    const source = new FrameSource(doc, doc.animations, lookup)
    const ticks = source.ticksOf(doc.animations.walk!, 'right', 'walk')
    expect(ticks.frameOfTick).toEqual([0, 1, 1, 1, 2, 3])
    expect(ticks.tickOfFrame).toEqual([0, 1, 4, 5])
    // A mirrored facing is flipped: the arm is on the other side.
    const right = source.frame('right', null, 'walk', 0).parts.armFront!.pivot[0]
    const left = source.frame('left', null, 'walk', 0).parts.armFront!.pivot[0]
    expect(left).toBeCloseTo(24 - right)
  })
})

describe('requests for the AI', () => {
  const ref = { path: 'assets/characters/hero.rig.json', doc: HERO }

  it('names the character file and exactly what is selected', () => {
    const focus = { parts: ['armFront'], animation: 'walk', frames: [2, 4] as const, facing: 'right' }
    expect(focusLine(focus)).toBe('Selected: part "armFront", animation "walk" (frames 2 to 4), facing right.')
    expect(selectionRequest(ref, focus)).toBe('In the layered character "Hero" (assets/characters/hero.rig.json):\nSelected: part "armFront", animation "walk" (frames 2 to 4), facing right.\nWhat I want: ')
    expect(focusLine({ parts: [], animation: null, frames: null })).toBe('Selected: the rest pose.')
  })

  it('writes the quick requests in plain words with the tools to use', () => {
    expect(animateRequest(ref)).toMatch(/^Animate an "attack" for the layered character "Hero" \(assets\/characters\/hero\.rig\.json\) with edit_character/)
    expect(animateRequest(ref)).toContain('"hit" event')
    expect(heavierRequest(ref, 'walk')).toContain('Make the "walk" animation')
    expect(fixChecksRequest(ref, [{ animation: 'walk', text: 'animation "walk": feet slide' }])).toContain('- animation "walk": feet slide')
    expect(variantRequest(ref, null, 'hat')).toContain('Add a "hat" part')
    expect(variantRequest(ref, 'head', 'look')).toContain('the "head" part')
    expect(reuseRequest(ref)).toContain('copy_animations (link: true')
  })
})

describe('agent context', () => {
  it('describes the open character compactly', () => {
    const ui = { ...defaultUi(), animation: 'walk', frame: 9, view: 'up' as const, selection: ['armFront', 'ghost'] }
    expect(buildCharacterContext('a.rig.json', HERO, ui, 'animate', [{ part: 'armFront', frame: 1 }, { part: 'head', frame: 3 }])).toEqual({
      path: 'a.rig.json',
      mode: 'animate',
      animation: 'walk@up',
      frame: 3,
      frames: 4,
      facing: 'up',
      parts: ['armFront'],
      frameRange: [1, 3],
    })
    expect(buildCharacterContext('a.rig.json', HERO, defaultUi(), 'rest', [])).toEqual({ path: 'a.rig.json', mode: 'rest', facing: 'down' })
  })
})

describe('changes made by someone else', () => {
  it('lists changed parts and animations', () => {
    const after = { ...updatePart(HERO, 'head', { at: [1, -2] }), animations: { ...HERO.animations, wave: HERO.animations.walk! } }
    const c = diffDocs(HERO, after)
    expect(c).toEqual({ parts: ['head'], animations: ['wave'], settings: false })
    expect(changeSummary(c)).toBe('wave, head')
    expect(evaluate(after, after.animations.wave!, 0).armFront!.rot).toBe(0)
  })
})

describe('paths', () => {
  it('makes part names and relative paths', () => {
    expect(partNameFromFile('art/hero/arm-front.png')).toBe('armFront')
    expect(partNameFromFile('3d.png')).toBe('part3d')
    expect(relativeTo('assets/characters/hero.rig.json', 'assets/characters/hero/arm.png')).toBe('hero/arm.png')
    expect(relativeTo('assets/characters/hero.rig.json', 'art/arm.png')).toBe('../../art/arm.png')
    expect(characterStem('a/b/Fox.rig.json')).toBe('Fox')
  })
})

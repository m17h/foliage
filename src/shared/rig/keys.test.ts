import { describe, expect, it } from 'vitest'
import { RigComposer } from './compose'
import { anticipate, overshoot, setFollowThrough, smearOn, squashAndStretch, SPRING_PRESETS, springPreset } from './craft'
import { evaluate, restPose } from './evaluate'
import { createAnimation, parseRig, readRig, serializeRig, type RigAnimation, type RigDoc } from './format'
import { motionChecks, motionWarnings, attackHolds } from './checks'
import {
  addEvent,
  allKeyFrames,
  copyKeys,
  deleteKeys,
  easeAt,
  holdOf,
  insertFrames,
  keyAt,
  keysAt,
  moveEvent,
  moveKeys,
  pasteKeys,
  removeEvent,
  removeFrames,
  setHold,
  setKeyEase,
  setLength,
  totalTicks,
  writeKeys,
} from './keys'
import { maskRects, rigFromSplit, splitSprite } from './split'
import { renameAnimation, setAnimation, validAnimationName } from './ops'
import { art } from './testing'

const BAR = art(['cc', 'cc', 'cc', 'cc', 'ss'], { c: '#3b8f86', s: '#f4c9a0' })

function rig(raw: Record<string, unknown>): RigDoc {
  const parsed = readRig(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

const ARM = rig({
  size: [16, 16],
  origin: [8, 16],
  parts: [
    { name: 'torso', image: 'bar', pivot: [1, 4], at: [0, -4], order: 1 },
    { name: 'arm', parent: 'torso', image: 'bar', pivot: [1, 0], at: [0, -4], order: 2 },
  ],
})

function anim(partial: Partial<RigAnimation> = {}): RigAnimation {
  return createAnimation({ frames: 8, ease: 'linear', ...partial })
}

describe('timeline keys', () => {
  it('writes keys into the pose at a frame, or into the track when the track has a key there (auto-key)', () => {
    let a = anim({ tracks: { arm: { rot: [[2, 10]] } } })
    a = writeKeys(a, 2, { arm: { rot: 45, x: 1 }, torso: { y: 1 } })
    expect(a.tracks.arm!.rot).toEqual([[2, 45]])
    expect(a.poses).toEqual([{ f: 2, parts: { arm: { x: 1 }, torso: { y: 1 } } }])
    a = writeKeys(a, 5, { arm: { rot: -30 } })
    expect(keyAt(a, 'arm', 'rot', 5)).toEqual({ value: -30, ease: 'linear', inPose: true })
    expect(allKeyFrames(a)).toEqual([2, 5])
    // Keying past the end grows the animation.
    expect(writeKeys(a, 9, { arm: { rot: 1 } }).frames).toBe(10)
  })

  it('deletes keys of some parts or properties, dropping empty poses and tracks', () => {
    const a = anim({ poses: [{ f: 1, parts: { arm: { rot: 5, x: 1 }, torso: { y: 1 } } }], tracks: { arm: { y: [[1, 2], [3, 4]] } } })
    const b = deleteKeys(a, [{ part: 'arm', frame: 1 }])
    expect(b.poses).toEqual([{ f: 1, parts: { torso: { y: 1 } } }])
    expect(b.tracks.arm!.y).toEqual([[3, 4]])
    const c = deleteKeys(a, [{ part: 'arm', frame: 1, props: ['x'] }])
    expect(c.poses[0]!.parts.arm).toEqual({ rot: 5 })
    expect(deleteKeys(b, [{ part: 'torso', frame: 1 }]).poses).toEqual([])
    expect(keysAt(a, [1]).map((k) => k.part).sort()).toEqual(['arm', 'torso'])
  })

  it('copies and pastes keys keeping where they live and their easing', () => {
    const a = anim({ poses: [{ f: 1, ease: 'step', parts: { arm: { rot: 5 } } }], tracks: { torso: { y: [[2, 3, 'back']] } } })
    const clip = copyKeys(a, [{ part: 'arm', frame: 1 }, { part: 'torso', frame: 2 }])
    expect(clip.span).toBe(2)
    const b = pasteKeys(a, clip, 5)
    expect(keyAt(b, 'arm', 'rot', 5)).toEqual({ value: 5, ease: 'step', inPose: true })
    expect(b.tracks.torso!.y).toEqual([[2, 3, 'back'], [6, 3, 'back']])
  })

  it('moves keys by whole frames without going below 0, replacing keys at the destination', () => {
    const a = anim({ poses: [{ f: 2, parts: { arm: { rot: 20 } } }, { f: 4, parts: { arm: { rot: 40 } } }] })
    const b = moveKeys(a, [{ part: 'arm', frame: 2 }], 2)
    expect(b.poses.map((p) => [p.f, p.parts.arm!.rot])).toEqual([[4, 20]])
    expect(moveKeys(a, [{ part: 'arm', frame: 2 }], -5).poses.map((p) => p.f)).toEqual([0, 4])
    expect(moveKeys(a, [], 3)).toBe(a)
  })

  it('edits holds (uneven timing) and counts ticks', () => {
    let a = anim({ frames: 4 })
    a = setHold(a, 1, 3)
    expect(a.holds).toEqual([1, 3, 1, 1])
    expect(holdOf(a, 1)).toBe(3)
    expect(totalTicks(a)).toBe(6)
    expect(setHold(a, 1, 1).holds).toBeUndefined()
    expect(setHold(a, 9, 2)).toBe(a)
  })

  it('inserts and removes frames, shifting keys, events and holds', () => {
    const a = anim({ frames: 4, holds: [1, 2, 1, 3], poses: [{ f: 1, parts: { arm: { rot: 1 } } }, { f: 3, parts: { arm: { rot: 3 } } }], events: [[3, 'hit']] })
    const b = insertFrames(a, 2, 1)
    expect(b.frames).toBe(5)
    expect(b.poses.map((p) => p.f)).toEqual([1, 4])
    expect(b.events).toEqual([[4, 'hit']])
    expect(b.holds).toEqual([1, 2, 1, 1, 3])
    const c = removeFrames(a, 1, 1)
    expect(c.frames).toBe(3)
    expect(c.poses.map((p) => p.f)).toEqual([2])
    expect(c.holds).toEqual([1, 1, 3])
    expect(setLength(a, 2).poses.map((p) => p.f)).toEqual([1])
    expect(setLength(a, 6).holds).toEqual([1, 2, 1, 3, 1, 1])
  })

  it('sets easing per key: a whole pose keeps its ease, single parts move to their tracks', () => {
    const a = anim({ poses: [{ f: 0, parts: { arm: { rot: 1 }, torso: { y: 1 } } }] })
    const whole = setKeyEase(a, [{ part: 'arm', frame: 0 }, { part: 'torso', frame: 0 }], 'step')
    expect(whole.poses[0]!.ease).toBe('step')
    const one = setKeyEase(a, [{ part: 'arm', frame: 0 }], 'back')
    expect(one.tracks.arm!.rot).toEqual([[0, 1, 'back']])
    expect(one.poses[0]!.parts).toEqual({ torso: { y: 1 } })
    expect(easeAt(one, 'arm', 0)).toBe('back')
    expect(easeAt(one, 'torso', 0)).toBe('linear')
  })

  it('adds, renames, moves and removes events', () => {
    let a = addEvent(anim(), 3, ' footstep ')
    expect(a.events).toEqual([[3, 'footstep']])
    a = moveEvent(a, 3, 'footstep', 5, 'step')
    expect(a.events).toEqual([[5, 'step']])
    expect(removeEvent(a, 5, 'step').events).toEqual([])
  })
})

describe('craft helpers', () => {
  const swing = anim({ frames: 8, poses: [{ f: 0, parts: { arm: { rot: 0 } } }, { f: 4, parts: { arm: { rot: 90 } } }] })

  it('anticipation winds up the other way before a key and holds it', () => {
    const r = anticipate(ARM, swing, 4, ['arm'])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(keyAt(r.value, 'arm', 'rot', 3)!.value).toBe(-27)
    expect(holdOf(r.value, 3)).toBe(2)
    // No room before the key: a frame is inserted.
    const tight = anim({ poses: [{ f: 0, parts: { arm: { rot: 0 } } }, { f: 1, parts: { arm: { rot: 90 } } }] })
    const t = anticipate(ARM, tight, 1, ['arm'])
    expect(t.ok && t.value.frames).toBe(9)
    expect(t.ok && t.frame).toBe(2)
    expect(anticipate(ARM, swing, 4, ['torso']).ok).toBe(false)
  })

  it('overshoot goes past the key then settles', () => {
    const r = overshoot(ARM, swing, 4, ['arm'])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(keyAt(r.value, 'arm', 'rot', 5)!.value).toBe(108)
    expect(keyAt(r.value, 'arm', 'rot', 6)!.value).toBe(90)
  })

  it('squash and stretch keys around an impact', () => {
    const r = squashAndStretch(swing, 4, 'torso', 0.3)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(keyAt(r.value, 'torso', 'squash', 3)!.value).toBe(-0.15)
    expect(keyAt(r.value, 'torso', 'squash', 4)!.value).toBe(0.3)
    expect(keyAt(r.value, 'torso', 'squash', 5)!.value).toBe(0)
  })

  it('smears only fast swings, as a one-frame held key', () => {
    const angles = [0, 10, 20, 90, 95]
    const r = smearOn(swing, 3, 'arm', (f) => angles[f] ?? null)
    expect(r.ok && r.value.tracks.arm!.smear).toEqual([[3, 70, 'step'], [4, 0, 'step']])
    expect(smearOn(swing, 2, 'arm', (f) => angles[f] ?? null).ok).toBe(false)
  })

  it('follow-through presets set and recognise springs', () => {
    const r = setFollowThrough(ARM, ['arm'], SPRING_PRESETS.floppy.spring)
    expect(r.ok && springPreset(r.value.parts[1]!.spring)).toBe('floppy')
    expect(setFollowThrough(ARM, [], null).ok).toBe(false)
  })
})

describe('core additions for the editor', () => {
  it('edits a facing’s own version of an animation ("walk@up") like any other', () => {
    const doc = setAnimation(ARM, 'walk@up', createAnimation())
    expect(Object.keys(doc.animations)).toEqual(['walk@up'])
    expect(Object.keys(renameAnimation(doc, 'walk@up', 'stroll@up').animations)).toEqual(['stroll@up'])
    expect(() => setAnimation(ARM, 'walk@sideways', createAnimation())).toThrow()
    expect(validAnimationName('walk@down-right')).toBe(true)
    expect(validAnimationName('9lives')).toBe(false)
  })

  it('compose reports which part drew each pixel (for picking)', () => {
    const composer = new RigComposer(() => BAR)
    const frame = composer.compose(ARM, restPose(ARM), { normals: false })
    const p = frame.parts.arm!.pivot
    const owner = frame.owner[Math.floor(p[1] + 1) * 16 + Math.floor(p[0])]
    expect(owner).toBe(2)
    expect(frame.owner[0]).toBe(0)
  })

  it('stores invented pixels from a split as rectangles that survive saving', () => {
    const mask = new Uint8Array([1, 1, 0, 1, 1, 0, 0, 0, 1])
    expect(maskRects(mask, 3, 3)).toEqual([[0, 0, 2, 2], [2, 2, 1, 1]])
    const doc = rig({ parts: [{ name: 'a', image: 'a.png', filled: [[0, 0, 2, 2], [9, 9, 0, 1]] }] })
    expect(doc.parts[0]!.filled).toEqual([[0, 0, 2, 2]])
    const again = parseRig(serializeRig(doc))
    expect(again.ok && again.rig.parts[0]!.filled).toEqual([[0, 0, 2, 2]])
    // A split marks what it filled.
    const sprite = art(['..oo..', '.oxxo.', '.oxxo.', 'oxxxxo', 'oxxxxo', '.oooo.'], { o: '#1c1626', x: '#c8d0e0' })
    const split = splitSprite(sprite, { template: 'blob' })
    const made = rigFromSplit(split, Object.fromEntries(split.parts.map((p) => [p.name, `${p.name}.png`])))
    expect(made.parts.length).toBe(split.parts.length)
    for (const p of split.parts) expect(!!made.parts.find((x) => x.name === p.name)!.filled).toBe(p.filled > 0)
  })

  it('motion checks say where to look and how to fix, matching the agent text', () => {
    const doc = rig({
      size: [16, 16],
      origin: [8, 16],
      parts: [
        { name: 'torso', image: 'bar', pivot: [1, 4], at: [0, -4], order: 1 },
        { name: 'arm', parent: 'torso', image: 'bar', pivot: [1, 0], at: [0, -4], order: 2 },
      ],
      animations: {
        attack: { fps: 10, frames: 6, ease: 'linear', poses: [{ f: 0, parts: { arm: 0 } }, { f: 2, parts: { arm: -120 } }, { f: 4, parts: { arm: 90 } }], events: [[3, 'hit']] },
        spin: { fps: 10, frames: 6, loop: true, ease: 'linear', poses: [{ f: 0, parts: { arm: 0 } }, { f: 1, parts: { arm: 10 } }, { f: 5, parts: { arm: 170 } }] },
      },
    })
    const checks = motionChecks(doc, doc.animations, () => BAR)
    expect(checks.map((c) => c.text)).toEqual(motionWarnings(doc, doc.animations, () => BAR))
    const timing = checks.find((c) => c.kind === 'even-timing')!
    expect(timing.animation).toBe('attack')
    expect(timing.fix).toEqual({ holds: attackHolds(doc.animations.attack!) })
    expect(attackHolds(doc.animations.attack!)).toEqual([2, 1, 3, 1, 2, 1])
    const jump = checks.find((c) => c.kind === 'loop-jump')
    expect(jump?.frames).toEqual([5, 0])
    // Pose evaluation still sees the keys as before.
    expect(evaluate(doc, doc.animations.attack!, 2).arm!.rot).toBe(-120)
  })
})

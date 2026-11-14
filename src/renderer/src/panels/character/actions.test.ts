import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readRig, serializeRig, type RigDoc } from '@shared/rig/format'
import { keyAt } from '@shared/rig/keys'
import { art } from '@shared/rig/testing'
import { connectRigs, rigsStore, type RigsConnection } from '@/store/rig'
import { characterStore, defaultUi } from './character-store'
import { editAnimation, poseParts, reorder, reparent, restOf, restPatch } from './actions'
import { FrameSource } from './model/frames'
import type { Session } from './session'

const PATH = 'art/hero.rig.json'
const BAR = art(['cc', 'cc', 'cc', 'ss'], { c: '#3b8f86', s: '#f4c9a0' })

function doc(): RigDoc {
  const parsed = readRig({
    size: [16, 16],
    parts: [
      { name: 'torso', image: 'bar.png', pivot: [1, 2], at: [0, -6], order: 1 },
      { name: 'head', parent: 'torso', image: 'bar.png', pivot: [1, 4], at: [0, -2], order: 3 },
      { name: 'armFront', parent: 'torso', image: 'bar.png', pivot: [1, 0], at: [0, -1], order: 5 },
    ],
    animations: { wave: { fps: 8, frames: 4, poses: [{ f: 0, parts: { armFront: { rot: 0 } } }] } },
    views: { down: {}, up: {}, right: {}, left: { mirror: 'right' } },
  })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

let connection: RigsConnection

beforeEach(async () => {
  const disk = new Map([[PATH, serializeRig(doc())]])
  connection = connectRigs({
    read: async (p) => disk.get(p) ?? null,
    write: async (p, text) => {
      disk.set(p, text)
      return { ok: true }
    },
    assets: { readText: async () => '', readImage: async () => BAR },
  })
  await rigsStore.getState().open(PATH)
  characterStore.setState({ autoKey: true, preview: null })
})
afterEach(() => connection.disconnect())

function session(frame: number, view: Session['view'] = 'down'): Session {
  const d = rigsStore.getState().files[PATH]!.doc!
  const frames = new FrameSource(d, d.animations, () => BAR)
  return {
    path: PATH,
    file: rigsStore.getState().files[PATH]!,
    doc: d,
    animations: d.animations,
    shared: {},
    lookup: () => BAR,
    frames,
    names: ['wave'],
    ui: { ...defaultUi(), animation: 'wave', frame },
    view,
    views: ['down', 'up', 'right', 'left'],
    animation: 'wave',
    anim: d.animations.wave!,
    target: { key: 'wave', own: true, perFacing: false },
    frame,
    tick: frame,
    mode: 'animate',
    assetWarnings: [],
  }
}

describe('posing writes keys (auto-key)', () => {
  it('keys a pose on the shown frame as one undo step', () => {
    expect(poseParts(session(2), 'Turn armFront', { armFront: { rot: -90 } })).toBe(true)
    const file = rigsStore.getState().files[PATH]!
    expect(keyAt(file.doc!.animations.wave!, 'armFront', 'rot', 2)!.value).toBe(-90)
    expect(file.past.at(-1)!.label).toBe('Turn armFront')
    expect(file.lastChange?.source).toBe('user')
  })

  it('with auto-key off, only changes keys that exist', () => {
    characterStore.setState({ autoKey: false })
    expect(poseParts(session(2), 'Turn armFront', { armFront: { rot: -90 } })).toBe(false)
    expect(poseParts(session(0), 'Turn armFront', { armFront: { rot: 30 } })).toBe(true)
    expect(keyAt(rigsStore.getState().files[PATH]!.doc!.animations.wave!, 'armFront', 'rot', 0)!.value).toBe(30)
  })

  it('applies on top of a change that arrived meanwhile (an AI edit mid-drag)', () => {
    const s = session(1)
    rigsStore.getState().commit(PATH, 'AI: tilt head', (d) => ({ ...d, animations: { ...d.animations, wave: { ...d.animations.wave!, poses: [...d.animations.wave!.poses, { f: 3, parts: { head: { rot: 10 } } }] } } }), { source: 'ai' })
    expect(rigsStore.getState().files[PATH]!.lastChange?.source).toBe('ai')
    poseParts(s, 'Turn armFront', { armFront: { rot: 45 } })
    const wave = rigsStore.getState().files[PATH]!.doc!.animations.wave!
    expect(keyAt(wave, 'head', 'rot', 3)!.value).toBe(10)
    expect(keyAt(wave, 'armFront', 'rot', 1)!.value).toBe(45)
  })

  it('refuses edits while a preview is shown', () => {
    characterStore.setState({ preview: { name: 'walk', anim: doc().animations.wave!, label: 'Add', apply: () => {} } })
    expect(editAnimation(session(0), 'x', (a) => ({ ...a, fps: 3 }))).toBe(false)
  })
})

describe('rest pose edits', () => {
  it('routes rest values to the shown facing (a mirrored facing edits its source)', () => {
    const d = doc()
    expect(restPatch(d, 'head', 'down', { at: [1, -2] }).parts[1]!.at).toEqual([1, -2])
    const up = restPatch(d, 'head', 'up', { at: [0, -3] })
    expect(up.parts[1]!.views?.up?.at).toEqual([0, -3])
    expect(up.parts[1]!.at).toEqual([0, -2])
    const left = restPatch(d, 'head', 'left', { order: 9 })
    expect(left.parts[1]!.views?.right?.order).toBe(9)
    expect(restOf(up, 'head', 'up')!.at).toEqual([0, -3])
  })

  it('reparents keeping the part where it is, and reorders draw order', () => {
    const s = session(0)
    const placed = s.frames.placeUnmirrored('down', null, '', 0)
    expect(reparent(s, 'armFront', 'head', placed)).toBe(true)
    const after = rigsStore.getState().files[PATH]!.doc!
    const moved = new FrameSource(after, after.animations, () => BAR).placeUnmirrored('down', null, '', 0)
    expect(moved.armFront!.pivot[0]).toBeCloseTo(placed.armFront!.pivot[0])
    expect(moved.armFront!.pivot[1]).toBeCloseTo(placed.armFront!.pivot[1])
    expect(reorder(session(0), 'torso', 'armFront', 'above')).toBe(true)
    const orders = Object.fromEntries(rigsStore.getState().files[PATH]!.doc!.parts.map((p) => [p.name, p.order]))
    expect(orders.torso).toBeGreaterThan(orders.armFront!)
  })
})

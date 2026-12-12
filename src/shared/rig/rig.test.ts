import { describe, expect, it } from 'vitest'
import { RigComposer } from './compose'
import { contactSheet } from './contact'
import { ease, evaluate, restPose } from './evaluate'
import { parseRig, readRig, serializeRig, sourceKey, type RigDoc } from './format'
import { hashImage, sameImage, type PixelImage } from './image'
import { describeRig, jointChecks, rigWarnings } from './inspect'
import { measureBody, motionsForRig, starterMotions } from './motions'
import { addPart, mergeRigs, removeParts, renamePart, setPoses, setTrack, updatePart } from './ops'
import { decodePng, encodePng } from '../pixel/png'
import { transformImage, rotation, scale8x } from './raster'
import { resolveAnimations, retargetAnimation } from './sets'
import { detectOutline, rigFromSplit, splitSprite } from './split'
import { art, opaqueCount, rows } from './testing'

const PAL = { o: '#1c1626', c: '#3b8f86', s: '#f4c9a0', b: '#c8d0e0', r: '#e0473c', g: '#3fa452' }
const BAR = art(['cc', 'cc', 'cc', 'cc', 'ss'], PAL)

function rig(raw: Record<string, unknown>): RigDoc {
  const parsed = readRig(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

/** A tiny two-bone arm hanging from a root torso. */
const ARM = rig({
  size: [16, 16],
  origin: [8, 16],
  parts: [
    { name: 'torso', image: 'bar', pivot: [1, 4], at: [0, -4], order: 1 },
    { name: 'arm', parent: 'torso', image: 'bar', pivot: [1, 0], at: [0, -4], order: 2 },
  ],
  animations: { swing: { fps: 4, frames: 4, ease: 'linear', tracks: { arm: { rot: [[0, 0], [2, 90]] } }, events: [[1, 'tick']] } },
})
const lookup = () => BAR

describe('rig format', () => {
  it('reads leniently: defaults, aliases, repairs and warnings instead of failures', () => {
    const parsed = parseRig(JSON.stringify({
      size: [24, 24],
      parts: [
        { name: 'torso', image: 'torso.png', order: 'high' },
        { name: 'head', parent: 'ghost', image: 'head.png' },
        { name: 'bad name!' },
        { name: 'torso' },
      ],
      animations: {
        idle: { fps: 200, poses: [{ f: 0, parts: { head: 5, torso: { y: 1, rotation: 3, scale: 2, nonsense: 1 } } }], tracks: { head: { angle: [[0, 1], { f: 2, v: 3, ease: 'easeInOut' }, ['x', 1]] } } },
      },
    }))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const r = parsed.rig
    expect(r.parts.map((p) => p.name)).toEqual(['torso', 'head'])
    expect(r.parts[1]!.parent).toBeNull()
    expect(r.parts[0]!.order).toBe(0)
    const idle = r.animations.idle!
    expect(idle.fps).toBe(60)
    expect(idle.poses[0]!.parts.head).toEqual({ rot: 5 })
    expect(idle.poses[0]!.parts.torso).toEqual({ y: 1, rot: 3, sx: 2, sy: 2 })
    expect(idle.tracks.head!.rot).toEqual([[0, 1], [2, 3, 'inOut']])
    expect(idle.frames).toBe(3)
    expect(parsed.warnings.join('\n')).toMatch(/parent "ghost" does not exist/)
    expect(parsed.warnings.join('\n')).toMatch(/already exists/)
    expect(parsed.warnings.join('\n')).toMatch(/unknown property "nonsense"/)
    expect(parseRig('{"format":"foliage.sprite"}').ok).toBe(false)
    expect(parseRig('not json').ok).toBe(false)
  })

  it('round-trips through the canonical text, compact and stable', () => {
    const text = serializeRig(ARM)
    expect(text).toContain('"rot": [[0, 0], [2, 90]]')
    const again = parseRig(text)
    expect(again.ok && again.rig).toEqual(ARM)
    expect(again.ok && serializeRig(again.rig)).toBe(text)
  })

  it('breaks parent loops', () => {
    const r = rig({ parts: [{ name: 'a', parent: 'b' }, { name: 'b', parent: 'a' }] })
    expect(r.parts.some((p) => p.parent === null)).toBe(true)
  })

  it('keeps a source pivot out of the pixel cache key', () => {
    expect(sourceKey({ image: 'a.png', pivot: [1, 2] })).toBe(sourceKey({ image: 'a.png' }))
  })
})

describe('pose evaluation', () => {
  it('interpolates with easing, holds discrete values and wraps loops', () => {
    expect(ease('linear', 0.25)).toBe(0.25)
    expect(ease('step', 0.9)).toBe(0)
    expect(ease('smooth', 0.5)).toBeCloseTo(0.5)
    expect(ease('back', 1)).toBeCloseTo(1)
    const r = rig({
      parts: [{ name: 'p', variants: { b: 'b.png' } }],
      animations: { a: { frames: 4, loop: true, ease: 'linear', tracks: { p: { rot: [[0, 0], [2, 20]], variant: [[0, ''], [2, 'b']], tint: [[0, '#000000'], [2, '#ffffff']] } } } },
    })
    const a = r.animations.a!
    expect(evaluate(r, a, 1).p!.rot).toBe(10)
    expect(evaluate(r, a, 1).p!.variant).toBeNull()
    expect(evaluate(r, a, 2).p!.variant).toBe('b')
    expect(evaluate(r, a, 1).p!.tint).toBe('#808080')
    // Loop: from the last key (frame 2) back to the first at frame 4.
    expect(evaluate(r, a, 3).p!.rot).toBe(10)
    expect(evaluate(r, a, 5).p!.rot).toBe(10)
    const once = { ...a, loop: false }
    expect(evaluate(r, once, 3).p!.rot).toBe(20)
  })

  it('lets a track key win over a pose at the same frame; ignores unknown parts', () => {
    const r = rig({ parts: [{ name: 'p' }], animations: { a: { poses: [{ f: 0, parts: { p: 5, ghost: 9 } }], tracks: { p: { rot: [[0, 7]] } } } } })
    expect(evaluate(r, r.animations.a!, 0).p!.rot).toBe(7)
    expect(rigWarnings(r, r.animations).join()).toMatch(/ghost/)
  })
})

describe('pixel rotation', () => {
  it('is exact at 0/90/180/270 degrees and keeps colours from the part', () => {
    const at0 = transformImage({ image: BAR, pivot: [0, 0], at: [0, 0], matrix: rotation(0), method: 'clean' })!
    expect(rows({ width: at0.width, height: at0.height, data: at0.color }, PAL)).toEqual(['cc', 'cc', 'cc', 'cc', 'ss'])
    const at90 = transformImage({ image: BAR, pivot: [0, 0], at: [0, 0], matrix: rotation(90), method: 'clean' })!
    expect(rows({ width: at90.width, height: at90.height, data: at90.color }, PAL)).toEqual(['scccc', 'scccc'])
    const at37 = transformImage({ image: BAR, pivot: [1, 2.5], at: [5, 5], matrix: rotation(37), method: 'clean' })!
    const colours = new Set(rows({ width: at37.width, height: at37.height, data: at37.color }, PAL).join(''))
    expect([...colours].every((c) => c === '.' || c === 'c' || c === 's')).toBe(true)
    // Mass is kept within a pixel or two (no thinning, no doubling).
    expect(Math.abs(opaqueCount({ width: at37.width, height: at37.height, data: at37.color }) - 10)).toBeLessThanOrEqual(2)
  })

  it('enlarges with Scale2x, rounding staircases', () => {
    const stair = art(['c.', 'cc'], PAL)
    const big = scale8x(stair)
    expect(big.length).toBe(16 * 16 * 4 / 4)
    // The top-right corner of the stair is rounded off, its middle filled.
    expect(big[0 * 16 + 15]).toBe(-1)
    expect(big[8 * 16 + 4]).toBeGreaterThanOrEqual(0)
  })
})

describe('composing', () => {
  it('places parts with whole-pixel joints, adds an outline, and is deterministic', () => {
    const c = new RigComposer(lookup)
    const r = { ...ARM, outline: { mode: 'character' as const, color: '#1c1626' }, normals: 'none' as const }
    const a = c.compose(r, restPose(r)).color
    const b = new RigComposer(lookup).compose(r, restPose(r)).color
    expect(sameImage(a, b)).toBe(true)
    const lines = rows(a, PAL)
    // Torso rows 8 to 12; the arm hangs from the torso's top, covering it; a 1 px outline around.
    expect(lines[7]).toBe('.......oo.......')
    expect(lines.slice(8, 13)).toEqual(['......occo......', '......occo......', '......occo......', '......occo......', '......osso......'])
    const swung = c.compose(r, evaluate(r, r.animations.swing!, 2)).color
    expect(sameImage(a, swung)).toBe(false)
  })

  it('composes a sheet: rest frame first, identical frames stored once, events and part placements per step', () => {
    const c = new RigComposer(lookup)
    const r: RigDoc = { ...ARM, animations: { ...ARM.animations, still: { fps: 2, frames: 3, loop: true, ease: 'step', poses: [], tracks: {}, events: [] } } }
    const sheet = c.composeSheet(r)
    expect(sheet.clips.still!.frames).toEqual([0, 0, 0])
    // 0, 45, 90 degrees, then back through 45 (the same frame, stored once) to 0.
    const swing = sheet.clips.swing!.frames
    expect(new Set(swing).size).toBe(3)
    expect(swing[3]).toBe(swing[1])
    expect(sheet.clips.swing!.events).toEqual([[1, 'tick']])
    expect(sheet.clips.swing!.parts[2]!.arm!.angle).toBeCloseTo(90)
    expect(sheet.pivot).toEqual([0.5, 0])
    // A second call reuses every animation that did not change.
    const again = c.composeSheet(r)
    expect(again.stats.composed).toEqual([])
    const changed = c.composeSheet({ ...r, animations: { ...r.animations, swing: { ...r.animations.swing!, fps: 8 } } })
    expect(changed.stats.composed).toEqual(['swing'])
    expect(hashImage(again.image)).toBe(hashImage(sheet.image))
  })

  it('packs a single identical sheet when work pauses between clips', () => {
    const animations = { ...ARM.animations, second: ARM.animations.swing!, third: ARM.animations.swing! }
    const expected = new RigComposer(lookup).composeSheet(ARM, animations)
    const composer = new RigComposer(lookup)
    const steps = composer.composeSheetSteps(ARM, animations, {})
    for (const _name of Object.keys(animations)) expect(steps.next().done).toBe(false)
    const result = steps.next()
    expect(result.done).toBe(true)
    expect(result.value).toEqual({ ...expected, stats: { ...expected.stats, ms: expect.any(Number) } })
    expect(composer.composeSheet(ARM, animations).stats.composed).toEqual([])
  })

  it('turns normals with their part', () => {
    const flat = art(['cc', 'cc'], PAL)
    const right: PixelImage = { width: 2, height: 2, data: new Uint8ClampedArray([255, 128, 128, 255, 255, 128, 128, 255, 255, 128, 128, 255, 255, 128, 128, 255]) }
    const r = rig({ size: [6, 6], origin: [3, 3], parts: [{ name: 'p', image: 'c', normalMap: 'n', pivot: [1, 1] }] })
    const c = new RigComposer((s) => (s === 'n' ? right : flat))
    const pose = restPose(r)
    pose.p!.rot = 90
    const n = c.compose(r, pose).normal!
    const i = (3 * 6 + 3) * 4
    // A normal pointing right, turned 90 degrees clockwise on screen, points down (green low).
    expect(n.data[i + 1]!).toBeLessThan(40)
    expect(Math.abs(n.data[i]! - 128)).toBeLessThan(10)
  })

  it('solves two-bone IK so a foot lands on its target and stays planted when the body moves', () => {
    const leg = rig({
      size: [20, 20],
      origin: [10, 20],
      parts: [
        { name: 'torso', image: 'bar', pivot: [1, 4], at: [0, -8] },
        { name: 'thigh', parent: 'torso', image: 'bar', pivot: [1, 0], at: [0, 0] },
        { name: 'shin', parent: 'thigh', image: 'bar', pivot: [1, 0], at: [0, 4] },
        { name: 'foot', parent: 'shin', image: '', at: [0, 4] },
      ],
    })
    const c = new RigComposer(lookup)
    const rest = c.place(leg, restPose(leg))
    const pose = restPose(leg)
    pose.torso!.y = 2
    pose.shin!.reach = [0, 0]
    const placed = c.place(leg, pose)
    expect(placed.foot!.pivot[0]).toBeCloseTo(rest.foot!.pivot[0], 0)
    expect(placed.foot!.pivot[1]).toBeCloseTo(rest.foot!.pivot[1], 0)
    expect(Math.abs(placed.thigh!.angle)).toBeGreaterThan(5)
  })
})

describe('editing and merging', () => {
  it('adds, renames (animations follow) and removes parts', () => {
    let r = addPart(ARM, { name: 'hand', parent: 'arm', image: 'bar' })
    expect(r.parts.map((p) => p.name)).toEqual(['torso', 'arm', 'hand'])
    r = renamePart(r, 'arm', 'armFront')
    expect(r.parts[2]!.parent).toBe('armFront')
    expect(Object.keys(r.animations.swing!.tracks)).toEqual(['armFront'])
    r = removeParts(r, ['armFront'])
    expect(r.parts.find((p) => p.name === 'hand')!.parent).toBe('torso')
    expect(r.animations.swing!.tracks).toEqual({})
    expect(() => updatePart(r, 'torso', { parent: 'hand' })).toThrow(/own child/)
    expect(() => addPart(r, { name: 'x', parent: 'nope' })).toThrow(/does not exist/)
  })

  it('writes poses and tracks', () => {
    let r = setPoses(ARM, 'swing', [{ f: 3, parts: { arm: { rot: 45 }, torso: { y: 1 } } }])
    expect(r.animations.swing!.poses).toHaveLength(1)
    r = setTrack(r, 'swing', 'torso', 'x', [[0, 1]])
    expect(r.animations.swing!.tracks.torso!.x).toEqual([[0, 1]])
    r = setTrack(r, 'swing', 'torso', 'x', [])
    expect(r.animations.swing!.tracks.torso).toBeUndefined()
  })

  it('merges an outside edit with unsaved edits, part by part and animation by animation', () => {
    const ours = updatePart(ARM, 'torso', { order: 5 })
    const theirs = { ...ARM, animations: { ...ARM.animations, wave: ARM.animations.swing! } }
    const merged = mergeRigs(ARM, ours, theirs)
    expect(merged.parts[0]!.order).toBe(5)
    expect(Object.keys(merged.animations)).toEqual(['swing', 'wave'])
    // Both changed the same part: the file wins.
    const theirs2 = updatePart(ARM, 'torso', { order: 9 })
    expect(mergeRigs(ARM, ours, theirs2).parts[0]!.order).toBe(9)
    // They removed an animation.
    const gone = { ...ARM, animations: {} }
    expect(mergeRigs(ARM, ours, gone).animations).toEqual({})
  })
})

describe('sharing animations', () => {
  it('renames parts, scales offsets and reach but not rotations; the rig\'s own win', () => {
    const anim = rig({ animations: { a: { poses: [{ f: 0, parts: { legL: { rot: 10, x: 1, reach: [2, -1] } } }] } } }).animations.a!
    const moved = retargetAnimation(anim, { legL: 'thighFront' }, 2)
    expect(moved.poses[0]!.parts.thighFront).toEqual({ rot: 10, x: 2, reach: [4, -2] })
    const r = rig({ use: [{ file: 'set.anims.json', only: ['a'] }], animations: { b: anim } })
    const all = resolveAnimations(r, () => ({ animations: { a: anim, c: anim } }))
    expect(Object.keys(all)).toEqual(['a', 'b'])
  })
})

describe('starter motions', () => {
  const body = rig({
    size: [32, 32],
    parts: [
      { name: 'torso', pivot: [3, 6], at: [0, -8] },
      { name: 'head', parent: 'torso', at: [0, -6] },
      { name: 'armFront', parent: 'torso', at: [1, -5] },
      { name: 'armBack', parent: 'torso', at: [-1, -5] },
      { name: 'thighFront', parent: 'torso', at: [1, 0] },
      { name: 'shinFront', parent: 'thighFront', at: [0, 4] },
      { name: 'footFront', parent: 'shinFront', at: [0, 4] },
      { name: 'thighBack', parent: 'torso', at: [-1, 0] },
      { name: 'shinBack', parent: 'thighBack', at: [0, 4] },
      { name: 'footBack', parent: 'shinBack', at: [0, 4] },
      { name: 'cape1', parent: 'torso', at: [-2, -6] },
      { name: 'cape2', parent: 'cape1', at: [0, 4] },
    ],
  })

  it('fit the body: strides from the leg length, planted feet, secondary chains, events and speed', () => {
    const m = measureBody(body)
    expect(m.leg).toBe(8)
    expect(m.chains).toEqual([['cape1', 'cape2']])
    const motions = starterMotions(body)
    expect(Object.keys(motions)).toEqual(['idle', 'walk', 'run', 'jump', 'fall', 'land', 'attack', 'cast', 'hurt', 'die'])
    const walk = motions.walk!
    expect(walk.events).toEqual([[0, 'footstep'], [4, 'footstep']])
    expect(walk.speed).toBeGreaterThan(0)
    // The planted foot moves back at constant speed while the other swings.
    const reach = walk.poses.map((p) => (p.parts.shinFront as { reach: [number, number] }).reach)
    expect(reach.slice(0, 4).map((r) => r[1])).toEqual([0, 0, 0, 0])
    expect(reach[0]![0]).toBeGreaterThan(reach[3]![0])
    expect(walk.poses[1]!.parts.cape2).toBeDefined()
    for (const anim of Object.values(motions)) expect(rigWarnings(body, { anim })).not.toContainEqual(expect.stringMatching(/does not have/))
    // A creature gets its own set.
    expect(Object.keys(motionsForRig(rig({ parts: [{ name: 'body' }, { name: 'legFrontNear', parent: 'body' }] })))).toEqual(['idle', 'walk', 'run'])
    expect(Object.keys(motionsForRig(rig({ parts: [{ name: 'body' }] })))).toEqual(['idle', 'hop', 'jump'])
  })
})

describe('from one flat sprite', () => {
  const SPRITE = art([
    '..oooo..',
    '.osssso.',
    '.osssso.',
    '..orro..',
    '.occcco.',
    'occsccco',
    'occsccco',
    '.occcco.',
    '.ogoogo.',
    '.ogoogo.',
    '.oo..oo.',
  ], PAL)

  it('splits by template, strips and redraws the outline, fills what parts hid, and recomposes the sprite at rest', () => {
    expect(detectOutline(SPRITE)).toBe('#1c1626')
    const split = splitSprite(SPRITE, { template: 'humanoid' })
    const names = split.parts.map((p) => p.name)
    expect(names).toEqual(expect.arrayContaining(['head', 'torso', 'thighBack', 'thighFront']))
    const images = Object.fromEntries(split.parts.map((p) => [p.name, p.image]))
    const r = rigFromSplit(split, Object.fromEntries(names.map((n) => [n, n])))
    const c = new RigComposer((s) => images[s as string] ?? null)
    const rest = c.compose(r, restPose(r), { normals: false }).color
    // Every pixel inside the outline comes back exactly where it was.
    const trim = (img: PixelImage) => rows(img, PAL).filter((l) => /[^.o]/.test(l)).map((l) => l.replace(/o/g, '.').replace(/^.+|.+$/g, ''))
    expect(trim(rest)).toEqual(trim(SPRITE))
    // Rotating the head exposes no hole: the torso continues under it.
    const checks = jointChecks(r, (s) => images[s as string] ?? null)
    expect(checks.find((j) => j.part === 'head')?.holes ?? 0).toBe(0)
    const text = describeRig(r, motionsForRig(r))
    expect(text).toContain('head [40]')
    expect(text).toContain('walk: 8 frames at 10 fps')
  })

  it('takes caller regions over the guesses', () => {
    const split = splitSprite(SPRITE, { template: 'humanoid', regions: { armFront: [[3, 5, 1, 2]] } })
    const arm = split.parts.find((p) => p.name === 'armFront')!
    expect(arm.image.width * arm.image.height).toBeGreaterThan(0)
  })
})

describe('pictures', () => {
  it('encodes and decodes PNG, and draws labelled contact sheets', async () => {
    // Layered characters use the pixel core's PNG codec.
    expect(sameImage(decodePng(encodePng(BAR)), BAR)).toBe(true)
    const sheet = contactSheet([{ image: BAR, label: '0 hit' }, { image: BAR, label: '1' }], { scale: 4, onion: true, title: 'test' })
    expect(sheet.width).toBeGreaterThan(16)
    expect(opaqueCount(sheet)).toBe(sheet.width * sheet.height)
  })
})

describe('animation layers', () => {
  it('plays an animation over another: its parts win, the base keeps running at its own pace', async () => {
    const { evaluateLayered } = await import('./evaluate')
    const r = rig({
      parts: [{ name: 'torso' }, { name: 'arm', parent: 'torso' }, { name: 'leg', parent: 'torso' }],
      animations: {
        run: { fps: 10, frames: 4, ease: 'linear', tracks: { leg: { rot: [[0, 0], [2, 40]] }, arm: { rot: [[0, 10]] } } },
        slash: { fps: 10, frames: 2, loop: false, ease: 'step', over: { animation: 'run' }, tracks: { arm: { rot: [[0, -90], [1, 90]] } } },
      },
    })
    const p = evaluateLayered(r, r.animations.slash!, 1, r.animations)
    expect(p.arm!.rot).toBe(90)
    expect(p.leg!.rot).toBe(20)
    const sheet = new RigComposer(() => BAR).composeSheet({ ...r, parts: r.parts.map((x) => ({ ...x, image: 'bar' })) })
    expect(sheet.clips.slash!.frames).toHaveLength(2)
  })
})

describe('motion quality', () => {
  const body = rig({
    size: [32, 32],
    parts: [
      { name: 'torso', image: 'bar', pivot: [1, 4], at: [0, -8] },
      { name: 'head', parent: 'torso', image: 'bar', at: [0, -6] },
      { name: 'armFront', parent: 'torso', image: 'bar', pivot: [1, 0], at: [1, -5] },
      { name: 'armBack', parent: 'torso', image: 'bar', pivot: [1, 0], at: [-1, -5] },
      { name: 'thighFront', parent: 'torso', image: 'bar', pivot: [1, 0], at: [1, 0] },
      { name: 'shinFront', parent: 'thighFront', image: 'bar', pivot: [1, 0], at: [0, 4] },
      { name: 'footFront', parent: 'shinFront', image: 'bar', pivot: [1, 0], at: [0, 4] },
      { name: 'thighBack', parent: 'torso', image: 'bar', pivot: [1, 0], at: [-1, 0] },
      { name: 'shinBack', parent: 'thighBack', image: 'bar', pivot: [1, 0], at: [0, 4] },
      { name: 'footBack', parent: 'shinBack', image: 'bar', pivot: [1, 0], at: [0, 4] },
      { name: 'tail1', parent: 'torso', image: 'bar', pivot: [1, 0], at: [-2, -2], spring: { stiffness: 0.3, damping: 0.2 } },
    ],
  })

  it('checks motion: starter motions pass; sliding feet, even attacks, jumping loops and timid poses are named', async () => {
    const { motionWarnings } = await import('./checks')
    const motions = motionsForRig(body, lookup)
    expect(motionWarnings(body, motions, lookup)).toEqual([])
    const walk = motions.walk!
    const broken = {
      walk: { ...walk, speed: walk.speed! * 3 },
      attack: { ...motions.attack!, holds: undefined },
      wave: rig({ animations: { wave: { fps: 8, frames: 4, ease: 'linear', tracks: { armFront: { rot: [[0, 0], [3, 120]] } } } } }).animations.wave!,
      nod: rig({ animations: { nod: { fps: 8, frames: 4, loop: false, ease: 'step', poses: [{ f: 0, parts: { head: 0 } }, { f: 1, parts: { head: 1 } }, { f: 2, parts: { head: 0 } }] } } }).animations.nod!,
    }
    const warnings = motionWarnings(body, broken, lookup).join('\n')
    expect(warnings).toMatch(/"walk": feet slide/)
    expect(warnings).toMatch(/"attack" has even timing/)
    expect(warnings).toMatch(/"wave" jumps when it loops/)
    expect(warnings).toMatch(/"nod": its key poses change the silhouette/)
  })

  it('holds stretch frames, and a spring part lags, overshoots and settles', () => {
    const composer = new RigComposer(lookup)
    const anim = rig({ animations: { turn: { fps: 10, frames: 12, loop: false, ease: 'step', holds: [3, 1], poses: [{ f: 0, parts: { torso: 0 } }, { f: 1, parts: { torso: 40 } }] } } }).animations.turn!
    const { poses, frameOfTick } = composer.animationTicks(body, anim, {})
    expect(frameOfTick.slice(0, 5)).toEqual([0, 0, 0, 1, 2])
    const tail = poses.map((p) => p.tail1!.rot)
    expect(tail.slice(0, 3)).toEqual([0, 0, 0])
    // The torso snaps 40 degrees at tick 3: the tail trails behind, swings past and comes back to rest.
    expect(Math.abs(tail[3]!)).toBeGreaterThan(5)
    expect(Math.sign(Math.min(...tail.slice(3)))).not.toBe(Math.sign(Math.max(...tail.slice(3))))
    expect(Math.abs(tail[tail.length - 1]!)).toBeLessThan(Math.abs(tail[3]!))
    const sheet = composer.composeSheet(body, { turn: anim })
    expect(sheet.clips.turn!.frames.length).toBe(frameOfTick.length)
  })
})

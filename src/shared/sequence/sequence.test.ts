import { describe, expect, it } from 'vitest'
import { checkSequence, looksLikeSequence, sequenceLength, sequenceOf, sequenceTargets, validateSequence, type SequenceComponent } from './format'
import { clipAt, keysPassed, sequenceTime, shotAt, valueAt } from './evaluate'
import { deleteKeys, ensureTrack, mergeSequencePatch, moveKeys, SequenceMergeError, setKey, setKeyFields, setLength, setLoop } from './edit'
import { entityValue, needsDirect, sameValue, withValue } from './scene-values'
import { validateScene } from '../scene'
import { mergeComponentPatch } from '../scene-ops'

const door: SequenceComponent = {
  length: 2,
  tracks: [
    { target: 'door', property: 'rotation', keys: [{ time: 0.8, value: [0, 90, 0], ease: 'linear' }] },
    { target: 'door', property: 'sound', keys: [{ time: 0, sound: 'builtin:door' }] },
  ],
}

describe('sequence format', () => {
  it('reads a sequence, sorts keys by time and resolves property names people use', () => {
    const r = validateSequence({ tracks: [{ target: 'lamp', property: 'brightness', keys: [{ time: 1, value: 2 }, { time: 0, value: 0 }] }] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.sequence.tracks[0]!.property).toBe('light.intensity')
    expect(r.sequence.tracks[0]!.keys.map((k) => k.time)).toEqual([0, 1])
    expect(sequenceLength(r.sequence)).toBe(1)
  })

  it('explains mistakes in plain words: properties, targets, key fields, eases, duplicate tracks', () => {
    const bad = (value: unknown) => {
      const r = validateSequence(value)
      expect(r.ok).toBe(false)
      return r.ok ? '' : r.error
    }
    expect(bad({ tracks: [{ target: 'a', property: 'wobble', keys: [] }] })).toMatch(/not a sequence property/)
    expect(bad({ tracks: [{ property: 'position', keys: [] }] })).toMatch(/needs `target`/)
    expect(bad({ tracks: [{ target: 'cam', property: 'camera', keys: [] }] })).toMatch(/has no `target`/)
    expect(bad({ tracks: [{ target: 'a', property: 'position', keys: [{ time: 0, value: 'up' }] }] })).toMatch(/tracks\.0\.keys\.0\.value/)
    expect(bad({ tracks: [{ target: 'a', property: 'position', keys: [{ time: 1, value: [0, 1, 0], ease: 'wobbly' }] }] })).toMatch(/no ease "wobbly"/)
    expect(bad({ tracks: [{ target: 'a', property: 'position', keys: [] }, { target: 'a', property: 'move', keys: [] }] })).toMatch(/already a position track/)
    expect(bad({ tracks: [{ property: 'camera', keys: [{ time: 0 }] }] })).toMatch(/camera key needs/)
    expect(bad({ tracks: [{ property: 'action', keys: [{ time: 0 }] }] })).toMatch(/action key needs/)
    expect(bad({ tracks: [{ property: 'wait', keys: [{ time: 0 }] }] })).toMatch(/wait key needs/)
  })

  it('is part of scenes; other data under `sequence` (old projects) stays untouched', () => {
    const scene = (sequence: unknown) => ({ format: 'foliage.scene', name: 'S', entities: [{ id: 's', components: { sequence } }] })
    const ok = validateScene(scene(door))
    expect(ok.ok).toBe(true)
    const custom = validateScene(scene({ step: 3, names: ['a'] }))
    expect(custom.ok).toBe(true)
    if (custom.ok) expect(custom.doc.entities[0]!.components.sequence).toEqual({ step: 3, names: ['a'] })
    expect(looksLikeSequence([1, 2])).toBe(false)
    const broken = validateScene(scene({ tracks: [{ property: 'position', keys: [] }] }))
    expect(broken.ok).toBe(false)
  })

  it('round-trips: what it reads, written and read again, is the same', () => {
    const r = validateSequence(door)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const again = validateSequence(JSON.parse(JSON.stringify(r.sequence)))
    expect(again).toEqual(r)
    expect(sequenceOf({ sequence: door })).toEqual(r.sequence)
  })

  it('names the objects it uses and says which are missing or unfit, without failing', () => {
    const seq: SequenceComponent = {
      tracks: [
        { target: 'gone', property: 'position', keys: [{ time: 1, value: [0, 1, 0] }] },
        { target: 'box', property: 'light.color', keys: [{ time: 1, value: '#ff0000' }] },
        { property: 'camera', keys: [{ time: 0, camera: 'box' }, { time: 1, follow: 'box', lookAt: 'nobody' }] },
        { property: 'action', keys: [{ time: 1, do: 'open', target: 'gate' }] },
      ],
    }
    expect(sequenceTargets(seq).sort()).toEqual(['box', 'gate', 'gone', 'nobody'])
    const problems = checkSequence(seq, [{ id: 'box', name: 'Box', components: { mesh: {} } }])
    const text = problems.map((p) => p.message).join('\n')
    expect(text).toMatch(/no object "gone"/)
    expect(text).toMatch(/“Box” has no light/)
    expect(text).toMatch(/“Box” has no camera/)
    expect(text).toMatch(/“Box” is not a Path/)
    expect(text).toMatch(/looks at there is no object "nobody"/)
    expect(text).toMatch(/acts on there is no object "gate"/)
  })
})

describe('sequence evaluation at time t', () => {
  const track = door.tracks[0]!
  it('goes from what the object had at the start to the first key, then holds', () => {
    expect(valueAt(track, 0, [0, 0, 0])).toEqual([0, 0, 0])
    expect(valueAt(track, 0.4, [0, 0, 0])).toEqual([0, 45, 0])
    expect(valueAt(track, 0.8, [0, 0, 0])).toEqual([0, 90, 0])
    expect(valueAt(track, 5, [0, 0, 0])).toEqual([0, 90, 0])
    // Without a start value the first key holds before it.
    expect(valueAt(track, 0.2)).toEqual([0, 90, 0])
  })

  it('eases into each key, keeps z from the start for [x, y], and mixes colors and numbers', () => {
    const pos = { target: 'a', property: 'position' as const, keys: [{ time: 0, value: [0, 0] as [number, number] }, { time: 1, value: [2, 4] as [number, number], ease: 'easeIn' }] }
    expect(valueAt(pos, 0.5, [9, 9, 3])).toEqual([0.5, 1, 3])
    const color = { target: 'l', property: 'light.color' as const, keys: [{ time: 0, value: '#000000' }, { time: 1, value: '#ffffff', ease: 'linear' }] }
    expect(valueAt(color, 0.5)).toBe('#808080')
    const scale = { target: 'a', property: 'scale' as const, keys: [{ time: 1, value: 2, ease: 'linear' }] }
    expect(valueAt(scale, 0.5, [1, 1, 1])).toEqual([1.5, 1.5, 1.5])
    // Overshooting eases stay inside a range (opacity never below 0).
    const fade = { target: 'a', property: 'opacity' as const, keys: [{ time: 0, value: 1 }, { time: 1, value: 0, ease: 'backOut' }] }
    for (let t = 0; t <= 1; t += 0.05) expect(valueAt(fade, t) as number).toBeGreaterThanOrEqual(0)
  })

  it('shows and hides at its keys (no in-between)', () => {
    const vis = { target: 'a', property: 'visible' as const, keys: [{ time: 1, value: false }, { time: 2, value: true }] }
    expect(valueAt(vis, 0.99, true)).toBe(true)
    expect(valueAt(vis, 1, true)).toBe(false)
    expect(valueAt(vis, 1.5, true)).toBe(false)
    expect(valueAt(vis, 2, true)).toBe(true)
  })

  it('cue keys happen once as the playhead passes them; keys at 0 need a start before 0', () => {
    const cues = { keys: [{ time: 0 }, { time: 0.5 }, { time: 1 }] }
    expect(keysPassed(cues, -1, 0)).toEqual([0])
    expect(keysPassed(cues, 0, 0.5)).toEqual([1])
    expect(keysPassed(cues, 0.5, 0.75)).toEqual([])
    expect(keysPassed(cues, 0.2, 2)).toEqual([1, 2])
  })

  it('camera shots: cut, travel a path over its seconds with an ease, look at, hand back', () => {
    const cam = {
      keys: [
        { time: 1, camera: 'cam1' },
        { time: 2, follow: 'route', seconds: 2, ease: 'linear', lookAt: 'door' },
        { time: 5, camera: 'game' },
      ],
    }
    expect(shotAt(cam, 0.5, 6).mode).toBe('game')
    expect(shotAt(cam, 1.5, 6)).toMatchObject({ mode: 'object', camera: 'cam1', key: 0 })
    expect(shotAt(cam, 3, 6)).toMatchObject({ mode: 'object', camera: 'cam1', follow: 'route', along: 0.5, lookAt: 'door' })
    expect(shotAt(cam, 4.5, 6).along).toBe(1)
    expect(shotAt(cam, 5, 6)).toMatchObject({ mode: 'game' })
    // A follow without a camera object uses the sequence's own camera; its time runs to the next key by default.
    const own = shotAt({ keys: [{ time: 0, follow: 'route', ease: 'linear' }, { time: 4, lookAt: 'door' }] }, 2, 10)
    expect(own).toMatchObject({ mode: 'own', follow: 'route', along: 0.5 })
  })

  it('animation clips: the last one started and how far in', () => {
    const anim = { keys: [{ time: 1, clip: 'wave' }, { time: 3, clip: 'bow', loop: true }] }
    expect(clipAt(anim, 0.5)).toBeNull()
    expect(clipAt(anim, 2)).toMatchObject({ clip: 'wave', time: 1, loop: false })
    expect(clipAt(anim, 3.5)).toMatchObject({ clip: 'bow', time: 0.5, loop: true })
  })

  it('wraps time when it loops and holds it at the ends otherwise', () => {
    expect(sequenceTime(2.5, 2, true)).toBeCloseTo(0.5)
    expect(sequenceTime(2.5, 2, false)).toBe(2)
    expect(sequenceTime(-1, 2, false)).toBe(0)
  })
})

describe('editing sequences by hand', () => {
  it('keys, moves, changes and deletes keys, marking them as set by hand', () => {
    let seq: SequenceComponent = { length: 2, tracks: [] }
    const made = ensureTrack(seq, 'door', 'position')
    seq = made.seq
    seq = setKey(seq, made.index, 0, { value: [0, 0, 0] }).seq
    const k = setKey(seq, made.index, 1, { value: [0, 2, 0] })
    seq = k.seq
    expect(seq.tracks[0]!.keys).toEqual([{ time: 0, value: [0, 0, 0], hand: true }, { time: 1, value: [0, 2, 0], hand: true }])
    // Keying at the same time replaces that key's value.
    seq = setKey(seq, made.index, 1.0004, { value: [0, 3, 0] }).seq
    expect(seq.tracks[0]!.keys).toHaveLength(2)
    expect(seq.tracks[0]!.keys[1]!.value).toEqual([0, 3, 0])
    // Moving keeps time order and says where the keys went; never before 0.
    const moved = moveKeys(seq, [{ track: 0, key: 1 }], -5)
    expect(moved.seq.tracks[0]!.keys.map((k) => k.time)).toEqual([0])
    const later = moveKeys(seq, [{ track: 0, key: 0 }], 1.5)
    expect(later.seq.tracks[0]!.keys.map((k) => k.time)).toEqual([1, 1.5])
    expect(later.refs).toEqual([{ track: 0, key: 1 }])
    seq = setKeyFields(seq, [{ track: 0, key: 1 }], { ease: 'bounceOut' })
    expect(seq.tracks[0]!.keys[1]!.ease).toBe('bounceOut')
    seq = deleteKeys(seq, [{ track: 0, key: 0 }])
    expect(seq.tracks[0]!.keys).toHaveLength(1)
    expect(setLength(seq, 4.25).length).toBe(4.25)
    expect(setLoop(seq, true).loop).toBe(true)
    expect('loop' in setLoop(setLoop(seq, true), false)).toBe(false)
    expect(validateSequence(seq).ok).toBe(true)
  })

  it('reads and shows property values on scene objects', () => {
    const lamp = { transform: { position: [1, 2, 3] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, enabled: true, components: { light: { kind: 'point', intensity: 2, color: '#ffcc88' } } }
    expect(entityValue(lamp, 'light.intensity')).toBe(2)
    expect(entityValue(lamp, 'position')).toEqual([1, 2, 3])
    expect(entityValue(lamp, 'color')).toBeUndefined()
    const shown = withValue(lamp, 'light.intensity', 0.5)
    expect((shown.components.light as { intensity: number }).intensity).toBe(0.5)
    expect(lamp.components.light.intensity).toBe(2)
    expect(withValue(lamp, 'visible', true)).toBe(lamp)
    expect(needsDirect({ components: { mesh: {} } }, 'opacity')).toBe(true)
    expect(needsDirect({ components: { sprite: {} } }, 'opacity')).toBe(false)
    expect(sameValue([1, 2, 3], [1, 2, 3.0000000001])).toBe(true)
  })
})

describe("the AI's edits merge with the user's", () => {
  const handMade: SequenceComponent = {
    length: 3,
    tracks: [
      { target: 'door', property: 'rotation', keys: [{ time: 1.2, value: [0, 90, 0], ease: 'backOut', hand: true }] },
      { target: 'lamp', property: 'light.intensity', keys: [{ time: 0, value: 0 }, { time: 1, value: 3 }] },
    ],
  }

  it('changes only the tracks it names; others (and hand keys) stay', () => {
    const out = mergeSequencePatch(handMade, { loop: true, tracks: [{ target: 'lamp', property: 'light.intensity', keys: [{ time: 0, value: 0 }, { time: 0.5, value: 5 }] }, { property: 'sound', keys: [{ time: 0, sound: 'builtin:door' }] }] })
    const r = validateSequence(out)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.sequence.loop).toBe(true)
    expect(r.sequence.tracks[0]).toEqual(handMade.tracks[0])
    expect(r.sequence.tracks[1]!.keys[1]).toEqual({ time: 0.5, value: 5 })
    expect(r.sequence.tracks[2]!.property).toBe('sound')
  })

  it("refuses to undo the user's hand timing, naming the key, unless the track says force", () => {
    const stale = { tracks: [{ target: 'door', property: 'rotation', keys: [{ time: 0.8, value: [0, 90, 0], ease: 'backOut' }] }] }
    expect(() => mergeSequencePatch(handMade, stale)).toThrow(SequenceMergeError)
    expect(() => mergeSequencePatch(handMade, stale)).toThrow(/key at 1.2 s is missing/)
    expect(() => mergeSequencePatch(handMade, { tracks: [{ target: 'door', property: 'rotation', keys: [{ time: 1.2, value: [0, 45, 0], ease: 'backOut' }] }] })).toThrow(/value \[0,90,0\] → \[0,45,0\]/)
    expect(() => mergeSequencePatch(handMade, { tracks: [{ target: 'door', property: 'rotation', remove: true }] })).toThrow(/set by hand/)
    const forced = mergeSequencePatch(handMade, { tracks: [{ ...stale.tracks[0], force: true }] })
    expect((forced.tracks as SequenceComponent['tracks'])[0]!.keys).toEqual([{ time: 0.8, value: [0, 90, 0], ease: 'backOut' }])
  })

  it('accepts the hand keys sent back as they are (keeping their mark) next to new ones', () => {
    const out = mergeSequencePatch(handMade, { tracks: [{ target: 'door', property: 'rotation', keys: [{ time: 1.2, value: [0, 90, 0], ease: 'backOut' }, { time: 2.5, value: [0, 0, 0] }] }] })
    const keys = (out.tracks as SequenceComponent['tracks'])[0]!.keys
    expect(keys[0]).toEqual({ time: 1.2, value: [0, 90, 0], ease: 'backOut', hand: true })
    expect(keys[1]).toEqual({ time: 2.5, value: [0, 0, 0] })
  })

  it('goes through update_entity’s component merge', () => {
    const merged = mergeComponentPatch({ sequence: handMade } as never, { sequence: { tracks: [{ target: 'lamp', property: 'light.intensity', remove: true }] } })
    expect(((merged.sequence as SequenceComponent).tracks).map((t) => t.target)).toEqual(['door'])
    expect(() => mergeComponentPatch({ sequence: handMade } as never, { sequence: { tracks: [{ target: 'door', property: 'rotation', keys: [] }] } })).toThrow(/set these sequence keys by hand/)
  })
})

describe('the file check (what the AI reads after writing a scene file)', () => {
  it('names the sequence field that is wrong and where to read about it', async () => {
    const { checkProjectFile } = await import('../file-check')
    const scene = { format: 'foliage.scene', name: 'S', entities: [{ id: 's', components: { sequence: { tracks: [{ target: 'door', property: 'rotation', keys: [{ time: 1, value: [0, 90, 0], ease: 'springy' }] }] } } }] }
    const message = checkProjectFile('scenes/main.scene.json', JSON.stringify(scene))
    expect(message).toMatch(/not a valid scene/)
    expect(message).toMatch(/sequence/)
    expect(message).toMatch(/no ease "springy"/)
    const ok = { ...scene, entities: [{ id: 's', components: { sequence: door } }] }
    expect(checkProjectFile('scenes/main.scene.json', JSON.stringify(ok))).toBeNull()
  })
})

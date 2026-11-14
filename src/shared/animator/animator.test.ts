import { describe, expect, it } from 'vitest'
import ual1 from '../../../resources/motion-packs/quaternius-ual1/index.json'
import ual2 from '../../../resources/motion-packs/quaternius-ual2/index.json'
import { LEGACY } from '../naming'
import { animatorFileText, animatorPathFor, assignClips, parseAnimatorFile, type ClipCandidate } from './index'

const pack = (index: { clips: (Omit<ClipCandidate, 'available'> & { file: string })[] }, id: string): ClipCandidate[] =>
  index.clips.map((c) => ({ ...c, available: false, source: `pack:${id}/${c.file}#${c.name}` }))

describe('automatic clip assignment', () => {
  it('fills every situation from the two bundled packs (in place, not root motion)', () => {
    const a = assignClips([...pack(ual1 as never, 'quaternius-ual1'), ...pack(ual2 as never, 'quaternius-ual2')])
    expect(a.clips).toEqual({
      idle: ['Idle_Loop'],
      walk: ['Walk_Loop'],
      run: ['Jog_Fwd_Loop'],
      sprint: ['Sprint_Loop'],
      jump: ['Jump_Start'],
      fall: ['Jump_Loop'],
      land: ['Jump_Land'],
      attack: ['Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C'],
      hit: ['Hit_Chest', 'Hit_Head'],
      death: ['Death01'],
      roll: ['Roll'],
      crouch: ['Crouch_Idle_Loop'],
      sneak: ['Crouch_Fwd_Loop'],
      cast: ['Spell_Simple_Shoot'],
      interact: ['Interact'],
      swimIdle: ['Swim_Idle_Loop'],
      swim: ['Swim_Fwd_Loop'],
      walkBack: [],
      strafeLeft: [],
      strafeRight: [],
    })
    // The in-place files are chosen over the root-motion ones.
    for (const name of ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Roll']) expect(a.picked[name]!.source).not.toMatch(/_RM\.glb$/)
    expect(a.warnings).toEqual([])
    expect(a.needs).toHaveLength(20) // 17 situations, 3 attacks and 2 hits
  })

  it('uses what the model has before pack clips, and one pack alone', () => {
    const own: ClipCandidate[] = [{ name: 'Idle', available: true }, { name: 'Walk', available: true }]
    const a = assignClips([...own, ...pack(ual1 as never, 'quaternius-ual1')])
    expect(a.clips.idle).toEqual(['Idle'])
    expect(a.clips.walk).toEqual(['Walk'])
    expect(a.clips.run).toEqual(['Jog_Fwd_Loop'])
    expect(a.clips.attack).toEqual(['Punch_Cross', 'Punch_Jab'])
    expect(a.needs.map((n) => n.name)).not.toContain('Idle_Loop')
  })

  it('reads plain names without facts (a Mixamo download, the procedural hero)', () => {
    const names = ['Idle', 'Walking', 'Running', 'Fast Run', 'Jumping', 'Falling Idle', 'Hard Landing', 'Punching', 'Hit Reaction', 'Dying', 'Crouch Idle', 'Crouched Walking', 'Left Strafe Walking', 'Right Strafe Walking', 'Walking Backwards']
    const a = assignClips(names.map((name) => ({ name, available: true, loops: !/jump|land|punch|hit|dying/i.test(name) })))
    expect(a.clips.idle).toEqual(['Idle'])
    expect(a.clips.walk).toEqual(['Walking'])
    expect(a.clips.run).toEqual(['Running'])
    expect(a.clips.sprint).toEqual(['Fast Run'])
    expect(a.clips.jump).toEqual(['Jumping'])
    expect(a.clips.fall).toEqual(['Falling Idle'])
    expect(a.clips.land).toEqual(['Hard Landing'])
    expect(a.clips.attack).toEqual(['Punching'])
    expect(a.clips.hit).toEqual(['Hit Reaction'])
    expect(a.clips.death).toEqual(['Dying'])
    expect(a.clips.crouch).toEqual(['Crouch Idle'])
    expect(a.clips.sneak).toEqual(['Crouched Walking'])
    expect(a.clips.strafeLeft).toEqual(['Left Strafe Walking'])
    expect(a.clips.strafeRight).toEqual(['Right Strafe Walking'])
    expect(a.clips.walkBack).toEqual(['Walking Backwards'])
    const hero = assignClips(['Idle', 'Walk', 'Run', 'Jump', 'Wave'].map((name) => ({ name, available: true })))
    expect(hero.clips.jump).toEqual(['Jump'])
    expect(hero.warnings).toEqual(['No attack animation found: attacking does nothing on screen.', 'No death animation found: the character will just stop.'])
  })

  it('lets the animator file choose, turn off and add actions, and says what is wrong in plain words', () => {
    const own = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Punch_Jab', 'Wave', 'Death01'].map((name) => ({ name, available: true }))
    const a = assignClips(own, {
      clips: { attack: 'punch_jab', roll: '', wave: 'Wave', jump: 'Big_Leap' },
      actions: { wave: { body: 'upper' } },
    })
    expect(a.clips.attack).toEqual(['Punch_Jab'])
    expect(a.how.attack).toBe('set')
    expect(a.how.roll).toBe('off')
    expect(a.actions.wave).toEqual({ body: 'upper', clips: ['Wave'] })
    expect(a.warnings).toContain('"Big_Leap" (set for Jumping) is not one of the character\'s animations.')
    const none = assignClips([])
    expect(none.warnings).toContain('No walking or running animation found: the character will slide around.')
    expect(none.warnings).toContain('No jump animation found: it will use the standing one.')
    const noJump = assignClips(own.filter((c) => c.name !== 'Big_Leap'))
    expect(noJump.fallbacks.jump).toBe('idle')
  })

  it('reads and writes the animator file next to the model', () => {
    expect(animatorPathFor('assets/models/knight.glb')).toBe('assets/models/knight.animator.json')
    const parsed = parseAnimatorFile('{ "clips": { "attack": ["A", "B"] }, "fade": 0.15, "speeds": { "run": 5 } }')
    expect(parsed.ok && parsed.file).toEqual({ format: 'foliage.animator', clips: { attack: ['A', 'B'] }, fade: 0.15, speeds: { run: 5 } })
    expect(parseAnimatorFile('{ "clip": {} }')).toMatchObject({ ok: false })
    expect(parseAnimatorFile('nope')).toMatchObject({ ok: false })
    expect(animatorFileText({ clips: { idle: 'Idle' }, actions: {} })).toBe('{\n  "format": "foliage.animator",\n  "clips": {\n    "idle": "Idle"\n  }\n}\n')
    const old = parseAnimatorFile(JSON.stringify({ format: LEGACY.formatPrefix + 'animator', clips: {} }))
    expect(old.ok && old.file.format).toBe('foliage.animator')
  })
})

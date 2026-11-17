import { describe, expect, it } from 'vitest'
import { airPose, clipForFacing, facingFromVector, parseAnimationName, planAnimations } from './animations'

describe('2D animation matching', () => {
  it('reads words and directions out of many naming styles', () => {
    expect(parseAnimationName('walk')).toMatchObject({ words: ['walk'], direction: null })
    expect(parseAnimationName('Walking')).toMatchObject({ words: ['walking'], direction: null })
    expect(parseAnimationName('move_down')).toMatchObject({ words: ['move'], direction: 'down' })
    expect(parseAnimationName('walk-s')).toMatchObject({ words: ['walk'], direction: 'down' })
    expect(parseAnimationName('WalkUp')).toMatchObject({ words: ['walk'], direction: 'up' })
    expect(parseAnimationName('run@left')).toMatchObject({ words: ['run'], direction: 'left' })
    expect(parseAnimationName('walk_down_left')).toMatchObject({ words: ['walk'], direction: 'down-left' })
    expect(parseAnimationName('Idle_Side_02')).toMatchObject({ words: ['idle'], direction: 'side' })
    // A single letter only counts as a direction at the end.
    expect(parseAnimationName('s_walk')).toMatchObject({ words: ['s', 'walk'], direction: null })
  })

  it('picks the conventional names of a platformer sheet', () => {
    const plan = planAnimations(['idle', 'run', 'jump', 'fall', 'land', 'attack', 'cast', 'hurt', 'die'])
    expect(plan.idle).toMatchObject({ animation: 'idle', how: 'auto' })
    expect(plan.run).toMatchObject({ animation: 'run', how: 'auto' })
    // No walk: it runs.
    expect(plan.walk).toMatchObject({ animation: 'run', how: 'fallback', from: 'run' })
    expect(plan.jump.animation).toBe('jump')
    expect(plan.fall.animation).toBe('fall')
    expect(plan.land.animation).toBe('land')
    expect(plan.hurt.animation).toBe('hurt')
    expect(plan.die.animation).toBe('die')
    expect(plan.climb).toMatchObject({ animation: 'idle', how: 'fallback' })
  })

  it('is generous about synonyms and cases', () => {
    const plan = planAnimations(['Breathing', 'Walking', 'Sprint', 'JumpUp', 'Jump_Fall', 'Ladder', 'Wall_Slide', 'Roll', 'Ouch'])
    expect(plan.idle.animation).toBe('Breathing')
    expect(plan.walk.animation).toBe('Walking')
    expect(plan.run.animation).toBe('Sprint')
    expect(plan.jump.animation).toBe('JumpUp')
    expect(plan.fall.animation).toBe('Jump_Fall')
    expect(plan.climb.animation).toBe('Ladder')
    expect(plan.wallSlide.animation).toBe('Wall_Slide')
    expect(plan.dash.animation).toBe('Roll')
    expect(plan.hurt.animation).toBe('Ouch')
  })

  it('finds directional sets named by the art, mirroring the missing side', () => {
    const plan = planAnimations(['idle_down', 'idle_up', 'idle_side', 'walk_down', 'walk_up', 'walk_right'])
    expect(plan.walk.facings).toEqual({ down: { clip: 'walk_down', flip: false }, up: { clip: 'walk_up', flip: false }, right: { clip: 'walk_right', flip: false }, left: { clip: 'walk_right', flip: true } })
    expect(plan.idle.facings!.left).toEqual({ clip: 'idle_side', flip: true })
    expect(plan.idle.facings!.right).toEqual({ clip: 'idle_side', flip: false })
    // A diagonal falls back to its side.
    expect(clipForFacing(plan.walk.facings!, 'down-left')).toEqual({ clip: 'walk_right', flip: true })
    expect(clipForFacing(plan.walk.facings!, 'up-right')).toEqual({ clip: 'walk_right', flip: false })
  })

  it('folds the sheet’s own direction clips ("walk@down") into one animation', () => {
    const plan = planAnimations(['idle@down', 'idle@up', 'walk@down', 'walk@up', 'walk@right', '_rest@down'], { directions: ['down', 'up', 'right', 'left'] })
    expect(plan.walk).toMatchObject({ animation: 'walk', facings: null, how: 'auto' })
    expect(plan.idle.animation).toBe('idle')
  })

  it('follows the user’s choices, including none', () => {
    const plan = planAnimations(['idle', 'walk', 'run', 'special'], { choices: { run: 'special', jump: '-', walk: '' } })
    expect(plan.run).toMatchObject({ animation: 'special', how: 'set' })
    expect(plan.jump).toMatchObject({ animation: '', how: 'off' })
    expect(plan.walk).toMatchObject({ animation: 'walk', how: 'auto' })
    // A fall without its own animation does not borrow the switched-off jump.
    expect(plan.fall).toMatchObject({ animation: 'idle', how: 'fallback' })
  })

  it('plans nothing for a sprite without animations', () => {
    const plan = planAnimations([])
    expect(plan.idle.how).toBe('missing')
    expect(plan.walk.how).toBe('missing')
  })

  it('turns a movement into 4 or 8 facings', () => {
    expect(facingFromVector(1, 0, false)).toBe('right')
    expect(facingFromVector(0, -1, false)).toBe('down')
    expect(facingFromVector(-0.7, 0.7, true)).toBe('up-left')
    expect(facingFromVector(-0.7, 0.75, false)).toBe('up')
    expect(facingFromVector(0.75, -0.7, false)).toBe('right')
  })
})

describe('the in-air pose when the art has no jump or fall', () => {
  it('holds a run frame (a stride rising, half way falling), else a walk frame, for any naming style', () => {
    // Kit characters before their jump art, pixel-studio sheets, imported sheets: only ground animations.
    expect(airPose(planAnimations(['idle', 'walk', 'run', 'attack']), 'jump')).toEqual({ from: 'run', at: 0.25 })
    expect(airPose(planAnimations(['idle', 'walk', 'run']), 'fall')).toEqual({ from: 'run', at: 0.5 })
    expect(airPose(planAnimations(['Idle', 'Walking']), 'fall')).toEqual({ from: 'walk', at: 0.5 })
    expect(airPose(planAnimations(['stand_down', 'walk_down', 'walk_side', 'walk_up']), 'jump')).toEqual({ from: 'walk', at: 0.25 })
    // Sheets turned by their own directions ("run@right") plan like plain names.
    expect(airPose(planAnimations(['idle@right', 'run@right'], { directions: ['right'] }), 'jump')).toEqual({ from: 'run', at: 0.25 })
    // A wall slide with nothing for it either falls back the same way.
    expect(airPose(planAnimations(['idle', 'run']), 'wallSlide')).toEqual({ from: 'run', at: 0.5 })
  })

  it('leaves art that has a jump or a fall (even only one of them) and the user\'s choices alone', () => {
    expect(airPose(planAnimations(['idle', 'run', 'jump']), 'jump')).toBeNull()
    // Only a fall: the planner uses it for jumping too.
    const onlyFall = planAnimations(['idle', 'run', 'fall'])
    expect(onlyFall.jump.animation).toBe('fall')
    expect(airPose(onlyFall, 'jump')).toBeNull()
    // The user turned jumping off, or chose an animation for it: kept.
    expect(airPose(planAnimations(['idle', 'run'], { choices: { jump: '-' } }), 'jump')).toBeNull()
    expect(airPose(planAnimations(['idle', 'run', 'hurt'], { choices: { jump: 'hurt' } }), 'jump')).toBeNull()
    // Nothing to hold (only a standing pose, or the run turned off): the old behavior (standing).
    expect(airPose(planAnimations(['idle']), 'jump')).toBeNull()
    expect(airPose(planAnimations([]), 'fall')).toBeNull()
    expect(airPose(planAnimations(['idle', 'run'], { choices: { run: '-' } }), 'jump')).toBeNull()
  })
})

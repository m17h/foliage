/** The stage holds mid-air effects off its floor, measured from the effect (never a list of ids), and swings blades. */
import { describe, expect, it } from 'vitest'
import { builtinEffect } from '@shared/effects/library'
import { stageLift } from './stage-lift'
import { motionMatrix, motionTurn, stageMotionKind, SWING_SPEED } from './stage-time'

const lift = (id: string) => stageLift(builtinEffect(id)!)

describe('stage lift', () => {
  it('raises hits and pickups that spread every way from their middle', () => {
    for (const id of ['hit', 'hurt', 'crit-hit', 'coin-pickup', 'electric-hit']) expect(lift(id), id).toBeGreaterThan(0.2)
  })

  it('keeps on the ground what belongs there: fires, dust, splashes, beams, trails, effects raised by their own offsets', () => {
    for (const id of ['campfire', 'torch', 'brazier', 'footstep-dust', 'jump-dust', 'land-dust', 'dust-puff', 'impact', 'explosion', 'smoke-bomb', 'defeat-puff', 'loot-beam', 'laser', 'sword-swing', 'dash']) expect(lift(id), id).toBe(0)
  })

  it('never lifts by more than most of its size', () => {
    for (const id of ['thruster', 'hit-spark', 'slash']) expect(lift(id), id).toBeLessThanOrEqual(builtinEffect(id)!.extent * 0.75 + 0.05)
  })
})

describe('stage motion', () => {
  it('knows what shows only while it moves, and how to move it', () => {
    expect(stageMotionKind(builtinEffect('sword-swing')!)).toBe('swing')
    expect(stageMotionKind(builtinEffect('dash-trail')!)).toBe('line')
    expect(stageMotionKind(builtinEffect('speed-lines')!)).toBe('line')
    expect(stageMotionKind(builtinEffect('fireball')!)).toBe('line')
    expect(stageMotionKind(builtinEffect('campfire')!)).toBeNull()
    expect(stageMotionKind(builtinEffect('torch')!)).toBeNull()
  })

  it('a swing holds raised, sweeps down through the front, holds, and sweeps back', () => {
    const swing = { path: 'swing' as const, speed: SWING_SPEED, span: 0 }
    const half = (100 * Math.PI) / 180
    expect(motionTurn(swing, 0)).toBeCloseTo(half, 6)
    const sweep = (200 * Math.PI) / 180 / SWING_SPEED
    const hold = Math.max(0.25, sweep * 1.2)
    expect(motionTurn(swing, hold / 2 + sweep / 2)).toBeCloseTo(0, 6)
    expect(motionTurn(swing, hold / 2 + sweep + 0.01)).toBeCloseTo(-half, 6)
    expect(motionTurn(swing, 2 * (sweep + hold) + 0.01)).toBeCloseTo(half, 6)
    // It turns in place: the matrix turns round Z and does not move.
    const m = motionMatrix(swing, hold / 2 + sweep / 2, true, 0.5)
    expect(m[12]).toBe(0)
    expect(m[13]).toBe(0.5)
    expect(motionTurn({ path: 'line', speed: 4, span: 3 }, 1)).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { airCutoff, chooseVictim, DEFAULT_VOLUMES, distanceGain, DUCK_LEVEL, groupLevel, muffleGain, offscreenDistance, pan2d, pickVariant, randomizePlay, stepDuck, voiceScore, type VoiceRank } from './mixer'

describe('distance', () => {
  it('is full up close, falls with distance and is silent at the radius', () => {
    expect(distanceGain(0, 20)).toBe(1)
    expect(distanceGain(1, 20)).toBe(1)
    const a = distanceGain(5, 20)
    const b = distanceGain(10, 20)
    expect(a).toBeLessThan(1)
    expect(b).toBeLessThan(a)
    expect(distanceGain(19.9, 20)).toBeLessThan(0.01)
    expect(distanceGain(20, 20)).toBe(0)
    expect(distanceGain(30, 20)).toBe(0)
    // About -6 dB per doubling (a little gentler) before the fade at the edge.
    expect(20 * Math.log10(distanceGain(4, 20) / distanceGain(2, 20))).toBeGreaterThan(-6)
    expect(20 * Math.log10(distanceGain(4, 20) / distanceGain(2, 20))).toBeLessThan(-3)
  })

  it('dulls far and muffled sounds', () => {
    expect(airCutoff(0, 30)).toBe(20000)
    expect(airCutoff(30, 30)).toBeLessThan(4000)
    expect(airCutoff(5, 30, 1)).toBeLessThan(airCutoff(5, 30, 0) * 0.2)
    expect(muffleGain(1)).toBeLessThan(0.5)
    expect(muffleGain(0)).toBe(1)
  })
})

describe('2D', () => {
  it('pans by screen position and measures from the edge of the view', () => {
    expect(pan2d(0, 0, 10)).toBe(0)
    expect(pan2d(10, 0, 10)).toBeGreaterThan(0.6)
    expect(pan2d(-30, 0, 10)).toBe(-0.8)
    expect(offscreenDistance(5, 2, 0, 0, 10, 6)).toBe(0)
    expect(offscreenDistance(14, 0, 0, 0, 10, 6)).toBe(4)
  })
})

describe('the mix', () => {
  it('multiplies master and group volumes; music and ambience follow the duck', () => {
    const v = { ...DEFAULT_VOLUMES, master: 0.5, music: 0.5 }
    expect(groupLevel(v, 'music', 1)).toBeCloseTo(0.25)
    expect(groupLevel(v, 'music', DUCK_LEVEL)).toBeCloseTo(0.25 * DUCK_LEVEL)
    expect(groupLevel(v, 'effects', DUCK_LEVEL)).toBeCloseTo(0.5)
    expect(groupLevel({ ...v, master: 3 }, 'effects', 1)).toBe(1)
  })

  it('ducks fast and comes back slowly', () => {
    let d = 1
    for (let i = 0; i < 10; i++) d = stepDuck(d, true, 1 / 60)
    expect(d).toBeLessThan(0.6)
    let up = DUCK_LEVEL
    for (let i = 0; i < 10; i++) up = stepDuck(up, false, 1 / 60)
    expect(up).toBeLessThan(0.6)
    for (let i = 0; i < 300; i++) up = stepDuck(up, false, 1 / 60)
    expect(up).toBeGreaterThan(0.99)
  })
})

describe('voice stealing', () => {
  const v = (priority: VoiceRank['priority'], audibility: number, playedFor = 1, loop = false): VoiceRank => ({ priority, audibility, playedFor, loop })

  it('stops the least deserving voice for a more important one', () => {
    const playing = [v('normal', 0.8), v('low', 0.9), v('normal', 0.1), v('high', 0.05)]
    expect(chooseVictim(playing, v('normal', 0.5, 0))).toBe(1)
    expect(chooseVictim([v('normal', 0.8), v('normal', 0.1)], v('normal', 0.5, 0))).toBe(1)
  })

  it('does not play a quiet unimportant sound over louder or more important ones', () => {
    expect(chooseVictim([v('high', 0.2), v('normal', 0.9)], v('low', 0.05, 0))).toBe(-1)
    // A margin keeps two loops from taking turns.
    const a = v('normal', 0.5, 2, true)
    expect(chooseVictim([a], v('normal', 0.5, 0, true), 0.4)).toBe(-1)
  })

  it('prefers to keep loops and fresh sounds', () => {
    expect(voiceScore(v('normal', 0.5, 0, true))).toBeGreaterThan(voiceScore(v('normal', 0.5, 0, false)))
    expect(voiceScore(v('normal', 0.5, 0))).toBeGreaterThan(voiceScore(v('normal', 0.5, 3)))
  })
})

describe('variation', () => {
  it('never repeats the last variant', () => {
    let last = -1
    let r = 0.123
    const random = () => (r = (r * 9301 + 49297) % 233280) / 233280
    for (let i = 0; i < 200; i++) {
      const next = pickVariant(4, last, random)
      expect(next).not.toBe(last)
      expect(next).toBeGreaterThanOrEqual(0)
      expect(next).toBeLessThan(4)
      last = next
    }
    expect(pickVariant(1, 0, random)).toBe(0)
  })

  it('varies pitch and volume within the sound\'s range', () => {
    for (let i = 0; i < 50; i++) {
      const p = randomizePlay({ pitch: 1, volume: 2 }, Math.random)
      expect(p.rate).toBeGreaterThan(Math.pow(2, -1 / 12) - 1e-9)
      expect(p.rate).toBeLessThan(Math.pow(2, 1 / 12) + 1e-9)
      expect(p.gain).toBeGreaterThan(Math.pow(10, -2 / 20) - 1e-9)
      expect(p.gain).toBeLessThan(Math.pow(10, 2 / 20) + 1e-9)
    }
    expect(randomizePlay({ pitch: 0, volume: 0 }, Math.random)).toEqual({ rate: 1, gain: 1 })
  })
})

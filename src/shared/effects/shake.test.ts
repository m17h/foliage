/**
 * The one screen shake (shake.ts): single hits as strong as they always were,
 * separate hits build up to a limit, a light hit never revives a fading big
 * one, several shakes of one moment count once, and it is the same every run.
 */
import { describe, expect, it } from 'vitest'
import { SHAKE_BUILD_UP, SHAKE_SWING_MAX, ScreenShake } from './shake'

const DT = 1 / 60
const run = (shake: ScreenShake, seconds: number, each?: (frame: number) => void) => {
  const out: { x: number; y: number; strength: number }[] = []
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    each?.(i)
    shake.step(DT)
    out.push({ x: shake.x, y: shake.y, strength: shake.strength })
  }
  return out
}
const rms = (list: { x: number; y: number }[]) => Math.sqrt(list.reduce((n, p) => n + p.x * p.x + p.y * p.y, 0) / list.length)

/** The shake every camera had before (two sine waves, fading evenly). */
const before = (strength: number, seconds: number) => {
  const out: { x: number; y: number }[] = []
  for (let t = DT; t <= seconds + 1e-9; t += DT) {
    const s = strength * (1 - t / seconds)
    out.push({ x: Math.sin(t * 71) * s, y: Math.cos(t * 57) * s })
  }
  return out
}

describe('screen shake', () => {
  it('one hit is about as strong as before, short or long, and never past its biggest swing', () => {
    for (const [strength, seconds] of [[0.06, 0.12], [0.18, 0.25], [0.34, 0.8], [0.3, 1.2]] as const) {
      const shake = new ScreenShake()
      let total = 0
      for (let n = 0; n < 60; n++) {
        shake.add(strength, seconds)
        // At once, so the shortest hit (and one held by a hit-stop) shows.
        expect(Math.abs(shake.y)).toBeGreaterThan(strength * 0.5)
        const frames = run(shake, seconds)
        for (const f of frames) expect(Math.max(Math.abs(f.x), Math.abs(f.y))).toBeLessThanOrEqual(strength * SHAKE_SWING_MAX + 1e-9)
        const r = rms(frames) / rms(before(strength, seconds))
        expect(r).toBeGreaterThan(0.6)
        expect(r).toBeLessThan(1.5)
        total += r
        run(shake, 0.1)
        expect(shake.active).toBe(false)
        expect([shake.x, shake.y]).toEqual([0, 0])
      }
      expect(total / 60).toBeGreaterThan(0.85)
      expect(total / 60).toBeLessThan(1.15)
    }
  })

  it('a light hit while a big one fades adds a little and never brings the big one back', () => {
    const shake = new ScreenShake()
    shake.add(0.3, 0.5)
    run(shake, 0.45)
    expect(shake.strength).toBeCloseTo(0.03, 5)
    shake.add(0.06, 0.12)
    expect(shake.strength).toBeCloseTo(0.09, 5)
    const after = run(shake, 0.3)
    expect(Math.max(...after.map((f) => f.strength))).toBeLessThan(0.09)
  })

  it('separate hits build up, to a limit', () => {
    const shake = new ScreenShake()
    shake.add(0.2, 0.5)
    run(shake, 0.1)
    shake.add(0.2, 0.5)
    expect(shake.strength).toBeGreaterThan(0.2)
    let most = 0
    run(shake, 3, (i) => {
      if (i % 6 === 0) shake.add(0.2, 0.5)
      most = Math.max(most, shake.strength)
    })
    expect(most).toBeCloseTo(0.2 * SHAKE_BUILD_UP, 5)
  })

  it('shakes of one moment count once: the strongest', () => {
    const shake = new ScreenShake()
    shake.add(0.06, 0.12)
    shake.add(0.18, 0.25)
    run(shake, DT)
    shake.add(0.06, 0.15)
    expect(shake.strength).toBeLessThanOrEqual(0.18)
  })

  it('a rumble sent every frame stays at its own strength', () => {
    const shake = new ScreenShake()
    const frames = run(shake, 3, () => shake.add(0.1, 0.2))
    for (const f of frames) expect(f.strength).toBeLessThanOrEqual(0.1)
    expect(frames.at(-1)!.strength).toBeGreaterThan(0.08)
  })

  it('moves smoothly: adding to a running shake never jumps the view', () => {
    const shake = new ScreenShake()
    shake.add(0.3, 1)
    run(shake, 0.3)
    const at = [shake.x, shake.y]
    shake.add(0.06, 0.2)
    expect(Math.hypot(shake.x - at[0]!, shake.y - at[1]!)).toBeLessThan(0.06 * SHAKE_SWING_MAX * Math.SQRT2)
  })

  it('is the same every run, and differs from hit to hit', () => {
    const play = () => {
      const shake = new ScreenShake()
      shake.add(0.2, 0.4)
      const first = run(shake, 0.5)
      shake.add(0.2, 0.4)
      return [first, run(shake, 0.5)] as const
    }
    const [a, b] = play()
    expect(play()).toEqual([a, b])
    expect(a).not.toEqual(b)
  })

  it('ignores nothing and nonsense, and stops at once on reset', () => {
    const shake = new ScreenShake()
    for (const [s, t] of [[0, 1], [-1, 1], [NaN, 1], [1, 0], [1, NaN], [Infinity, 1]] as const) shake.add(s, t)
    expect(shake.active).toBe(false)
    shake.step(DT)
    expect([shake.x, shake.y]).toEqual([0, 0])
    shake.add(1, 1)
    shake.reset()
    expect([shake.active, shake.x, shake.y]).toEqual([false, 0, 0])
  })
})

/**
 * The follow camera keeps the player it follows steady on screen: it rounds
 * to whole screen pixels so that it steps exactly when the player's sprite
 * does (C1b). Simulated with the camera's own smoothing, at uneven frame
 * times and several speeds and zooms.
 */
import { describe, expect, it } from 'vitest'
import { steadyAxis, steadyAxisState } from './builtin/FollowCamera2D'
import { artSnapOffset } from './render/sprites/art-motion'

/** Frame times like a real display (60 Hz with some jitter), repeatable. */
function frames(n: number, seed = 1): number[] {
  let s = seed
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647
    out.push(1 / 60 + ((s / 2147483647) - 0.5) * 0.004)
  }
  return out
}

/** Screen pixel the target is drawn at (sprites snap their corner to the nearest pixel). */
const drawn = (target: number, camera: number) => Math.round(target) - camera

describe('steadyAxis', () => {
  for (const [speed, label] of [[83, 'fast (4x zoom)'], [21, 'slow (1x zoom)'], [3.7, 'very slow']] as const) {
    it(`holds a walking target still on screen: ${label}`, () => {
      const s = steadyAxisState()
      let target = 100.37
      let camera = 100
      const shown: number[] = []
      let worldSteps = 0
      let last = 0
      for (const dt of frames(400)) {
        target += speed * dt
        // The camera eases toward the target (as FollowCamera2D does), plus the lag it makes up.
        camera += (target - camera + speed / 6) * (1 - Math.exp(-6 * dt))
        const k = steadyAxis(s, camera, target)
        shown.push(drawn(target, k))
        if (k !== last) worldSteps++
        last = k
      }
      const settled = shown.slice(200)
      expect(new Set(settled).size).toBe(1)
      // The world still scrolls (the camera moves).
      expect(worldSteps).toBeGreaterThan(10)
    })
  }

  it('without it, rounding each on its own makes the target wobble (what this fixes)', () => {
    let target = 100.37
    let camera = 100
    const shown: number[] = []
    for (const dt of frames(400)) {
      target += 83 * dt
      camera += (target - camera + 83 / 6) * (1 - Math.exp(-6 * dt))
      shown.push(drawn(target, Math.round(camera)))
    }
    expect(new Set(shown.slice(200)).size).toBeGreaterThan(1)
  })

  it('with pixel-art motion, steps an art pixel at a time with the target, which holds still', () => {
    const s = steadyAxisState()
    const art = 4 // screen pixels per art pixel
    let moving = 100.37
    let camera = 100
    const shown: number[] = []
    const steps = new Set<number>()
    let last: number | null = null
    for (const dt of frames(400, 3)) {
      moving += 83 * dt
      camera += (moving - camera + 83 / 6) * (1 - Math.exp(-6 * dt))
      const drawnAt = Math.round(moving / art) * art
      const k = steadyAxis(s, camera, drawnAt, moving, art)
      shown.push(drawn(drawnAt, k))
      if (last !== null && k !== last) steps.add(k - last)
      last = k
    }
    expect(new Set(shown.slice(200)).size).toBe(1)
    expect([...steps].every((d) => d % art === 0)).toBe(true)
  })

  it('keeps the world still when only the target moves (a jump inside the dead zone)', () => {
    const s = steadyAxisState()
    const camera = 50.4
    const ks = new Set<number>()
    let target = 60
    for (let i = 0; i < 120; i++) {
      target = 60 + Math.sin(i / 10) * 30
      ks.add(steadyAxis(s, camera, target))
    }
    expect(ks.size).toBe(1)
  })

  it('follows the camera as it eases to a stopped target, ending where it wants', () => {
    const s = steadyAxisState()
    let camera = 0
    let last = steadyAxis(s, camera, 40.2)
    for (let i = 0; i < 300; i++) {
      camera += (30 - camera) * 0.05
      const k = steadyAxis(s, camera, 40.2)
      // Never backwards while easing one way.
      expect(k).toBeGreaterThanOrEqual(last)
      expect(Math.abs(k - camera)).toBeLessThanOrEqual(1)
      last = k
    }
    expect(last).toBe(30)
  })

  it('stays within a pixel of where the camera wants to be', () => {
    const s = steadyAxisState()
    let target = 0
    let camera = -5
    for (const dt of frames(300, 7)) {
      target += 40 * dt
      camera += (target - camera) * (1 - Math.exp(-4 * dt))
      expect(Math.abs(steadyAxis(s, camera, target) - camera)).toBeLessThan(1.31)
    }
  })
})

describe('pixel-art motion', () => {
  it('puts a corner on the art pixel grid', () => {
    const [dx, dy] = artSnapOffset(1.03, -2.49, 16)
    expect((1.03 + dx) * 16).toBeCloseTo(16)
    expect((-2.49 + dy) * 16).toBeCloseTo(-40)
    expect(Math.abs(dx)).toBeLessThanOrEqual(0.5 / 16)
    expect(artSnapOffset(1.03, 2, 0)).toEqual([0, 0])
  })
})

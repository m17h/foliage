import { describe, expect, it } from 'vitest'
import { Brain, BRAIN_DEFAULTS, type BrainSenses } from './brain'
import { findGridPath } from './nav'
import { canHurt, Cooldown, Dodge, HealthModel, MeleeCombo, MELEE_DEFAULTS } from './rules'

describe('teams', () => {
  it('never lets a team hurt itself; no team hurts and is hurt by everyone; hazards are never hurt', () => {
    expect(canHurt('enemy', 'enemy')).toBe(false)
    expect(canHurt('player', 'enemy')).toBe(true)
    expect(canHurt('enemy', 'player')).toBe(true)
    expect(canHurt('', 'enemy')).toBe(true)
    expect(canHurt('player', '')).toBe(true)
    expect(canHurt('player', 'hazard')).toBe(false)
    expect(canHurt('hazard', 'player')).toBe(true)
  })
})

describe('health', () => {
  it('takes damage, is safe for a moment after a hit, heals up to max and is defeated at zero', () => {
    const h = new HealthModel({ max: 3, safeAfterHit: 0.5 })
    expect(h.damage(1)).toBe('hurt')
    expect(h.amount).toBe(2)
    expect(h.damage(1)).toBe('safe')
    h.tick(0.6)
    expect(h.damage(0.5)).toBe('hurt')
    expect(h.heal(10)).toBe(1.5)
    expect(h.amount).toBe(3)
    h.tick(1)
    expect(h.damage(1, { blocked: true })).toBe('blocked')
    expect(h.amount).toBe(3)
    expect(h.damage(5)).toBe('defeated')
    expect(h.defeated).toBe(true)
    expect(h.damage(1)).toBe('ignored')
    expect(h.heal(1)).toBe(0)
    h.revive()
    expect(h.amount).toBe(3)
    expect(h.defeated).toBe(false)
    expect(h.damage(1)).toBe('safe')
  })
})

describe('melee combo', () => {
  const run = (combo: MeleeCombo, seconds: number, pressAt: number[] = []) => {
    const events: string[] = []
    const dt = 1 / 60
    for (let t = 0, f = 0; t < seconds; t += dt, f++) {
      if (pressAt.some((p) => Math.abs(p - t) < dt / 2)) combo.press()
      combo.tick(dt)
      for (const e of combo.events) events.push(e.kind === 'end' ? 'end' : `${e.kind}${e.step}`)
      combo.events.length = 0
    }
    return events
  }
  it('swings once for one press, strikes after the wind-up and ends', () => {
    const c = new MeleeCombo(MELEE_DEFAULTS)
    c.press()
    expect(c.step).toBe(0)
    const events = run(c, 0.6)
    expect(events).toEqual(['swing0', 'strike0', 'end'])
  })
  it('chains presses during a swing into a combo whose last swing is stronger', () => {
    const c = new MeleeCombo({ ...MELEE_DEFAULTS, time: 0.3 })
    c.press()
    let strongest = 0
    const events: string[] = []
    const dt = 1 / 60
    for (let t = 0; t < 1.5; t += dt) {
      if (c.attacking && c.time > 0.2) c.press()
      c.tick(dt)
      strongest = Math.max(strongest, c.power)
      for (const e of c.events) events.push(e.kind === 'end' ? 'end' : `${e.kind}${e.step}`)
      c.events.length = 0
    }
    expect(events.filter((e) => e.startsWith('strike'))).toEqual(['strike0', 'strike1', 'strike2', 'strike0', 'strike1', 'strike2'].slice(0, events.filter((e) => e.startsWith('strike')).length))
    expect(events).toContain('swing1')
    expect(events).toContain('swing2')
    expect(strongest).toBe(1.5)
  })
  it('starts over after a pause', () => {
    const c = new MeleeCombo(MELEE_DEFAULTS)
    c.press()
    run(c, 0.4)
    run(c, 1)
    c.press()
    expect(c.step).toBe(0)
  })
})

describe('dodge', () => {
  it('covers its distance in its time, is safe at the start only, then rests', () => {
    const d = new Dodge({ distance: 3, time: 0.4, safe: 0.25, rest: 0.2 })
    expect(d.start(1, 0)).toBe(true)
    let covered = 0
    let safeTime = 0
    const dt = 1 / 240
    while (d.active) {
      covered += d.speed() * dt
      if (d.safe) safeTime += dt
      d.tick(dt)
    }
    expect(covered).toBeCloseTo(3, 1)
    expect(safeTime).toBeCloseTo(0.25, 1)
    expect(d.start(1, 0)).toBe(false)
    d.tick(0.25)
    expect(d.start(0, 1)).toBe(true)
  })
  it('cool-downs', () => {
    const c = new Cooldown(0.5)
    expect(c.use()).toBe(true)
    expect(c.use()).toBe(false)
    c.tick(0.5)
    expect(c.use()).toBe(true)
  })
})

describe('the brain', () => {
  const senses = (s: Partial<BrainSenses>): BrainSenses => ({ hasTarget: true, distance: 20, sees: false, hears: false, health: 1, fromHome: 0, attackReady: true, ...s })
  it('patrols until it sees the target, reacts, chases and attacks in reach', () => {
    const b = new Brain({ ...BRAIN_DEFAULTS, reaction: 0.3 })
    expect(b.think(0.1, senses({})).move).toBe('idle')
    expect(b.think(0.1, senses({ sees: true, distance: 5 })).state).toBe('alert')
    expect(b.think(0.3, senses({ sees: true, distance: 5 })).move).toBe('toTarget')
    const hit = b.think(0.1, senses({ sees: true, distance: 0.8 }))
    expect(hit.state).toBe('attack')
    expect(hit.attack).toBe(true)
    expect(b.think(0.1, senses({ sees: true, distance: 0.8, attackReady: false })).attack).toBe(false)
  })
  it('hears a target behind a wall, keeps chasing a while after losing it, then goes home', () => {
    const b = new Brain({ ...BRAIN_DEFAULTS, reaction: 0, giveUp: 1 })
    expect(b.think(0.1, senses({ hears: true, distance: 2 })).move).toBe('toTarget')
    expect(b.think(0.5, senses({ distance: 4 })).move).toBe('toTarget')
    expect(b.think(0.6, senses({ distance: 4, fromHome: 3 })).move).toBe('home')
    expect(b.think(0.1, senses({ distance: 20, fromHome: 0.2 })).state).toBe('idle')
  })
  it('flees when weak, keeps its distance when it shoots, and returns past its leash', () => {
    const weak = new Brain({ ...BRAIN_DEFAULTS, reaction: 0, fleeBelow: 0.3 })
    expect(weak.think(0.1, senses({ sees: true, distance: 3, health: 0.2 })).move).toBe('awayFromTarget')
    const archer = new Brain({ ...BRAIN_DEFAULTS, reaction: 0, attack: 'ranged', attackRange: 6, keepAway: 5 })
    const shot = archer.think(0.1, senses({ sees: true, distance: 2 }))
    expect(shot.attack).toBe(true)
    expect(shot.move).toBe('keepDistance')
    const leashed = new Brain({ ...BRAIN_DEFAULTS, reaction: 0, leash: 8 })
    leashed.think(0.1, senses({ sees: true, distance: 5 }))
    expect(leashed.think(0.1, senses({ sees: true, distance: 5, fromHome: 9 })).move).toBe('home')
  })
  it('turns on whoever hurts it', () => {
    const b = new Brain({ ...BRAIN_DEFAULTS, sight: 0, hearing: 0 })
    b.provoke()
    expect(b.think(0.1, senses({ distance: 4 })).move).toBe('toTarget')
  })
})

describe('path finding', () => {
  // A wall from y = -3 to 3 at x = 2, with a gap at the top (y 4..5).
  const wall = (x: number, y: number) => !(x > 2 && x < 3 && y > -3 && y < 4)
  it('goes around a wall without cutting corners', () => {
    const path = findGridPath({ x: 0.5, y: 0.5 }, { x: 5.5, y: 0.5 }, { cell: 1, open: wall })
    expect(path).not.toBeNull()
    const last = path![path!.length - 1]!
    expect(last).toEqual({ x: 5.5, y: 0.5 })
    expect(path!.some((p) => p.y >= 4)).toBe(true)
    // No waypoint inside the wall.
    expect(path!.every((p) => wall(p.x, p.y))).toBe(true)
  })
  it('walks straight when nothing is in the way, and says null when walled in', () => {
    expect(findGridPath({ x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 }, { cell: 1, open: () => true })).toEqual([{ x: 6.5, y: 0.5 }])
    const box = (x: number, y: number) => !(Math.abs(x) < 3 && Math.abs(y) < 3 && (Math.abs(x) > 2 || Math.abs(y) > 2))
    expect(findGridPath({ x: 0.5, y: 0.5 }, { x: 8.5, y: 0.5 }, { cell: 1, open: box, maxSteps: 500 })).toBeNull()
  })
})

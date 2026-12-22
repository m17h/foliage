import { describe, expect, it } from 'vitest'
import { isConsoleMessage, MAX_STACK, MAX_TEXT, parseGameEnvelope, peekGameMessage, RateLimiter } from './protocol'

const wrap = (message: unknown) => ({ channel: 'age-game', message })

describe('game message validation', () => {
  it('validates each quality picture, the measurement range and the relative setting', () => {
    const before = { quality: 'high', pixels: [800, 500], min: 1, ms: 2, max: 3, image: 'QUJD' }
    const message = (changes: object) => wrap({
      type: 'quality-comparison', requestId: 4,
      result: { scene: 'main.scene.json', overridden: false, before, after: { ...before, quality: 'medium', ...changes } },
    })
    expect(parseGameEnvelope(message({}))).toMatchObject({ result: { before } })
    for (const bad of [{ image: 'bad!' }, { image: 'x'.repeat(1_200_001) }, { pixels: [0, 0] }, { quality: 'low' }, { ms: 4 }, { min: -1 }]) {
      expect(parseGameEnvelope(message(bad))).toBeNull()
    }
  })

  it('ignores anything without the envelope or with an unknown shape', () => {
    for (const data of [null, 'started', 42, { type: 'started', scene: 's' }, { channel: 'other', message: { type: 'started', scene: 's' } }]) {
      expect(parseGameEnvelope(data)).toBeNull()
    }
    for (const message of [
      { type: 'nope' },
      { type: 'log', level: 'shout', text: 'x' },
      { type: 'log', level: 'log', text: 5 },
      { type: 'stats', stats: { fps: Infinity, frameMs: 1, entities: 1, bodies: 0 } },
      { type: 'stats', stats: { fps: -1, frameMs: 1, entities: 1, bodies: 0 } },
      { type: 'snapshot', requestId: -1, snapshot: {} },
      { type: 'pointer-lock', locked: 'yes' },
      { type: 'ready', mode: 'debug', behaviors: [] },
    ]) expect(parseGameEnvelope(wrap(message)), JSON.stringify(message)).toBeNull()
  })

  it('caps text and stacks instead of rejecting them', () => {
    const log = parseGameEnvelope(wrap({ type: 'log', level: 'warn', text: 'x'.repeat(MAX_TEXT * 3), stack: 's'.repeat(MAX_STACK * 2) }))
    expect(log?.type).toBe('log')
    if (log?.type !== 'log') return
    expect(log.text.length).toBe(MAX_TEXT + 1)
    expect(log.stack!.length).toBe(MAX_STACK + 1)
    const error = parseGameEnvelope(wrap({ type: 'error', message: 'bad', origin: { behavior: 'B'.repeat(500), hook: 'update', extra: 1 }, fatal: true }))
    expect(error).toMatchObject({ type: 'error', fatal: true, origin: { hook: 'update' } })
    if (error?.type === 'error') expect(error.origin!.behavior!.length).toBe(81)
  })

  it('bounds snapshots', () => {
    const entity = { id: 'a', name: 'A', enabled: true, position: [0, 1, 2], rotation: [0, 0, 0], behaviors: ['Spin'] }
    const ok = parseGameEnvelope(wrap({ type: 'snapshot', requestId: 3, snapshot: { scene: 's', time: 1, frame: 2, paused: false, truncated: false, entities: [entity] } }))
    expect(ok).toMatchObject({ type: 'snapshot', requestId: 3, snapshot: { entities: [entity] } })
    const tooMany = Array.from({ length: 201 }, () => entity)
    expect(parseGameEnvelope(wrap({ type: 'snapshot', requestId: 3, snapshot: { scene: 's', time: 1, frame: 2, paused: false, truncated: true, entities: tooMany } }))).toBeNull()
    expect(parseGameEnvelope(wrap({ type: 'snapshot', requestId: 3, snapshot: { scene: 's', time: 1, frame: 2, paused: false, truncated: false, entities: [{ ...entity, position: [0, NaN, 0] }] } }))).toBeNull()
  })

  it('accepts bounded picture hints only from within the frame', () => {
    const enemy = { kind: 'enemy', x: 0.8, y: 0.5, height: 0.1 }
    const read = (subjects: unknown[]) => parseGameEnvelope(wrap({
      type: 'snapshot', requestId: 9, snapshot: { scene: 's', time: 1, frame: 1, paused: false, entities: [], truncated: true, subjects },
    }))
    expect(read([{ ...enemy, extra: 'unused' }])).toMatchObject({ snapshot: { subjects: [enemy] } })
    expect(read(Array.from({ length: 13 }, () => enemy))).toBeNull()
    for (const bad of [{ kind: 'unknown' }, { height: -1 }, { x: Infinity }, { y: 1.1 }]) {
      expect(read([{ ...enemy, ...bad }])).toBeNull()
    }
  })

  it('validates each behavior and reports the invalid ones by name', () => {
    const ready = parseGameEnvelope(wrap({
      type: 'ready',
      mode: 'inspect',
      behaviors: [
        { name: 'Spin', description: 'Spins', params: { speed: { type: 'number', default: 1, min: 0 } }, source: 'behaviors/Spin.ts' },
        { name: 'Broken', params: { size: { type: 'number', default: 'big' } } },
        { name: 'Spin', params: {} },
        { description: 'no name' },
        { name: 'Huge', params: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`p${i}`, { type: 'boolean', default: false }])) },
      ],
    }))
    expect(ready?.type).toBe('ready')
    if (ready?.type !== 'ready') return
    expect(ready.behaviors.map((b) => b.name)).toEqual(['Spin'])
    expect(ready.behaviors[0]).toEqual({ name: 'Spin', description: 'Spins', params: { speed: { type: 'number', default: 1, min: 0 } }, source: 'behaviors/Spin.ts', needs: {} })
    expect(ready.invalid).toHaveLength(4)
    expect(ready.invalid[0]).toMatch(/^Broken: params\.size\.default/)
    expect(ready.invalid[1]).toBe('Spin: defined more than once')
    expect(ready.invalid[2]).toMatch(/^\(unnamed\)/)
    expect(ready.invalid[3]).toBe('Huge: more than 100 parameters')
  })
})

describe('message peeking', () => {
  it('finds the type cheaply and spots fatal errors', () => {
    expect(peekGameMessage(wrap({ type: 'log', level: 'log', text: 'x' }))).toEqual({ type: 'log', fatal: false })
    expect(peekGameMessage(wrap({ type: 'error', message: 'x', fatal: true }))).toEqual({ type: 'error', fatal: true })
    expect(peekGameMessage({ channel: 'age-game', message: 'log' })).toBeNull()
    expect(peekGameMessage({ channel: 'x', message: { type: 'log' } })).toBeNull()
    expect(isConsoleMessage('log') && isConsoleMessage('error') && !isConsoleMessage('snapshot')).toBe(true)
  })
})

describe('rate limiting', () => {
  it('allows bursts, then the steady rate', () => {
    const limiter = new RateLimiter(10, 5, 0)
    let accepted = 0
    for (let i = 0; i < 100; i++) if (limiter.take(0)) accepted++
    expect(accepted).toBe(5)
    accepted = 0
    for (let t = 0; t <= 1000; t += 10) if (limiter.take(t)) accepted++
    expect(accepted).toBeGreaterThanOrEqual(9)
    expect(accepted).toBeLessThanOrEqual(11)
  })
})

describe('pause and change messages', () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const pose = {
    local: { position: [1, 2, 3], rotation: [0, 90, 0], scale: [1, 1, 1] },
    world: { position: [1, 2, 3], quaternion: [0, 0.7071, 0, 0.7071], scale: [1, 1, 1] },
    parent: null,
    parentWorld: I,
    bounds: { min: [0, 0, 0], max: [2, 2, 2] },
  }
  const hit = { id: 'crate', name: 'Crate', chain: ['crate'], behaviors: [], kind: 'Shape', inScene: true, point: [1, 2, 3], normal: [0, 1, 0], pose }
  const ui = { kind: 'part', part: 'card', screen: 'title', choice: 0, param: 'startText', label: '“Start” button on the title screen', rect: { x: 10, y: 20, width: 100, height: 30 }, text: 'Start' }
  const camera = { projection: 'perspective', position: [0, 5, 10], quaternion: [0, 0, 0, 1], fov: 50, zoom: 1, near: 0.1, far: 2000, orthoHeight: 0 }

  it('accepts what the paused game sends', () => {
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 4, ui, hits: [hit] }))).toMatchObject({ type: 'pick', requestId: 4, ui: { part: 'card', param: 'startText' }, hits: [{ id: 'crate', pose: { parentWorld: I } }] })
    const spawned = { ...hit, id: 'arrow-3', inScene: false, madeBy: { by: { entityId: 'player', entityName: 'Player', behavior: 'Bow', source: 'behaviors/Bow.ts' }, template: 'assets/objects/arrow.object.json', param: 'arrow', stack: 'at Bow (game.js:1:2)' } }
    // What the paused game says about a click in its UI reaches the editor whole.
    const told = { said: ['Steer with WASD.'], spot: { x: 1, y: 2, width: 3, height: 4 }, veil: true }
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 4, ui: { ...ui, ...told }, hits: [] }))).toMatchObject({ ui: told })
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 5, ui: null, hits: [spawned] }))).toMatchObject({ hits: [{ madeBy: { by: { behavior: 'Bow' }, param: 'arrow' } }] })
    // Particles: the effect they belong to comes through (an effect the game spawned, or an object's own).
    const sparkle = { ...hit, id: 'effect-2', kind: 'Effect', inScene: false, effect: 'builtin:magic-sparkle', madeBy: { by: null } }
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 6, ui: null, hits: [sparkle] }))).toMatchObject({ hits: [{ id: 'effect-2', effect: 'builtin:magic-sparkle' }] })
    expect(parseGameEnvelope(wrap({ type: 'edit-hovered', at: { x: 3, y: 4 }, hit: { id: 'crate', name: 'Crate', kind: 'Shape', inScene: true }, ui: null }))).toMatchObject({ type: 'edit-hovered', hit: { name: 'Crate' } })
    expect(parseGameEnvelope(wrap({ type: 'edit-hovered', at: null, hit: null, ui: null }))?.type).toBe('edit-hovered')
    expect(parseGameEnvelope(wrap({ type: 'edit-view', camera, size: { width: 800, height: 450 }, flat: false, free: false }))).toMatchObject({ camera: { fov: 50 } })
    expect(parseGameEnvelope(wrap({ type: 'poses', requestId: null, poses: [{ id: 'crate', pose }, { id: 'gone', pose: null }] }))).toMatchObject({ poses: [{ id: 'crate' }, { id: 'gone', pose: null }] })
    expect(parseGameEnvelope(wrap({ type: 'edit-applied', entityId: 'hill', later: ['terrain'] }))).toEqual({ type: 'edit-applied', entityId: 'hill', later: ['terrain'] })
    const snapped = { type: 'snapped-back', entityId: 'lamp', entityName: 'Lamp', behavior: 'Drifter', source: 'behaviors/Drifter.ts', restarted: true }
    expect(parseGameEnvelope(wrap(snapped))).toEqual(snapped)
    expect(parseGameEnvelope(wrap({ ...snapped, restarted: 'yes' }))).toBeNull()
    const boxes = { type: 'ui-node-boxes', requestId: 3, boxes: [{ node: 'buy', rect: { x: 1, y: 2, width: 30, height: 10 } }, { node: 'gone', rect: null }] }
    expect(parseGameEnvelope(wrap(boxes))).toEqual(boxes)
    expect(parseGameEnvelope(wrap({ ...boxes, boxes: Array.from({ length: 65 }, () => ({ node: 'a', rect: null })) }))).toBeNull()
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 9, ui: null, hits: [{ ...hit, backdrop: true, backdropWhy: 'layer' }] }))).toMatchObject({ hits: [{ backdropWhy: 'layer' }] })
    // An unknown reason from a newer game is dropped, the hit kept.
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 9, ui: null, hits: [{ ...hit, backdrop: true, backdropWhy: 'magic' }] }))).toMatchObject({ hits: [{ backdrop: true }] })
    expect(parseGameEnvelope(wrap({ type: 'edit-ui-rect', ui: { part: 'card', screen: 'title' }, rect: null }))).toEqual({ type: 'edit-ui-rect', ui: { part: 'card', screen: 'title' }, rect: null })
    // The whole piece a hit is part of comes along, capped; a bad box is refused.
    const outer = { part: 'card', label: 'The title screen', rect: { x: 1, y: 2, width: 30, height: 40 } }
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 6, ui: { ...ui, outer }, hits: [] }))).toMatchObject({ ui: { outer } })
    expect((parseGameEnvelope(wrap({ type: 'pick', requestId: 7, ui: { ...ui, outer: { ...outer, label: 'L'.repeat(900) } }, hits: [] })) as { ui: { outer: { label: string } } }).ui.outer.label.length).toBeLessThan(260)
    expect(parseGameEnvelope(wrap({ type: 'pick', requestId: 8, ui: { ...ui, outer: { ...outer, rect: { x: NaN, y: 0, width: 1, height: 1 } } }, hits: [] }))).toBeNull()
  })

  it('caps text and bounds lists, numbers and matrices', () => {
    const long = parseGameEnvelope(wrap({ type: 'pick', requestId: 1, ui: { ...ui, label: 'L'.repeat(5000) }, hits: [{ ...hit, name: 'N'.repeat(5000), madeBy: { by: null, stack: 's'.repeat(MAX_STACK * 3) } }] }))
    expect(long?.type).toBe('pick')
    if (long?.type !== 'pick') return
    expect(long.ui!.label.length).toBe(201)
    expect(long.hits[0]!.name.length).toBe(201)
    expect(long.hits[0]!.madeBy!.stack!.length).toBe(MAX_STACK + 1)
    for (const message of [
      { type: 'pick', requestId: 1, ui: null, hits: Array.from({ length: 9 }, () => hit) },
      { type: 'pick', requestId: -1, ui: null, hits: [] },
      { type: 'pick', requestId: 1, ui: null, hits: [{ ...hit, point: [0, Infinity, 0] }] },
      { type: 'pick', requestId: 1, ui: null, hits: [{ ...hit, pose: { ...pose, parentWorld: [1, 0, 0] } }] },
      { type: 'pick', requestId: 1, ui: { ...ui, kind: 'widget' }, hits: [] },
      { type: 'edit-view', camera: { ...camera, fov: NaN }, size: { width: 1, height: 1 }, flat: false, free: false },
      { type: 'edit-view', camera: { ...camera, projection: 'fisheye' }, size: { width: 1, height: 1 }, flat: false, free: false },
      { type: 'poses', requestId: 1, poses: Array.from({ length: 501 }, () => ({ id: 'a', pose: null })) },
      { type: 'edit-applied', entityId: 'a', later: Array.from({ length: 65 }, () => 'terrain') },
      { type: 'edit-ui-rect', ui: { part: 'hud' }, rect: { x: 0, y: 0, width: -1, height: 1 } },
      { type: 'edit-ui-rect', ui: { index: -1 }, rect: null },
    ]) expect(parseGameEnvelope(wrap(message)), JSON.stringify(message).slice(0, 120)).toBeNull()
  })

  it('snapshots say what made objects the game spawned', () => {
    const entity = { id: 'arrow-1', name: 'Arrow', enabled: true, position: [0, 1, 2], rotation: [0, 0, 0], behaviors: [], madeBy: { by: { entityId: 'p', entityName: 'Player', behavior: 'Bow' }, template: 'assets/objects/arrow.object.json' } }
    expect(parseGameEnvelope(wrap({ type: 'snapshot', requestId: 1, snapshot: { scene: 's', time: 0, frame: 0, paused: true, truncated: false, entities: [entity] } }))).toMatchObject({ snapshot: { entities: [{ madeBy: { by: { behavior: 'Bow' } } }] } })
  })
})

describe('ui-boxes (where the game draws its own UI)', () => {
  it('accepts boxes and the view size; refuses too many, or bad numbers', () => {
    const ok = parseGameEnvelope(wrap({ type: 'ui-boxes', boxes: [{ x: 8, y: 8, width: 120, height: 32 }], size: { width: 800, height: 600 } }))
    expect(ok).toEqual({ type: 'ui-boxes', boxes: [{ x: 8, y: 8, width: 120, height: 32 }], size: { width: 800, height: 600 } })
    const many = Array.from({ length: 41 }, () => ({ x: 0, y: 0, width: 1, height: 1 }))
    expect(parseGameEnvelope(wrap({ type: 'ui-boxes', boxes: many, size: { width: 1, height: 1 } }))).toBeNull()
    expect(parseGameEnvelope(wrap({ type: 'ui-boxes', boxes: [{ x: NaN, y: 0, width: 1, height: 1 }], size: { width: 1, height: 1 } }))).toBeNull()
    expect(parseGameEnvelope(wrap({ type: 'ui-boxes', boxes: [{ x: 0, y: 0, width: -1, height: 1 }], size: { width: 1, height: 1 } }))).toBeNull()
  })
})

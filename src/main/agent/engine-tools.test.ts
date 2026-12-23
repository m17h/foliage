import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { EngineInvoker } from './types'
import { createEngineServer, engineSchemas, engineToolCall, playGame } from './engine-tools'
import { PLACEMENT_HINT } from '../../shared/placement'
import { playTypeNote } from '../game/type-report'

// The type check of game code needs an open project; here it reports what each test says.
vi.mock('../game/type-report', () => ({ playTypeNote: vi.fn(async () => null) }))

/** What game.input and game.play answer: a whole report. */
const report = (status = 'playing') => ({ ok: true, status, build: { errors: [], warnings: [] }, errorCount: 0, warningCount: 0, console: [], consoleOmitted: 0, snapshot: null })
/** An editor where no game runs yet (game.state says stopped) and every other method answers `result`. */
const whenStopped = (result: unknown) => vi.fn(async (method: string) => (method === 'game.state' ? { status: 'stopped' } : result)) as unknown as EngineInvoker

describe('engine MCP tools', () => {
  it('compares quality in the running game without starting, editing or putting pixels into model text', async () => {
    const sample = { quality: 'high', pixels: [800, 600], ms: 4, min: 3, max: 5, image: 'originalJPEG' }
    const invoke = vi.fn().mockResolvedValue({ qualityComparison: {
      scene: 'main.scene.json', overridden: false, before: sample, after: { ...sample, image: 'previewJPEG', quality: 'medium' },
    } }) as unknown as EngineInvoker
    const result = await playGame(invoke, { compareQuality: true })
    expect(invoke).toHaveBeenCalledWith('game.state', { compareQuality: true, entities: false, consoleLimit: 0 })
    expect(result.content).toMatchObject([
      { type: 'text', text: expect.stringContaining('Original restored') },
      { type: 'image', data: 'originalJPEG' }, { type: 'image', data: 'previewJPEG' },
    ])
    expect(JSON.stringify(result.content[0])).not.toContain('JPEG')
    expect(await playGame(invoke, { compareQuality: true, mode: 'start' })).toMatchObject({ isError: true })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(await playGame(whenStopped({}), { compareQuality: true })).toMatchObject({ isError: true })
  })

  it('forwards typed RPC JSON and converts failures to tool errors', async () => {
    const invoke = vi.fn().mockResolvedValue({ entityCount: 0 }) as unknown as EngineInvoker
    expect(await engineToolCall(invoke, 'scene.describe', {})).toEqual({ content: [{ type: 'text', text: '{"entityCount":0}' }] })
    expect(invoke).toHaveBeenCalledWith('scene.describe', {})
    const fail = vi.fn().mockRejectedValue(new Error('No scene open')) as unknown as EngineInvoker
    expect(await engineToolCall(fail, 'scene.describe', {})).toEqual({ isError: true, content: [{ type: 'text', text: 'No scene open' }] })
  })
  it('returns actual screenshot image blocks', async () => {
    const invoke = vi.fn().mockResolvedValue({ base64: 'png', mimeType: 'image/png', width: 1, height: 1 }) as unknown as EngineInvoker
    expect(await engineToolCall(invoke, 'viewport.capture', {})).toEqual({ content: [{ type: 'image', data: 'png', mimeType: 'image/png' }] })
  })
  it('validates tuples/presets and preserves partial patches and component nulls', () => {
    expect(z.object(engineSchemas.create_entity).safeParse({ preset: 'made-up' }).success).toBe(false)
    expect(z.object(engineSchemas.create_entity).safeParse({ preset: 'box', transform: { rotation: [1, 2] } }).success).toBe(false)
    expect(z.object(engineSchemas.update_entity).parse({ id: 'tree', parent: null, patch: { components: { mesh: null, health: { hp: 2 } } } })).toEqual({ id: 'tree', parent: null, patch: { components: { mesh: null, health: { hp: 2 } } } })
    expect(z.object(engineSchemas.set_environment).parse({ environment: { background: '#123456' } })).toEqual({ environment: { background: '#123456' } })
    expect(z.object(engineSchemas.capture_viewport).safeParse({ maxSize: -1 }).success).toBe(false)
  })
  it('returns game screenshots as images and validates play-mode inputs', async () => {
    const invoke = vi.fn().mockResolvedValue({ base64: 'jpg', mimeType: 'image/jpeg', width: 2, height: 2 }) as unknown as EngineInvoker
    expect(await engineToolCall(invoke, 'game.capture', {})).toEqual({ content: [{ type: 'image', data: 'jpg', mimeType: 'image/jpeg' }] })
    const fail = vi.fn().mockRejectedValue(new Error('The game is not running. Start it with play_game first.')) as unknown as EngineInvoker
    expect(await engineToolCall(fail, 'game.capture', {})).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('play_game') }] })

    const play = z.object(engineSchemas.play_game)
    const input = { safeParse: (v: { steps: unknown }) => play.safeParse({ mode: 'running', input: v.steps }) }
    expect(input.safeParse({ steps: [{ keys: ['KeyW', 'Space', 'Mouse0', 'ShiftLeft'], ms: 500 }, { look: { dx: 40, dy: -10 }, ms: 200 }, { ms: 100 }] }).success).toBe(true)
    expect(input.safeParse({ steps: [] }).success).toBe(false)
    // Written the way people say it: names, a map of held keys, one step without a list, no time.
    expect(play.parse({ input: { keys: { Enter: true, w: true } } }).input).toEqual([{ keys: ['Enter', 'KeyW'], ms: 0 }])
    expect(play.parse({ input: [{ keys: 'w+space', ms: 100 }] }).input).toEqual([{ keys: ['KeyW', 'Space'], ms: 100 }])
    expect(input.safeParse({ steps: [{ mouse: { at: [0.5, 0.5], to: 'Boss', button: 'left' }, ms: 100 }, { look: { at: [1, 2, 3] } }, { run: 'game.score', until: 'game.over', picture: true, ms: 5000 }] }).success).toBe(true)
    expect(input.safeParse({ steps: [{ keys: ['the big red one'], ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ ms: 61_000 }] }).success).toBe(false)
    expect(input.safeParse({ steps: Array(6).fill({ ms: 60_000 }) }).success).toBe(false)
    expect(input.safeParse({ steps: [{ ms: 100, extra: 1 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ actions: { move: [0, 1], jump: true, throttle: -0.5 }, ms: 1000 }] }).success).toBe(true)
    expect(input.safeParse({ steps: [{ actions: { move: [0, 2] }, ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ actions: { jump: 'press' }, ms: 100 }] }).success).toBe(false)
    expect(play.safeParse({ scene: 'scenes/main.scene.json', restart: false, waitMs: 30_000 }).success).toBe(true)
    expect(play.safeParse({ mode: 'pause' }).success).toBe(false)
  })
  it('runs saved checks alone and reports the one-based failing step', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: false, step: 1, message: 'Expected 5, got 2.' })
    const check = 'tests/pickup.playcheck.json'
    const result = await playGame(invoke, { check })
    expect(invoke).toHaveBeenCalledWith('game.runCheck', { path: check })
    expect(result).toMatchObject({ isError: true, content: [{ text: 'FAILED at step 2: Expected 5, got 2.' }] })
    expect(await playGame(invoke, { check, stop: true })).toMatchObject({ isError: true })
    expect(invoke).toHaveBeenCalledTimes(1)
    invoke.mockRejectedValueOnce(new Error('No such file'))
    expect(await playGame(invoke, { check })).toMatchObject({ isError: true, content: [{ text: 'No such file' }] })
  })

  it('play_game: start, act on the running game (input, picture, report) or stop, each to its engine method', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'playing' }) as unknown as EngineInvoker
    const cases: [Parameters<typeof playGame>[1], string, unknown][] = [
      [{ restart: true }, 'game.play', { restart: true }],
      [{ mode: 'stop' }, 'game.stop', {}],
      [{ mode: 'running', consoleLimit: 5 }, 'game.state', { consoleLimit: 5 }],
      [{ mode: 'running', input: [{ ms: 10 }] }, 'game.input', { steps: [{ ms: 10 }] }],
      [{ mode: 'running', capture: true, maxSize: 800 }, 'game.capture', { maxSize: 800 }],
      [{ mode: 'running', stop: true }, 'game.stop', {}],
    ]
    for (const [args, method, params] of cases) {
      await playGame(invoke, args)
      expect(invoke).toHaveBeenCalledWith(method, expect.objectContaining(params as object))
    }
  })

  it('collider outlines: capture_viewport colliders and play_game capture "colliders" reach the capture methods', async () => {
    const shot = { base64: 'png', mimeType: 'image/png', width: 2, height: 2 }
    const capture = z.object(engineSchemas.capture_viewport)
    expect(capture.safeParse({ colliders: true }).success).toBe(true)
    expect(capture.safeParse({ colliders: 'objects', view: { at: [0, 0, 0], distance: 3 } }).success).toBe(true)
    expect(capture.safeParse({ colliders: 'tiles' }).success).toBe(false)
    // 2D: a point of two numbers is accepted (z 0); four are not.
    expect(capture.safeParse({ view: { at: [3, 2] } }).success).toBe(true)
    expect(capture.safeParse({ view: { at: [3, 2, 1, 0] } }).success).toBe(false)
    const play = z.object(engineSchemas.play_game)
    expect(play.safeParse({ capture: 'colliders' }).success).toBe(true)
    expect(play.safeParse({ capture: 'outlines' }).success).toBe(false)
    const invoke = vi.fn().mockResolvedValue(shot) as unknown as EngineInvoker
    await playGame(invoke, { mode: 'running', capture: 'colliders', maxSize: 900 })
    expect(invoke).toHaveBeenLastCalledWith('game.capture', { maxSize: 900, colliders: true })
    await playGame(invoke, { mode: 'running', capture: true })
    expect(invoke).toHaveBeenLastCalledWith('game.capture', { maxSize: undefined })
    // In a test (input, then the picture at the end).
    const report = { ok: true, status: 'playing', console: [], errorCount: 0, warningCount: 0, build: { errors: [] }, snapshot: null }
    const test = vi.fn(async (method: string) => (method === 'game.capture' ? shot : report)) as unknown as EngineInvoker
    await playGame(test, { input: [{ ms: 10 }], capture: 'colliders', stop: true })
    expect(test).toHaveBeenCalledWith('game.capture', { colliders: true })
    // The navmesh picture (3D: where walkers can go).
    expect(play.safeParse({ capture: 'navmesh' }).success).toBe(true)
    await playGame(invoke, { mode: 'running', capture: 'navmesh' })
    expect(invoke).toHaveBeenLastCalledWith('game.capture', { maxSize: undefined, navmesh: true })
    await playGame(test, { input: [{ ms: 10 }], capture: 'navmesh' })
    expect(test).toHaveBeenCalledWith('game.capture', { navmesh: true })
  })

  it('play_game start: the placement lint is its own block under the report, and absent when all stands', async () => {
    const lines = ['"Chest" (chest) at [3, 1] floats 0.25 m above the ground']
    const invoke = whenStopped({ ok: true, status: 'playing', console: [], placement: lines })
    const started = await playGame(invoke, {})
    const texts = (started.content as { text?: string }[]).map((c) => c.text ?? '')
    expect(texts).toHaveLength(2)
    expect(JSON.parse(texts[0]!)).not.toHaveProperty('placement')
    expect(texts[1]).toBe([
      "placement (checked at the scene file's positions):",
      '  "Chest" (chest) at [3, 1] floats 0.25 m above the ground',
      `  ${PLACEMENT_HINT}`,
    ].join('\n'))
    const clean = whenStopped({ ok: true, status: 'playing', console: [] })
    expect((await playGame(clean, {})).content).toHaveLength(1)
    // With a test, the lines come right after the start line.
    const report = { ok: true, status: 'playing', console: [], errorCount: 0, warningCount: 0, build: { errors: [] }, snapshot: null, placement: lines }
    const tested = await playGame(whenStopped(report), { input: [{ ms: 10 }] })
    expect((tested.content[0] as { text: string }).text).toContain("placement (checked at the scene file's positions):\n  \"Chest\" (chest)")
  })

  it('play_game start: one line about type errors in the game code, after the report; none in other modes', async () => {
    const line = "Type check: 2 errors in game code (they don't stop Play), first: behaviors/Hero.ts:12 Property 'plya' does not exist on type 'Sprite'. check_game_code lists them."
    vi.mocked(playTypeNote).mockResolvedValue(line)
    try {
      const invoke = whenStopped({ ok: true, status: 'playing', console: [] })
      const started = await playGame(invoke, {})
      expect(started.content.at(-1)).toEqual({ type: 'text', text: line })
      const tested = await playGame(invoke, { input: [{ ms: 10 }] })
      expect(tested.content.at(-1)).toEqual({ type: 'text', text: line })
      const running = await playGame(invoke, { mode: 'running' })
      expect(running.content.map((c) => (c as { text?: string }).text)).not.toContain(line)
      // A check that fails says nothing and never breaks play_game.
      vi.mocked(playTypeNote).mockRejectedValue(new Error('x'))
      expect((await playGame(invoke, {})).content).toHaveLength(1)
    } finally {
      vi.mocked(playTypeNote).mockResolvedValue(null)
    }
  })

  it('play_game without a mode acts on a game that runs or is paused, and never restarts a paused game without saying so', async () => {
    const shot = { base64: 'jpg', mimeType: 'image/jpeg', width: 2, height: 2 }
    let status = 'paused'
    const calls: string[] = []
    const invoke = vi.fn(async (method: string) => {
      calls.push(method)
      if (method === 'game.capture') return shot
      if (method === 'game.play') return report()
      return { ...report(), status }
    }) as unknown as EngineInvoker
    const text = (r: { content: unknown[] }) => (r.content as { text?: string }[]).map((c) => c.text ?? '').join(' | ')
    // The reviewer's case: a picture of the paused game is the paused game, not a new one.
    const pic = await playGame(invoke, { capture: true })
    expect(calls).toEqual(['game.state', 'game.capture'])
    expect(pic.content.some((c) => (c as { type: string }).type === 'image')).toBe(true)
    expect(text(pic)).toContain('already paused')
    expect(text(pic)).toContain('not restarted')
    // Running: input acts on it too.
    status = 'playing'
    calls.length = 0
    await playGame(invoke, { input: [{ ms: 10 }] })
    expect(calls).toEqual(['game.state', 'game.input', 'game.reach'])
    // Stopped: it starts.
    status = 'stopped'
    calls.length = 0
    const started = await playGame(invoke, { capture: true })
    expect(calls[1]).toBe('game.play')
    expect(text(started)).not.toContain('paused')
    // Start fields (or mode start) restart a paused game, and the answer says so plainly.
    status = 'paused'
    for (const args of [{ mode: 'start' as const }, { waitMs: 200 }]) {
      calls.length = 0
      const restarted = await playGame(invoke, args)
      expect(calls).toContain('game.play')
      expect(text(restarted)).toContain('The user had paused the game: it was restarted')
    }
    // restart: false leaves it as it is, with no such line.
    expect(text(await playGame(invoke, { restart: false }))).not.toContain('restarted from the beginning')
  })

  it('play_game refuses fields that do not fit the mode, saying what the mode takes', async () => {
    const invoke = vi.fn() as unknown as EngineInvoker
    expect(await playGame(invoke, { mode: 'running', scene: 'scenes/a.scene.json' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('start a game') }] })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('play_game does what an odd mix of fields can only mean, and says so', async () => {
    const calls: string[] = []
    const invoke = (async (method: string) => { calls.push(method); return method === 'game.capture' ? { base64: 'jpg', mimeType: 'image/jpeg' } : report() }) as unknown as EngineInvoker
    const stopped = await playGame(invoke, { mode: 'stop', capture: true })
    expect(calls).toEqual(['game.capture', 'game.stop'])
    expect(stopped.isError).toBeFalsy()
    expect(JSON.stringify(stopped.content)).toContain('then stop it')
    calls.length = 0
    expect(JSON.stringify((await playGame(invoke, { mode: 'running', waitMs: 400 })).content)).toContain('played on for 400 ms')
    expect(calls).toEqual(['game.input', 'game.reach'])
  })

  it('play_game ignores report fields that do not apply, with a note naming only the fields given (the pilot refusals)', async () => {
    const invoke = whenStopped(report())
    const text = (r: { content: unknown[] }) => (r.content as { text?: string }[]).map((c) => c.text ?? '').join(' | ')
    // The pilot: input with entities: false (refused before, naming sinceConsoleId it never passed).
    const withInput = await playGame(invoke, { mode: 'running', input: [{ ms: 10 }], entities: false })
    expect(withInput.isError).toBeFalsy()
    expect(invoke).toHaveBeenCalledWith('game.input', { steps: [{ ms: 10 }], consoleLimit: 30 })
    expect(text(withInput)).toContain('Ignored entities:')
    expect(text(withInput)).not.toContain('sinceConsoleId')
    // The pilot: mode start with waitMs and entities: false (its capture is played by playTest, tested on its own).
    const started = await playGame(invoke, { waitMs: 500, entities: false })
    expect(started.isError).toBeFalsy()
    expect(text(started)).toContain('Ignored entities:')
    expect(text(started)).not.toContain('sinceConsoleId')
    const start = await playGame(invoke, { sinceConsoleId: 3 })
    expect(invoke).toHaveBeenCalledWith('game.play', expect.anything())
    expect(text(start)).toContain('Ignored sinceConsoleId:')
    const stopped = await playGame(invoke, { mode: 'stop', maxSize: 600 })
    expect(invoke).toHaveBeenLastCalledWith('game.stop', {})
    expect(text(stopped)).toContain('Ignored maxSize')
    // Nothing extra: no note.
    expect(text(await playGame(invoke, { mode: 'running', input: [{ ms: 10 }] }))).not.toContain('Ignored')
  })

  it('play_game pause, pick and view: the paused game, in order, mode "running" implied (4g)', async () => {
    const play = z.object(engineSchemas.play_game)
    expect(play.safeParse({ pause: true, pick: { x: 0.5, y: 0.25 } }).success).toBe(true)
    expect(play.safeParse({ pick: { x: 1.5, y: 0 } }).success).toBe(false)
    expect(play.safeParse({ pick: { x: 0.5 } }).success).toBe(false)
    expect(play.safeParse({ capture: true, view: { at: [0, 1, 0], from: [4, 3, 4] } }).success).toBe(true)
    expect(play.safeParse({ capture: true, view: { from: [4, 3, 4] } }).success).toBe(false)
    const shot = { base64: 'jpg', mimeType: 'image/jpeg', width: 2, height: 2 }
    const calls: [string, unknown][] = []
    let lookingAround = false
    const invoke = vi.fn(async (method: string, params: unknown) => {
      if (method !== 'game.state') calls.push([method, params])
      if (method === 'game.capture') return shot
      if (method === 'game.view') return { wasLookingAround: lookingAround }
      if (method === 'game.pick') return { paused: true, ui: null, objects: [{ id: 'crate', name: 'Crate', kind: 'Shape', inScene: true, at: [1, 0, 2] }] }
      return report('paused')
    }) as unknown as EngineInvoker
    const types = (r: { content: unknown[] }) => (r.content as { type: string }[]).map((c) => c.type)

    expect((await playGame(invoke, { pause: true })).isError).toBeFalsy()
    expect(calls).toEqual([['game.pause', { pause: true }]])
    calls.length = 0
    const picked = await playGame(invoke, { pause: true, pick: { x: 0.5, y: 0.5 }, capture: true })
    expect(calls.map(([m]) => m)).toEqual(['game.pause', 'game.pick', 'game.capture'])
    expect(calls[1]).toEqual(['game.pick', { x: 0.5, y: 0.5 }])
    expect(types(picked)).toEqual(['text', 'text', 'image'])
    expect((picked.content[1] as { text: string }).text).toContain('"id":"crate"')

    // A picture from elsewhere: Look around, the picture, then the user's view back.
    calls.length = 0
    const viewed = await playGame(invoke, { capture: 'colliders', view: { at: [0, 1, 0] }, maxSize: 600 })
    expect(calls).toEqual([['game.view', { at: [0, 1, 0] }], ['game.capture', { maxSize: 600, colliders: true }], ['game.view', { off: true }]])
    expect(JSON.stringify(viewed.content)).toContain('back as it was')
    // The user was looking around: their view stays at this one, and the result says so.
    calls.length = 0
    lookingAround = true
    const kept = await playGame(invoke, { capture: true, view: { at: [0, 1, 0], from: [3, 3, 3] } })
    expect(calls.map(([m]) => m)).toEqual(['game.view', 'game.capture'])
    expect(JSON.stringify(kept.content)).toContain('their view now shows this one')

    // Continue, then input in the same call.
    calls.length = 0
    await playGame(invoke, { pause: false, input: [{ ms: 10 }] })
    expect(calls.map(([m]) => m).slice(0, 3)).toEqual(['game.pause', 'game.input', 'game.reach'])
  })

  it('play_game view without capture is a picture from there: that is all view can mean', async () => {
    const calls: string[] = []
    let status = 'paused'
    const invoke = (async (method: string) => {
      if (method === 'game.state') return { status }
      calls.push(method)
      return method === 'game.capture' ? { mimeType: 'image/png', data: 'AA' } : { wasLookingAround: false }
    }) as unknown as EngineInvoker
    const result = await playGame(invoke, { view: { at: [0, 1, 0] } })
    expect(result.isError).toBeFalsy()
    expect(calls).toEqual(['game.view', 'game.capture', 'game.view'])
    // A game that runs is held for the picture and goes on.
    status = 'playing'
    calls.length = 0
    const held = await playGame(invoke, { view: { at: [0, 1, 0] } })
    expect(held.isError).toBeFalsy()
    expect(calls).toEqual(['game.pause', 'game.view', 'game.capture', 'game.view', 'game.pause'])
    expect(JSON.stringify(held.content)).toContain('goes on')
  })

  it('size reaches every picture and the pick that belongs to it: a phone, or the panel as the user sees it', async () => {
    const sizes: unknown[] = []
    const invoke = (async (method: string, params: { size?: unknown }) => {
      if (method !== 'game.state') sizes.push([method, params.size])
      return method.endsWith('apture') ? { mimeType: 'image/png', data: 'AA' } : { status: 'playing' }
    }) as unknown as EngineInvoker
    await playGame(invoke, { capture: true, size: '390x844' })
    await playGame(invoke, { capture: true, size: 'panel' })
    await playGame(invoke, { capture: true })
    await playGame(invoke, { pause: true, pick: { x: 0.5, y: 0.5 }, size: '390x844' })
    expect(sizes).toEqual([
      ['game.capture', { width: 390, height: 844 }], ['game.capture', 'panel'], ['game.capture', undefined], ['game.pause', undefined], ['game.pick', { width: 390, height: 844 }],
    ])
  })

  it('play_game plays first, then pauses and looks, whatever the order of the fields; a failed look is told and the game goes on', async () => {
    let status = 'stopped'
    let blind = false
    const calls: string[] = []
    const invoke = (async (method: string, params: { pause?: boolean }) => {
      if (method === 'game.state') return { status }
      calls.push(method)
      if (method === 'game.view' && blind) throw new Error('did not draw from there')
      if (method === 'game.play') { status = 'playing'; return report() }
      if (method === 'game.pause') status = params.pause ? 'paused' : 'playing'
      return method === 'game.capture' ? { mimeType: 'image/png', base64: 'AA' } : method === 'game.view' ? { wasLookingAround: false } : report(status)
    }) as unknown as EngineInvoker
    expect((await playGame(invoke, { mode: 'start', pause: true, view: { at: [0, 0, 0] } })).isError).toBeFalsy()
    expect(calls).toEqual(['game.play', 'game.reach', 'game.pause', 'game.view', 'game.capture', 'game.view'])
    calls.length = 0
    await playGame(invoke, { pause: true, input: [{ ms: 10 }] })
    expect(calls).toEqual(['game.pause', 'game.input', 'game.reach', 'game.pause'])
    expect(status).toBe('paused')
    // Paused, view with pause: false: the picture, then on.
    calls.length = 0
    await playGame(invoke, { pause: false, view: { at: [0, 0, 0] } })
    expect(calls).toEqual(['game.view', 'game.capture', 'game.view', 'game.pause'])
    calls.length = 0
    blind = true
    const failed = await playGame(invoke, { view: { at: [0, 0, 0] } })
    expect(failed.isError).toBe(true)
    expect(status).toBe('playing')
    expect(await playGame(invoke, { mode: 'stop', pick: { x: 0, y: 0 } })).toMatchObject({ isError: true })
    expect(await playGame(invoke, { capture: true, size: 'wide' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('1280x720') }] })
  })

  it('update_entity fromGame: one or per item, a patch optional with it; without either, refused before any call', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, p: unknown) => { calls.push([m, p]); return { ok: true } }) as unknown as EngineInvoker
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }>> } } }
    const call = (args: unknown) => server.instance.server._requestHandlers.get('tools/call')!({ method: 'tools/call', params: { name: 'update_entity', arguments: args } }, {})
    await call({ id: 'crate', fromGame: true })
    await call({ id: 'crate', fromGame: true, patch: { transform: { rotation: [0, 0, 0] } } })
    await call({ updates: [{ id: 'a', fromGame: true }, { id: 'b', patch: { name: 'B' } }] })
    expect(calls).toEqual([
      ['scene.updateEntity', { id: 'crate', fromGame: true, patch: {} }],
      ['scene.updateEntity', { id: 'crate', fromGame: true, patch: { transform: { rotation: [0, 0, 0] } } }],
      ['scene.batch', { update: [{ id: 'a', fromGame: true, patch: {} }, { id: 'b', patch: { name: 'B' } }] }],
    ])
    expect((await call({ id: 'crate' })).isError).toBe(true)
    const bad = await call({ updates: [{ id: 'a' }] })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('fromGame')
    expect(calls).toHaveLength(3)
  })

  it('describe_scene gives the summary, or the asked entities in full; check_game_code can list behaviors too', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, p: unknown) => { calls.push([m, p]); return { ok: true } }) as unknown as EngineInvoker
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ content: { text?: string }[] }>> } } }
    const call = (name: string, args: unknown) => server.instance.server._requestHandlers.get('tools/call')!({ method: 'tools/call', params: { name, arguments: args } }, {})
    await call('describe_scene', {})
    await call('describe_scene', { ids: ['tree'] })
    await call('describe_scene', { since: 'old' })
    const create = { id: 'door', preset: 'box' }
    const edit = { id: 'tree', patch: { name: 'Oak' } }
    await call('create_entity', { entities: [create], updates: [edit] })
    const refused = await call('create_entity', { entities: [create], updates: [{ id: 'invalid' }] })
    expect(refused.content[0]?.text).toContain('nothing was changed')
    await call('create_entity', { entities: [{ id: 'hinge' }], updates: [edit] })
    await call('create_entity', { id: 'lamp', components: {} })
    const checked = await call('check_game_code', { behaviors: true })
    expect(calls).toEqual([['scene.describe', {}], ['scene.getEntities', { ids: ['tree'] }],
      ['scene.describe', { since: 'old' }], ['scene.batch', { create: [create], update: [edit] }],
      ['scene.batch', { create: [{ id: 'hinge', preset: 'empty' }], update: [edit] }], ['scene.createEntity', { id: 'lamp', components: {}, preset: 'empty' }], ['game.check', {}], ['game.listBehaviors', {}]])
    expect(checked.content).toHaveLength(2)
  })

  it('ui_screen: makes and changes UI documents through ui.screen, with the picture as an image; mistakes in set are answered without a call', async () => {
    const calls: unknown[] = []
    const invoke = vi.fn(async (method: string, params: unknown) => {
      calls.push([method, params])
      return { summary: 'ui/shop.ui.json "Shop" (screen)', image: { base64: 'png', mimeType: 'image/png' } }
    }) as unknown as EngineInvoker
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string; data?: string }[] }>> } } }
    const call = (args: unknown) => server.instance.server._requestHandlers.get('tools/call')!({ method: 'tools/call', params: { name: 'ui_screen', arguments: args } }, {})
    const made = await call({ file: 'ui/shop.ui.json', from: 'shop', set: [{ node: 'title', text: 'Market' }], view: true })
    expect(calls).toEqual([['ui.screen', { file: 'ui/shop.ui.json', from: 'shop', set: [{ node: 'title', text: 'Market' }], view: true }]])
    expect(made.content.map((c) => c.type)).toEqual(['text', 'image'])
    const wrong = await call({ file: 'ui/shop.ui.json', from: 'castle' })
    expect(wrong.isError).toBe(true)
    expect(calls).toHaveLength(1)
  })
})

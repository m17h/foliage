import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { EngineInvoker } from './types'
import { createEngineServer, engineSchemas, engineToolCall, playGame } from './engine-tools'

describe('engine MCP tools', () => {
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
    expect(input.safeParse({ steps: [{ keys: ['w'], ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ keys: ['Mouse3'], ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ ms: 6000 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ ms: 100, extra: 1 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ actions: { move: [0, 1], jump: true, throttle: -0.5 }, ms: 1000 }] }).success).toBe(true)
    expect(input.safeParse({ steps: [{ actions: { Space: true }, ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ actions: { move: [0, 2] }, ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ actions: { jump: 'press' }, ms: 100 }] }).success).toBe(false)
    expect(input.safeParse({ steps: [{ actions: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`a${i}`, true])), ms: 100 }] }).success).toBe(false)
    expect(play.safeParse({ scene: 'scenes/main.scene.json', restart: false, waitMs: 500 }).success).toBe(true)
    expect(play.safeParse({ waitMs: 60_000 }).success).toBe(false)
    expect(play.safeParse({ mode: 'running', consoleLimit: 500 }).success).toBe(false)
    expect(play.safeParse({ mode: 'pause' }).success).toBe(false)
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
      expect(invoke).toHaveBeenLastCalledWith(method, expect.objectContaining(params as object))
    }
  })

  it('play_game refuses fields that do not fit the mode, saying what the mode takes', async () => {
    const invoke = vi.fn() as unknown as EngineInvoker
    expect(await playGame(invoke, { mode: 'stop', capture: true })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('only stops the game (got capture)') }] })
    expect(await playGame(invoke, { mode: 'running', scene: 'scenes/a.scene.json' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('start a game') }] })
    expect(await playGame(invoke, { mode: 'running', watch: ['player'] })).toMatchObject({ isError: true })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('play_game ignores report fields that do not apply, with a note naming only the fields given (the pilot refusals)', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'playing' }) as unknown as EngineInvoker
    const text = (r: { content: unknown[] }) => (r.content as { text?: string }[]).map((c) => c.text ?? '').join(' | ')
    // The pilot: input with entities: false (refused before, naming sinceConsoleId it never passed).
    const withInput = await playGame(invoke, { mode: 'running', input: [{ ms: 10 }], entities: false })
    expect(withInput.isError).toBeFalsy()
    expect(invoke).toHaveBeenLastCalledWith('game.input', { steps: [{ ms: 10 }], consoleLimit: undefined })
    expect(text(withInput)).toContain('Ignored entities:')
    expect(text(withInput)).not.toContain('sinceConsoleId')
    // The pilot: mode start with waitMs and entities: false (its capture is played by playTest, tested on its own).
    const started = await playGame(invoke, { waitMs: 500, entities: false })
    expect(started.isError).toBeFalsy()
    expect(text(started)).toContain('Ignored entities:')
    expect(text(started)).not.toContain('sinceConsoleId')
    const start = await playGame(invoke, { sinceConsoleId: 3 })
    expect(invoke).toHaveBeenLastCalledWith('game.play', expect.anything())
    expect(text(start)).toContain('Ignored sinceConsoleId:')
    const stopped = await playGame(invoke, { mode: 'stop', maxSize: 600 })
    expect(invoke).toHaveBeenLastCalledWith('game.stop', {})
    expect(text(stopped)).toContain('Ignored maxSize')
    // Nothing extra: no note.
    expect(text(await playGame(invoke, { mode: 'running', input: [{ ms: 10 }] }))).not.toContain('Ignored')
  })

  it('describe_scene gives the summary, or the asked entities in full; check_game_code can list behaviors too', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, p: unknown) => { calls.push([m, p]); return { ok: true } }) as unknown as EngineInvoker
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ content: { text?: string }[] }>> } } }
    const call = (name: string, args: unknown) => server.instance.server._requestHandlers.get('tools/call')!({ method: 'tools/call', params: { name, arguments: args } }, {})
    await call('describe_scene', {})
    await call('describe_scene', { ids: ['tree'] })
    const checked = await call('check_game_code', { behaviors: true })
    expect(calls).toEqual([['scene.describe', {}], ['scene.getEntities', { ids: ['tree'] }], ['game.check', {}], ['game.listBehaviors', {}]])
    expect(checked.content).toHaveLength(2)
  })
})

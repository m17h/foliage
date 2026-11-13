import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { EngineInvoker } from './types'
import { engineSchemas, engineToolCall } from './engine-tools'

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

    const input = z.object(engineSchemas.send_game_input)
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
    expect(z.object(engineSchemas.play_game).safeParse({ scene: 'scenes/main.scene.json', restart: false, waitMs: 500 }).success).toBe(true)
    expect(z.object(engineSchemas.play_game).safeParse({ waitMs: 60_000 }).success).toBe(false)
    expect(z.object(engineSchemas.get_game_state).safeParse({ consoleLimit: 500 }).success).toBe(false)
  })
  it('forwards play-mode tools to their engine methods', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'playing' }) as unknown as EngineInvoker
    for (const [method, params] of [['game.check', {}], ['game.listBehaviors', {}], ['game.play', { restart: true }], ['game.stop', {}], ['game.state', { consoleLimit: 5 }], ['game.input', { steps: [{ ms: 10 }] }]] as const) {
      expect(await engineToolCall(invoke, method, params as never)).toEqual({ content: [{ type: 'text', text: '{"status":"playing"}' }] })
      expect(invoke).toHaveBeenLastCalledWith(method, params)
    }
  })
})

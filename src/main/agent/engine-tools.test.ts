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
})

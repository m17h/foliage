import { describe, expect, it } from 'vitest'
import { createEngineServer } from './engine-tools'
import type { EngineInvoker } from './types'

type Handlers = Map<string, (r: unknown, e: unknown) => Promise<{ tools?: { name: string; description?: string }[]; isError?: boolean; content?: { text?: string }[] }>>

function server(invoke: EngineInvoker) {
  return (createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Handlers } } }).instance.server._requestHandlers
}

describe('tool text agrees with the core guide', () => {
  it('place_objects says the same scripting rule as the core (B15)', async () => {
    const tools = (await server((async () => null) as never).get('tools/list')!({ method: 'tools/list', params: {} }, {})).tools!
    const place = tools.find((t) => t.name === 'place_objects')!.description!
    expect(place).toContain('Place by script only what it cannot express')
    expect(place).not.toMatch(/never compute positions/i)
  })

  it('set_environment takes sound and passes it on (B17)', async () => {
    const calls: [string, unknown][] = []
    const handlers = server((async (m: string, p: unknown) => { calls.push([m, p]); return { environment: {}, timeOfDay: 12 } }) as unknown as EngineInvoker)
    const r = await handlers.get('tools/call')!({ method: 'tools/call', params: { name: 'set_environment', arguments: { environment: { sound: { ambience: 'night' } } } } }, {})
    expect(r.isError).toBeFalsy()
    expect(calls).toEqual([['scene.setEnvironment', { environment: { sound: { ambience: 'night' } } }]])
  })
})

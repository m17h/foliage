import { describe, expect, it } from 'vitest'
import { createEngineServer } from './engine-tools'
import { entityLine, pickWatched, playTest } from './play-test'
import type { EngineInvoker } from './types'

const knight = (x: number, animation: string) => ({ id: 'player', name: 'Knight', enabled: true, position: [x, 0, 0], rotation: [0, 0, 0], velocity: [x ? 3 : 0, 0, 0], behaviors: ['TopDownCharacter'], sprite: { animation, direction: 'right' } })
const tree = { id: 'tree', name: 'Oak', enabled: true, position: [5, 2, 0], rotation: [0, 0, 0], behaviors: [] }
const state = (entities: unknown[], consoleLines: unknown[] = []) => ({ status: 'playing', scene: 's', build: { status: 'ok', buildId: 1, errors: [], warnings: [] }, errorCount: 0, warningCount: 0, stats: { fps: 60 }, pointerLocked: false, console: consoleLines, consoleOmitted: 0, snapshot: { scene: 's', time: 1, frame: 60, paused: false, entities, truncated: false } })

function fake() {
  const calls: [string, unknown][] = []
  let x = 0
  const invoke = (async (method: string, params: { steps?: { ms: number }[] }) => {
    calls.push([method, params])
    if (method === 'game.play') return { ok: true, ...state([knight(0, 'idle'), tree]) }
    if (method === 'game.input') { x += 2; return state([knight(x, 'walk'), tree], x === 4 ? [{ id: 9, level: 'warn', text: 'moved z of a body' }] : []) }
    if (method === 'game.capture') return { base64: 'PNG', mimeType: 'image/png' }
    if (method === 'game.stop') return { status: 'stopped' }
    throw new Error(method)
  }) as unknown as EngineInvoker
  return { invoke, calls }
}

describe('testing a game in one call', () => {
  it('plays, holds each step, reports the player after each, captures and stops', async () => {
    const { invoke, calls } = fake()
    const r = await playTest(invoke, {}, { steps: [{ actions: { move: [1, 0] }, ms: 500 }, { actions: { primary: true }, ms: 200 }], capture: true, stop: true })
    expect(calls.map(([m]) => m)).toEqual(['game.play', 'game.input', 'game.input', 'game.capture', 'game.stop'])
    const text = (r.content[0] as { text: string }).text
    expect(text).toContain('after step 1 (move=[1,0], 500 ms): Knight (player) at [2, 0, 0], moving [3, 0, 0], shows "walk" facing right')
    expect(text).toContain('moved z of a body')
    expect(text).not.toContain('Oak')
    expect(text).toContain('stopped')
    expect(r.content[1]).toEqual({ type: 'image', data: 'PNG', mimeType: 'image/png' })
    expect(r.isError).toBeUndefined()
  })

  it('reports a game that does not start, and stops even after an error', async () => {
    const fail = (async (m: string) => (m === 'game.play' ? { ok: false, error: 'Build failed', ...state([]) } : { status: 'stopped' })) as unknown as EngineInvoker
    expect(await playTest(fail, {}, { steps: [{ ms: 100 }] })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('FAILED: Build failed') }] })
    const calls: string[] = []
    const broken = (async (m: string) => { calls.push(m); if (m === 'game.input') throw new Error('The game is not running.'); return { status: 'stopped' } }) as unknown as EngineInvoker
    const r = await playTest(broken, null, { steps: [{ ms: 100 }], stop: true })
    expect(r.isError).toBe(true)
    expect(calls).toEqual(['game.input', 'game.stop'])
  })

  it('follows asked objects by id or name, else the player', () => {
    const all = [knight(0, 'idle'), tree] as never[]
    expect(pickWatched(all).map((e: { id: string }) => e.id)).toEqual(['player'])
    expect(pickWatched(all, ['Oak']).map((e: { id: string }) => e.id)).toEqual(['tree'])
    expect(entityLine(tree as never)).toBe('Oak (tree) at [5, 2, 0]')
  })

  it('play_game takes the test in the same call; plain play_game answers as before', async () => {
    const { invoke, calls } = fake()
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ content: { text?: string }[] }>> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')!
    const tested = await call({ method: 'tools/call', params: { name: 'play_game', arguments: { input: [{ actions: { move: [1, 0] }, ms: 300 }], stop: true } } }, {})
    expect(tested.content[0]!.text).toContain('after step 1')
    expect(calls.map(([m]) => m)).toEqual(['game.play', 'game.input', 'game.stop'])
    const plain = await call({ method: 'tools/call', params: { name: 'play_game', arguments: {} } }, {})
    expect(JSON.parse(plain.content[0]!.text!)).toMatchObject({ ok: true, status: 'playing' })
  })

  it('create_entity and update_entity take many in one undo step, checked first', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, p: unknown) => { calls.push([m, p]); return { created: [], updated: [] } }) as unknown as EngineInvoker
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }>> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')!
    await call({ method: 'tools/call', params: { name: 'create_entity', arguments: { entities: [{ preset: 'empty', id: 'house' }, { preset: 'sprite', parent: 'house', transform: { position: [1, 2, 0] } }] } } }, {})
    expect(calls[0]).toEqual(['scene.batch', { create: [{ preset: 'empty', id: 'house' }, { preset: 'sprite', parent: 'house', transform: { position: [1, 2, 0] } }] }])
    const bad = await call({ method: 'tools/call', params: { name: 'update_entity', arguments: { updates: [{ id: 'a', patch: {} }, { id: 'b', patch: { colour: 1 } }] } } }, {})
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('updates[1]')
    expect(calls).toHaveLength(1)
  })
})

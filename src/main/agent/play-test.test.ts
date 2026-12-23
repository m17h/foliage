import { describe, expect, it, vi } from 'vitest'
import { createEngineServer } from './engine-tools'
import { entityLine, frameStrip, FRAME_SIZE, pickWatched, playStarted, playTest, withReach } from './play-test'
import type { EngineInvoker } from './types'

const knight = (x: number, animation: string) => ({ id: 'player', name: 'Knight', enabled: true, position: [x, 0, 0], rotation: [0, 0, 0], velocity: [x ? 3 : 0, 0, 0], behaviors: ['TopDownCharacter'], sprite: { animation, direction: 'right' } })
const tree = { id: 'tree', name: 'Oak', enabled: true, position: [5, 2, 0], rotation: [0, 0, 0], behaviors: [] }
const state = (entities: unknown[], consoleLines: unknown[] = []) => ({ status: 'playing', scene: 's', build: { status: 'ok', buildId: 1, errors: [], warnings: [] }, errorCount: 0, warningCount: 0, stats: { fps: 60 }, pointerLocked: false, console: consoleLines, consoleOmitted: 0, snapshot: { scene: 's', time: 1, frame: 60, paused: false, entities, truncated: false } })

function fake() {
  const calls: [string, unknown][] = []
  let x = 0
  const invoke = (async (method: string, params: { steps?: { ms: number }[] }) => {
    // The look at what is out of reach has its own test below.
    if (method !== 'game.reach') calls.push([method, params])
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

  it('says what the person could not change by hand, when there is news', async () => {
    const { invoke } = fake()
    const finding = { title: 'You can’t move the separate things in “Relay”', why: 'About 26 things that stand apart are one single model.', where: 'assets/models/Relay.glb', fix: 'split it' }
    const withNews = (async (m: string, p: never) => (m === 'game.reach' ? { findings: [finding] } : invoke(m as never, p))) as unknown as EngineInvoker
    const text = (r: { content: unknown[] }) => r.content.map((c) => (c as { text?: string }).text ?? '').join('\n')
    const line = 'They can’t move the separate things in “Relay”. About 26 things that stand apart are one single model. [assets/models/Relay.glb] Fix: split it.'
    expect(text(await playTest(withNews, {}, { steps: [{ ms: 100 }] }))).toContain(line)
    expect(text(await playStarted(withNews, {}))).toContain(line)
    expect(text(await withReach(withNews, Promise.resolve({ content: [] })))).toContain(line)
    // Nothing found, or the look failed: not a word.
    const none = (async (m: string, p: never) => (m === 'game.reach' ? { findings: [] } : invoke(m as never, p))) as unknown as EngineInvoker
    for (const quiet of [none, invoke]) expect(text(await playStarted(quiet, {}))).not.toContain('reach')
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

  it('fails on runtime errors during the test, said first (B13)', async () => {
    const err = { id: 3, level: 'error', source: 'game', text: 'TypeError: x is undefined', at: 'behaviors/Coin.ts:4:2', count: 1 }
    const invoke = (async (m: string) => {
      if (m === 'game.play') return { ok: true, ...state([knight(0, 'idle')]) }
      if (m === 'game.input') return { ...state([knight(2, 'walk')], [err]), errorCount: 1 }
      return { status: 'stopped' }
    }) as unknown as EngineInvoker
    const r = await playTest(invoke, {}, { steps: [{ ms: 100 }], stop: true })
    expect(r.isError).toBe(true)
    const text = (r.content[0] as { text: string }).text
    expect(text.split('\n')[0]).toBe('FAILED: 1 runtime error while playing: TypeError: x is undefined (behaviors/Coin.ts:4:2)')
    // Errors already in the console before the test do not count; only new ones do.
    const old = (async (m: string) => (m === 'game.capture' ? { base64: 'P', mimeType: 'image/png' } : { ok: true, ...state([knight(0, 'idle')]), errorCount: 2 })) as unknown as EngineInvoker
    expect((await playTest(old, null, { steps: [{ ms: 100 }], capture: true })).isError).toBeUndefined()
    // An error that fell outside the console limit still shows in the count.
    let n = 0
    const hidden = (async () => ({ ...state([knight(0, 'idle')]), errorCount: n++ })) as unknown as EngineInvoker
    expect((await playTest(hidden, null, { steps: [{ ms: 100 }, { ms: 100 }] })).isError).toBe(true)
  })

  it('fails when a watched object is not in the game (B13)', async () => {
    const { invoke } = fake()
    const r = await playTest(invoke, {}, { steps: [{ ms: 100 }], watch: ['Hero'] })
    expect(r.isError).toBe(true)
    expect((r.content[0] as { text: string }).text.split('\n')[0]).toBe('FAILED: watched "Hero" not in the running game')
    // One of several is not there yet (an enemy that has not come): news, not a failed test.
    const some = await playTest(fake().invoke, {}, { steps: [{ ms: 100 }], watch: ['Hero', 'Oak'] })
    expect(some.isError).toBeUndefined()
    expect((some.content[0] as { text: string }).text.split('\n')[0]).toBe('watched "Hero" not in the running game now')
    const ok = await playTest(fake().invoke, {}, { steps: [{ ms: 100 }], watch: ['player', 'Oak'] })
    expect(ok.isError).toBeUndefined()
    const blind = (async (m: string) => (m === 'game.play' ? { ok: true, ...state([]), snapshot: null } : { ...state([]), snapshot: null })) as unknown as EngineInvoker
    expect(((await playTest(blind, {}, { steps: [{ ms: 100 }], watch: ['player'] })).content[0] as { text: string }).text).toMatch(/^FAILED: the watched objects could not be seen/)
  })

  it('follows asked objects by id or name, else the player', () => {
    const all = [knight(0, 'idle'), tree] as never[]
    expect(pickWatched(all).map((e: { id: string }) => e.id)).toEqual(['player'])
    expect(pickWatched(all, ['Oak']).map((e: { id: string }) => e.id)).toEqual(['tree'])
    expect(entityLine(tree as never)).toBe('Oak (tree) at [5, 2, 0]')
  })

  it('points, runs code, waits and takes pictures mid-step', async () => {
    const { invoke, calls } = fake()
    const said = (async (m: string, p: never) => (m === 'game.input' ? { ...(await (invoke as never as (m: string, p: never) => Promise<object>)(m, p)), said: ['boss.hp = 3'] } : invoke(m as never, p))) as unknown as EngineInvoker
    const r = await playTest(said, null, { steps: [
      { mouse: { at: 'Start', button: 'left' }, ms: 0 }, { run: 'const hp: number = 3; return hp', ms: 0 }, { actions: { aim: true }, until: "entity('boss').data.hp < 2", picture: true, ms: 900 },
    ] })
    expect(r.isError).toBeUndefined()
    const inputs = calls.filter(([m]) => m === 'game.input').map(([, p]) => p as { steps: { run?: string; until?: string }[]; aspect?: number; hold?: boolean })
    expect(inputs[0]!.aspect).toBeCloseTo(16 / 9)
    expect(inputs[1]!.steps[0]!.run).not.toContain(': number')
    expect(inputs[2]).toMatchObject({ hold: true })
    expect(inputs[2]!.steps[0]!.until).toMatch(/return entity\("boss"\)\.data\.hp < 2/)
    // Held through the picture, then let go.
    expect(calls.map(([m]) => m)).toEqual(['game.input', 'game.input', 'game.input', 'game.capture', 'game.input'])
    expect(inputs[3]!.steps).toEqual([])
    const text = (r.content[0] as { text: string }).text
    expect(text).toContain('after step 1 (mouse left button "Start", 0 ms)')
    expect(text).toContain('boss.hp = 3')
    const wrong = await playTest(fake().invoke, null, { steps: [{ run: 'const = 3', ms: 0 }] })
    expect((wrong.content[0] as { text: string }).text).toMatch(/FAILED: The code to run in the game has a mistake: .*line 1/)
  })

  it('requests only watched ids and names at startup and at every step', async () => {
    const { invoke, calls } = fake()
    const watch = ['player', 'Oak']
    await playTest(invoke, { waitMs: 0 }, { watch, steps: [{ ms: 1 }, { ms: 2 }] })
    expect(calls).toEqual([
      ['game.play', { waitMs: 0, watch }],
      ['game.input', { steps: [{ ms: 1 }], consoleLimit: 30, watch }],
      ['game.input', { steps: [{ ms: 2 }], consoleLimit: 30, watch }],
    ])
  })

  it('does not infer absence from a partial snapshot or reuse a stale snapshot after a timeout', async () => {
    const partial = state([tree])
    partial.snapshot.truncated = true
    for (const snapshot of [partial.snapshot, null]) {
      const invoke = (async (m: string) => m === 'game.play' ? { ok: true, ...state([knight(0, 'idle')]) } : { ...state([]), snapshot }) as unknown as EngineInvoker
      const r = await playTest(invoke, {}, { watch: ['player'], steps: [{ ms: 1 }] })
      expect(r.isError).toBe(true)
      const text = (r.content[0] as { text: string }).text
      expect(text).toContain(snapshot ? 'partial snapshot' : 'game did not answer')
      expect(text).not.toContain('not in the running game')
    }
  })

  it('play_game takes the test in the same call; plain play_game answers as before', async () => {
    const { invoke, calls } = fake()
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ content: { text?: string }[] }>> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')!
    const tested = await call({ method: 'tools/call', params: { name: 'play_game', arguments: { input: [{ actions: { move: [1, 0] }, ms: 300 }], stop: true } } }, {})
    expect(tested.content[0]!.text).toContain('after step 1')
    // First it asks whether a game runs (none here: it starts one).
    expect(calls.map(([m]) => m)).toEqual(['game.state', 'game.play', 'game.input', 'game.stop'])
    const plain = await call({ method: 'tools/call', params: { name: 'play_game', arguments: {} } }, {})
    expect(JSON.parse(plain.content[0]!.text!)).toMatchObject({ ok: true, status: 'playing' })
  })

  it('frames: a strip of pictures over time right after the input, each saying when it was taken', async ({ onTestFinished }) => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { invoke, calls } = fake()
    const pending = playTest(invoke, {}, { steps: [{ actions: { primary: true }, ms: 100 }], frames: { count: 3, every: 20 }, stop: true })
    await vi.advanceTimersByTimeAsync(40)
    const r = await pending
    expect(calls.map(([m]) => m)).toEqual(['game.play', 'game.input', 'game.capture', 'game.capture', 'game.capture', 'game.stop'])
    // Small pictures: several go back at once.
    // All but the last say more follow, so the game keeps one layout for the whole strip.
    expect(calls.filter(([m]) => m === 'game.capture').map(([, p]) => p)).toEqual([{ maxSize: FRAME_SIZE, more: true }, { maxSize: FRAME_SIZE, more: true }, { maxSize: FRAME_SIZE }])
    const text = (r.content[0] as { text: string }).text
    expect(text).toContain('frames: 3 pictures at 0, 20, 40 ms after the last input')
    expect(r.content.filter((c) => c.type === 'image')).toHaveLength(3)
    expect(r.content[1]).toMatchObject({ type: 'text', text: 'frame 1: 0 ms' })
  })

  it('frames are spaced by the clock and never more than 8', async () => {
    let clock = 0
    const shots: number[] = []
    const invoke = (async () => {
      shots.push(clock)
      clock += 30
      return { base64: 'P', mimeType: 'image/jpeg' }
    }) as unknown as EngineInvoker
    const strip = await frameStrip(invoke, { count: 20, every: 0 }, 300, () => clock)
    expect(shots).toHaveLength(8)
    expect(strip.text).toContain('frames: 8 pictures at 0, 30, 60')
  })

  it('play_game frames on the running game reaches the strip without input', async () => {
    const { invoke, calls } = fake()
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ content: { type: string; text?: string }[] }>> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')!
    const r = await call({ method: 'tools/call', params: { name: 'play_game', arguments: { mode: 'running', frames: 2, every: 30 } } }, {})
    expect(calls.map(([m]) => m)).toEqual(['game.capture', 'game.capture'])
    expect(r.content.filter((c) => c.type === 'image')).toHaveLength(2)
  })

  it('create_entity and update_entity take many in one undo step, checked first', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, p: unknown) => { calls.push([m, p]); return { created: [], updated: [] } }) as unknown as EngineInvoker
    const server = createEngineServer(invoke) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }>> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')!
    await call({ method: 'tools/call', params: { name: 'create_entity', arguments: { entities: [{ preset: 'empty', id: 'house' }, { preset: 'sprite', parent: 'house', transform: { position: [1, 2, 0] } }] } } }, {})
    expect(calls[0]).toEqual(['scene.batch', { create: [{ preset: 'empty', id: 'house' }, { preset: 'sprite', parent: 'house', transform: { position: [1, 2, 0] } }] }])
    const bad = await call({ method: 'tools/call', params: { name: 'update_entity', arguments: { updates: [{ id: 'a', patch: {} }, { id: 'b', patch: { velocity: 1 } }] } } }, {})
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('updates[1]')
    expect(calls).toHaveLength(1)
  })
})

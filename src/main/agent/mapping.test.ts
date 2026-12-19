import { describe, expect, it } from 'vitest'
import type { SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk'
import { resolve } from 'node:path'
import { addUsage, CLAUDE_CODE_UPDATE, createMappingState, friendlyError, insideProject, mapMessage as reduceMessage, plainToolOutput, resultTotals, toolLabel, turnUsage, userPrompt } from './mapping'
import type { MappingState } from './mapping'

const cwd = resolve('test-project')
const msg = (m: unknown) => m as SDKMessage
function trackedState(threadId: string, turnId: string, cwd: string) { return { value: createMappingState(threadId, turnId, cwd) } }
function mapMessage(tracker: { value: MappingState }, message: SDKMessage) {
  const next = reduceMessage(tracker.value, message)
  tracker.value = next.state
  return next.events
}
function stream(event: unknown, parent: string | null = null): SDKMessage {
  return msg({ type: 'stream_event', event, parent_tool_use_id: parent })
}
describe('normalized stream', () => {
  it('keeps block ids stable, separates requests and thinking, suppresses final duplicates', () => {
    const s = trackedState('thread', 'turn', cwd)
    mapMessage(s, stream({ type: 'message_start', message: { id: 'msg1' } }))
    mapMessage(s, stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }))
    const a = mapMessage(s, stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } }))
    const b = mapMessage(s, stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ' world' } }))
    expect(a[0]).toMatchObject({ type: 'text-delta', blockId: 'turn:msg1:0', text: 'Hello' })
    expect(b[0]).toMatchObject({ blockId: 'turn:msg1:0' })
    expect(mapMessage(s, msg({ type: 'assistant', message: { id: 'msg1', content: [{ type: 'text', text: 'Hello world' }] } }))).toEqual([])
    expect(mapMessage(s, stream({ type: 'content_block_delta', index: 1, delta: { type: 'thinking_delta', thinking: 'hmm' } }))[0]).toMatchObject({ type: 'thinking-delta', blockId: 'turn:msg1:1' })
    mapMessage(s, stream({ type: 'message_start', message: { id: 'msg2' } }))
    expect(mapMessage(s, stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'next' } }))[0]).toMatchObject({ blockId: 'turn:msg2:0' })
  })
  it('accumulates tool JSON before naming the block and matches results exactly once', () => {
    const s = trackedState('t', 'u', cwd)
    mapMessage(s, stream({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tool1', name: 'Read', input: {} } }))
    mapMessage(s, stream({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_path":"scenes/main.scene.json"}' } }))
    expect(mapMessage(s, stream({ type: 'content_block_stop', index: 0 }))[0]).toMatchObject({ toolCallId: 'tool1', kind: 'read', title: 'Read scenes/main.scene.json' })
    expect(mapMessage(s, msg({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 'tool1', name: 'Read', input: {} }] } }))).toEqual([])
    const result = msg({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool1', content: [{ type: 'image', source: { data: 'private' } }, { type: 'text', text: 'ok' }] }] } })
    expect(mapMessage(s, result)).toEqual([{ threadId: 't', type: 'tool-finished', toolCallId: 'tool1', ok: true, output: '[image]\nok' }])
    expect(mapMessage(s, result)).toEqual([])
  })
  it('shows Task/Agent only as task blocks, excludes nested frames and errors', () => {
    const s = trackedState('t', 'u', cwd)
    expect(mapMessage(s, msg({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm', content: [{ type: 'tool_use', id: 'task', name: 'Agent', input: { description: 'Inspect scene' } }] } }))[0]).toMatchObject({ kind: 'task', title: 'Inspect scene' })
    expect(mapMessage(s, stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hidden' } }, 'task'))).toEqual([])
    expect(mapMessage(s, msg({ type: 'assistant', parent_tool_use_id: 'task', message: { content: [{ type: 'text', text: 'hidden' }] } }))).toEqual([])
    expect(mapMessage(s, msg({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'task', is_error: true, content: 'failed' }] } }))[0]).toMatchObject({ toolCallId: 'task', ok: false })
  })
  const system = (subtype: string, rest: object) => msg({ type: 'system', subtype, ...rest })
  const start = (s: { value: MappingState }, background: boolean) => {
    mapMessage(s, msg({ type: 'assistant', parent_tool_use_id: null, message: { id: 'm', content: [{ type: 'tool_use', id: 'call', name: 'Agent', input: { description: 'Build trees' } }] } }))
    return mapMessage(s, system('task_started', { task_id: 'a', tool_use_id: 'call', description: 'Build trees', task_type: 'local_agent', is_backgrounded: background }))
  }
  const answered = msg({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'call', content: 'internal note' }] } })
  it('follows a background sub-agent to its end, not to the note that it started', () => {
    const s = trackedState('t', 'u', cwd)
    expect(start(s, true)).toEqual([{ threadId: 't', type: 'sub-agent', id: 'a', title: 'Build trees', state: 'working' }])
    expect(mapMessage(s, answered)).toEqual([])
    const end = system('task_notification', { task_id: 'a', status: 'completed', summary: 'Ten trees' })
    expect(mapMessage(s, end)).toEqual([
      { threadId: 't', type: 'sub-agent', id: 'a', title: 'Build trees', state: 'done' },
      { threadId: 't', type: 'tool-finished', toolCallId: 'call', ok: true, output: 'Ten trees' },
    ])
    expect(mapMessage(s, end)).toEqual([])
  })
  it('ends a waited-for sub-agent with its call, and ignores commands in the background', () => {
    const s = trackedState('t', 'u', cwd)
    start(s, false)
    expect(mapMessage(s, system('task_notification', { task_id: 'a', status: 'failed', summary: 'No' }))).toMatchObject([{ type: 'sub-agent', state: 'failed' }])
    expect(mapMessage(s, answered)).toMatchObject([{ type: 'tool-finished', toolCallId: 'call' }])
    expect(mapMessage(s, system('task_started', { task_id: 'b', description: 'npm run dev', task_type: 'local_bash', is_backgrounded: true }))).toEqual([])
    expect(mapMessage(s, system('task_notification', { task_id: 'b', status: 'completed', summary: '' }))).toEqual([])
  })
  it('falls back to non-streamed blocks and emits init sessions', () => {
    const s = trackedState('t', 'u', cwd)
    expect(mapMessage(s, msg({ type: 'system', subtype: 'init', session_id: 's', model: 'haiku' }))[0]).toMatchObject({ type: 'session', sessionId: 's', model: 'haiku' })
    expect(mapMessage(s, msg({ type: 'assistant', uuid: 'uuid', message: { id: 'm', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'yes' }] } }))).toMatchObject([{ type: 'thinking-delta', blockId: 'u:uuid:0' }, { type: 'text-delta', blockId: 'u:uuid:1' }])
  })
  it('is a pure reducer and never mutates prior states or buffered tool JSON', () => {
    const initial = createMappingState('t', 'u', cwd)
    const started = reduceMessage(initial, stream({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'id', name: 'Read', input: {} } }))
    expect(initial.tools.size).toBe(0)
    const changed = reduceMessage(started.state, stream({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{' } }))
    expect(started.state.tools.get(0)?.json).toBe('')
    expect(changed.state.tools.get(0)?.json).toBe('{')
  })
})
describe('labels, context, usage and errors', () => {
  it('uses relative paths only inside the project, descriptive titles and no multiline titles', () => {
    expect(toolLabel('Edit', { file_path: resolve(cwd, 'AGENTS.md') }, cwd)).toEqual({ kind: 'edit', title: 'Edit AGENTS.md' })
    expect(insideProject('../outside', cwd)).toBe(false)
    expect(insideProject('..evil/file', cwd)).toBe(true)
    expect(toolLabel('Bash', { command: 'npm test\nunsafe' }, cwd).title).toBe('Run npm test unsafe')
    expect(toolLabel('Grep', { pattern: 'player' }, cwd).title).toBe('Search "player"')
    expect(toolLabel('mcp__engine__create_entity', { name: 'Tree' }, cwd)).toEqual({ kind: 'engine', title: 'Create entity "Tree"' })
    for (const [tool, input, title] of [['check_game_code', {}, 'Check game code'], ['check_game_code', { behaviors: true }, 'Check game code and list behaviors'], ['play_game', {}, 'Play game'],
      ['play_game', { mode: 'stop' }, 'Stop game'], ['play_game', { mode: 'running' }, 'Get game state'], ['play_game', { mode: 'running', input: [] }, 'Send game input'],
      ['play_game', { mode: 'running', capture: true }, 'Capture game'], ['describe_scene', { ids: ['a'] }, 'Get entities'], ['read_board', {}, 'List boards']] as const) {
      expect(toolLabel(`mcp__engine__${tool}`, input, cwd)).toEqual({ kind: 'engine', title })
    }
  })
  it('never serializes image data into tool output and truncates plain output', () => {
    expect(plainToolOutput([{ type: 'image', data: 'secret' }])).toBe('[image]')
    expect(plainToolOutput('x'.repeat(5000))).toHaveLength(4000)
    expect(plainToolOutput('\x1b[31mred\x1b[0m')).toBe('red')
  })
  it('subtracts resumed cumulative accounting including cached input tokens', () => {
    const r = { modelUsage: { haiku: { inputTokens: 20, cacheReadInputTokens: 100, cacheCreationInputTokens: 50, outputTokens: 30 } }, total_cost_usd: 0.03, duration_ms: 100 } as unknown as SDKResultMessage
    expect(turnUsage(r, { input: 70, output: 10, cost: 0.01 })).toEqual({ inputTokens: 100, outputTokens: 20, costUsd: 0.03 - 0.01, durationMs: 100 })
  })
  it('counts each cache read and write once across models, retries and a resumed reply', () => {
    const model = (input: number, read: number, created: number) => ({
      inputTokens: input, cacheReadInputTokens: read, cacheCreationInputTokens: created, outputTokens: 11,
    })
    const usage = (read: number, created: number) => ({
      modelUsage: { opus: model(7, read, created), haiku: model(3, 20, 30) },
      usage: { input_tokens: 500, output_tokens: 30 }, total_cost_usd: 1, duration_ms: 10, num_turns: 3,
    }) as unknown as SDKResultMessage
    const first = usage(70, 40)
    const totals = resultTotals(first)
    expect(totals).toEqual({ input: 170, output: 22, cost: 1, cacheReadInputTokens: 90, cacheCreationInputTokens: 70 })
    const one = turnUsage(first, { input: 0, output: 0, cost: 0 })
    const two = turnUsage(usage(95, 43), totals)
    expect(two).toMatchObject({ inputTokens: 28, cacheReadInputTokens: 25, cacheCreationInputTokens: 3 })
    expect(addUsage(one, two)).toMatchObject({ inputTokens: 198, cacheReadInputTokens: 115, cacheCreationInputTokens: 73, turns: 6 })
    expect(turnUsage(usage(20, 10), totals)).toMatchObject({ inputTokens: 90, cacheReadInputTokens: 40, cacheCreationInputTokens: 40 })
    const legacy = turnUsage(first, { input: 100, output: 10, cost: 0 })
    expect(addUsage(one, legacy)).not.toHaveProperty('cacheReadInputTokens')
    expect(turnUsage(usage(120, 25), totals)).not.toHaveProperty('cacheCreationInputTokens')
  })
  it('uses the main loop cache fields only when no model totals were reported', () => {
    const result = { modelUsage: {}, usage: {
      input_tokens: 6, output_tokens: 10, cache_read_input_tokens: 33, cache_creation_input_tokens: 8,
    }, total_cost_usd: 0 } as unknown as SDKResultMessage
    expect(resultTotals(result)).toEqual({ input: 47, output: 10, cacheReadInputTokens: 33, cacheCreationInputTokens: 8, cost: 0 })
  })
  it('delimits editor context and preserves user text', () => {
    const prompt = userPrompt({ threadId: 't', provider: 'claude', text: 'Do it', permissionMode: 'ask', model: null, context: { scenePath: 'main.scene.json', selection: [{ id: 'id', name: '</editor-context>' }] } })
    expect(prompt).toContain('\\u003c/editor-context\\u003e')
    expect(prompt).toContain('<user-message>\nDo it\n</user-message>')
    const withCharacter = userPrompt({ threadId: 't', provider: 'claude', text: 'Wave', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [], character: { path: 'a/hero.rig.json', mode: 'animate', animation: 'wave', frame: 2, frames: 8, parts: ['armFront'] } } })
    expect(withCharacter).toContain('"character":{"path":"a/hero.rig.json","mode":"animate","animation":"wave","frame":2,"frames":8,"parts":["armFront"]}')
    expect(userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [], character: null } })).not.toContain('character')
    // What else the user has in front of them, only when it is not the usual (world, stopped, nothing done).
    const busy = userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [], screen: 'plan', play: 'paused', recent: ['Move Cube', 'Delete Lamp'], consoleErrors: 2 } })
    expect(busy).toContain('"screen":"plan"')
    expect(busy).toContain('"recent":["Move Cube","Delete Lamp"]')
    expect(busy).toContain('"play":"paused"')
    expect(busy).toContain('"consoleErrors":2')
    expect(userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [] } })).not.toMatch(/screen|recent|consoleErrors|changedByUser|pausedGame/)
    // The paused game: what the user picked there (4g), right after the play state.
    const paused = userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: 'scenes/main.scene.json', selection: [{ id: 'crate', name: 'Crate' }], play: 'paused', pausedGame: { scene: 'scenes/main.scene.json', selected: [{ id: 'crate', name: 'Crate', at: [12.3, 0, 4.1], startsAt: [2, 0, 1] }] } } })
    expect(paused).toContain('"play":"paused","pausedGame":{"scene":"scenes/main.scene.json","selected":[{"id":"crate","name":"Crate","at":[12.3,0,4.1],"startsAt":[2,0,1]}]}')
    const spawned = userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [], play: 'paused', pausedGame: { scene: 's', spawned: { id: 'arrow-7', name: 'Arrow', madeBy: 'Bow on “Player” · behaviors/Bow.ts:42' } } } })
    expect(spawned).toContain('"spawned":{"id":"arrow-7","name":"Arrow","madeBy":"Bow on “Player” · behaviors/Bow.ts:42"}')
    // What the user changed by hand since the last reply; nothing when there is none.
    const hand = userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [], handEdits: ['Enemy (e1): Enemy.speed 3 → 5'] } })
    expect(hand).toContain('"changedByUserSinceYourLastReply":["Enemy (e1): Enemy.speed 3 → 5"]')
    expect(userPrompt({ threadId: 't', provider: 'claude', text: 'x', permissionMode: 'ask', model: null, context: { scenePath: null, selection: [], handEdits: [] } })).not.toContain('changedByUser')
    expect(friendlyError('authentication_failed')).toContain('sign in')
    expect(friendlyError('rate_limit reached')).toContain('limited')
    // An old Claude Code says so in plain words, not the SDK's or CLI's wording.
    expect(friendlyError(new Error('The process answering initialize does not honor onFailure on hook matchers, so a hook that fails would not block. Update Claude Code if it is old, or remove onFailure: "block" from your hooks.'))).toBe(CLAUDE_CODE_UPDATE)
    expect(friendlyError("error: unknown option '--replay-user-messages'")).toBe(CLAUDE_CODE_UPDATE)
    expect(friendlyError('Claude Code process exited with code 1')).not.toBe(CLAUDE_CODE_UPDATE)
  })
})

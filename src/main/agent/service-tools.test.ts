import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentConnectionsTurn } from '../connections/agent-types'
import { startFakePixelLab, type FakePixelLab } from '../connections/fake/pixellab-fake'
import { pixelLabVerdict } from '../connections/pixellab/adapter'
import { serviceTools, type ServiceTools } from './service-tools'

const TOKEN = 'fake-pixellab-token'
let fake: FakePixelLab
const open: ServiceTools[] = []
beforeAll(async () => { fake = await startFakePixelLab({ tokens: [TOKEN], pollsUntilReady: 0 }) })
afterAll(async () => {
  await Promise.all(open.map((s) => s.close()))
  await fake.close()
})

function setup(token = TOKEN, url = `${fake.origin}/mcp`) {
  const { signal } = new AbortController()
  const verdict: AgentConnectionsTurn['verdict'] = (name, input) => pixelLabVerdict(name, input, 'ask', { askBeforeSpending: true })
  const tools = serviceTools({ servers: { pixellab: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } }, verdict }, signal,
    (value) => JSON.parse(JSON.stringify(value).replaceAll(token, '[hidden token]').replaceAll('Balance', '[redacted]')))
  open.push(tools)
  const use = async (name: string, args: Record<string, unknown>) => {
    const result = await tools.programs.find((p) => p.tool.name === name)!.tool.handler(args as never, {})
    return { ok: !result.isError, text: result.content.map((c) => c.type === 'text' ? c.text : `[${c.type}]`).join('\n') }
  }
  return { tools, use }
}

describe('connected services for Codex', () => {
  it('finds tools, without the ones that are turned off, and uses them with the token kept here', async () => {
    const { use } = setup()
    const all = await use('find_service_tools', {})
    expect(all.text).toContain('mcp__pixellab__create_character: Queue a character')
    expect(all.text).not.toContain('sandbox_bash')
    const found = await use('find_service_tools', { query: 'create character' })
    expect(found.text).toMatch(/^## mcp__pixellab__create_character\n/)
    expect(found.text).toContain('n_directions')
    const made = await use('use_service_tool', { name: 'mcp__pixellab__create_character', input: { description: 'knight' } })
    expect(made).toMatchObject({ ok: true, text: expect.stringContaining('character_id') })
    expect(await use('use_service_tool', { name: 'mcp__pixellab__create_character', input: {} })).toMatchObject({ ok: false, text: expect.stringContaining('description is required') })
    expect(await use('use_service_tool', { name: 'mcp__pixellab__get_balance', input: {} })).toMatchObject({ ok: true, text: expect.stringContaining('[redacted]') })
    expect(fake.calls.filter((c) => c.path === '/mcp').every((c) => c.authorized)).toBe(true)
  })

  it('is asked about as the service\'s own tool, and only that one is used', async () => {
    const { tools, use } = setup()
    const shown = tools.programs.find((p) => p.tool.name === 'use_service_tool')!.shown!
    expect(shown({ name: 'mcp__pixellab__create_character', input: { description: 'x' } })).toEqual({ name: 'mcp__pixellab__create_character', input: { description: 'x' } })
    for (const name of ['mcp__other__x', 'create_character', 'mcp__engine__delete_entities', 4]) expect(shown({ name, input: {} }).name).toBe('mcp__engine__use_service_tool')
    const before = fake.calls.filter((c) => c.tool).length
    for (const name of ['mcp__other__x', 'create_character', 'mcp__pixellab__nothing']) expect(await use('use_service_tool', { name, input: {} })).toMatchObject({ ok: false, text: expect.stringContaining('no service tool') })
    expect(fake.calls.filter((c) => c.tool)).toHaveLength(before)
  })

  it('says what to check when the service refuses, without its words', async () => {
    for (const { use } of [setup('wrong-token-1'), setup(TOKEN, 'http://127.0.0.1:9/mcp')]) {
      const { ok, text } = await use('find_service_tools', {})
      expect(ok).toBe(false)
      expect(text).toContain('Settings → Connections')
      expect(text).not.toMatch(/wrong-token|127\.0\.0\.1/)
    }
  })
})

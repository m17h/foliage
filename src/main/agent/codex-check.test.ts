import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as discovery from './codex-discovery'
import * as rpc from './codex-rpc'
import { CodexToolCheck } from './codex-check'
import { ScriptedCodex } from './scripted-codex'

function setup(name = 'example-1', status = 'disabled', tools = {}) {
  vi.spyOn(discovery, 'findCodex').mockResolvedValue('client')
  const first = new ScriptedCodex()
  const second = new ScriptedCodex()
  const peers = [first, second]
  const open = vi.spyOn(rpc, 'openCodex').mockImplementation(() => peers.shift()!)
  for (const peer of peers) {
    const request = peer.request.bind(peer)
    peer.request = async (method, params) => {
      const result = await request(method, params)
      if (method === 'config/read') {
        const server = { enabled: peer === first, env: { token: 'never-log' } }
        Object.assign(result.config as object, { mcp_servers: { [name]: server } })
      }
      if (method === 'mcpServerStatus/list') result.data = [{
        name, runtimeStatus: status, tools, resources: [], resourceTemplates: [],
      }]
      return result
    }
  }
  return { open, first, second, check: new CodexToolCheck() }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Codex editor compatibility check', () => {
  it('shares concurrent checks, disables each integration and discards the workspace without running a turn', async () => {
    const { open, first, second, check } = setup()
    const pending = check.run()
    expect(check.run()).toBe(pending)
    const result = await pending
    expect(result).toEqual({ ok: true, value: { tools: expect.any(Number), inheritedInstructions: false } })
    expect(open).toHaveBeenCalledTimes(2)
    const [, cwd, args] = open.mock.calls[1]!
    expect(args).toContain('mcp_servers.example-1.enabled=false')
    expect(args).toContain('features.hooks=false')
    expect(JSON.stringify(open.mock.calls)).not.toContain('never-log')
    expect(first.requests.map(r => r.method)).toEqual(['initialize', 'config/read'])
    expect(second.requests.map(r => r.method)).toEqual([
      'initialize', 'account/read', 'config/read', 'thread/start',
      'experimentalFeature/list', 'hooks/list', 'mcpServerStatus/list',
    ])
    expect(second.requests[3]!.params).toMatchObject({ cwd, ephemeral: true, environments: [] })
    expect(second.onRequest).toBeUndefined()
    expect(cwd).toContain('foliage-codex-check-')
    expect(existsSync(cwd!)).toBe(false)
  })

  it('reports inherited instructions without disclosing the source or enabling a turn', async () => {
    const { check, second } = setup()
    const request = second.request.bind(second)
    second.request = async (method, params) => {
      const value = await request(method, params)
      if (method === 'thread/start') value.instructionSources = ['/private/source']
      return value
    }
    expect(await check.run()).toEqual({ ok: true, value: { tools: expect.any(Number), inheritedInstructions: true } })
    expect(second.requests.map(r => r.method)).not.toContain('turn/start')
  })

  it.each(['a.b', 'bad=name', 'x'.repeat(129)])('refuses an ambiguous configuration key %s before opening a thread', async name => {
    const { open, check } = setup(name)
    expect(await check.run()).toMatchObject({ ok: false })
    expect(open).toHaveBeenCalledOnce()
  })

  it.each([['connected', {}], ['starting', {}], ['disabled', { private: {} }]] as const)(
    'rejects unexpected runtime state %s even with a disabled configuration', async (status, tools) => {
      const { check } = setup('example', status, tools)
      expect(await check.run()).toMatchObject({ ok: false, error: expect.stringContaining('restrictions') })
    })

  it('does not report raw process errors or start another client on failure', async () => {
    const { check, first, open } = setup()
    first.request = async () => { throw Error('never-log') }
    expect(await check.run()).toEqual({ ok: false, error: expect.not.stringContaining('never-log') })
    expect(open).toHaveBeenCalledOnce()
  })

  it.each(['timeout', 'shutdown'])('closes a stalled check on %s', async reason => {
    vi.useFakeTimers()
    const { check, open, first } = setup()
    let started!: () => void
    const ready = new Promise<void>(resolve => { started = resolve })
    first.request = async () => { started(); await first.closed; throw Error('closed') }
    const pending = check.run()
    await ready
    if (reason === 'shutdown') await check.shutdown()
    else await vi.advanceTimersByTimeAsync(20_000)
    expect(await pending).toMatchObject({ ok: false })
    expect(open).toHaveBeenCalledOnce()
    expect(existsSync(open.mock.calls[0]![1]!)).toBe(false)
  })
})

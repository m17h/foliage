import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { findCodex } from './codex-discovery'
import { openCodex } from './codex-rpc'
import { CodexTurn } from './codex-turn'

// Explicit opt-in. Empty workspace, ephemeral thread. Never send turn/start
// (even if the adapter changes) or let any server request run an editor tool.
it.skipIf(process.env.FOLIAGE_CODEX_PREFLIGHT !== '1')('the local Codex installation accepts Foliage tools without a model turn', async () => {
  const file = await findCodex()
  if (!file) throw Error('Codex CLI not installed')
  const cwd = await mkdtemp(join(tmpdir(), 'foliage-codex-check-'))
  const peer = openCodex(file)
  try {
    const request = peer.request
    const cancel = new AbortController()
    let accepted = false
    let tools = 0
    let phase = 'initialize'
    peer.request = async (method, params) => {
      phase = method
      if (method === 'initialize' || method === 'account/read') return request(method, params)
      if (method !== 'thread/start') throw Error('No model calls allowed')
      tools = Array.isArray(params.dynamicTools) ? params.dynamicTools.length : 0
      return request(method, { ...params, ephemeral: true })
    }
    const result = await new CodexTurn(peer, {
      cwd, signal: cancel.signal, instructions: 'Use the editor tools.', prompt: '',
      request: { threadId: 'check', provider: 'codex', text: '', context: null, permissionMode: 'ask', model: null },
      invoke: async () => { throw Error('No editor operations allowed') },
      emit: event => {
        if (event.type !== 'session') return
        accepted = true
        cancel.abort()
      },
    }).run()
    expect(accepted, phase + ' — ' + (result.error ?? 'no session')).toBe(true)
    expect(tools).toBeGreaterThan(0)
    expect(phase).toBe('thread/start')
    expect(result.outcome).toBe('interrupted')
    console.log('Accepted', tools, 'Foliage tool definitions. No model turn started.')
  } finally {
    peer.close(true)
    await peer.closed
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}, 40_000)

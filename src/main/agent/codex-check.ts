import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CodexCompatibility } from '../../shared/agent'
import type { Result } from '../../shared/project'
import { findCodex } from './codex-discovery'
import { initialize, openCodex, type CodexPeer } from './codex-rpc'
import { configuredServers, CodexSetupError, prepareCodexSession, serverArgs } from './codex-session'
import { codexTools } from './codex-tools'

const allowed = new Set(['initialize', 'account/read', 'config/read', 'thread/start',
  'experimentalFeature/list', 'hooks/list', 'mcpServerStatus/list'])

// Keep this boundary even if the shared session setup changes. No server
// request handler, project folder, persistent thread or model turn.
function checkPeer(file: string, cwd: string, servers: string[]): CodexPeer {
  const peer = openCodex(file, cwd, serverArgs(servers))
  const request = peer.request.bind(peer)
  peer.request = (method, params) => {
    if (!allowed.has(method) || (method === 'thread/start' && (params.ephemeral !== true || params.cwd !== cwd))) {
      throw Error('Unexpected Codex check request')
    }
    return request(method, params)
  }
  return peer
}

export class CodexToolCheck {
  private pending?: Promise<Result<CodexCompatibility>>
  private readonly controller = new AbortController()

  run() {
    return this.pending ??= this.inspect().finally(() => { this.pending = undefined })
  }

  async shutdown() {
    this.controller.abort()
    await this.pending
  }

  private async inspect(): Promise<Result<CodexCompatibility>> {
    const { signal } = this.controller
    let cwd: string | undefined
    let peer: CodexPeer | undefined
    let timedOut = false
    const stop = () => peer?.close(true)
    const timer = setTimeout(() => { timedOut = true; stop() }, 20_000)
    signal.addEventListener('abort', stop, { once: true })
    try {
      const file = await findCodex()
      if (!file) return { ok: false, error: 'Install the Codex CLI and check accounts again.' }
      cwd = await mkdtemp(join(tmpdir(), 'foliage-codex-check-'))
      if (signal.aborted || timedOut) throw Error()
      // Config tables merge. Discover only the names, then disable each server
      // at process launch before opening any thread. Never rewrite user config.
      peer = checkPeer(file, cwd, [])
      await initialize(peer, true)
      const servers = await configuredServers(peer, cwd, false)
      peer.close()
      await peer.closed
      if (signal.aborted || timedOut) throw Error()
      peer = checkPeer(file, cwd, servers)
      const { definitions } = codexTools(async () => { throw Error('No editor operations allowed') })
      const { inheritedInstructions } = await prepareCodexSession(peer, { cwd, model: null, instructions: 'Use the editor tools.', definitions, ephemeral: true })
      return { ok: true, value: { tools: definitions.length, inheritedInstructions } }
    } catch (error) {
      return { ok: false, error: timedOut ? 'Codex took too long. Try checking again.'
        : error instanceof CodexSetupError ? error.message : 'Could not check editor tools. Update Codex and check accounts again.' }
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      peer?.close()
      await peer?.closed
      if (cwd) await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

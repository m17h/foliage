import type { AgentProviderStatus } from '../../shared/agent'
import { emit, handle } from '../context'
import { invokeEngine } from '../engine-rpc'
import { getCurrentProject, onCurrentProjectChanged } from '../project/state'
import { agentConnections } from '../connections'
import { ClaudeProvider } from './claude'

const claude = new ClaudeProvider({ emit: (event) => { emit('agent:event', event) }, invokeEngine, getProjectDir: () => getCurrentProject()?.path ?? null, connections: agentConnections })
const codex: AgentProviderStatus = { id: 'codex', label: 'Codex', supported: false, installed: false,
  executablePath: null, version: null, authenticated: null, problem: 'Codex support is coming later.', models: [] }
let registered = false
let projectReset: Promise<void> = Promise.resolve()

export function registerAgentIpc(): void {
  if (registered) return
  registered = true
  onCurrentProjectChanged(() => { projectReset = projectReset.then(() => claude.shutdown()).catch(() => undefined) })
  handle('agent:getStatus', async () => [await claude.status(), codex])
  handle('agent:send', async (request) => {
    try {
      await projectReset
      return request?.provider === 'claude' ? await claude.send(request) : { ok: false, error: 'Codex support is coming later.' }
    } catch { return { ok: false, error: 'The agent host could not accept this message.' } }
  })
  handle('agent:interrupt', async (id) => { await claude.interrupt(id).catch(() => undefined) })
  handle('agent:respondPermission', (response) => { claude.respondPermission(response) })
  handle('agent:disposeThread', async (id) => { await claude.disposeThread(id).catch(() => undefined) })
}

export async function shutdownAgents(): Promise<void> {
  await projectReset
  await claude.shutdown()
}

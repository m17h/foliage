import { CodexAccessError } from './codex-errors'
import { codexAccount } from './codex-discovery'
import { initialize, type CodexPeer, type Params } from './codex-rpc'
import type { codexTools } from './codex-tools'
import { object } from './mapping'

// Keep these off both at process launch and when loading a thread's configuration.
// A read-only sandbox alone still allows commands and external tools. Web search
// stays on: OpenAI runs it, and it can't touch this computer.
export const disabledFeatures = [
  'apps', 'plugins', 'hooks', 'multi_agent', 'multi_agent_v2', 'shell_tool', 'shell_snapshot',
  'memories', 'view_image', 'image_generation', 'browser_use', 'computer_use', 'in_app_browser',
  'code_mode', 'skill_mcp_dependency_install', 'goals',
]
const settings = {
  'skills.include_instructions': false, 'skills.bundled.enabled': false, 'features.skip_host_skill_discovery': true,
  web_search: 'live', notify: [], project_doc_max_bytes: 0, 'features.unified_exec': false,
  ...Object.fromEntries(disabledFeatures.map(name => ['features.' + name, false])),
}
const empty = (list: unknown) => Array.isArray(list) && list.length === 0
const record = (value: unknown): value is Params => !!value && typeof value === 'object' && !Array.isArray(value)

// Only errors constructed here are safe to display. The server's errors and
// config may contain account information, private paths and credentials.
export class CodexSetupError extends Error {}
const unsafe = () => new CodexSetupError('Codex could not confirm the editor restrictions. Check integrations and update the Codex CLI. No prompt was sent.')

export function serverArgs(servers: string[]) {
  if (servers.some(name => !/^[a-zA-Z0-9_-]{1,128}$/.test(name))) throw unsafe()
  return [
    ...Object.entries(settings).flatMap(([key, value]) => ['-c', key + '=' + JSON.stringify(value)]),
    ...servers.flatMap(name => ['-c', 'mcp_servers.' + name + '.enabled=false']),
  ]
}

export async function configuredServers(peer: CodexPeer, cwd: string, requireDisabled: boolean) {
  const { config } = await peer.request('config/read', { cwd, includeLayers: false })
  if (!record(config) || config.web_search !== 'live' || !empty(config.notify) ||
    object(config.skills).include_instructions !== false || object(config.features).skip_host_skill_discovery !== true ||
    config.project_doc_max_bytes !== 0 || disabledFeatures.some(name => object(config.features)[name] !== false)) throw unsafe()
  const servers = config.mcp_servers ?? {}
  if (!record(servers) || (requireDisabled && Object.values(servers).some(s => object(s).enabled !== false))) throw unsafe()
  return Object.keys(servers)
}

async function verifyTools(peer: CodexPeer, threadId: string, servers: string[]) {
  const [features, hooks, mcp] = await Promise.all([
    peer.request('experimentalFeature/list', { threadId, limit: 1000 }),
    peer.request('hooks/list', { threadId }),
    peer.request('mcpServerStatus/list', { threadId, limit: 100, detail: 'toolsAndAuthOnly' }),
  ])
  if (!Array.isArray(features.data) || features.nextCursor !== null) throw unsafe()
  const remaining = new Set(disabledFeatures)
  for (const flag of features.data) {
    if (disabledFeatures.includes(flag.name) && (flag.enabled !== false || !remaining.delete(flag.name))) throw unsafe()
  }
  if (remaining.size || !Array.isArray(hooks.data) || !hooks.data.length ||
    hooks.data.some(h => !empty(h.hooks) || !empty(h.errors) || !empty(h.warnings))) throw unsafe()
  // Disabled registrations can still be listed. Never accept a cached tool
  // inventory, an unrecognized server or a partially inspected result.
  const unchecked = new Set(servers)
  if (!Array.isArray(mcp.data) || mcp.nextCursor !== null || mcp.data.some(s =>
    !unchecked.delete(s.name) || s.runtimeStatus !== 'disabled' || !record(s.tools) ||
    Object.keys(s.tools).length || !empty(s.resources) || !empty(s.resourceTemplates)) || unchecked.size) throw unsafe()
}

export interface CodexSetup {
  cwd: string
  model: string | null
  instructions: string
  definitions: ReturnType<typeof codexTools>['definitions']
  session?: string
  ephemeral?: boolean
}

// Neither the compatibility check nor this shared setup accepts a user prompt.
export async function prepareCodexSession(peer: CodexPeer, options: CodexSetup) {
  const { cwd } = options
  await initialize(peer, true)
  const account = codexAccount(await peer.request('account/read', { refreshToken: false }))
  if (account.authenticated !== true) throw new CodexSetupError(account.problem ?? 'Sign in to Codex with ChatGPT.')
  return openCodexThread(peer, options, await configuredServers(peer, cwd, true))
}

// One thread with the editor restrictions confirmed. A reply's sub-agents each
// get their own on the same client, checked exactly like the conversation's.
export async function openCodexThread(peer: CodexPeer, options: CodexSetup, servers: string[]) {
  const { cwd, model, instructions, definitions, session, ephemeral } = options
  const setup = {
    cwd, model, modelProvider: 'openai', approvalPolicy: 'never', sandbox: 'read-only',
    baseInstructions: 'You are the Foliage game editor assistant. Use only the provided editor tools and web search. Ask questions in your reply.',
    developerInstructions: instructions, config: settings,
  }
  if (session) {
    // A saved conversation cannot redirect a resume to another game's session.
    const previous = await peer.request('thread/read', { threadId: session, includeTurns: false }).catch(error => {
      if (error instanceof CodexAccessError) throw error
      return null
    })
    if (!previous || object(previous.thread).cwd !== cwd || object(previous.thread).id !== session) {
      throw new CodexSetupError('This Codex session is unavailable or the game moved. Start a new conversation to continue.')
    }
  }
  const opened = session
    ? await peer.request('thread/resume', { ...setup, threadId: session, excludeTurns: true })
    : await peer.request('thread/start', {
      ...setup, allowProviderModelFallback: false, dynamicTools: definitions, ephemeral: !!ephemeral,
      environments: [], selectedCapabilityRoots: [],
    })
  const { id } = object(opened.thread)
  let environments = object(opened.thread).environments
  const sandbox = object(opened.sandbox)
  if (typeof id !== 'string' || !id || (session && id !== session) || opened.cwd !== cwd ||
    opened.approvalPolicy !== 'never' || opened.modelProvider !== 'openai' ||
    sandbox.type !== 'readOnly' || sandbox.networkAccess !== false) throw unsafe()
  // Resuming in a new process can restore the CLI's default environment.
  // Remove it, then check the running thread again before sending anything.
  if (session && !empty(environments)) {
    await peer.request('thread/settings/update', { threadId: id, environments: [] })
    const current = object((await peer.request('thread/read', { threadId: id, includeTurns: false })).thread)
    if (current.id !== id || current.cwd !== cwd) throw unsafe()
    environments = current.environments
  }
  if (!empty(environments)) throw unsafe()
  await verifyTools(peer, id, servers)
  // Codex can still load global AGENTS.md even with a zero project document budget.
  // Only the inspection-only peer may report this condition without rejecting setup.
  if (!Array.isArray(opened.instructionSources)) throw unsafe()
  const inheritedInstructions = opened.instructionSources.length > 0
  if (inheritedInstructions && !ephemeral) {
    throw new CodexSetupError('Codex loaded additional instructions. Use a clean Codex profile. No prompt was sent.')
  }
  return { id, servers, inheritedInstructions, model: typeof opened.model === 'string' ? opened.model : null }
}

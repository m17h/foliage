import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isolationOptions, sessionSettings, userEnabledPlugins } from './session-options'
import { createEngineServer } from './engine-tools'

describe('what a game session inherits', () => {
  it('keeps the user settings (login, provider, model) and the project instructions, not their connectors or MCP servers', () => {
    const options = isolationOptions({ PATH: '/bin', HTTPS_PROXY: 'http://proxy' })
    expect(options.settingSources).toEqual(['user', 'project', 'local'])
    expect(options.strictMcpConfig).toBe(true)
    expect(options.env).toMatchObject({ PATH: '/bin', HTTPS_PROXY: 'http://proxy', ENABLE_CLAUDEAI_MCP_SERVERS: 'false' })
    expect(options.settings).toMatchObject({ disableClaudeAiConnectors: true, syncClaudeAiPlugins: false, syncClaudeAiSkills: false })
    // Nothing that could carry a credential is set by the editor.
    expect(JSON.stringify(options.settings)).not.toMatch(/apiKey|token|ANTHROPIC/i)
    expect(Object.keys(options.env!).filter((k) => /ANTHROPIC_API_KEY|AUTH_TOKEN/.test(k))).toEqual([])
  })

  it('switches off the plugins the user enabled, by id, for this session only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'foliage-settings-'))
    try {
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ model: 'opus', enabledPlugins: { 'mail@market': true, 'old@market': false } }))
      expect(userEnabledPlugins(dir)).toEqual(['mail@market'])
      expect(sessionSettings(['mail@market']).enabledPlugins).toEqual({ 'mail@market': false })
      expect(userEnabledPlugins(join(dir, 'missing'))).toEqual([])
      expect(sessionSettings([])).not.toHaveProperty('enabledPlugins')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates the engine server with every tool loaded up front (never behind tool search)', async () => {
    const server = createEngineServer(async () => null as never) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ tools: { name: string; _meta?: Record<string, unknown> }[] }>> } } }
    const { tools } = await server.instance.server._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, {})
    expect(tools.length).toBeGreaterThan(40)
    expect(tools.filter((t) => t._meta?.['anthropic/alwaysLoad'] !== true).map((t) => t.name)).toEqual([])
  })
})

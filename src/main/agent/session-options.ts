/**
 * What a game session inherits from the user's own Claude Code, decided in
 * one place (used by `claude.ts` and by the probe that checks what a session
 * is given).
 *
 * Kept: the user's settings files (`settingSources` 'user', 'project',
 * 'local'): their login and provider settings (a proxy, Bedrock, an
 * apiKeyHelper), their model and effort choice, and the project's own
 * CLAUDE.md / AGENTS.md. We never read or pass credentials.
 *
 * Not loaded, because they have nothing to do with making a game and each
 * of their tools would sit next to the engine's: the user's claude.ai
 * connectors (mail, documents, calendar...), MCP servers from their own
 * configuration and plugins (`strictMcpConfig`: only the servers we pass),
 * plugins and skills synced from claude.ai, and plugins they enabled. Skills
 * stay on (`skills: []` made Claude Code's own tool definitions 8,000 tokens
 * larger to hide a 2,300-token listing; measured with the probe in .shots/aispeed).
 *
 * Tool search: Claude Code defers every MCP tool behind ToolSearch by default
 * (ENABLE_TOOL_SEARCH unset means on, whatever the size). The engine server is
 * created with `alwaysLoad: true` (engine-tools.ts), so its tools are in the
 * prompt from the first turn.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'

/** Settings layered over the user's for this session only (`--settings`; nothing is written to their files). */
export function sessionSettings(enabledPlugins: readonly string[] = userEnabledPlugins()): Record<string, unknown> {
  return {
    disableClaudeAiConnectors: true,
    syncClaudeAiPlugins: false,
    syncClaudeAiSkills: false,
    ...(enabledPlugins.length ? { enabledPlugins: Object.fromEntries(enabledPlugins.map((id) => [id, false])) } : {}),
  }
}

/**
 * Plugin ids the user turned on in their own settings (names only; the file
 * holds no credentials). Switched off for game sessions above.
 */
export function userEnabledPlugins(configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')): string[] {
  try {
    const settings = JSON.parse(readFileSync(join(configDir, 'settings.json'), 'utf8')) as { enabledPlugins?: Record<string, unknown> }
    return Object.entries(settings.enabledPlugins ?? {}).filter(([, on]) => on !== false).map(([id]) => id)
  } catch { return [] }
}

/** The environment additions for the CLI process: claude.ai connectors are not fetched. */
export const SESSION_ENV = { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } as const

/** The isolation part of a session's SDK options. */
export function isolationOptions(env: NodeJS.ProcessEnv): Pick<Options, 'settingSources' | 'strictMcpConfig' | 'settings' | 'env'> {
  return {
    settingSources: ['user', 'project', 'local'],
    strictMcpConfig: true,
    settings: sessionSettings(),
    env: { ...env, ...SESSION_ENV },
  }
}

/**
 * Connected services (PixelLab, ...) for Codex. Claude Code talks to a service
 * itself; Codex's own service support stays off (codex-session.ts), and the
 * user's token must not reach it. So Foliage makes the calls: Codex looks up a
 * service's tools and uses them through two tools of Foliage, and each use is
 * asked about and shown as that service's tool, by the same rules as Claude's.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import type { AgentConnectionsTurn } from '../connections/agent-types'
import type { CodexProgram } from './codex-tools'
import { slimSchema } from './compact-tools'
import { object } from './mapping'

/** A service may make one call wait for finished art. */
const CALL_MS = 10 * 60_000
const CONNECT_MS = 20_000
const MAX_TEXT = 30_000
const MAX_LISTED = 200
/** Found by a search: that many come with everything needed to call them. */
const DETAILED = 5

interface ServiceTool { name: string; description?: string; inputSchema: unknown }
type Part = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

const answer = (text: string, isError = false) => ({ isError, content: [{ type: 'text' as const, text }] as Part[] })
const firstLine = (text = '') => text.trim().split('\n')[0]!.slice(0, 140)

/** One service's connection, opened when first used. */
class Service {
  private client?: Promise<Client>
  private list?: Promise<ServiceTool[]>
  constructor(readonly name: string, private readonly url: string, private readonly headers: Record<string, string>, private readonly signal: AbortSignal) {}

  private open(): Promise<Client> {
    return this.client ??= (async () => {
      const client = new Client({ name: 'foliage', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(this.url), { requestInit: { headers: this.headers } }), { signal: this.signal, timeout: CONNECT_MS })
      return client
    })().catch((error: unknown) => { this.client = undefined; throw error })
  }

  /** Full names, as Claude Code has them. */
  tools(): Promise<ServiceTool[]> {
    return this.list ??= (async () => {
      const client = await this.open()
      const found: ServiceTool[] = []
      let cursor: string | undefined
      do {
        const page = await client.listTools(cursor ? { cursor } : {}, { signal: this.signal, timeout: CONNECT_MS })
        found.push(...page.tools.map((t) => ({ ...t, name: `mcp__${this.name}__${t.name}` })))
        cursor = page.nextCursor
      } while (cursor && found.length < 1000)
      return found
    })().catch((error: unknown) => { this.list = undefined; throw error })
  }

  async call(name: string, input: Record<string, unknown>, signal: AbortSignal) {
    const client = await this.open()
    return client.callTool({ name: name.slice(`mcp__${this.name}__`.length), arguments: input }, undefined,
      { signal, timeout: CALL_MS, resetTimeoutOnProgress: true })
  }

  async close(): Promise<void> {
    await (await this.client?.catch(() => undefined))?.close().catch(() => undefined)
  }
}

export interface ServiceTools { programs: CodexProgram[]; close(): Promise<void> }

/** `redact` takes the user's tokens out of whatever a service answers. */
export function serviceTools({ servers, verdict }: Pick<AgentConnectionsTurn, 'servers' | 'verdict'>, signal: AbortSignal, redact: <T>(value: T) => T): ServiceTools {
  const services = Object.entries(servers).flatMap(([name, config]) =>
    config.type === 'http' ? [new Service(name, config.url, config.headers ?? {}, signal)] : [])
  if (!services.length) return { programs: [], close: async () => undefined }
  const serviceOf = (tool: string) => services.find((s) => tool.startsWith(`mcp__${s.name}__`))
  const names = services.map((s) => s.name).join(', ')
  // The service's own words may hold an address with a key in it.
  const failed = () => answer(`The service could not be reached, or refused the connection. Tell the user to check Settings → Connections; don't retry.`, true)

  const find = tool('find_service_tools',
    `Look up the tools of the services the user connected (${names}). Without a query: all names. With one: the matching tools, the best ones with the input they take.`,
    { query: z.string().max(200).optional().describe('Words such as "character", or a full tool name') },
    async ({ query }) => {
      let all: ServiceTool[]
      try { all = (await Promise.all(services.map((s) => s.tools()))).flat() } catch { return failed() }
      const open = all.filter((t) => verdict(t.name, {})?.action !== 'deny')
      const words = (query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
      const score = (t: ServiceTool) => t.name === query ? 1000
        : words.reduce((sum, w) => sum + (t.name.toLowerCase().includes(w) ? 3 : 0) + (t.description?.toLowerCase().includes(w) ? 1 : 0), 0)
      const found = words.length ? open.map((t) => ({ t, n: score(t) })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => x.t) : open
      if (!found.length) return answer('No tool matches. Call this without a query for all names.')
      const exact = found[0]!.name === query
      const detailed = exact ? found.slice(0, 1) : words.length ? found.slice(0, DETAILED) : []
      const rest = exact ? [] : found.slice(detailed.length, MAX_LISTED)
      const text = [
        ...detailed.map((t) => `## ${t.name}\n${(t.description ?? '').trim().slice(0, 3000)}\nInput: ${JSON.stringify(slimSchema(t.inputSchema))}`),
        rest.map((t) => `${t.name}: ${firstLine(t.description)}`).join('\n'),
      ].filter(Boolean).join('\n\n')
      return answer(redact(text).slice(0, MAX_TEXT))
    })

  const use = tool('use_service_tool', 'Use one tool of a connected service. Look up the input it takes with find_service_tools first.', {
    name: z.string().min(1).max(200).describe('Full name, as listed: mcp__<service>__<tool>'),
    input: z.record(z.string(), z.unknown()).describe('What that tool takes'),
  }, async ({ name, input }, extra) => {
    const service = serviceOf(name)
    if (!service) return answer(`There is no service tool "${name}". find_service_tools lists them.`, true)
    const stop = (extra as { signal?: AbortSignal }).signal ?? signal
    try {
      if (!(await service.tools()).some((t) => t.name === name)) return answer(`There is no service tool "${name}". find_service_tools lists them.`, true)
      const result = await service.call(name, input, stop)
      const content: Part[] = []
      for (const part of Array.isArray(result.content) ? result.content.map(object) : []) {
        const resource = object(part.resource)
        if (part.type === 'text' && typeof part.text === 'string') content.push({ type: 'text', text: part.text })
        else if (part.type === 'image' && typeof part.data === 'string' && typeof part.mimeType === 'string') content.push({ type: 'image', data: part.data, mimeType: part.mimeType })
        else if (typeof resource.text === 'string') content.push({ type: 'text', text: resource.text })
        else if (part.type === 'resource_link' && typeof part.uri === 'string') content.push({ type: 'text', text: part.uri })
      }
      if (!content.length && result.structuredContent) content.push({ type: 'text', text: JSON.stringify(result.structuredContent) })
      if (!content.length) content.push({ type: 'text', text: 'Done.' })
      return { isError: result.isError === true, content: content.map((p) => p.type === 'text' ? { ...p, text: redact(p.text).slice(0, MAX_TEXT) } : p) }
    } catch {
      return stop.aborted ? answer('Stopped.', true)
        : answer('The service did not answer this call. It may still have gone through (and used credits): look at what it has before trying again. If it keeps failing, tell the user to check Settings → Connections.', true)
    }
  })

  return {
    programs: [{ tool: find }, {
      tool: use,
      shown: ({ name, input }) => typeof name === 'string' && serviceOf(name) ? { name, input: object(input) } : { name: 'mcp__engine__use_service_tool', input },
    }],
    close: async () => { await Promise.all(services.map((s) => s.close())) },
  }
}

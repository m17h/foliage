import { describe, expect, it } from 'vitest'
import { blenderTools } from '../blender/tool'
import { pixelLabImportTool } from '../connections/pixellab/adapter'
import { createEngineServer } from './engine-tools'
import { referenceFor, REFERENCE_TOPICS } from './reference-tool'

/**
 * Every tool definition is sent to the model in every turn that loads it,
 * so the tool layer has a budget: description plus JSON schema, exactly as
 * the engine's MCP server lists them, with every connection's tools
 * (Blender, PixelLab) included.
 */
const PER_TOOL = 3_000
/** A few tools may justify more; name them here with the reason. */
const EXCEPTIONS: Record<string, string> = {}
const EXCEPTION_LIMIT = 6_000
/**
 * Raised from 60,000 for the 3D areas. Each area has an allotment so one
 * cannot crowd out the others: terrain 4,500, 3D look (moods, materials)
 * 2,500, character animator 3,000. Anything beyond that belongs in an
 * engine_reference topic, not in a tool definition.
 *
 * Raised from 70,000 for: sliders 1,500, surfaces (layered materials,
 * decals) 1,500, 2D layers 1,200, effects 1,800, saved objects and placing
 * 1,500, leaving about 3,800 for sound and the agent-coverage pass. Most of
 * what the agent does in these areas goes through plain project files and
 * engine_reference topics, which cost nothing here.
 */
// 79,000 since the tilemap tools (2,500). The aim is fewer, larger steps, not more tools.
// 72,000 since overlapping tools were merged (69 tools and 73,700 characters before, with splats;
// 52 and about 66,000 after, without). Measured with the experimental splat tools switched on.
const TOTAL = 72_000

type Listed = { name: string; description?: string; inputSchema: unknown }

/** The tool definitions exactly as the engine's MCP server lists them to Claude Code (experimental splats on: the most there can be). */
async function listedTools(options: { splats?: boolean } = { splats: true }): Promise<Listed[]> {
  const extra = [
    ...blenderTools({ run: async () => { throw new Error('not in tests') } }, undefined),
    pixelLabImportTool({} as never, (async () => { throw new Error('not in tests') }) as never),
  ]
  const server = createEngineServer(async () => null as never, extra, options) as unknown as { instance: { server: { _requestHandlers: Map<string, (request: unknown, extra: unknown) => Promise<{ tools: Listed[] }>> } } }
  const handler = server.instance.server._requestHandlers.get('tools/list')!
  return (await handler({ method: 'tools/list', params: {} }, {})).tools
}

export async function toolSizes(options?: { splats?: boolean }): Promise<{ name: string; size: number }[]> {
  // What the model reads: name, description and input schema (not _meta, annotations or execution hints, which stay in Claude Code).
  return (await listedTools(options)).map((t) => ({ name: t.name, size: JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length })).sort((a, b) => b.size - a.size)
}

describe('tool definition budget', () => {
  it(`keeps every tool under ${PER_TOOL} characters (exceptions under ${EXCEPTION_LIMIT}) and all of them under ${TOTAL}`, async () => {
    const sizes = await toolSizes()
    const fs = await import('node:fs')
    const total = sizes.reduce((s, t) => s + t.size, 0)
    // TOOL_SIZES=<file> / TOOL_DUMP=<file> write the measurements for a report.
    const off = await toolSizes({ splats: false })
    if (process.env.TOOL_SIZES) fs.writeFileSync(process.env.TOOL_SIZES, JSON.stringify({ total, count: sizes.length, splatsOff: { total: off.reduce((s, t) => s + t.size, 0), count: off.length }, sizes, topics: Object.fromEntries(REFERENCE_TOPICS.map((t) => [t, referenceFor(t)?.length ?? 0])) }, null, 1))
    if (process.env.TOOL_DUMP) fs.writeFileSync(process.env.TOOL_DUMP, JSON.stringify(await listedTools(), null, 1))
    expect(sizes.length).toBeGreaterThan(40)
    const over = sizes.filter((t) => t.size > (t.name in EXCEPTIONS ? EXCEPTION_LIMIT : PER_TOOL))
    expect(over, 'Move reference detail into engine_reference topics (reference-tool.ts) or use compactTool').toEqual([])
    expect(total).toBeLessThanOrEqual(TOTAL)
  })

  it('lists the splat tools and the "splats" topic only while Settings › Experimental › Gaussian splats is on', async () => {
    const splatTools = ['make_splat', 'view_splat', 'splat_world']
    const off = await listedTools({ splats: false })
    const on = await listedTools({ splats: true })
    for (const name of splatTools) {
      expect(off.map((t) => t.name)).not.toContain(name)
      expect(on.map((t) => t.name)).toContain(name)
    }
    const topics = (tools: Listed[]) => JSON.stringify(tools.find((t) => t.name === 'engine_reference')!.inputSchema)
    expect(topics(off)).not.toContain('"splats"')
    expect(topics(on)).toContain('"splats"')
    expect(JSON.stringify(off).toLowerCase()).not.toContain('splat')
  })

  it('lists schemas without size-only keywords', async () => {
    const text = JSON.stringify(await listedTools())
    expect(text).not.toContain('"$schema"')
    expect(text).not.toContain('maxLength')
    expect(text).not.toContain('9007199254740991')
  })

  // Claude Code leaves out (silently, for the model) a tool whose input schema is not valid JSON Schema
  // 2020-12 or has a top-level property name outside [A-Za-z0-9_.-]{1,64}. Until this was checked, 11 engine
  // tools with [x, y, z] fields (draft-07 tuples) were missing from every session.
  it('lists only schemas Claude Code accepts (JSON Schema 2020-12)', async () => {
    const problems: string[] = []
    const walk = (s: unknown, where: string): void => {
      if (Array.isArray(s)) return s.forEach((v, i) => walk(v, `${where}[${i}]`))
      if (!s || typeof s !== 'object') return
      for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
        if (k === 'items' && Array.isArray(v)) problems.push(`${where}: items as a list (use prefixItems)`)
        if (k === 'additionalItems' || k === 'definitions' || k === 'dependencies') problems.push(`${where}: draft-07 keyword ${k}`)
        if ((k === 'exclusiveMinimum' || k === 'exclusiveMaximum') && typeof v !== 'number') problems.push(`${where}: ${k} must be a number`)
        walk(v, k === 'properties' ? where : `${where}.${k}`)
      }
    }
    for (const t of await listedTools()) {
      walk(t.inputSchema, t.name)
      for (const key of Object.keys((t.inputSchema as { properties?: object }).properties ?? {})) if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) problems.push(`${t.name}: property name "${key}"`)
    }
    expect(problems).toEqual([])
  })

  it('serves every reference topic the tools and the guide name', async () => {
    const text = JSON.stringify(await listedTools())
    const named = new Set([...text.matchAll(/engine_reference\(\\"([a-z-]+)\\"\)/g)].map((m) => m[1]))
    expect(named.size).toBeGreaterThan(5)
    for (const topic of named) expect(REFERENCE_TOPICS, topic).toContain(topic)
    for (const topic of REFERENCE_TOPICS) expect(referenceFor(topic)?.length ?? 0, topic).toBeGreaterThan(200)
    expect(referenceFor('nope')).toBeNull()
  })
})

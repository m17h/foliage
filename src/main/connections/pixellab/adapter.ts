/**
 * PixelLab as a connection: token check (REST balance), the hosted MCP server
 * for the agent (remote HTTP with the bearer header, per PixelLab's setup
 * docs), consent rules per tool, and the engine tool that brings finished art
 * into the project.
 */
import { tool, type McpHttpServerConfig, type McpServerToolPolicy } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { AgentPermissionMode } from '../../../shared/agent'
import { connectionInfo } from '../../../shared/connections'
import type { ConnectionAdapter, ConnectionOptionsState } from '../adapter'
import type { ConnectionVerdict } from '../agent-types'
import { download, type DownloadPolicy, type Fetch } from '../files/download'
import { landArt } from '../files/land'
import { checkPixelLabToken } from './client'
import type { PixelLabEndpoints } from './endpoints'
import { PIXELLAB_DOCUMENTED_TOOLS, bareToolName, classifyPixelLabTool, pixelLabNotice } from './tools'

export const PIXELLAB_SERVER = 'pixellab'
export const PIXELLAB_IMPORT_TOOL = 'import_pixellab_art'
const INFO = connectionInfo('pixellab')

export const PIXELLAB_GUIDE = `## PixelLab (optional, the user's own account)

The user connected their PixelLab account, an AI pixel art service. Its tools
are \`mcp__pixellab__*\` (load them with tool search when you need them).

- Use it only for art the engine's own tools can't easily make: detailed
  characters seen from 4 or 8 directions with animations, tilesets, larger
  props and scenery. For simple shapes, small sprites, recolors, edits and
  anything the built-in pixel tools can do, use those instead.
- Generating spends the user's PixelLab credits. Before a generating call, say
  in one line what you will make and roughly what it costs (\`search_help\` and
  \`get_pro_flash_capabilities\` quote prices for free). The user approves calls
  that spend unless they chose otherwise. Make one thing, show it, then more.
- Generation runs in the background: poll the matching \`get_*\` tool or call
  \`wait_for_jobs\`; never sleep in a loop.
- Bring results into the project with \`mcp__engine__${PIXELLAB_IMPORT_TOOL}\` and the
  download link. Prefer sprite sheet links (\`/mcp/characters/{id}/spritesheet\`,
  \`/mcp/objects/{id}/spritesheet\`, or \`export_asset\` with format
  "spritesheet"): they land as a PNG plus a \`.sprite.json\` with one animation
  per row (\`turn\`, \`face-<direction>\`, \`<animation>-<direction>\`). Tileset
  images and single PNGs land as images. Then use them like any project art.
- Never download PixelLab files with Bash or WebFetch and never put PixelLab
  links in game code.
- If the PixelLab tools are missing or report an authorization or credit
  problem, tell the user to check Settings → Connections; don't retry.`

export function pixelLabVerdict(name: string, input: unknown, mode: AgentPermissionMode, options: ConnectionOptionsState): ConnectionVerdict | null {
  if (!name.startsWith(INFO.toolPrefix)) return null
  const tool = bareToolName(name, INFO.toolPrefix)
  const kind = classifyPixelLabTool(tool)
  if (kind === 'blocked') {
    return { action: 'deny', reason: 'This PixelLab tool runs or publishes things outside the engine (hosted sandboxes, agents or chat) and is turned off here. Use the engine and the project instead.' }
  }
  if (kind === 'read') return { action: 'allow' }
  const ask = kind === 'change' ? mode !== 'auto' : mode === 'ask' || options.askBeforeSpending
  if (!ask) return { action: 'allow' }
  // A tool the engine doesn't know can't be given an "always ask" rule; in full-access
  // mode nothing else would stop it, so it is refused rather than risk silent spending.
  if (mode === 'auto' && !PIXELLAB_DOCUMENTED_TOOLS.has(tool)) {
    return { action: 'deny', reason: `The engine doesn't know the PixelLab tool "${tool}" yet, so it can't ask the user before it spends credits in Full auto mode. Tell the user; they can switch the agent to Ask first or Edit automatically to use it.` }
  }
  return { action: 'ask', notice: pixelLabNotice(tool, input), grantKey: `pixellab:${kind}` }
}

/** Per-tool rules carried with the server, so the CLI itself asks the host (even in full-access mode) or refuses. */
export function pixelLabToolPolicies(mode: AgentPermissionMode, options: ConnectionOptionsState): McpServerToolPolicy[] {
  const policies: McpServerToolPolicy[] = []
  for (const tool of PIXELLAB_DOCUMENTED_TOOLS) {
    const verdict = pixelLabVerdict(INFO.toolPrefix + tool, {}, mode, options)
    if (verdict?.action === 'deny') policies.push({ name: tool, permission_policy: 'always_deny' })
    else if (verdict?.action === 'ask') policies.push({ name: tool, permission_policy: 'always_ask' })
  }
  return policies
}

export function downloadPolicy(endpoints: PixelLabEndpoints): DownloadPolicy {
  return {
    hosts: endpoints.downloadHosts,
    base: endpoints.downloadBase,
    allowLoopbackHttp: endpoints.allowLoopbackHttp,
    maxBytes: 100 * 1048576,
    timeoutMs: 90_000,
    contentTypes: ['image/png', 'image/gif', 'application/zip', 'application/x-zip-compressed', 'application/octet-stream', 'binary/octet-stream', 'application/json'],
    service: 'PixelLab',
  }
}

/** Tileset images redirect to a CDN unless `?inline=true` (PixelLab docs); ask for the bytes directly. */
export function withInline(url: string): string {
  return /\/mcp\/tilesets\/[^/?#]+\/image(?:[?#]|$)/.test(url) && !/[?&]inline=/.test(url)
    ? url.replace(/(\/image)(\?[^#]*)?/, (_, path: string, query?: string) => `${path}${query ? `${query}&` : '?'}inline=true`)
    : url
}

const importSchema = {
  url: z.string().min(1).max(2000).describe('The download link a PixelLab tool gave (absolute https://… or a path such as /mcp/characters/<id>/spritesheet). Prefer sprite sheet links.'),
  name: z.string().min(1).max(80).describe('File name without extension, e.g. "knight". A taken name gets a number ("knight 2").'),
  folder: z.string().max(300).optional().describe('Project-relative folder, created when missing. Default "assets/pixellab".'),
  pixelsPerUnit: z.number().int().min(1).max(1024).optional().describe('Pixels per world unit for the sprite sheet (default 32; use the game\'s tile size).'),
  fps: z.number().min(1).max(60).optional().describe('Frames per second of the animations (default 10).'),
}

export function pixelLabImportTool(endpoints: PixelLabEndpoints, fetchImpl: Fetch) {
  return tool(PIXELLAB_IMPORT_TOOL,
    'Bring a finished PixelLab result into the project: downloads it from PixelLab (only PixelLab\'s own servers) and saves it as ordinary files that appear in Assets at once. A sprite sheet link becomes a PNG plus a .sprite.json with animations; a PNG link becomes an image; a ZIP of frames becomes a folder of images. Never overwrites files. Free (it doesn\'t spend credits).',
    importSchema,
    async (p) => {
      try {
        const file = await download(withInline(p.url), downloadPolicy(endpoints), fetchImpl)
        const result = await landArt(file.data, file.contentType, { name: p.name, folder: p.folder ?? 'assets/pixellab', pixelsPerUnit: p.pixelsPerUnit, fps: p.fps, source: 'pixellab' })
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, kind: result.kind, files: result.files, animations: result.animations, summary: result.summary }) }] }
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'The art could not be brought in.' }] }
      }
    })
}

export function createPixelLabAdapter(endpoints: () => Promise<PixelLabEndpoints>, fetchImpl: Fetch = fetch): ConnectionAdapter {
  return {
    id: 'pixellab',
    async check(token) {
      return checkPixelLabToken(token, await endpoints(), fetchImpl)
    },
    async turn(token, mode, options) {
      const resolved = await endpoints()
      const server: McpHttpServerConfig = {
        type: 'http',
        url: resolved.mcpUrl,
        headers: { Authorization: `Bearer ${token}` },
        tools: pixelLabToolPolicies(mode, options),
      }
      return {
        servers: { [PIXELLAB_SERVER]: server },
        guide: PIXELLAB_GUIDE,
        tools: [pixelLabImportTool(resolved, fetchImpl)],
        verdict: (name: string, input: unknown) => pixelLabVerdict(name, input, mode, options),
      }
    },
  }
}

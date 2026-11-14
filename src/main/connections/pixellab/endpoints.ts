/**
 * Where PixelLab lives. Production values come from PixelLab's own docs:
 * - MCP server for coding agents: https://api.pixellab.ai/mcp (HTTP transport,
 *   `Authorization: Bearer <token>`), https://api.pixellab.ai/mcp/docs
 * - REST API v2: https://api.pixellab.ai/v2 (same bearer token), whose
 *   `GET /balance` is the cheapest authenticated call (free, read-only).
 * - Finished art downloads: `/mcp/characters/{id}/download|spritesheet`,
 *   `/mcp/objects/{id}/...`, `/mcp/tilesets/{id}/image|metadata`, no auth.
 *
 * Tests and the development fake (`fake/`) point these at a local server.
 */
export interface PixelLabEndpoints {
  /** MCP server URL handed to the agent. */
  mcpUrl: string
  /** REST API base, without a trailing slash. */
  apiBase: string
  /** Hosts finished art may be downloaded from: the exact host or any subdomain of it. */
  downloadHosts: readonly string[]
  /** Base that relative download paths ("/mcp/characters/…") resolve against. */
  downloadBase: string
  /** Development/test only: plain http on 127.0.0.1 is accepted. Never set in production. */
  allowLoopbackHttp: boolean
}

export const PIXELLAB_ENDPOINTS: PixelLabEndpoints = {
  mcpUrl: 'https://api.pixellab.ai/mcp',
  apiBase: 'https://api.pixellab.ai/v2',
  downloadHosts: ['pixellab.ai'],
  downloadBase: 'https://api.pixellab.ai',
  allowLoopbackHttp: false,
}

/** Endpoints of a local fake (tests, `FOLIAGE_PIXELLAB_FAKE`). */
export function loopbackEndpoints(origin: string): PixelLabEndpoints {
  return {
    mcpUrl: `${origin}/mcp`,
    apiBase: `${origin}/v2`,
    downloadHosts: ['127.0.0.1'],
    downloadBase: origin,
    allowLoopbackHttp: true,
  }
}

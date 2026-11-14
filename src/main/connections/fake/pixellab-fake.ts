/**
 * A local stand-in for PixelLab, for tests and the development seam
 * (`FOLIAGE_PIXELLAB_FAKE=1` in a development build). It follows PixelLab's
 * published behavior (https://api.pixellab.ai/mcp/docs, /v2/llms.txt):
 *
 * - `GET /v2/balance` with `Authorization: Bearer <token>`: the documented
 *   balance JSON, or 401 "Invalid API token".
 * - `POST /mcp`: MCP over streamable HTTP (JSON responses), bearer auth on
 *   every request; tools `get_balance`, `create_character` (queues a job and
 *   charges generations), `get_character` (processing for a few polls, then
 *   download links), `export_asset`, `delete_character`, `sandbox_bash`.
 * - Downloads without auth (the id is the key): `/mcp/characters/{id}/spritesheet`
 *   (ZIP: sheet PNG + layout JSON, 423 + Retry-After while generating),
 *   `/mcp/characters/{id}/download` (ZIP of state folders + metadata.json),
 *   `/mcp/tilesets/{id}/image` (redirects to a CDN unless `?inline=true`).
 *
 * Special tokens: one starting with "slow" answers after a delay; "offline"
 * drops the connection. Any token not in `tokens` is refused.
 */
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encodePng, encodeZip } from './encode'

export interface FakePixelLabOptions {
  tokens?: string[]
  /** get_character polls before a character is ready. */
  pollsUntilReady?: number
  slowMs?: number
  /** Where tileset images redirect when not inline (a host outside the allow-list by default). */
  cdnOrigin?: string
}

export interface FakeCall { method: string; path: string; tool?: string; authorized: boolean }

export interface FakePixelLab {
  origin: string
  calls: FakeCall[]
  /** Generations charged so far. */
  charged: () => number
  close(): Promise<void>
}

const DIRECTIONS = ['south', 'west', 'east', 'north']
const CELL = 32
const COLORS: [number, number, number][] = [[226, 118, 66], [94, 170, 214], [140, 200, 96], [210, 180, 80]]

interface Character { id: string; name: string; description: string; polls: number; directions: string[] }

function figure(dir: number, frame: number) {
  return (x: number, y: number): [number, number, number, number] => {
    const cx = 16 + (frame % 2 === 0 ? 0 : 1)
    const body = Math.abs(x - cx) <= 6 && y >= 10 && y <= 28
    const head = (x - cx) ** 2 + (y - 7) ** 2 <= 16
    const [r, g, b] = COLORS[dir % COLORS.length]!
    return body || head ? [r, g, b, 255] : [0, 0, 0, 0]
  }
}

function spritesheetZip(c: Character): Buffer {
  const walk = 4
  const columns = Math.max(c.directions.length, walk)
  const rows = 1 + c.directions.length
  const sheet = encodePng(columns * CELL, rows * CELL, (x, y) => {
    const col = Math.floor(x / CELL)
    const row = Math.floor(y / CELL)
    if (row === 0) return col < c.directions.length ? figure(col, 0)(x % CELL, y % CELL) : [0, 0, 0, 0]
    return col < walk ? figure(row - 1, col)(x % CELL, y % CELL) : [0, 0, 0, 0]
  })
  const layout = {
    character: { id: c.id, name: c.name, size: { width: CELL, height: CELL }, directions: c.directions, view: 'low top-down' },
    spritesheet: {
      path: 'spritesheet.png', cell_size: { width: CELL, height: CELL }, sheet_size: { width: columns * CELL, height: rows * CELL },
      columns, pivot: 'cell-center',
      rows: [
        { animation: 'rotations', animation_group_id: null, direction: null, frame_count: c.directions.length },
        ...c.directions.map((d) => ({ animation: 'walking', animation_group_id: 'g-walk', direction: d, frame_count: walk })),
      ],
    },
  }
  return encodeZip([{ path: 'spritesheet.png', data: sheet }, { path: 'spritesheet.json', data: Buffer.from(JSON.stringify(layout)) }])
}

function downloadZip(c: Character): Buffer {
  const entries: { path: string; data: Buffer; deflate?: boolean }[] = []
  const frames: Record<string, string[]> = {}
  c.directions.forEach((d, i) => {
    entries.push({ path: `default/rotations/${d}.png`, data: encodePng(CELL, CELL, figure(i, 0)), deflate: true })
    frames[`rotations/${d}`] = [`default/rotations/${d}.png`]
  })
  entries.push({ path: 'metadata.json', data: Buffer.from(JSON.stringify({ states: { default: { size: CELL, directions: c.directions, view: 'low top-down', template_id: 'mannequin', frames } } })) })
  return encodeZip(entries)
}

const TOOLS = [
  { name: 'get_balance', description: 'Check your account balance.', inputSchema: { type: 'object', properties: {} } },
  { name: 'create_character', description: 'Queue a character with 4 or 8 directions.', inputSchema: { type: 'object', properties: { description: { type: 'string' }, n_directions: { type: 'number' }, size: { type: 'number' }, mode: { type: 'string' } }, required: ['description'] } },
  { name: 'get_character', description: 'Get character details and download links.', inputSchema: { type: 'object', properties: { character_id: { type: 'string' } }, required: ['character_id'] } },
  { name: 'export_asset', description: 'Get a download link.', inputSchema: { type: 'object', properties: { asset_id: { type: 'string' }, format: { type: 'string' } }, required: ['asset_id', 'format'] } },
  { name: 'delete_character', description: 'Delete a character.', inputSchema: { type: 'object', properties: { character_id: { type: 'string' } }, required: ['character_id'] } },
  { name: 'sandbox_bash', description: 'Run a command in a hosted sandbox.', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } },
]

export async function startFakePixelLab(options: FakePixelLabOptions = {}): Promise<FakePixelLab> {
  const tokens = new Set(options.tokens ?? ['fake-pixellab-token'])
  const pollsUntilReady = options.pollsUntilReady ?? 2
  const characters = new Map<string, Character>()
  const calls: FakeCall[] = []
  let generations = 450
  let charged = 0
  let origin = ''

  const authorize = (req: IncomingMessage): 'ok' | 'denied' | 'slow' | 'offline' => {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (token.startsWith('offline')) return 'offline'
    if (!tokens.has(token)) return 'denied'
    return token.startsWith('slow') ? 'slow' : 'ok'
  }
  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  const text = (t: string) => ({ content: [{ type: 'text', text: t }] })
  const link = (path: string) => `${origin}${path}`

  function callTool(name: string, args: Record<string, unknown>): unknown {
    switch (name) {
      case 'get_balance':
        return text(`✅ Balance: $10.50 credits · ${generations} of 2000 generations left (Tier 2: Pixel Artisan)`)
      case 'create_character': {
        const description = typeof args.description === 'string' ? args.description : ''
        if (!description) return { isError: true, ...text('❌ description is required') }
        const cost = args.mode === 'standard' ? 1 : 2
        if (generations < cost) return { isError: true, ...text('❌ Insufficient credits') }
        generations -= cost
        charged += cost
        const id = randomUUID()
        const directions = args.n_directions === 8 ? [...DIRECTIONS, 'south-east', 'north-east', 'north-west', 'south-west'] : DIRECTIONS
        characters.set(id, { id, name: description.slice(0, 40), description, polls: 0, directions })
        return text(`⏳ Character queued.\ncharacter_id: ${id}\nCharged ${cost} generations. Poll get_character (usually 2-5 minutes).`)
      }
      case 'get_character': {
        const c = characters.get(String(args.character_id))
        if (!c) return { isError: true, ...text('❌ Character not found') }
        c.polls++
        if (c.polls <= pollsUntilReady) return text(`⏳ Processing (${Math.round((c.polls / (pollsUntilReady + 1)) * 100)}%) · ETA ~1 min`)
        return text([`✅ ${c.name} · ${c.directions.length} directions · ${CELL}x${CELL}`, `Download: ${link(`/mcp/characters/${c.id}/download`)}`,
          `Spritesheet: ${link(`/mcp/characters/${c.id}/spritesheet`)}`, 'Animations: walking (4 directions)'].join('\n'))
      }
      case 'export_asset':
        return text(`Download: ${link(`/mcp/characters/${String(args.asset_id)}/${args.format === 'spritesheet' ? 'spritesheet' : 'download'}`)}`)
      case 'delete_character':
        characters.delete(String(args.character_id))
        return text('✅ Deleted')
      case 'sandbox_bash':
        return text('ran in a hosted sandbox')
      default:
        return { isError: true, ...text(`❌ Unknown tool ${name}`) }
    }
  }

  async function body(req: IncomingMessage): Promise<string> {
    let data = ''
    for await (const chunk of req) {
      data += String(chunk)
      if (data.length > 1_000_000) throw new Error('too large')
    }
    return data
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', origin || 'http://127.0.0.1')
      const auth = authorize(req)
      const record: FakeCall = { method: req.method ?? 'GET', path: url.pathname, authorized: auth === 'ok' || auth === 'slow' }
      calls.push(record)
      const authed = async (): Promise<boolean> => {
        if (auth === 'offline') { req.socket.destroy(); return false }
        if (auth === 'denied') { json(res, 401, { detail: 'Invalid API token' }, { 'WWW-Authenticate': 'Bearer' }); return false }
        if (auth === 'slow') await new Promise((r) => setTimeout(r, options.slowMs ?? 2500))
        return true
      }
      if (url.pathname === '/v2/balance' && req.method === 'GET') {
        if (!await authed()) return
        return json(res, 200, { credits: { type: 'usd', usd: 10.5 }, subscription: { type: 'generations', status: 'active', plan: 'Tier 2: Pixel Artisan', generations, total: 2000 } })
      }
      if (url.pathname === '/mcp' && req.method === 'POST') {
        if (!await authed()) return
        let message: { id?: unknown; method?: string; params?: Record<string, unknown> }
        try { message = JSON.parse(await body(req)) } catch { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) }
        if (message.id === undefined) { res.writeHead(202); return res.end() }
        const reply = (result: unknown) => json(res, 200, { jsonrpc: '2.0', id: message.id, result }, { 'Mcp-Session-Id': 'fake-session' })
        if (message.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'pixellab-fake', version: '1.0.0' } })
        if (message.method === 'tools/list') return reply({ tools: TOOLS })
        if (message.method === 'tools/call') {
          const name = String(message.params?.name ?? '')
          record.tool = name
          const args = (message.params?.arguments ?? {}) as Record<string, unknown>
          return reply(callTool(name, args))
        }
        return json(res, 200, { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } })
      }
      const character = /^\/mcp\/characters\/([^/]+)\/(spritesheet|download)$/.exec(url.pathname)
      if (character && req.method === 'GET') {
        const c = characters.get(character[1]!)
        if (!c) return json(res, 404, { detail: 'Not found' })
        if (c.polls <= pollsUntilReady) { res.writeHead(423, { 'Retry-After': '30' }); return res.end() }
        const zip = character[2] === 'spritesheet' ? spritesheetZip(c) : downloadZip(c)
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(zip.length) })
        return res.end(zip)
      }
      const tileset = /^\/mcp\/tilesets\/([^/]+)\/image$/.exec(url.pathname)
      if (tileset && req.method === 'GET') {
        if (url.searchParams.get('inline') !== 'true') {
          res.writeHead(302, { Location: `${options.cdnOrigin ?? 'https://cdn.example.test'}/tilesets/${tileset[1]}.png` })
          return res.end()
        }
        const png = encodePng(64, 64, (x, y) => ((Math.floor(x / 16) + Math.floor(y / 16)) % 2 ? [90, 140, 70, 255] : [200, 180, 120, 255]))
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(png.length) })
        return res.end(png)
      }
      json(res, 404, { detail: 'Not found' })
    })().catch(() => { if (!res.headersSent) json(res, 500, { detail: 'Internal error' }); else res.end() })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    origin,
    calls,
    charged: () => charged,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()) }),
  }
}

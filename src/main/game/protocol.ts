/**
 * The `age-game://game/` origin that hosts the running game:
 *
 *   index.html               minimal page that loads the bundle
 *   game.js, game.js.map     the latest successful build (or `?build=<id>`)
 *   play-*.js, play-*.js.map engine modules of the open project only
 *   project/<path>           files of the open project, read only
 *   songs/<file>             rendered songs of the open project (main/music/song-cache.ts)
 *   engine/particles-v1.rgba   editor's pre-rendered engine particle sprites
 *   engine/decoders/<file>   decoders for compressed models, from the engine (see decoders.ts)
 *   engine/motion-packs/<id>/<file>   files of installed or bundled motion packs, read only (the built-in hero's clips)
 *
 * Responses are never cached and carry a strict CSP. Nothing is served when
 * no project is open.
 */
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { GAME_SCHEME, PARTICLE_ATLAS_FILE } from '@shared/play'
import { getCurrentProject } from '../project/state'
import { resolveExistingInProject } from '../project/service'
import { SONG_CACHE_FILE, SONG_ROUTE } from '@shared/music/rendered'
import { isCurrentRender, songCachePath } from '../music/song-cache'
import { isInside } from './resolve'
import { DECODER_ROUTE, decoderFile } from './decoders'
import type { RuntimeFile } from './play-runtime'
import { getEnginePaths } from './engine-paths'

/** CSP of the game page: only its own origin plus data:/blob:, Wasm for Rapier, no remote network. */
export const GAME_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

export type GameRoute =
  | { kind: 'index'; build: number | null }
  | { kind: 'bundle'; build: number | null }
  | { kind: 'map'; build: number | null }
  | { kind: 'runtime'; name: string; map: boolean }
  | { kind: 'project'; path: string }
  | { kind: 'song'; name: string }
  | { kind: 'particles' }
  | { kind: 'decoder'; name: string }
  | { kind: 'pack'; id: string; file: string }
  | { kind: 'not-found' }

const PACK_ROUTE = '/engine/motion-packs/'

const BUILD_PARAM = /^[1-9][0-9]{0,15}$/

function buildParam(url: URL): number | null {
  const value = url.searchParams.get('build')
  return value && BUILD_PARAM.test(value) ? Number(value) : null
}

/** A project-relative path from URL segments, or null when a segment is unsafe. */
export function safeProjectPath(encodedSegments: readonly string[]): string | null {
  if (encodedSegments.length === 0) return null
  const parts: string[] = []
  for (const encoded of encodedSegments) {
    let part: string
    try {
      part = decodeURIComponent(encoded)
    } catch {
      return null
    }
    // No empty, dot or dot-prefixed segments (".git", ".env"), no separators or drive letters.
    if (!part || part.startsWith('.') || /[\\/:\0*?"<>|]/.test(part) || /[\u0000-\u001f]/.test(part) ||
      /[. ]$/.test(part)) return null
    parts.push(part)
  }
  return parts.join('/')
}

export function routeGameUrl(raw: string): GameRoute {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { kind: 'not-found' }
  }
  if (url.protocol !== `${GAME_SCHEME}:` || url.hostname !== 'game' || url.port || url.username || url.password) {
    return { kind: 'not-found' }
  }
  const path = url.pathname
  if (path === '/' || path === '/index.html') return { kind: 'index', build: buildParam(url) }
  if (path === '/game.js') return { kind: 'bundle', build: buildParam(url) }
  if (path === '/game.js.map') return { kind: 'map', build: buildParam(url) }
  const runtime = /^\/(play-(?:core|three|chunk)-[A-Z0-9]{8}\.js)(\.map)?$/.exec(path)
  if (runtime) return { kind: 'runtime', name: runtime[1]!, map: !!runtime[2] }
  if (/^\/play-physics-[0-9a-f]{16}\.wasm$/.test(path)) return { kind: 'runtime', name: path.slice(1), map: false }
  if (path === '/engine/' + PARTICLE_ATLAS_FILE) return { kind: 'particles' }
  if (path.startsWith(DECODER_ROUTE)) return { kind: 'decoder', name: path.slice(DECODER_ROUTE.length) }
  if (path.startsWith(PACK_ROUTE)) {
    const parts = safeProjectPath(path.slice(PACK_ROUTE.length).split('/'))?.split('/') ?? []
    return parts.length >= 2 ? { kind: 'pack', id: parts[0]!, file: parts.slice(1).join('/') } : { kind: 'not-found' }
  }
  if (path.startsWith(`/${SONG_ROUTE}/`)) {
    const name = path.slice(SONG_ROUTE.length + 2)
    return SONG_CACHE_FILE.test(name) ? { kind: 'song', name } : { kind: 'not-found' }
  }
  if (path.startsWith('/project/')) {
    const relativePath = safeProjectPath(path.slice('/project/'.length).split('/'))
    return relativePath ? { kind: 'project', path: relativePath } : { kind: 'not-found' }
  }
  return { kind: 'not-found' }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.ktx2': 'image/ktx2',
  '.hdr': 'image/vnd.radiance',
  '.exr': 'image/x-exr',
  '.basis': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.obj': 'text/plain; charset=utf-8',
  '.fbx': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.weba': 'audio/webm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
}

export function mimeType(path: string): string {
  return MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

export type ByteRange = { start: number; end: number } | 'unsatisfiable' | null

/** Parses a single-range `Range: bytes=...` header. Null means "send everything". */
export function parseRange(header: string | null, size: number): ByteRange {
  if (!header) return null
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)
  if (!match) return null
  const [, from, to] = match
  if (!from && !to) return null
  let start: number
  let end: number
  if (!from) {
    const suffix = Number(to)
    if (suffix === 0) return 'unsatisfiable'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(from)
    end = to ? Math.min(Number(to), size - 1) : size - 1
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

function baseHeaders(contentType: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': GAME_PAGE_CSP,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
  }
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: baseHeaders('text/plain; charset=utf-8') })
}

export function gamePageHtml(buildId: number): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Game</title>
<style>html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000 }</style>
</head>
<body>
<script type="module" src="game.js?build=${buildId}"></script>
</body>
</html>
`
}

export interface ServedBuild {
  id: number
  js: Blob
  map: Uint8Array
}

export interface GameProtocolSource {
  /** The requested build if it is still kept, otherwise the newest successful one; null when none. */
  getBuild(id: number | null): ServedBuild | null
  /** Precompiled engine modules. Never resolved against the project filesystem. */
  getRuntimeFile?(name: string): RuntimeFile | undefined
  /** Bytes of a motion pack file (installed or bundled); rejects when there is no such file. */
  readPackFile?(id: string, file: string): Promise<Uint8Array>
}

async function serveProjectFile(relativePath: string, request: Request): Promise<Response> {
  const project = getCurrentProject()
  if (!project) return text(404, 'No project is open.')
  const target = await resolveExistingInProject(relativePath)
  if (!target) return text(404, 'Not found.')
  return serveGameFile(project.path, target, request, true)
}

async function serveSong(name: string, request: Request, any: boolean): Promise<Response> {
  const project = getCurrentProject()
  const target = project && songCachePath(project.path, name)
  // The editor asks for any version (it renders the song again when it is old); the game must not play an old one.
  if (target && !any && name.endsWith('.json') && !(await isCurrentRender(project.path, name))) return text(404, 'Not found.')
  return target ? serveGameFile(project.path, target, request, true) : text(404, 'Not found.')
}

/** Stream a game file within its root, including range requests for audio and video. */
export async function serveGameFile(root: string, target: string, request: Request, editor = false): Promise<Response> {
  let size: number
  try {
    target = await realpath(target)
    // The folder too: it can be a link, or a Windows short name (RUNNER~1).
    if (!isInside(await realpath(root), target)) return text(404, 'Not found.')
    const info = await stat(target)
    if (!info.isFile()) return text(404, 'Not found.')
    size = info.size
  } catch {
    return text(404, 'Not found.')
  }
  // Project files are also read by the editor (textures, sprite sheets), which is another origin.
  const headers = { ...baseHeaders(mimeType(target)), 'Accept-Ranges': 'bytes', ...(editor ? { 'Access-Control-Allow-Origin': '*' } : {}) }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...headers, 'Content-Length': String(size) } })
  const range = parseRange(request.headers.get('range'), size)
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  }
  const start = range?.start ?? 0
  const end = range?.end ?? size - 1
  const body = size === 0 ? null : (Readable.toWeb(createReadStream(target, { start, end })) as ReadableStream<Uint8Array>)
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      'Content-Length': String(size === 0 ? 0 : end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    },
  })
}

/** A decoder file of the engine (exact names only; the editor reads them too, so cross-origin is allowed). */
async function serveDecoder(name: string, request: Request): Promise<Response> {
  const engine = getEnginePaths()
  const file = engine ? decoderFile(name, engine.nodeModulesDir) : null
  if (!file) return text(404, 'Not found.')
  try {
    const info = await stat(file.path)
    if (!info.isFile()) return text(404, 'Not found.')
    const headers = { ...baseHeaders(file.type), 'Access-Control-Allow-Origin': '*', 'Content-Length': String(info.size) }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(Readable.toWeb(createReadStream(file.path)) as ReadableStream<Uint8Array>, { status: 200, headers })
  } catch {
    return text(404, 'Not found.')
  }
}

/** A file of a motion pack (the pack store checks the id and that the file is one of the pack's). */
async function servePackFile(id: string, file: string, request: Request, source: GameProtocolSource): Promise<Response> {
  if (!source.readPackFile) return text(404, 'Not found.')
  let bytes: Uint8Array
  try {
    bytes = await source.readPackFile(id, file)
  } catch {
    return text(404, 'Not found.')
  }
  const headers = { ...baseHeaders(mimeType(file)), 'Access-Control-Allow-Origin': '*', 'Content-Length': String(bytes.byteLength) }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]), { status: 200, headers })
}

// This is the editor's own fixed, project-independent picture. Give each
// request a fresh stream, including when two Play frames load together.
let particles: Promise<Blob> | undefined
async function serveParticles(request: Request): Promise<Response> {
  try {
    particles ??= readFile(join(import.meta.dirname, PARTICLE_ATLAS_FILE)).then(bytes => new Blob([bytes]))
    const atlas = await particles
    const headers = { ...baseHeaders('application/octet-stream'), 'Content-Length': String(atlas.size) }
    return new Response(request.method === 'HEAD' ? null : atlas, { headers })
  } catch {
    particles = undefined
    return text(404, 'No particle atlas.')
  }
}

/** Handles one request to the game origin. */
export async function handleGameRequest(request: Request, source: GameProtocolSource): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'Method not allowed.')
  if (!getCurrentProject()) return text(404, 'No project is open.')
  const route = routeGameUrl(request.url)
  switch (route.kind) {
    case 'particles': return serveParticles(request)
    case 'index': {
      const build = source.getBuild(route.build)
      if (!build) return text(503, 'The game has not been built yet.')
      return new Response(gamePageHtml(build.id), { status: 200, headers: baseHeaders('text/html; charset=utf-8') })
    }
    case 'bundle': {
      const build = source.getBuild(route.build)
      if (!build) return text(404, 'No build.')
      const started = performance.now()
      const js = new Blob([build.js, `\n//# sourceMappingURL=game.js.map?build=${build.id}\n`])
      const response = new Response(js, { status: 200, headers: baseHeaders('text/javascript; charset=utf-8') })
      // Chromium omits custom-scheme scripts from the Resource Timing API.
      // Keep only bounded timing metadata for the automation driver.
      if (process.env.FOLIAGE_AUTOMATION) {
        if (performance.getEntriesByName('foliage:bundle').length >= 16) performance.clearMeasures('foliage:bundle')
        performance.measure('foliage:bundle', { start: started, detail: build.id })
      }
      return response
    }
    case 'map': {
      const build = source.getBuild(route.build)
      if (!build) return text(404, 'No build.')
      return new Response(build.map as Uint8Array<ArrayBuffer>, { status: 200, headers: baseHeaders('application/json; charset=utf-8') })
    }
    case 'runtime': {
      const file = source.getRuntimeFile?.(route.name)
      if (!file || (route.map && !file.map)) return text(404, 'No runtime module.')
      const body = route.map ? file.map as Uint8Array<ArrayBuffer> : file.bytes
      return new Response(body, { status: 200, headers: baseHeaders(mimeType(route.map ? route.name + '.map' : route.name)) })
    }
    case 'project':
      return serveProjectFile(route.path, request)
    case 'song':
      return serveSong(route.name, request, new URL(request.url).searchParams.has('any'))
    case 'decoder':
      return serveDecoder(route.name, request)
    case 'pack':
      return servePackFile(route.id, route.file, request, source)
    case 'not-found':
      return text(404, 'Not found.')
  }
}

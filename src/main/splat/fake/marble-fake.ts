/**
 * A stand-in for World Labs' Marble API (tests, and the development seam
 * `FOLIAGE_WORLDLABS_FAKE=1`), answering the documented endpoints from
 * memory: generate -> an operation that finishes after a few polls -> a world
 * whose SPZ splat (made by our own code) and collider GLB are served at
 * `http://127.0.0.1/fake-worldlabs/...`. Keys starting with "fake-wl-" are
 * accepted; "fake-wl-poor" has no credits. Nothing leaves the computer.
 */
import { writeSplat } from '../../../shared/splat/io'
import { splatLandscape } from '../../../shared/splat/synthetic'
import { transformCloud } from '../../../shared/splat/data'
import { encodeColliderGlb, heightfieldSoup, mergeSoups } from '../../../shared/splat/collider-mesh'
import { landscapeHeight } from '../../../shared/splat/synthetic'
import type { Fetch } from '../worlds/marble'

export interface FakeMarble {
  fetch: Fetch
  /** Every request, key masked. */
  requests: { method: string; url: string; body: unknown; key: string | null }[]
}

const ORIGIN = 'http://127.0.0.1/fake-worldlabs'

function reply(status: number, body: unknown, bytes?: Uint8Array) {
  const text = bytes ? '' : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? (bytes ? 'application/octet-stream' : 'application/json') : null) },
    text: async () => text,
    arrayBuffer: async () => (bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer : new TextEncoder().encode(text).buffer as ArrayBuffer),
  }
}

export function createFakeMarble(options: { pollsUntilDone?: number } = {}): FakeMarble {
  const requests: FakeMarble['requests'] = []
  const ops = new Map<string, { polls: number; world: string }>()
  let n = 0
  let assets: { spz: Uint8Array; glb: Uint8Array } | null = null
  const make = () => {
    // A landscape made by our code, stored y-down as Marble's files are.
    const cloud = transformCloud(splatLandscape({ spacing: 0.25 }), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
    const N = 41, step = 1
    const heights = new Float32Array(N * N)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = landscapeHeight(-20 + i * step, -20 + j * step)
    const ground = mergeSoups([heightfieldSoup(heights, N, N, -20, -20, step)])
    for (let i = 0; i < ground.positions.length; i += 3) { ground.positions[i + 1] = -ground.positions[i + 1]!; ground.positions[i + 2] = -ground.positions[i + 2]! }
    return { spz: writeSplat(cloud, 'spz'), glb: encodeColliderGlb(ground, 'collider') }
  }
  const fetchImpl: Fetch = async (url, init) => {
    const method = init?.method ?? 'GET'
    const key = init?.headers?.['WLT-Api-Key'] ?? null
    let body: unknown = null
    try { body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body ? `<${(init.body as Uint8Array).length} bytes>` : null } catch { body = init?.body }
    requests.push({ method, url, body, key: key ? `${key.slice(0, 6)}…` : null })
    if (url.startsWith(`${ORIGIN}/upload/`)) return reply(200, {})
    if (url.startsWith(`${ORIGIN}/files/`)) {
      assets ??= make()
      return reply(200, null, url.endsWith('.glb') ? assets.glb : assets.spz)
    }
    const path = url.replace(/^https:\/\/api\.worldlabs\.ai/, '')
    if (!key || !key.startsWith('fake-wl-')) return reply(401, { detail: 'Invalid API key' })
    if (path === '/marble/v1/media-assets:prepare_upload' && method === 'POST') {
      const id = `asset-${++n}`
      return reply(200, { media_asset: { id }, upload_info: { upload_url: `${ORIGIN}/upload/${id}`, upload_method: 'PUT', required_headers: { 'x-goog-content-length-range': '0,104857600' } } })
    }
    if (path === '/marble/v1/worlds:generate' && method === 'POST') {
      if (key === 'fake-wl-poor') return reply(402, { detail: 'Insufficient credits' })
      const b = body as { world_prompt?: { type?: string } }
      if (!b?.world_prompt?.type) return reply(400, { detail: 'world_prompt is required' })
      const id = `op-${++n}`
      ops.set(id, { polls: 0, world: `world-${n}` })
      return reply(200, { operation_id: id, done: false, metadata: { world_id: `world-${n}` } })
    }
    const op = /^\/marble\/v1\/operations\/(.+)$/.exec(path)
    if (op) {
      const o = ops.get(decodeURIComponent(op[1]!))
      if (!o) return reply(404, { detail: 'Not found' })
      o.polls++
      const done = o.polls >= (options.pollsUntilDone ?? 3)
      return reply(200, { operation_id: op[1], done, error: null, metadata: { progress: { status: done ? 'SUCCEEDED' : 'IN_PROGRESS', description: done ? 'World ready' : 'Generating world' }, world_id: o.world }, response: done ? { id: o.world } : null })
    }
    const world = /^\/marble\/v1\/worlds\/([^:]+)$/.exec(path)
    if (world) {
      const id = decodeURIComponent(world[1]!)
      if (!id.startsWith('world-')) return reply(404, { detail: 'World not found' })
      return reply(200, {
        id, display_name: 'Fake world', world_marble_url: `https://marble.worldlabs.ai/world/${id}`,
        assets: {
          splats: { spz_urls: { '100k': `${ORIGIN}/files/${id}-100k.spz`, '500k': `${ORIGIN}/files/${id}-500k.spz`, full_res: `${ORIGIN}/files/${id}-full.spz` }, semantics_metadata: { metric_scale_factor: 1, ground_plane_offset: 0 } },
          mesh: { collider_mesh_url: `${ORIGIN}/files/${id}-collider.glb` },
          thumbnail_url: null, caption: 'Rolling hills made by the fake',
        },
      })
    }
    return reply(404, { detail: `No route ${method} ${path}` })
  }
  return { fetch: fetchImpl, requests }
}

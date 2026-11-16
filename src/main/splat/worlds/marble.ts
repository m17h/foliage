/**
 * World Labs' Marble API (docs.worldlabs.ai/api, read 2026-11-15; NOT called
 * for real yet): a world from text, one image, several images (each with a
 * direction) or a panorama. Generation is a long operation (about 5 minutes):
 *
 *   POST /marble/v1/worlds:generate          { display_name, model, world_prompt } -> Operation
 *   GET  /marble/v1/operations/{id}          -> { done, error, metadata.progress, response }
 *   GET  /marble/v1/worlds/{id}              -> World: assets.splats.spz_urls {100k, 500k, full_res},
 *                                               assets.splats.semantics_metadata {metric_scale_factor, ground_plane_offset},
 *                                               assets.mesh.collider_mesh_url (GLB), assets.thumbnail_url, assets.caption
 *   POST /marble/v1/media-assets:prepare_upload { file_name, kind, extension } -> { media_asset, upload_info }
 *   PUT  upload_info.upload_url with upload_info.required_headers
 *
 * The key goes in the `WLT-Api-Key` header. Nothing here logs or returns it.
 * `WorldGenerator` keeps the rest of the engine independent of this service.
 */

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>

export interface WorldImage {
  /** Bytes of a jpg, png or webp. */
  bytes: Uint8Array
  name: string
  /** Degrees: 0 front, 90 right, 180 back, 270 left (several images). */
  azimuth?: number
}

export interface WorldRequest {
  name: string
  text?: string
  images?: WorldImage[]
  panorama?: boolean
  /** Bigger outdoor or indoor spaces (uses more credits). */
  plus?: boolean
}

export interface WorldAssets {
  id: string
  spz: { '100k'?: string; '500k'?: string; full_res?: string }
  collider: string | null
  metricScale: number | null
  groundOffset: number | null
  caption: string | null
  thumbnail: string | null
  viewUrl: string | null
}

export interface OperationState {
  done: boolean
  status: string
  description: string
  worldId: string | null
  error: string | null
}

export interface WorldGenerator {
  id: string
  name: string
  /** Cheapest call that tells a good key from a bad one. */
  check(key: string, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; rejected: boolean; message: string }>
  start(request: WorldRequest, key: string, signal?: AbortSignal): Promise<string>
  poll(operation: string, key: string, signal?: AbortSignal): Promise<OperationState>
  world(id: string, key: string, signal?: AbortSignal): Promise<WorldAssets>
  download(url: string, signal?: AbortSignal): Promise<Uint8Array>
}

export const MARBLE_BASE = 'https://api.worldlabs.ai'
export const MARBLE_MODELS = { standard: 'marble-1.1', plus: 'marble-1.1-plus' } as const
const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** A problem the user can act on (never holds the key). */
export class WorldServiceError extends Error {
  constructor(message: string, readonly status: number | null, readonly rejected = false) { super(message) }
}

export function extensionOf(name: string): string {
  return (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()
}

/** The `world_prompt` for a request, images given as uploaded media asset ids (same order as `request.images`). */
export function worldPrompt(request: WorldRequest, mediaIds: string[]): Record<string, unknown> {
  const text = request.text?.trim()
  const images = request.images ?? []
  if (!images.length) {
    if (!text) throw new WorldServiceError('Say what the world shows, or give a picture.', null)
    return { type: 'text', text_prompt: text }
  }
  const content = (i: number) => ({ source: 'media_asset', media_asset_id: mediaIds[i] })
  if (images.length === 1) {
    return { type: 'image', image_prompt: content(0), is_pano: request.panorama === true ? true : 'auto', ...(text ? { text_prompt: text } : {}) }
  }
  return {
    type: 'multi-image',
    multi_image_prompt: images.map((img, i) => ({ azimuth: img.azimuth ?? Math.round((i * 360) / images.length), content: content(i) })),
    ...(text ? { text_prompt: text } : {}),
  }
}

export function generateBody(request: WorldRequest, mediaIds: string[]): Record<string, unknown> {
  return { display_name: request.name.slice(0, 80), model: request.plus ? MARBLE_MODELS.plus : MARBLE_MODELS.standard, world_prompt: worldPrompt(request, mediaIds) }
}

/** A plain message for an unsuccessful answer. */
export async function errorFor(response: { status: number; text(): Promise<string> }, what: string): Promise<WorldServiceError> {
  let detail = ''
  try {
    const text = await response.text()
    try {
      const json = JSON.parse(text) as { detail?: unknown; message?: unknown; error?: unknown }
      const d = json.detail ?? json.message ?? json.error
      detail = typeof d === 'string' ? d : d && typeof d === 'object' && 'message' in d ? String((d as { message: unknown }).message) : ''
    } catch { detail = text.slice(0, 200) }
  } catch { /* no body */ }
  const tail = detail ? ` (${detail.replace(/\s+/g, ' ').slice(0, 200)})` : ''
  switch (response.status) {
    case 401:
    case 403:
      return new WorldServiceError(`World Labs refused the API key. Check it in Settings › Connections${tail}.`, response.status, true)
    case 402:
      return new WorldServiceError(`Your World Labs account has no credits left for this. Add credits on platform.worldlabs.ai/billing${tail}.`, 402)
    case 400:
    case 422:
      return new WorldServiceError(`World Labs could not ${what}: the request was not accepted${tail}.`, response.status)
    case 404:
      return new WorldServiceError(`World Labs could not find that${tail}.`, 404)
    case 429:
      return new WorldServiceError('World Labs is busy (too many requests). Try again in a minute.', 429)
    default:
      return response.status >= 500
        ? new WorldServiceError(`World Labs had a problem on its side (${response.status}). Try again later.`, response.status)
        : new WorldServiceError(`World Labs could not ${what} (${response.status})${tail}.`, response.status)
  }
}

export function marbleGenerator(fetchImpl: Fetch, base = MARBLE_BASE): WorldGenerator {
  const headers = (key: string) => ({ 'WLT-Api-Key': key, 'Content-Type': 'application/json' })
  const json = async <T>(url: string, key: string, what: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> => {
    let response
    try {
      response = await fetchImpl(url, { method: init.method ?? 'GET', headers: headers(key), ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: init.signal })
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw error
      throw new WorldServiceError('World Labs could not be reached. Check the internet connection.', null)
    }
    if (!response.ok) throw await errorFor(response, what)
    try { return JSON.parse(await response.text()) as T } catch { throw new WorldServiceError(`World Labs answered with something unexpected while trying to ${what}.`, response.status) }
  }
  const upload = async (image: WorldImage, key: string, signal?: AbortSignal): Promise<string> => {
    const ext = extensionOf(image.name)
    if (!IMAGE_TYPES[ext]) throw new WorldServiceError(`World Labs takes jpg, png or webp pictures; "${image.name}" is not one.`, null)
    const prepared = await json<{ media_asset?: { id?: string; media_asset_id?: string }; upload_info?: { upload_url?: string; upload_method?: string; required_headers?: Record<string, string> } }>(
      `${base}/marble/v1/media-assets:prepare_upload`, key, 'prepare the picture upload', { method: 'POST', body: { file_name: image.name, kind: 'image', extension: ext }, signal })
    const id = prepared.media_asset?.id ?? prepared.media_asset?.media_asset_id
    const url = prepared.upload_info?.upload_url
    if (!id || !url) throw new WorldServiceError('World Labs did not give a place to upload the picture.', null)
    // The signed upload URL carries its own permission: the key is not sent there.
    const put = await fetchImpl(url, { method: prepared.upload_info?.upload_method ?? 'PUT', headers: { 'Content-Type': IMAGE_TYPES[ext]!, ...(prepared.upload_info?.required_headers ?? {}) }, body: image.bytes, signal })
    if (!put.ok) throw await errorFor(put, 'upload the picture')
    return id
  }
  return {
    id: 'worldlabs',
    name: 'World Labs Marble',
    async check(key, signal) {
      // No free "who am I" call is documented: asking for a world that cannot exist tells a good key (404) from a bad one (401/403).
      try {
        await json(`${base}/marble/v1/worlds/foliage-key-check`, key, 'check the key', { signal })
        return { ok: true }
      } catch (error) {
        if (error instanceof WorldServiceError && error.status === 404) return { ok: true }
        if (error instanceof WorldServiceError) return { ok: false, rejected: error.rejected, message: error.message }
        return { ok: false, rejected: false, message: 'World Labs could not be reached.' }
      }
    },
    async start(request, key, signal) {
      const ids: string[] = []
      for (const image of request.images ?? []) ids.push(await upload(image, key, signal))
      const op = await json<{ operation_id?: string; id?: string }>(`${base}/marble/v1/worlds:generate`, key, 'start the world', { method: 'POST', body: generateBody(request, ids), signal })
      const id = op.operation_id ?? op.id
      if (!id) throw new WorldServiceError('World Labs started nothing (no operation id).', null)
      return id
    },
    async poll(operation, key, signal) {
      const op = await json<{ done?: boolean; error?: unknown; metadata?: { progress?: { status?: string; description?: string }; world_id?: string }; response?: { id?: string } }>(
        `${base}/marble/v1/operations/${encodeURIComponent(operation)}`, key, 'check on the world', { signal })
      const err = op.error ? (typeof op.error === 'string' ? op.error : (op.error as { message?: string }).message ?? 'it failed') : null
      return {
        done: !!op.done,
        status: op.metadata?.progress?.status ?? (op.done ? 'SUCCEEDED' : 'IN_PROGRESS'),
        description: op.metadata?.progress?.description ?? '',
        worldId: op.metadata?.world_id ?? op.response?.id ?? null,
        error: err,
      }
    },
    async world(id, key, signal) {
      const w = await json<{ id?: string; world_id?: string; world_marble_url?: string; assets?: { splats?: { spz_urls?: Record<string, string>; semantics_metadata?: { metric_scale_factor?: number; ground_plane_offset?: number } }; mesh?: { collider_mesh_url?: string }; thumbnail_url?: string; caption?: string } }>(
        `${base}/marble/v1/worlds/${encodeURIComponent(id)}`, key, 'fetch the world', { signal })
      const a = w.assets ?? {}
      const meta = a.splats?.semantics_metadata
      return {
        id: w.id ?? w.world_id ?? id,
        spz: { '100k': a.splats?.spz_urls?.['100k'], '500k': a.splats?.spz_urls?.['500k'], full_res: a.splats?.spz_urls?.full_res },
        collider: a.mesh?.collider_mesh_url ?? null,
        metricScale: typeof meta?.metric_scale_factor === 'number' ? meta.metric_scale_factor : null,
        groundOffset: typeof meta?.ground_plane_offset === 'number' ? meta.ground_plane_offset : null,
        caption: a.caption ?? null,
        thumbnail: a.thumbnail_url ?? null,
        viewUrl: w.world_marble_url ?? null,
      }
    },
    async download(url, signal) {
      if (!/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url)) throw new WorldServiceError('World Labs gave a download link the engine does not trust.', null)
      // Asset links are public signed links: no key.
      const response = await fetchImpl(url, { signal })
      if (!response.ok) throw await errorFor(response, 'download the world')
      return new Uint8Array(await response.arrayBuffer())
    },
  }
}

/** Which splat size to fetch for the scene's Quality. */
export function spzForQuality(spz: WorldAssets['spz'], quality: 'low' | 'medium' | 'high'): string | null {
  const order = quality === 'low' ? (['100k', '500k', 'full_res'] as const) : quality === 'medium' ? (['500k', '100k', 'full_res'] as const) : (['full_res', '500k', '100k'] as const)
  for (const k of order) if (spz[k]) return spz[k]!
  return null
}

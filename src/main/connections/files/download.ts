/**
 * Downloading a finished result from a connection's own servers, and nothing
 * else: HTTPS only, allow-listed hosts only (checked again on every
 * redirect), no credentials sent, a size cap enforced while reading, a
 * content-type check, and a time limit.
 */
export interface DownloadPolicy {
  /** Allowed hosts: the exact host or any subdomain of it. */
  hosts: readonly string[]
  /** Base for relative paths such as "/mcp/characters/<id>/spritesheet". */
  base: string
  /** Test/development seam: plain http to 127.0.0.1. */
  allowLoopbackHttp: boolean
  maxBytes: number
  timeoutMs: number
  /** Accepted content types (before ";"). */
  contentTypes: readonly string[]
  /** Display name of the service for messages, e.g. "PixelLab". */
  service: string
}

export interface Downloaded {
  data: Buffer
  contentType: string
  url: URL
}

export class DownloadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DownloadError'
  }
}

const MAX_REDIRECTS = 3

export function hostAllowed(host: string, hosts: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return hosts.some((allowed) => h === allowed || h.endsWith(`.${allowed}`))
}

/** The URL to fetch, or a reason it may not be fetched. */
export function checkDownloadUrl(raw: string, policy: DownloadPolicy): URL {
  let url: URL
  try {
    url = raw.startsWith('/') && !raw.startsWith('//') ? new URL(raw, policy.base) : new URL(raw)
  } catch {
    throw new DownloadError(`That isn’t a valid ${policy.service} download link.`)
  }
  const loopback = policy.allowLoopbackHttp && url.protocol === 'http:' && url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !loopback) throw new DownloadError(`Only secure (https) ${policy.service} links can be downloaded.`)
  if (url.username || url.password) throw new DownloadError('Links with a user name or password are not downloaded.')
  if (!hostAllowed(url.hostname, policy.hosts)) {
    throw new DownloadError(`Only files from ${policy.service}’s own servers can be downloaded (this link points to ${url.hostname}).`)
  }
  if (!loopback && url.port && url.port !== '443') throw new DownloadError(`Only standard ${policy.service} links can be downloaded.`)
  return url
}

export type Fetch = typeof fetch

export async function download(raw: string, policy: DownloadPolicy, fetchImpl: Fetch = fetch): Promise<Downloaded> {
  let url = checkDownloadUrl(raw, policy)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), policy.timeoutMs)
  try {
    for (let hop = 0; ; hop++) {
      let response: Response
      try {
        // No cookies or tokens: these downloads are public links (the id is the key).
        response = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: controller.signal, headers: { Accept: '*/*' }, credentials: 'omit' })
      } catch {
        throw new DownloadError(controller.signal.aborted
          ? `${policy.service} took too long to send the file. Try again.`
          : `Couldn’t reach ${policy.service} to download the file. Check the internet connection.`)
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        void response.body?.cancel().catch(() => undefined)
        if (!location || hop >= MAX_REDIRECTS) throw new DownloadError(`${policy.service} redirected the download too many times.`)
        url = checkDownloadUrl(new URL(location, url).toString(), policy)
        continue
      }
      if (response.status === 423) {
        const wait = response.headers.get('retry-after')
        void response.body?.cancel().catch(() => undefined)
        throw new DownloadError(`${policy.service} is still making this${wait && /^\d+$/.test(wait) ? ` (ready in about ${wait} s)` : ''}. Wait for it to finish, then try again.`)
      }
      if (response.status === 404) {
        void response.body?.cancel().catch(() => undefined)
        throw new DownloadError(`${policy.service} has no file at this link. It may still be generating, or the link is wrong.`)
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined)
        throw new DownloadError(`${policy.service} refused the download (error ${response.status}).`)
      }
      const contentType = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
      if (!policy.contentTypes.includes(contentType)) {
        void response.body?.cancel().catch(() => undefined)
        throw new DownloadError(`${policy.service} sent a kind of file the engine doesn’t bring in (${contentType || 'unknown type'}).`)
      }
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > policy.maxBytes) {
        void response.body?.cancel().catch(() => undefined)
        throw new DownloadError(`The file is too large (${Math.ceil(declared / 1048576)} MB; the limit is ${policy.maxBytes / 1048576} MB).`)
      }
      const chunks: Buffer[] = []
      let size = 0
      const reader = response.body?.getReader()
      if (!reader) throw new DownloadError(`${policy.service} sent an empty file.`)
      for (;;) {
        let part: Awaited<ReturnType<typeof reader.read>>
        try { part = await reader.read() } catch {
          throw new DownloadError(controller.signal.aborted ? `${policy.service} took too long to send the file. Try again.` : 'The download was interrupted. Try again.')
        }
        if (part.done) break
        size += part.value.byteLength
        if (size > policy.maxBytes) {
          await reader.cancel().catch(() => undefined)
          throw new DownloadError(`The file is too large (the limit is ${policy.maxBytes / 1048576} MB).`)
        }
        chunks.push(Buffer.from(part.value))
      }
      if (size === 0) throw new DownloadError(`${policy.service} sent an empty file.`)
      return { data: Buffer.concat(chunks, size), contentType, url }
    }
  } finally {
    clearTimeout(timer)
  }
}

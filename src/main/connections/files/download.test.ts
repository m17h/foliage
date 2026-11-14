import { describe, expect, it, vi } from 'vitest'
import { checkDownloadUrl, download, hostAllowed, type DownloadPolicy } from './download'

const policy: DownloadPolicy = {
  hosts: ['pixellab.ai'], base: 'https://api.pixellab.ai', allowLoopbackHttp: false,
  maxBytes: 1024, timeoutMs: 2000, contentTypes: ['image/png', 'application/zip'], service: 'PixelLab',
}
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const reply = (status: number, body: ConstructorParameters<typeof Response>[0], headers: Record<string, string> = {}) => new Response(body, { status, headers })

describe('downloads from a connection (PixelLab hosts only)', () => {
  it('accepts only https links on PixelLab hosts', () => {
    expect(checkDownloadUrl('https://api.pixellab.ai/mcp/characters/x/spritesheet', policy).href).toBe('https://api.pixellab.ai/mcp/characters/x/spritesheet')
    expect(checkDownloadUrl('/mcp/tilesets/t/image', policy).href).toBe('https://api.pixellab.ai/mcp/tilesets/t/image')
    expect(hostAllowed('cdn.pixellab.ai', policy.hosts)).toBe(true)
    expect(hostAllowed('pixellab.ai.evil.com', policy.hosts)).toBe(false)
    expect(hostAllowed('evilpixellab.ai', policy.hosts)).toBe(false)
    for (const bad of ['http://api.pixellab.ai/x', 'https://evil.com/x.png', 'https://user:pw@api.pixellab.ai/x', 'file:///etc/passwd',
      '//evil.com/x', 'https://api.pixellab.ai:8443/x', 'http://127.0.0.1/x', 'not a url']) {
      expect(() => checkDownloadUrl(bad, policy), bad).toThrow()
    }
  })

  it('downloads without credentials and checks the type', async () => {
    const fetchImpl = vi.fn(async () => reply(200, png, { 'content-type': 'image/png' }))
    const result = await download('/mcp/x.png', policy, fetchImpl as unknown as typeof fetch)
    expect(result.data.equals(png)).toBe(true)
    const init = (fetchImpl.mock.calls[0] as unknown as [URL, RequestInit])[1]
    expect(JSON.stringify(init.headers)).not.toMatch(/authorization/i)
    expect(init.redirect).toBe('manual')
    const html = vi.fn(async () => reply(200, '<html>', { 'content-type': 'text/html' }))
    await expect(download('/x', policy, html as unknown as typeof fetch)).rejects.toThrow(/kind of file/)
  })

  it('re-checks every redirect and refuses hosts outside the list', async () => {
    const off = vi.fn(async () => reply(302, null, { location: 'https://cdn.example.test/t.png' }))
    await expect(download('/mcp/tilesets/t/image', policy, off as unknown as typeof fetch)).rejects.toThrow(/cdn\.example\.test/)
    const hops = [reply(302, null, { location: 'https://files.pixellab.ai/t.png' }), reply(200, png, { 'content-type': 'image/png' })]
    const on = vi.fn(async () => hops.shift()!)
    expect((await download('/mcp/tilesets/t/image', policy, on as unknown as typeof fetch)).url.hostname).toBe('files.pixellab.ai')
    const loop = vi.fn(async () => reply(302, null, { location: '/again' }))
    await expect(download('/x', policy, loop as unknown as typeof fetch)).rejects.toThrow(/too many/)
  })

  it('enforces the size limit while reading, and explains 423 and 404', async () => {
    const big = vi.fn(async () => reply(200, new Uint8Array(4096), { 'content-type': 'application/zip' }))
    await expect(download('/x', policy, big as unknown as typeof fetch)).rejects.toThrow(/too large/)
    const lying = vi.fn(async () => reply(200, new ReadableStream({ start(c) { for (let i = 0; i < 8; i++) c.enqueue(new Uint8Array(512)); c.close() } }), { 'content-type': 'application/zip', 'content-length': '10' }))
    await expect(download('/x', policy, lying as unknown as typeof fetch)).rejects.toThrow(/too large/)
    const busy = vi.fn(async () => reply(423, null, { 'retry-after': '30' }))
    await expect(download('/x', policy, busy as unknown as typeof fetch)).rejects.toThrow(/still making this \(ready in about 30 s\)/)
    const missing = vi.fn(async () => reply(404, null))
    await expect(download('/x', policy, missing as unknown as typeof fetch)).rejects.toThrow(/no file/)
    const offline = vi.fn(async () => { throw new TypeError('fetch failed') })
    await expect(download('/x', policy, offline as unknown as typeof fetch)).rejects.toThrow(/Couldn’t reach PixelLab/)
  })
})

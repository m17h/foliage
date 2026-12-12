import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ project: null as null | { path: string; name: string } }))
vi.mock('../project/state', () => ({ getCurrentProject: () => state.project }))
vi.mock('../project/service', async () => {
  const { resolve, relative, isAbsolute, sep } = await import('node:path')
  return {
    // Mirrors the real confinement closely enough for these tests: project-relative, no escaping.
    resolveExistingInProject: async (path: string) => {
      if (!state.project || isAbsolute(path) || path.includes(':')) return null
      const target = resolve(state.project.path, path)
      const rel = relative(state.project.path, target)
      return rel && !rel.startsWith(`..${sep}`) && rel !== '..' ? target : null
    },
  }
})

import { gamePageHtml, GAME_PAGE_CSP, handleGameRequest, mimeType, parseRange, routeGameUrl, safeProjectPath } from './protocol'

let root = ''
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'foliage-protocol-')))
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, '.git'), { recursive: true })
  writeFileSync(join(root, 'assets', 'clip.ogg'), Buffer.from('0123456789'))
  writeFileSync(join(root, 'assets', 'level 1.json'), '{"ok":true}')
  writeFileSync(join(root, '.git', 'config'), 'secret')
  writeFileSync(join(root, '.env'), 'TOKEN=1')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
beforeEach(() => {
  state.project = { path: root, name: 'Test' }
})

const builds = new Map([
  [3, { id: 3, js: new Blob(['console.log("🌱")']), map: new TextEncoder().encode('{"version":3,"names":["🌱"]}') }],
  [4, { id: 4, js: new Blob(['console.log(4)']), map: new TextEncoder().encode('{"version":3,"v":4}') }],
])
const source = { getBuild: (id: number | null) => (id !== null ? builds.get(id) : undefined) ?? builds.get(4) ?? null }
const get = (url: string, headers: Record<string, string> = {}, method = 'GET') =>
  handleGameRequest(new Request(url, { method, headers }), source)

describe('game URL routing', () => {
  it('routes the page, the bundle, its map and project files', () => {
    expect(routeGameUrl('age-game://game/index.html?mode=play&build=7')).toEqual({ kind: 'index', build: 7 })
    expect(routeGameUrl('age-game://game/')).toEqual({ kind: 'index', build: null })
    expect(routeGameUrl('age-game://game/game.js?build=3')).toEqual({ kind: 'bundle', build: 3 })
    expect(routeGameUrl('age-game://game/game.js.map?build=x')).toEqual({ kind: 'map', build: null })
    expect(routeGameUrl('age-game://game/project/assets/level%201.json')).toEqual({ kind: 'project', path: 'assets/level 1.json' })
  })

  it('matches only the editor particle atlas at its fixed path', () => {
    expect(routeGameUrl('age-game://game/engine/particles-v1.rgba')).toEqual({ kind: 'particles' })
    expect(routeGameUrl('age-game://game/engine/particles-v2.rgba').kind).toBe('not-found')
    expect(routeGameUrl('age-game://game/engine/other.rgba').kind).toBe('not-found')
    expect(routeGameUrl('age-game://game/project/particles-v1.rgba').kind).toBe('project')
  })

  it('refuses other hosts, schemes, dot segments and encoded separators', () => {
    for (const url of [
      'age-game://other/index.html',
      'https://game/index.html',
      'age-game://game/project/',
      'age-game://game/project/.git/config',
      'age-game://game/project/.env',
      'age-game://game/project/a/%2e%2e/%2e%2e/secret',
      'age-game://game/project/a%2F..%2F..%2Fsecret',
      'age-game://game/project/a%5C..%5Csecret',
      'age-game://game/project/C%3A/Windows/win.ini',
      'age-game://game/project/bad%00name',
      'age-game://game/other.js',
    ]) expect(routeGameUrl(url).kind, url).toBe('not-found')
    expect(safeProjectPath(['assets', 'tree.glb'])).toBe('assets/tree.glb')
    expect(safeProjectPath(['%E0%A4%A'])).toBeNull()
    expect(safeProjectPath(['trailing.'])).toBeNull()
  })

  it('parses byte ranges', () => {
    expect(parseRange(null, 10)).toBeNull()
    expect(parseRange('bytes=0-3', 10)).toEqual({ start: 0, end: 3 })
    expect(parseRange('bytes=5-', 10)).toEqual({ start: 5, end: 9 })
    expect(parseRange('bytes=-4', 10)).toEqual({ start: 6, end: 9 })
    expect(parseRange('bytes=2-100', 10)).toEqual({ start: 2, end: 9 })
    expect(parseRange('bytes=10-12', 10)).toBe('unsatisfiable')
    expect(parseRange('bytes=5-2', 10)).toBe('unsatisfiable')
    expect(parseRange('items=0-1', 10)).toBeNull()
  })

  it('knows the usual game asset types', () => {
    expect(mimeType('a/b.GLB')).toBe('model/gltf-binary')
    expect(mimeType('x.wasm')).toBe('application/wasm')
    expect(mimeType('x.ogg')).toBe('audio/ogg')
    expect(mimeType('x.unknown')).toBe('application/octet-stream')
  })
})

describe('game request handler', () => {
  it('serves the page with the requested build, a strict CSP and no caching', async () => {
    const response = await get('age-game://game/index.html?mode=play&scene=scenes%2Fmain.scene.json&build=3')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(gamePageHtml(3))
    expect(gamePageHtml(3)).toContain('<script type="module" src="game.js?build=3"></script>')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const csp = response.headers.get('content-security-policy')!
    expect(csp).toBe(GAME_PAGE_CSP)
    expect(csp).toContain("'wasm-unsafe-eval'")
    expect(csp).not.toMatch(/https?:|\*/)
  })

  it('serves the newest build when the requested one is gone, and its source map', async () => {
    const bundle = await get('age-game://game/game.js?build=1')
    expect(await bundle.text()).toBe('console.log(4)\n//# sourceMappingURL=game.js.map?build=4\n')
    expect(bundle.headers.get('content-type')).toContain('javascript')
    expect(await (await get('age-game://game/game.js.map?build=3')).text()).toBe('{"version":3,"names":["🌱"]}')
  })

  it('streams only a known physics binary with the WebAssembly MIME type', async () => {
    const wasm = 'play-physics-0123456789abcdef.wasm'
    const bytes = new Blob([new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])])
    const load = (name: string) => handleGameRequest(new Request('age-game://game/' + name), {
      ...source, getRuntimeFile: file => file === wasm ? { bytes } : undefined,
    })
    const ok = await load(wasm)
    expect(ok.headers.get('content-type')).toBe('application/wasm')
    expect(await ok.arrayBuffer()).toEqual(await bytes.arrayBuffer())
    for (const other of [wasm + '.map', 'play-physics-1123456789abcdef.wasm', 'other.wasm']) {
      expect((await load(other)).status).toBe(404)
    }
  })

  it('serves only named runtime JS and maps from the active in-memory build', async () => {
    const runtime = { bytes: new Blob(['export const version=2']), map: new TextEncoder().encode('{"version":3}') }
    const load = (name: string) => handleGameRequest(new Request('age-game://game/' + name), {
      ...source, getRuntimeFile: file => file === 'play-core-ABCD1234.js' ? runtime : undefined,
    })
    const script = await load('play-core-ABCD1234.js')
    expect(script.headers.get('content-type')).toContain('javascript')
    expect(script.headers.get('cache-control')).toBe('no-store')
    expect(await script.text()).toContain('version=2')
    expect(await (await load('play-core-ABCD1234.js.map')).json()).toEqual({ version: 3 })
    expect((await load('play-core-ABCD1235.js')).status).toBe(404)
    expect((await load('project%2Fplay-core-ABCD1234.js')).status).toBe(404)
    expect((await get('age-game://game/play-core-ABCD1234.js')).status).toBe(404)
  })

  it('serves independent UTF-8 streams for the same build and keeps map URLs separate', async () => {
    const requests = [3, 4, 3].map(async (id) => {
      const response = await get(`age-game://game/game.js?build=${id}`)
      expect(response.headers.get('cache-control')).toBe('no-store')
      return response.text()
    })
    const old = 'console.log("🌱")\n//# sourceMappingURL=game.js.map?build=3\n'
    expect(await Promise.all(requests)).toEqual([old, 'console.log(4)\n//# sourceMappingURL=game.js.map?build=4\n', old])
  })

  it('serves project files with ranges and refuses dot folders and escapes', async () => {
    const whole = await get('age-game://game/project/assets/clip.ogg')
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-type')).toBe('audio/ogg')
    expect(whole.headers.get('accept-ranges')).toBe('bytes')
    expect(await whole.text()).toBe('0123456789')
    const part = await get('age-game://game/project/assets/clip.ogg', { Range: 'bytes=2-4' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 2-4/10')
    expect(await part.text()).toBe('234')
    expect((await get('age-game://game/project/assets/clip.ogg', { Range: 'bytes=50-' })).status).toBe(416)
    expect(await (await get('age-game://game/project/assets/level%201.json')).json()).toEqual({ ok: true })
    const head = await get('age-game://game/project/assets/clip.ogg', {}, 'HEAD')
    expect(head.headers.get('content-length')).toBe('10')
    for (const url of ['age-game://game/project/.git/config', 'age-game://game/project/.env', 'age-game://game/project/assets', 'age-game://game/project/missing.png']) {
      expect((await get(url)).status, url).toBe(404)
    }
    expect((await get('age-game://game/project/assets/clip.ogg', {}, 'POST')).status).toBe(405)
  })

  it('serves motion pack files through the pack store only', async () => {
    expect(routeGameUrl('age-game://game/engine/motion-packs/quaternius-ual1/UAL1_Standard.glb')).toEqual({ kind: 'pack', id: 'quaternius-ual1', file: 'UAL1_Standard.glb' })
    expect(routeGameUrl('age-game://game/engine/motion-packs/quaternius-ual1')).toEqual({ kind: 'not-found' })
    expect(routeGameUrl('age-game://game/engine/motion-packs/../x/y.glb').kind).not.toBe('pack')
    const read = vi.fn(async (id: string, file: string) => {
      if (id === 'p' && file === 'a.glb') return new Uint8Array([1, 2, 3])
      throw new Error('no such file')
    })
    const ok = await handleGameRequest(new Request('age-game://game/engine/motion-packs/p/a.glb'), { ...source, readPackFile: read })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('model/gltf-binary')
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect((await handleGameRequest(new Request('age-game://game/engine/motion-packs/p/b.glb'), { ...source, readPackFile: read })).status).toBe(404)
    expect((await get('age-game://game/engine/motion-packs/p/a.glb')).status).toBe(404)
  })

  it('serves nothing when no project is open', async () => {
    state.project = null
    expect((await get('age-game://game/index.html')).status).toBe(404)
    expect((await get('age-game://game/game.js')).status).toBe(404)
    expect((await get('age-game://game/project/assets/clip.ogg')).status).toBe(404)
  })

  it('reports a missing build instead of an empty page', async () => {
    const response = await handleGameRequest(new Request('age-game://game/index.html'), { getBuild: () => null })
    expect(response.status).toBe(503)
  })
})

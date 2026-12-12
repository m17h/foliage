import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GAME_CHANNEL, GAME_ORIGIN } from '@shared/play'
import { createEmptyScene, SceneDocSchema, serializeScene } from '@shared/scene'
import { presetDoc, setActivePalette, paletteKey } from '@shared/kit2d/palette'
import { atlasPreviewKey, rememberBuiltinAtlas } from '@shared/tilemap/art/atlas'
import { TilemapData } from '@shared/tilemap/data'
import { defaultLayers, TilemapDocSchema } from '@shared/tilemap/format'

interface Frame {
  contentWindow: { postMessage: (data: unknown, origin: string, transfer: ArrayBuffer[]) => void }
  mode: 'play' | 'inspect'
  url: string
}
const frames: Frame[] = []
vi.mock('./frames', async (importOriginal) => ({
  ...await importOriginal<typeof import('./frames')>(),
  createGameFrame: (url: string, mode: Frame['mode']) => {
    const frame = { url, mode, contentWindow: { postMessage: vi.fn() }, remove: vi.fn() }
    frames.push(frame)
    return frame
  },
  setPlayFrame: vi.fn(),
  focusPlayFrame: vi.fn(),
  mountInspectFrame: vi.fn(),
}))

const mainScene = 'scenes/main.scene.json'
const build = (id: number) => ({
  result: { ok: true, id, errors: [], warnings: [], behaviorFiles: [], durationMs: 1 },
  projectPath: '/game', hash: 'hash-' + id,
})
let latest: ReturnType<typeof build> | null
let built: (info: ReturnType<typeof build>) => void
let receive: (event: unknown) => void
let play: typeof import('./controller')
let controller: ReturnType<typeof play.startController>
let store: typeof import('@/store/play').playStore
let projects: typeof import('@/store/project').projectStore

function send(frame: Frame, message: object) {
  receive({ source: frame.contentWindow, origin: GAME_ORIGIN, data: { channel: GAME_CHANNEL, message } })
}
function ready(frame: Frame, name: string) {
  send(frame, { type: 'ready', mode: frame.mode, behaviors: [{ name }] })
}
function change(id: number) {
  latest = build(id)
  built(latest)
}
async function nextFrame(index: number, mode: Frame['mode']) {
  await vi.waitFor(() => expect(frames[index]?.mode).toBe(mode), { interval: 5 })
  return frames[index]!
}

beforeAll(async () => {
  vi.stubGlobal('window', {
    bridge: {
      invoke: async (channel: string) => channel === 'game:build' ? latest : null,
      on: (channel: string, fn: typeof built) => {
        if (channel === 'game:built') built = fn
        return () => undefined
      },
      send: vi.fn(),
    },
    addEventListener: (name: string, fn: typeof receive) => { if (name === 'message') receive = fn },
    removeEventListener: vi.fn(),
  })
  play = await import('./controller')
  store = (await import('@/store/play')).playStore
  projects = (await import('@/store/project')).projectStore
  const scene = createEmptyScene('Test')
  const { sceneStore } = await import('@/store/scene')
  sceneStore.getState().load(scene, mainScene, serializeScene(scene))
})
beforeEach(async () => {
  latest = null
  frames.length = 0
  projects.setState({ project: { path: '/game', name: 'Test', manifest: { format: 'foliage.project', version: 1, name: 'Test', mainScene } } })
  controller = play.startController()
  await Promise.resolve()
})
afterEach(async () => {
  controller.stop()
  projects.setState({ project: null })
  await new Promise(resolve => setTimeout(resolve, 0))
})
afterAll(() => vi.unstubAllGlobals())

async function start() {
  latest = build(1)
  const started = controller.actions.start()
  const frame = await nextFrame(0, 'play')
  ready(frame, 'Original')
  send(frame, { type: 'started', scene: mainScene })
  expect(await started).toMatchObject({ ok: true })
  return frame
}

describe('behavior discovery during Play', () => {
  it('accepts a final save but expires the sender even without more frame traffic', async () => {
    const frame = await start()
    const save = vi.spyOn(await import('./saved-progress'), 'writePlaySave')
    // Advance just the retirement timer. With the message clock held steady
    // the second save would still pass if expiry depended on another message.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      controller.actions.stop()
      vi.advanceTimersByTime(2500)
      send(frame, { type: 'save', data: 'final' })
      expect(save).toHaveBeenCalledWith('/game', 'final', 'player')
      vi.advanceTimersByTime(600)
      send(frame, { type: 'save', data: 'too late' })
      expect(save).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
      save.mockRestore()
    }
  })

  it('uses one Play frame per build, waits for its registry and ignores a retired frame', async () => {
    const original = await start()
    expect(store.getState().behaviors[0]?.name).toBe('Original')
    change(2)
    const done = vi.fn()
    const settled = play.behaviorsSettled(2000).then(done)
    const second = await nextFrame(1, 'play')
    ready(original, 'Stale')
    expect(store.getState().behaviors[0]?.name).toBe('Original')
    expect(done).not.toHaveBeenCalled()
    ready(second, 'Edited')
    send(second, { type: 'started', scene: mainScene })
    await settled
    expect(store.getState().behaviors[0]?.name).toBe('Edited')
    expect(frames).toHaveLength(2)
  })

  it('retires a pending inspector when Play takes over the opening build', async () => {
    change(1)
    const inspector = await nextFrame(0, 'inspect')
    const started = controller.actions.start()
    const frame = await nextFrame(1, 'play')
    ready(inspector, 'Retired')
    expect(store.getState().behaviors).toEqual([])
    ready(frame, 'FromPlay')
    send(frame, { type: 'started', scene: mainScene })
    expect(await started).toMatchObject({ ok: true })
    expect(store.getState().behaviors[0]?.name).toBe('FromPlay')
    expect(frames).toHaveLength(2)
  })

  it('falls back to inspection if Play stops before ready', async () => {
    await start()
    change(2)
    const stopped = await nextFrame(1, 'play')
    controller.actions.stop()
    const inspector = await nextFrame(2, 'inspect')
    expect(inspector.url).toContain('build=2')
    ready(stopped, 'Stopped')
    ready(inspector, 'Recovered')
    expect(store.getState().behaviors[0]?.name).toBe('Recovered')
    expect(store.getState().status).toBe('stopped')
  })

  it('does not count a cancelled automatic restart as a failure of the next game', async () => {
    await start()
    change(2)
    await nextFrame(1, 'play')
    controller.actions.stop()
    // Let the in-flight restart report its outcome, even if Play is still stopped.
    await new Promise(resolve => setTimeout(resolve, 0))
    await play.flushConsole()
    expect(store.getState().console.some(e => e.text.includes('Play was stopped'))).toBe(false)
    const run = controller.actions.start()
    const next = await nextFrame(frames.length, 'play')
    ready(next, 'Edited')
    send(next, { type: 'started', scene: mainScene })
    expect(await run).toMatchObject({ ok: true })
    expect(store.getState().console.some(e => e.text.includes('Play was stopped'))).toBe(false)
    expect(store.getState().errorCount).toBe(0)

    change(3)
    send(await nextFrame(frames.length, 'play'), { type: 'error', message: 'Broken boot', fatal: true })
    await vi.waitFor(() => expect(store.getState().console.some(e => e.level === 'error' && e.text.includes('Broken boot'))).toBe(true))
  })

  it('inspects changes while paused without restarting or overwriting the paused session', async () => {
    const paused = await start()
    store.setState({ status: 'paused' })
    change(2)
    ready(await nextFrame(1, 'inspect'), 'Newer')
    ready(paused, 'Stale')
    expect(store.getState().behaviors[0]?.name).toBe('Newer')
    expect(store.getState().status).toBe('paused')
    expect(play.currentSession()?.buildId).toBe(1)
  })

  it('falls back after a fatal start error and ignores a superseded inspector', async () => {
    latest = build(1)
    const started = controller.actions.start()
    send(await nextFrame(0, 'play'), { type: 'error', message: 'Boot failed', fatal: true })
    expect(await started).toMatchObject({ ok: false })
    const old = await nextFrame(1, 'inspect')
    change(2)
    const current = await nextFrame(2, 'inspect')
    ready(old, 'Stale')
    expect(store.getState().behaviors).toEqual([])
    ready(current, 'Current')
    expect(store.getState().behaviors[0]?.name).toBe('Current')
  })

  it('keeps callers waiting across a successful build until the new registry arrives', async () => {
    await start()
    store.setState({ buildStatus: 'building' })
    const done = vi.fn()
    const settled = play.behaviorsSettled(2000).then(done)
    change(2)
    const second = await nextFrame(1, 'play')
    expect(done).not.toHaveBeenCalled()
    ready(second, 'Updated')
    send(second, { type: 'started', scene: mainScene })
    await settled
    expect(store.getState().behaviors[0]?.name).toBe('Updated')
  })

  it('does not inspect a closed project after an interrupted start', async () => {
    latest = build(1)
    const started = controller.actions.start()
    const old = await nextFrame(0, 'play')
    projects.setState({ project: null })
    ready(old, 'Stale')
    expect(await started).toMatchObject({ ok: false })
    expect(frames).toHaveLength(1)
    expect(store.getState().behaviors).toEqual([])
  })
})

it('captures a stable session with HUD overlap and rejects a reply after Stop', async () => {
  const frame = await start()
  const { gameViewRect } = await import('./agent')
  const { noteHudBoxes } = await import('@/sliders/hud')
  const rect = vi.spyOn(await import('./frames'), 'playFrameRect').mockReturnValue({ left: 20, top: 28, width: 600, height: 300 } as DOMRect)
  try {
    // The HUD reports in game CSS pixels before the editor scales the view.
    noteHudBoxes([{ x: 90, y: 40, width: 20, height: 20 }], { width: 1000, height: 500 })
    const shot = gameViewRect()
    const [last] = vi.mocked(frame.contentWindow.postMessage).mock.calls.at(-1)!
    const { message } = last as { message: { requestId: number } }
    expect(message).toMatchObject({ type: 'snapshot', subjectsOnly: true })
    const enemy = { kind: 'enemy', x: 0.1, y: 0.1, height: 0.08 }
    const player = { ...enemy, kind: 'player', x: 0.5 }
    send(frame, { type: 'snapshot', requestId: message.requestId, snapshot: {
      scene: mainScene, time: 0, frame: 0, paused: false, entities: [], truncated: true, subjects: [enemy, player],
    } })
    await expect(shot).resolves.toEqual({ x: 20, y: 28, width: 600, height: 300, subjects: [{ ...enemy, underUi: true }, { ...player, underUi: false }] })
    const stale = gameViewRect()
    controller.actions.stop()
    await expect(stale).rejects.toThrow('changed while capturing')
  } finally {
    rect.mockRestore()
  }
})

describe('opening atlas during Play', () => {
  it.each(['matching', 'wrong palette', 'different map', 'cold editor'])('answers once for a %s request', async (kind) => {
    const { sceneStore } = await import('@/store/scene')
    const { tilemapStore } = await import('@/tilemap/store')
    const original = sceneStore.getState()
    const maps = tilemapStore.getState().maps
    const file = 'tilemaps/farm.tilemap.json'
    const doc = TilemapDocSchema.parse({ format: 'foliage.tilemap', size: [64, 40], layers: defaultLayers('top') })
    const scene = SceneDocSchema.parse({ ...createEmptyScene('Farm', '2d'), entities: [{
      id: 'map', name: 'Map', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      components: { tilemap: { file } },
    }] })
    original.load(scene, mainScene, serializeScene(scene))
    tilemapStore.setState({ maps: { [file]: {
      path: file, doc, data: new TilemapData(64, 40, doc.layers.length), files: new Set(), texts: new Map(), problems: [],
    } } })
    const pixels = new Uint8ClampedArray([5, 6, 7, 255])
    try {
      latest = build(1)
      const started = controller.actions.start()
      const frame = await nextFrame(0, 'play')
      const key = atlasPreviewKey(doc.look, doc.view)
      setActivePalette(presetDoc())
      if (kind !== 'cold editor') rememberBuiltinAtlas({
        look: doc.look, view: doc.view, palette: paletteKey(), tile: 1, width: 1, height: 1,
        pixels, normals: pixels.slice(), slots: [], pics: [], terrains: new Map(), buildMs: 0,
      })
      const post = vi.mocked(frame.contentWindow.postMessage)
      ready(frame, 'Original')
      const hints = post.mock.calls.map(([envelope]) => (envelope as { message: { type: string } }).message).filter(message => message.type === 'atlas-hint')
      expect(hints).toEqual(kind === 'cold editor' ? [] : [{ type: 'atlas-hint', look: doc.look, view: doc.view, key: atlasPreviewKey(doc.look, doc.view) }])
      post.mockClear()
      const request = { type: 'need-atlas', key: kind === 'wrong palette' ? key : atlasPreviewKey(doc.look, kind === 'different map' ? 'side' : doc.view) }
      send(frame, { type: 'need-atlas', key: 'x'.repeat(65) })
      send(frame, request)
      send(frame, request)
      expect(post).toHaveBeenCalledTimes(1)
      const [reply, origin, transfer] = post.mock.calls[0]!
      expect(origin).toBe(GAME_ORIGIN)
      expect(transfer).toHaveLength(0)
      const copy = structuredClone(reply, { transfer }) as { message: { data: { pixels: Blob } | null } }
      expect(copy).toMatchObject({
        channel: GAME_CHANNEL, message: { type: 'atlas-preview', data: kind === 'matching' ? { palette: paletteKey(), pixels: expect.any(Blob) } : null },
      })
      if (copy.message.data) expect(await copy.message.data.pixels.arrayBuffer()).toEqual(pixels.buffer)
      expect(pixels.byteLength).toBe(4)
      send(frame, { type: 'started', scene: mainScene })
      expect(await started).toMatchObject({ ok: true })
    } finally {
      setActivePalette(null)
      sceneStore.setState(original)
      tilemapStore.setState({ maps })
    }
  })
})

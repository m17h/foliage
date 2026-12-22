/**
 * Development-only automation driven by environment variables. Used by
 * `scripts/shot.mjs` to take screenshots of the running app:
 *
 *   FOLIAGE_SHOT           absolute path of a PNG to write; the app then quits
 *   FOLIAGE_SHOT_DELAY     milliseconds to wait before capturing (default 2500)
 *   FOLIAGE_SHOT_SIZE      window content size as "WIDTHxHEIGHT"
 *   FOLIAGE_OPEN_PROJECT   absolute path of a project folder to open after load
 *   FOLIAGE_CREATE_SAMPLE  when set, create the project at FOLIAGE_OPEN_PROJECT first, from FOLIAGE_DEMO or
 *                      FOLIAGE_TEMPLATE (default: the ring-runner demo)
 *   FOLIAGE_DEMO           demo copied by FOLIAGE_CREATE_SAMPLE (any id in shared/demos.ts, like lantern-hollow)
 *   FOLIAGE_TEMPLATE       bare template for FOLIAGE_CREATE_SAMPLE (3d, 2d) when FOLIAGE_DEMO is not set
 *   FOLIAGE_DEFAULT_PARENT_DIR  absolute folder used instead of Documents/Foliage Projects for new
 *                      projects and demo copies (read by the project service)
 *   FOLIAGE_ENGINE_CALLS   JSON array of [method, params] Engine RPC calls, or ["tool:<name>", input]
 *                      to call an engine tool through its MCP server as Claude Code does, or
 *                      ["dev:agent", {text, timeoutMs?, model?}] (ONE real turn of the user's
 *                      Claude Code, spending their subscription: needs FOLIAGE_LIVE_AGENT=1), or
 *                      ["dev:chat", {text, timeoutMs?, model?}] (the same, sent from the chat panel in
 *                      its conversation, so a second one is a follow-up), or
 *                      ["dev:scriptedChat", {text, calls: [[method, params]...]}] (a reply sent from the chat
 *                      panel whose engine calls are `calls` instead of Claude's: no Claude Code, nothing
 *                      spent; restore points, stamps and "Undo Claude's changes" work as for a real one), or
 *                      ["dev:scriptNext", {calls}] (the next reply the panel sends, by a real click, runs `calls`), or
 *                      ["dev:<step>", {ms?}] with step minimize, restore, hide, show, cover
 *                      (an opaque window over the editor), uncover, wait, state, eval {code},
 *                      shot {code: name, ms?} (saves <shot>-<name>.png), key {key, modifiers?} or {text}
 *                      and click {x, y, modifiers?}, move {x, y}, drag {from, to, steps?} or {path: [[x, y]...], modifiers?} (real input through Chromium),
 *                      or throttle {on}, cpu {rate} (DevTools CPU throttling, game frames included)
 *                      and gameEval {code} (JavaScript in the playing game's page), or received (what Claude and
 *                      Codex would have got with the scripted messages: text and pictures);
 *                      made after the eval; results go into the eval JSON as "__engine",
 *                      images are saved as <shot>-<n>.jpg|png
 *   FOLIAGE_METRICS        when set, adds the app's processes and their CPU use (measured over
 *                      one second after the eval finished) to the eval JSON as "__processes"
 *   FOLIAGE_CLOSE_EVAL     after the eval: closes the window the way its close button does, waits
 *                      FOLIAGE_SHOT_DELAY, then evaluates this JavaScript (if the window is still
 *                      open) and adds its value to the eval JSON as "__afterClose"
 *   FOLIAGE_PIXELLAB_FAKE  "1": Connections use a local PixelLab fake (src/main/connections/fake);
 *                      tokens "fake-pixellab-token" (works), "slow-fake-pixellab-token",
 *                      anything starting with "offline" (connection drops), others refused
 *   FOLIAGE_FAKE_NO_SECURE_STORAGE  "1": behave as if the system had no secure storage
 *   FOLIAGE_EVAL           JavaScript evaluated in the page once the project is open; when it
 *                      evaluates to a value (or a promise of one), its JSON is written next
 *                      to the screenshot as <shot>.json (and printed when there is no shot)
 *   FOLIAGE_AUTOMATION     path of a local socket (a named pipe on Windows) that a test runner listens
 *                      on (scripts/ui-tests): steps one at a time instead. The app connects, sends
 *                      {"ready":true} once the page has loaded, then answers every line
 *                      {"id", "method", "params"} (any FOLIAGE_ENGINE_CALLS step, or "dev:quit")
 *                      with {"id", ...result}; one JSON object per line. When the runner hangs up,
 *                      the app quits. (Not stdin: Electron's main process cannot read it on Windows.)
 */
import { app, BrowserWindow, contentTracing } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { basename, dirname } from 'node:path'
import type { EngineRpcMethod } from '@shared/engine-rpc'
import type { DemoId } from '@shared/demos'
import type { ProjectTemplate } from '@shared/project'
import { invokeEngine } from './engine-rpc'
import { closeProject, copyDemo, createProject } from './project/service'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type ToolContent = { type: string; text?: string; data?: string; mimeType?: string }
type ToolCaller = (name: string, args: unknown) => Promise<{ content: ToolContent[]; isError?: boolean }>

let cover: BrowserWindow | null = null

/**
 * JavaScript in one frame of the page (a game's). A frame removed while the script waits (the
 * stopped game's frame goes a moment after Stop) never answers: `executeJavaScript` stays
 * pending for good. This settles as soon as the frame is gone, or after `ms`.
 */
function frameEval(frame: Electron.WebFrameMain, code: string, ms: number): Promise<unknown> {
  if (frame.detached) return Promise.reject(new Error('The game page went away.'))
  let watch: ReturnType<typeof setInterval> | undefined
  let limit: ReturnType<typeof setTimeout> | undefined
  const gone = new Promise<never>((_, reject) => {
    watch = setInterval(() => {
      if (frame.detached) reject(new Error('The game page went away.'))
    }, 50)
    limit = setTimeout(() => reject(new Error(`The game page did not answer within ${ms / 1000} s.`)), ms)
  })
  // (A frame that went may also throw at once: the promise turns that into a rejection.)
  const answer = new Promise<unknown>((resolve) => resolve(frame.executeJavaScript(code, true)))
  return Promise.race([answer, gone]).finally(() => {
    clearInterval(watch)
    clearTimeout(limit)
  })
}

/** The game frames of the page that are still there (the inspect-mode ones too with `inspectToo`). */
function liveGameFrames(window: BrowserWindow, inspectToo = false): Electron.WebFrameMain[] {
  return window.webContents.mainFrame.framesInSubtree
    .filter((f) => !f.detached && f.url.startsWith('age-game:') && (inspectToo || !f.url.includes('mode=inspect')))
}

/** What a user can do to the editor window, for tests of play while the window is hidden. */
async function windowStep(window: BrowserWindow, step: string, params: { ms?: number; code?: string; on?: boolean } | undefined): Promise<unknown> {
  const settle = () => sleep(params?.ms ?? 300)
  switch (step) {
    case 'webPreview': {
      const preview = BrowserWindow.getAllWindows().find((win) => win.getParentWindow() === window && win.webContents.getURL().startsWith('https://preview.invalid/'))
      if (!preview) throw new Error('No web preview is open.')
      const { action } = params as { action?: string }
      if (action === 'reload') { preview.reload(); return }
      if (action === 'close') { preview.close(); return }
      if (action !== 'eval' && action !== 'key' && action !== 'shot') throw new Error('Unknown preview action.')
      if (action === 'key') {
        preview.focus()
        preview.webContents.focus()
      }
      return windowStep(preview, action, params)
    }
    case 'minimize': window.minimize(); await settle(); break
    case 'restore': window.restore(); window.show(); await settle(); break
    case 'hide': window.hide(); await settle(); break
    case 'show': window.show(); await settle(); break
    case 'cover': {
      cover?.destroy()
      cover = new BrowserWindow({ ...window.getBounds(), frame: false, alwaysOnTop: true, backgroundColor: '#202020', focusable: true, show: false })
      cover.showInactive()
      cover.focus()
      await settle()
      break
    }
    case 'uncover': cover?.destroy(); cover = null; await settle(); break
    case 'wait': await sleep(Math.min(params?.ms ?? 1000, 60_000)); break
    case 'state': break
    case 'memory': return memorySample(window, !!params?.on)
    // Real input through Chromium (reaches whichever frame has focus, the game's included).
    case 'key': {
      const p = params as { key?: string; modifiers?: string[]; text?: string; holdMs?: number } | undefined
      if (p?.text) {
        for (const ch of p.text) window.webContents.sendInputEvent({ type: 'char', keyCode: ch })
      } else {
        const keyCode = p?.key ?? 'Escape'
        const modifiers = (p?.modifiers ?? []) as Electron.InputEvent['modifiers']
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
        if (keyCode.length === 1 && !modifiers?.length) window.webContents.sendInputEvent({ type: 'char', keyCode, modifiers })
        if (p?.holdMs) await sleep(Math.min(p.holdMs, 500))
        window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
      }
      await settle()
      break
    }
    case 'click': {
      // `count` 2: a double-click. `button` 'right': a right click (menus).
      const p = params as { x: number; y: number; count?: number; button?: 'left' | 'right'; modifiers?: ('shift' | 'control' | 'alt')[] }
      const base = { x: Math.round(p.x), y: Math.round(p.y), button: p.button ?? ('left' as const), clickCount: 1, modifiers: p.modifiers ?? [] }
      window.webContents.sendInputEvent({ type: 'mouseMove', x: base.x, y: base.y })
      for (let n = 1; n <= Math.max(1, Math.min(3, p.count ?? 1)); n++) {
        window.webContents.sendInputEvent({ ...base, clickCount: n, type: 'mouseDown' })
        window.webContents.sendInputEvent({ ...base, clickCount: n, type: 'mouseUp' })
      }
      await settle()
      break
    }
    // The mouse moves there with no button held (what is under it, tooltips).
    case 'move': {
      const p = params as { x: number; y: number }
      window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x), y: Math.round(p.y) })
      await settle()
      break
    }
    // A real mouse drag (button held) from one point to another in steps, one per frame (sliders, gizmos).
    case 'drag': {
      // Points in window pixels, or fractions across an element: { selector, from: [fx, fy], to: [fx, fy] }.
      // `press: false` goes on with a button already held; `release: false` keeps holding it (a picture mid-drag, Esc).
      const p = params as { from: [number, number]; to: [number, number]; steps?: number; selector?: string; path?: [number, number][]; modifiers?: ('shift' | 'control' | 'alt')[]; press?: boolean; release?: boolean }
      // A path (a lasso): through these points in order, a few moves between each.
      if (p.path && p.path.length > 1) {
        const mods = p.modifiers ?? []
        const pts = p.path.map(([x, y]) => ({ x: Math.round(x), y: Math.round(y) }))
        window.webContents.sendInputEvent({ type: 'mouseMove', ...pts[0]!, modifiers: mods })
        window.webContents.sendInputEvent({ type: 'mouseDown', ...pts[0]!, button: 'left', clickCount: 1, modifiers: mods })
        for (let i = 1; i < pts.length; i++) for (let k = 1; k <= 4; k++) {
          await sleep(16)
          const a0 = pts[i - 1]!, b0 = pts[i]!
          window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(a0.x + ((b0.x - a0.x) * k) / 4), y: Math.round(a0.y + ((b0.y - a0.y) * k) / 4), modifiers: ['leftbuttondown', ...mods] })
        }
        window.webContents.sendInputEvent({ type: 'mouseUp', ...pts[pts.length - 1]!, button: 'left', clickCount: 1, modifiers: mods })
        await settle()
        break
      }
      if (p.selector) {
        const rect = await window.webContents.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(p.selector)})?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height] : null })()`, true) as [number, number, number, number] | null
        if (!rect) throw new Error(`dev:drag: nothing matches ${p.selector}`)
        p.from = [rect[0] + rect[2] * p.from[0], rect[1] + rect[3] * p.from[1]]
        p.to = [rect[0] + rect[2] * p.to[0], rect[1] + rect[3] * p.to[1]]
      }
      const steps = Math.max(1, Math.min(240, p.steps ?? 30))
      const at = (t: number) => ({ x: Math.round(p.from[0] + (p.to[0] - p.from[0]) * t), y: Math.round(p.from[1] + (p.to[1] - p.from[1]) * t) })
      if (p.press !== false) {
        window.webContents.sendInputEvent({ type: 'mouseMove', ...at(0) })
        window.webContents.sendInputEvent({ type: 'mouseDown', ...at(0), button: 'left', clickCount: 1 })
      }
      for (let i = 1; i <= steps; i++) {
        await sleep(16)
        window.webContents.sendInputEvent({ type: 'mouseMove', ...at(i / steps), modifiers: ['leftbuttondown'] })
      }
      if (p.release !== false) window.webContents.sendInputEvent({ type: 'mouseUp', ...at(1), button: 'left', clickCount: 1 })
      await settle()
      break
    }
    // Save a picture of the window mid-sequence as <shot>-<name>.png (several screens in one launch).
    case 'shot': {
      const shotPath = process.env.FOLIAGE_SHOT
      if (!shotPath) throw new Error('dev:shot needs FOLIAGE_SHOT.')
      await settle()
      const file = `${shotPath.replace(/.png$/i, '')}-${(params?.code ?? 'shot').replace(/[^a-z0-9_-]/gi, '_')}.png`
      await writeFile(file, (await window.webContents.capturePage()).toPNG())
      return { file }
    }
    // Start before Play creates its iframe. Attaching a profiler to a live
    // game misses the script stream and background compilation.
    case 'startupTrace': {
      if (params?.on === false) {
        if (!params.code) throw new Error('Missing trace destination.')
        return { file: await contentTracing.stopRecording(params.code) }
      }
      await contentTracing.startRecording({
        included_categories: ['blink.user_timing', 'devtools.timeline', 'v8', 'v8.compile', 'disabled-by-default-v8.compile'],
      })
      return { started: true }
    }
    case 'bundleTimings': return performance.getEntriesByName('foliage:bundle', 'measure').map((entry) => ({
      id: (entry as PerformanceMeasure).detail, at: performance.timeOrigin + entry.startTime, duration: entry.duration,
    }))
    // Run page JavaScript mid-sequence (e.g. press Play as the user does); its value is returned.
    case 'eval': return { value: await window.webContents.executeJavaScript(params?.code ?? 'null', true) as unknown }
    // Force throttling on or off (to show what a test sees without keep-running).
    case 'throttle': window.webContents.setBackgroundThrottling(params?.on !== false); await settle(); break
    // Slow the CPU down (DevTools CPU throttling, `rate` x slower) for the editor and every game frame (benchmarks).
    case 'cpu': return { rate: await throttleCpu(window, Number((params as { rate?: number } | undefined)?.rate ?? 1)) }
    // A JavaScript CPU profile of the editor page ({ on: true } starts, { on: false, file } saves a .cpuprofile; game: true for the game page).
    case 'cpuProfile': return await cpuProfile(window, params as { on?: boolean; file?: string; game?: boolean })
    // Run JavaScript in the playing game's page (window.__game); its value is returned.
    case 'gameEval': {
      // The newest live game frame: right after Stop the stopped game's frame lingers a moment
      // (hidden) next to a new one, then goes (frameEval settles when it does).
      const frame = liveGameFrames(window).sort((a, b) => b.frameTreeNodeId - a.frameTreeNodeId)[0]
      if (!frame) return { error: 'no game frame' }
      return { value: await frameEval(frame, params?.code ?? 'null', 5000) }
    }
    default: throw new Error('Unknown dev step "' + step + '".')
  }
  return {
    minimized: window.isMinimized(), visible: window.isVisible(), covered: !!cover && !cover.isDestroyed(),
    backgroundThrottling: window.webContents.getBackgroundThrottling(),
    visibility: await window.webContents.executeJavaScript('document.visibilityState', true).catch(() => 'unknown'),
    // Every game frame still there, inspect ones included; one that goes meanwhile (the stopped game's, a
    // moment after Stop) reports that instead of holding up the step.
    gameFrames: await Promise.all(liveGameFrames(window, true).map((f) => frameEval(f, '[document.visibilityState, Math.round(performance.now())].join(" ")', 5000).catch((e: unknown) => e instanceof Error ? e.message : String(e)))),
  }
}

/** Disposable automation window only. The collection point is always the
 * idle editor after the game frame retired, never the middle of a frame.
 * Do not leave the debugger attached between samples. */
async function memorySample(window: BrowserWindow, collect: boolean) {
  const contents = window.webContents
  const gameFrames = liveGameFrames(window, true)
  const playPids = gameFrames.filter(f => !f.url.includes('mode=inspect')).map(f => f.osProcessId)
  const inspectPids = gameFrames.filter(f => f.url.includes('mode=inspect')).map(f => f.osProcessId)
  const playFrames = playPids.length
  let editor: { heapBytes: number; totalBytes: number; embedderBytes?: number; backingBytes?: number; nodes: number; documents: number; listeners: number } | undefined
  if (collect) {
    if (playFrames) throw new Error('Stop Play and wait for its frame to leave before collecting.')
    const dbg = contents.debugger
    if (dbg.isAttached()) throw new Error('Memory sampling needs an unoccupied automation window.')
    dbg.attach('1.3')
    try {
      await dbg.sendCommand('HeapProfiler.collectGarbage')
      const { usedSize, totalSize, embedderHeapUsedSize, backingStorageSize } = await dbg.sendCommand('Runtime.getHeapUsage') as {
        usedSize: number; totalSize: number; embedderHeapUsedSize?: number; backingStorageSize?: number
      }
      const { nodes, documents, jsEventListeners } = await dbg.sendCommand('Memory.getDOMCounters') as { nodes: number; documents: number; jsEventListeners: number }
      editor = { heapBytes: usedSize, totalBytes: totalSize, embedderBytes: embedderHeapUsedSize, backingBytes: backingStorageSize, nodes, documents, listeners: jsEventListeners }
    } finally {
      if (dbg.isAttached()) dbg.detach()
    }
  }
  const processes = app.getAppMetrics().map(({ pid, creationTime, type, name, memory }) => ({
    pid, creationTime, type, name, workingSetKiB: memory.workingSetSize, privateKiB: memory.privateBytes ?? null,
  }))
  return { processes, playFrames, playPids, inspectPids, editorPid: contents.getOSProcessId(), mainHeapBytes: process.memoryUsage().heapUsed, editor }
}

let cpuRate = 1
const throttledSessions = new Set<string>()

/** DevTools CPU throttling for the window and every frame in its own process (game pages included, also ones that start later). */
async function throttleCpu(window: BrowserWindow, rate: number): Promise<number> {
  cpuRate = Math.max(1, Math.min(20, rate || 1))
  const dbg = window.webContents.debugger
  if (!dbg.isAttached()) {
    dbg.attach('1.3')
    dbg.on('message', (_event, method, params: { sessionId?: string; targetInfo?: { type?: string } }) => {
      if (method !== 'Target.attachedToTarget' || !params.sessionId) return
      const session = params.sessionId
      throttledSessions.add(session)
      void dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate: cpuRate }, session).catch(() => undefined)
      void dbg.sendCommand('Runtime.runIfWaitingForDebugger', {}, session).catch(() => undefined)
    })
    await dbg.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
  }
  await dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate: cpuRate })
  for (const session of throttledSessions) await dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate: cpuRate }, session).catch(() => throttledSessions.delete(session))
  return cpuRate
}

/** Session of the game page (an out-of-process frame), from auto-attach; undefined: the editor page. */
async function gameSession(window: BrowserWindow): Promise<string | undefined> {
  const dbg = window.webContents.debugger
  if (!dbg.isAttached()) await throttleCpu(window, cpuRate)
  const { targetInfos } = await dbg.sendCommand('Target.getTargets') as { targetInfos: { targetId: string; url: string; type: string }[] }
  const game = targetInfos.find((t) => t.url.startsWith('age-game:') && !t.url.includes('mode=inspect'))
  if (!game) return undefined
  const { sessionId } = await dbg.sendCommand('Target.attachToTarget', { targetId: game.targetId, flatten: true }) as { sessionId: string }
  return sessionId
}

const profiling = new Map<string, string | undefined>()

async function cpuProfile(window: BrowserWindow, p: { on?: boolean; file?: string; game?: boolean; heap?: boolean } = {}): Promise<unknown> {
  const dbg = window.webContents.debugger
  if (!dbg.isAttached()) await throttleCpu(window, cpuRate)
  const key = `${p.game ? 'game' : 'editor'}${p.heap ? '-heap' : ''}`
  if (p.heap) {
    // Allocations by function, collected garbage included (.heapprofile).
    if (p.on !== false) {
      const session = p.game ? await gameSession(window) : undefined
      await dbg.sendCommand('HeapProfiler.enable', {}, session)
      await dbg.sendCommand('HeapProfiler.startSampling', { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }, session)
      profiling.set(key, session)
      return { started: key }
    }
    const session = profiling.get(key)
    profiling.delete(key)
    const { profile } = await dbg.sendCommand('HeapProfiler.stopSampling', {}, session) as { profile: unknown }
    if (p.file) await writeFile(p.file, JSON.stringify(profile))
    return { saved: p.file ?? null }
  }
  if (p.on !== false) {
    const session = p.game ? await gameSession(window) : undefined
    // No separate target: the game page runs in the editor's process, profiled with it.
    await dbg.sendCommand('Profiler.enable', {}, session)
    await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 200 }, session).catch(() => undefined)
    await dbg.sendCommand('Profiler.start', {}, session)
    profiling.set(key, session)
    return { started: key }
  }
  const session = profiling.get(key)
  profiling.delete(key)
  const { profile } = await dbg.sendCommand('Profiler.stop', {}, session) as { profile: unknown }
  if (p.file) await writeFile(p.file, JSON.stringify(profile))
  return { saved: p.file ?? null }
}

/** Calls engine tools through the MCP server's own tools/call handler (SDK input validation included). */
async function toolCaller(): Promise<ToolCaller> {
  const { createEngineServer } = await import('./agent/engine-tools')
  const { packageTool } = await import('./agent/package-tool')
  const { paintTool } = await import('./pictures/tool')
  const { getCurrentProject } = await import('./project/state')
  type Call = (request: unknown, extra: unknown) => Promise<{ content: ToolContent[]; isError?: boolean }>
  let made: { root: string; call: Call } | null = null
  // The tools work in one project's folder, as a conversation's do: another project gets its own.
  const callFor = (root: string): Call => {
    if (made?.root === root) return made.call
    const server = createEngineServer((method, params) => invokeEngine(method, params), [packageTool(root, new AbortController().signal), paintTool(root)]) as unknown as { instance: { server: { _requestHandlers: Map<string, Call> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')
    if (!call) throw new Error('The engine MCP server has no tools/call handler.')
    made = { root, call }
    return call
  }
  let id = 0
  return (name, args) => callFor(getCurrentProject()?.path ?? '.')({ method: 'tools/call', params: { name, arguments: args } }, {
    signal: new AbortController().signal, requestId: ++id, sendNotification: async () => {}, sendRequest: async () => { throw new Error('not supported') },
  })
}

interface CallContext { window: BrowserWindow; shotPath: string | undefined; tools: ToolCaller | null }

/** One automation step (FOLIAGE_ENGINE_CALLS entry, or one line of the stdio channel): what it returned, or its error. */
async function runCall(ctx: CallContext, index: number, method: EngineRpcMethod, params: unknown): Promise<unknown> {
  const { window, shotPath } = ctx
  const started = Date.now()
  try {
    // "tool:<name>": through the agent's MCP server exactly as Claude Code calls it.
    // "dev:<step>": do to the window what a user might (minimize, cover it with another window...).
    // "dev:agent" {text, timeoutMs?, model?}: ONE real turn of the user's Claude Code through the
    // chat panel's provider. Spends their subscription, so it needs FOLIAGE_LIVE_AGENT=1.
    if ((method as string) === 'dev:agent') {
      if (process.env.FOLIAGE_LIVE_AGENT !== '1') throw new Error('dev:agent runs a real (paid) turn: set FOLIAGE_LIVE_AGENT=1 to allow it.')
      const { devAgentTurn } = await import('./agent')
      const p = (params ?? {}) as { text?: string; timeoutMs?: number; model?: string | null }
      const result = await devAgentTurn(String(p.text ?? ''), { timeoutMs: p.timeoutMs, model: p.model ?? null })
      return { method, ms: Date.now() - started, result }
    }
    // "dev:chat" {text, timeoutMs?, model?, effort?}: the same, sent from the chat panel as the user does
    // (its editor context, in its conversation: a second dev:chat is a follow-up).
    if ((method as string) === 'dev:chat') {
      if (process.env.FOLIAGE_LIVE_AGENT !== '1') throw new Error('dev:chat runs a real (paid) turn: set FOLIAGE_LIVE_AGENT=1 to allow it.')
      const { devChatTurn } = await import('./agent')
      const p = (params ?? {}) as { text?: string; timeoutMs?: number; model?: string | null; effort?: string | null }
      const result = await devChatTurn(window.webContents, String(p.text ?? ''), { timeoutMs: p.timeoutMs, model: p.model ?? null, effort: p.effort ?? null })
      return { method, ms: Date.now() - started, result }
    }
    // "dev:scriptedChat" {text, calls: [[method, params]...]}: a reply sent from the chat panel whose
    // engine calls are these instead of Claude's (no Claude Code, nothing spent): restore points,
    // stamps and "Undo Claude's changes" work as for a real reply.
    if ((method as string) === 'dev:scriptedChat') {
      const { devScriptedChatTurn } = await import('./agent')
      const p = (params ?? {}) as { text?: string; calls?: [string, unknown][] }
      const result = await devScriptedChatTurn(window.webContents, String(p.text ?? 'Scripted reply'), Array.isArray(p.calls) ? p.calls : [])
      return { method, ms: Date.now() - started, result }
    }
    // "dev:scriptNext" {calls: [[method, params]...]}: the next reply sent from the panel (by a real click) runs these
    // engine calls instead of Claude's; repeated, the replies after it too.
    if ((method as string) === 'dev:scriptNext') {
      const { devScriptNextTurn, devScriptCodexTurn } = await import('./agent')
      const p = (params ?? {}) as { provider?: string; calls?: [string, unknown][]; helper?: Parameters<typeof devScriptCodexTurn>[1] }
      const calls = Array.isArray(p.calls) ? p.calls : []
      if (p.provider === 'codex') await devScriptCodexTurn(calls, p.helper)
      else devScriptNextTurn(calls)
      return { method, ms: 0, result: true }
    }
    // "dev:scriptResults": what the calls of the last scripted reply returned (one sent with dev:scriptNext and a real click).
    if ((method as string) === 'dev:scriptResults') {
      const { devScriptResults } = await import('./agent')
      return { method, ms: 0, result: devScriptResults() }
    }
    // "dev:received": the messages scripted replies got, exactly as Claude and Codex would (text and pictures).
    if ((method as string) === 'dev:received') {
      const { devReceived } = await import('./agent')
      return { method, ms: 0, result: devReceived() }
    }
    if (method.startsWith('dev:')) {
      return { method, ms: 0, result: await windowStep(window, method.slice(4), params as never) }
    }
    if (method.startsWith('tool:')) {
      ctx.tools ??= await toolCaller()
      const value = await ctx.tools(method.slice(5), params)
      const images = value.content.filter((c) => c.type === 'image')
      const files: string[] = []
      for (const [n, image] of images.entries()) {
        if (!shotPath || typeof image.data !== 'string') continue
        const file = `${shotPath.replace(/.png$/i, '')}-${index}${images.length > 1 ? `-${n}` : ''}.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`
        await writeFile(file, Buffer.from(image.data, 'base64'))
        files.push(file)
      }
      return { method, ms: Date.now() - started, ...(value.isError ? { isError: true } : {}), text: value.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), images: files }
    }
    const value = await invokeEngine(method, params as never) as unknown
    // Pixel tools return { text, image }; other tools return the capture itself.
    const image = ((value as { image?: { base64?: unknown } })?.image ?? value) as { base64?: unknown; mimeType?: string }
    if (shotPath && image && typeof image.base64 === 'string') {
      const file = `${shotPath.replace(/.png$/i, '')}-${index}.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`
      await writeFile(file, Buffer.from(image.base64, 'base64'))
      return { method, ms: Date.now() - started, result: image === value ? { ...image, base64: undefined, file } : { ...(value as object), image: { ...image, base64: undefined, file } } }
    }
    return { method, ms: Date.now() - started, result: value }
  } catch (err) {
    return { method, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) }
  }
}

/** FOLIAGE_AUTOMATION=<socket>: a test runner sends steps one at a time and waits on their answers (see the header). */
function runRunnerChannel(window: BrowserWindow, address: string): void {
  const ctx: CallContext = { window, shotPath: process.env.FOLIAGE_SHOT, tools: null }
  const socket = connect(address)
  socket.setEncoding('utf8')
  const say = (message: object) => {
    if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
  }
  let index = 0
  let queue = Promise.resolve()
  let buffer = ''
  const handle = async (line: string) => {
    let request: { id?: unknown; method?: unknown; params?: unknown }
    try {
      request = JSON.parse(line) as typeof request
    } catch {
      say({ id: null, error: `Not JSON: ${line.slice(0, 200)}` })
      return
    }
    const id = request.id ?? null
    if (request.method === 'dev:quit') {
      say({ id, result: 'bye' })
      app.exit(0)
      return
    }
    if (typeof request.method !== 'string') {
      say({ id, error: 'A step needs a "method".' })
      return
    }
    const answer = await runCall(ctx, index++, request.method as EngineRpcMethod, request.params)
    say({ id, ...(answer as object) })
  }
  socket.on('data', (chunk: string) => {
    buffer += chunk
    for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (line) queue = queue.then(() => handle(line))
    }
  })
  // The runner is gone (finished or crashed): never leave the app running.
  socket.on('close', () => app.exit(0))
  socket.on('error', (error) => console.error('[dev-automation] runner channel:', error.message))
  socket.on('connect', () => {
    if (window.webContents.isLoading() || !window.webContents.getURL()) window.webContents.once('did-finish-load', () => say({ ready: true }))
    else say({ ready: true })
  })
}

export function runDevAutomation(window: BrowserWindow): void {
  if (app.isPackaged) return
  if (process.env.FOLIAGE_AUTOMATION) {
    const size = /^(\d+)x(\d+)$/.exec(process.env.FOLIAGE_SHOT_SIZE ?? '')
    if (size) window.setContentSize(Number(size[1]), Number(size[2]))
    runRunnerChannel(window, process.env.FOLIAGE_AUTOMATION)
    return
  }
  const shotPath = process.env.FOLIAGE_SHOT
  const projectPath = process.env.FOLIAGE_OPEN_PROJECT
  const evalCode = process.env.FOLIAGE_EVAL
  if (!shotPath && !projectPath && !evalCode) return

  const size = /^(\d+)x(\d+)$/.exec(process.env.FOLIAGE_SHOT_SIZE ?? '')
  if (size) window.setContentSize(Number(size[1]), Number(size[2]))

  window.webContents.once('did-finish-load', async () => {
    try {
      if (projectPath) {
        if (process.env.FOLIAGE_CREATE_SAMPLE) {
          await mkdir(dirname(projectPath), { recursive: true })
          const target = { name: basename(projectPath), parentDir: dirname(projectPath) }
          const template = process.env.FOLIAGE_TEMPLATE as ProjectTemplate | undefined
          const demo = (process.env.FOLIAGE_DEMO as DemoId | undefined) || (template ? null : 'ring-runner')
          const created = demo ? await copyDemo(demo, target) : await createProject({ ...target, template: template! })
          if (!created.ok) throw new Error(created.error)
          await closeProject()
        }
        await sleep(300)
        await window.webContents.executeJavaScript(
          `window.__foliageOpenProject?.(${JSON.stringify(projectPath)})`,
          true,
        )
      }
      if (evalCode) {
        await sleep(800)
        let result: unknown = await window.webContents.executeJavaScript(evalCode, true)
        if (process.env.FOLIAGE_ENGINE_CALLS) {
          const calls = JSON.parse(process.env.FOLIAGE_ENGINE_CALLS) as Array<[EngineRpcMethod, unknown]>
          const engine: unknown[] = []
          const ctx: CallContext = { window, shotPath, tools: null }
          for (const [index, [method, params]] of calls.entries()) {
            const step = await runCall(ctx, index, method, params)
            engine.push(step)
            // A failed live build must not spend a second turn on the empty template.
            if (process.env.FOLIAGE_BENCH_STOP_ON_CHAT_ERROR === '1' && String(method) === 'dev:chat' &&
              (step as { result?: { outcome?: string } }).result?.outcome !== 'completed') break
          }
          result = { ...(result && typeof result === 'object' ? result : { value: result }), __engine: engine }
        }
        if (process.env.FOLIAGE_METRICS && result && typeof result === 'object') {
          app.getAppMetrics()
          await sleep(1000)
          const processes = app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name, cpu: Math.round(m.cpu.percentCPUUsage) }))
          result = { ...result, __processes: processes }
        }
        if (process.env.FOLIAGE_CLOSE_EVAL) {
          window.close()
          await sleep(Number(process.env.FOLIAGE_SHOT_DELAY ?? 2500))
          const after: unknown = window.isDestroyed() ? 'window closed' : await window.webContents.executeJavaScript(process.env.FOLIAGE_CLOSE_EVAL, true)
          result = { ...(result && typeof result === 'object' ? result : { value: result }), __afterClose: after }
        }
        if (result !== undefined) {
          const json = JSON.stringify(result, null, 2)
          if (shotPath) {
            await mkdir(dirname(shotPath), { recursive: true })
            await writeFile(shotPath.replace(/.png$/i, '') + '.json', json)
          } else console.log(`[eval] ${json}`)
        }
      }
      if (!shotPath || window.isDestroyed()) return
      await sleep(Number(process.env.FOLIAGE_SHOT_DELAY ?? 2500))
      const image = await window.webContents.capturePage()
      await mkdir(dirname(shotPath), { recursive: true })
      await writeFile(shotPath, image.toPNG())
    } catch (err) {
      console.error('[dev-automation]', err)
      if (shotPath) await writeFile(shotPath.replace(/.png$/i, '') + '.json', JSON.stringify({ automationError: String(err) })).catch(() => undefined)
      process.exitCode = 1
    } finally {
      if (shotPath) app.exit(process.exitCode ? 1 : 0)
    }
  })
}

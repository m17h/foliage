/**
 * Entry point of the game page. The generated bundle entry imports the
 * project's modules and calls `boot()` with them.
 *
 *   inspect mode: collect and report the behaviors, then stop (no WebGL, no physics)
 *   play mode:    also run game.ts, load the scene and start the game loop
 *
 * The mode and start scene come from the page URL (`?mode=play|inspect&scene=<path>`).
 */
import { CONTROLS_FILE, DEFAULT_CONTROLS } from '@shared/controls'
import { SLIDERS_FILE } from '@shared/sliders/format'
import { useKitPreview, type KitPreview } from '@shared/kit2d/catalog'
import { applyPaletteFile } from '@shared/kit2d/palette'
import type { GameBootOptions, GameMode } from '@shared/play'
import { replayRandom, replaySeedFrom } from './replay-seed'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'
import { loadControls } from './controls'
import { GameRuntime, projectUrl } from './game'
import { errorParts, forwardConsole, Host } from './host'
import { initPhysics } from './physics/world'
import { loadSliders } from './sliders'
import { hostBackend } from './save'
import { forgetPlayAtlasHint, hintPlayAtlas, playAtlasPreview } from './tilemap/atlas-cache'

declare global {
  interface Window {
    /** The running game, for debugging from the devtools console. */
    __game?: GameRuntime
  }
}

export async function boot(options: GameBootOptions): Promise<void> {
  // Only the editor's generated entry has loadEditHost. An embedded export
  // must never treat the surrounding site as the editor, even with ?editor=1.
  const host = new Host(options.loadEditHost ? window : null)
  const printError = console.error.bind(console)
  const query = new URLSearchParams(location.search)
  const mode: GameMode = options.loadEditHost && query.get('mode') === 'inspect' ? 'inspect' : 'play'
  // Play in the editor (the editor sets it on the page URL; a web export inside an itch.io frame has none).
  const editor = query.get('editor') === '1' && host.connected
  // The editor benchmark reads these from the new game frame's own timeline.
  const mark = (phase: string) => {
    if (editor && mode === 'play') performance.mark(`foliage:${phase}`)
  }
  mark('boot')

  const seed = replaySeedFrom(query, editor)
  if (seed !== undefined) Math.random = replayRandom(seed)
  const registry = buildRegistry([...(options.modules ?? []), ...BUILTIN_MODULES])
  for (const problem of registry.problems) {
    printError(`[game] ${problem.message}`)
    host.error(problem.message, undefined, problem.behavior ? { behavior: problem.behavior } : undefined)
  }
  for (const note of registry.notes) console.warn(`[game] ${note.message}`)
  const ready = () => host.post({ type: 'ready', mode, behaviors: registry.infos })
  if (mode === 'inspect') return ready()
  // The editor answers "ready" with the controls it has (they may be newer than the saved file);
  // keep them until the runtime exists.
  const early: { controls?: unknown; sliders?: unknown; filters?: unknown; settings?: string | null; data: { path: string; doc: unknown }[] } = { data: [] }
  // In the editor the project's saved progress comes from the editor, right after "ready".
  let gotSave: (text: string | null) => void = () => {}
  const savedText = new Promise<string | null>((resolve) => {
    gotSave = resolve
    if (!editor) resolve(null)
    else setTimeout(() => resolve(null), 3000)
  })
  let preview: KitPreview | undefined
  const openingAtlas = editor ? playAtlasPreview(host, mark) : undefined
  const stopEarlyListener = host.listen((message) => {
    if (editor && message.type === 'kit-preview') preview = message.preview
    if (openingAtlas && message.type === 'atlas-hint') void palette.then(() => hintPlayAtlas(openingAtlas, message, mark))
    if (message.type === 'set-controls') early.controls = message.controls
    if (message.type === 'set-sliders') early.sliders = message.sliders
    if (message.type === 'set-filters') early.filters = message.filters
    // Game data changed in the editor while the game was starting: applied over the files once they are read.
    if (message.type === 'set-data' && typeof message.path === 'string') early.data.push({ path: message.path, doc: message.doc ?? null })
    // The player's settings come just before the save (runtime/settings.ts), so they are here when it is.
    if (message.type === 'set-settings') early.settings = typeof message.data === 'string' ? message.data : null
    if (message.type === 'set-save') gotSave(typeof message.data === 'string' ? message.data : null)
  })
  // A static host may return a branded error page (even HTTP 200) for
  // missing files. Only fetch optional settings the exported project has.
  const optional = options.optionalFiles && new Set(options.optionalFiles)
  const included = (path: string) => optional?.has(path) ?? true
  const controls = included(CONTROLS_FILE) ? loadControls(projectUrl(CONTROLS_FILE)) : { doc: DEFAULT_CONTROLS }
  const sliders = included(SLIDERS_FILE) ? loadSliders(projectUrl(SLIDERS_FILE)) : { doc: null, error: undefined }
  // The game palette (built-in tiles and 2D kit art in the game's colors) before anything draws.
  const palette = applyPaletteFile(async (path) => {
    if (!included(path)) return null
    const response = await fetch(projectUrl(path), { cache: 'no-store' })
    if (response.ok) return response.text()
    await response.body?.cancel()
    return null
  })
  ready()

  if (host.connected) forwardConsole(host)
  const loading = document.getElementById('foliage-loading')
  const onProgress = loading ? loadingProgress(loading) : undefined
  // Until the game's first picture is there; keys pressed at the loading screen were not meant for the title behind it.
  const onShown = loading ? () => { loading.remove(); runtime.input.endFrame() } : undefined
  let fatalReported = false
  const fatal = (error: unknown) => {
    if (fatalReported) return
    fatalReported = true
    if (loading) loading.textContent = 'This game could not start. Reload the page or contact the creator.'
    const { message, stack } = errorParts(error)
    printError(`[game] ${message}`)
    host.error(message, stack, undefined, true)
  }

  let runtime: GameRuntime
  try {
    const container = document.body
    container.style.position = 'relative'
    // Rapier's WebAssembly must be ready before the physics world exists.
    mark('physics')
    await initPhysics()
    mark('physicsReady')
    const saves = editor ? hostBackend(await savedText, (data) => host.post({ type: 'save', data })) : undefined
    const settings = editor ? hostBackend(early.settings ?? null, (data) => host.post({ type: 'settings', data })) : undefined
    mark('construct')
    // Play in the editor: the paused game can be changed by hand (runtime/edit, loaded when the editor first asks).
    const loadEditHost = editor && typeof options.loadEditHost === 'function' ? options.loadEditHost : undefined
    runtime = new GameRuntime({ projectName: options.projectName, registry, host, container, printError, markStartup: mark, mainScene: options.mainScene, editor, openingAtlas, hasOptionalFile: included, replay: seed !== undefined, fixedReplay: seed !== undefined && query.get('clock') === 'fixed', saves, settings, gameId: typeof options.gameId === 'string' && options.gameId ? options.gameId : undefined, loadEditHost, onProgress, onShown })
    window.__game = runtime
    mark('constructed')
    stopEarlyListener()
    if (early.controls !== undefined) runtime.applyHostControls(early.controls)
    window.addEventListener('error', (event) => {
      runtime.report(event.error ?? event.message, { hook: 'uncaught' })
    })
    window.addEventListener('unhandledrejection', (event) => {
      runtime.report(event.reason, { hook: 'unhandled promise' })
    })
    window.addEventListener('pagehide', () => runtime.dispose(), { once: true })
  } catch (error) {
    stopEarlyListener()
    if (openingAtlas) forgetPlayAtlasHint(openingAtlas)
    fatal(new Error(`The game engine could not start: ${errorParts(error).message}`))
    return
  }

  runtime.useControlsFile(await controls)
  const paletteProblem = await palette
  if (paletteProblem) runtime.warn(paletteProblem)
  if (preview) useKitPreview(preview)
  preview = undefined
  const savedSliders = await sliders
  if (savedSliders.error) runtime.warn(savedSliders.error)
  runtime.sliders.useFile(savedSliders.doc)
  if (early.sliders !== undefined) runtime.sliders.fromHost(early.sliders)
  // Screen filters: the editor's (newer than the files) or the project's files.
  if (early.filters !== undefined) runtime.look.fromHost(early.filters)
  else await runtime.look.loadFiles(options.filterFiles ?? [])
  // Game data (tables, inventories) before any game code: its reads are immediate (runtime/data).
  await runtime.data.load(options.dataFiles ?? [], async (path) => {
    const response = await fetch(projectUrl(path), { cache: 'no-store' })
    if (response.ok) return response.text()
    await response.body?.cancel()
    return null
  })
  for (const change of early.data) runtime.data.fromHost(change.path, change.doc)
  // Reusable objects first: game.ts and behaviors may spawn them right away.
  await runtime.objects.load(options.objectFiles ?? [])
  mark('projectReady')
  await runtime.runEntry(options.entry)
  const scene = query.get('scene') || options.mainScene
  try {
    mark('scene')
    await runtime.loadScene(scene)
  } catch {
    if (loading) loading.textContent = 'The first scene could not load. Check that all game files were uploaded together.'
    // Already reported as fatal by loadScene.
    return
  } finally {
    if (openingAtlas) forgetPlayAtlasHint(openingAtlas)
  }
  mark('start')
  runtime.start()
}

/**
 * The loading screen of an exported game while its shaders are made: how far it is, and why a first start can
 * take longer (the graphics driver keeps finished shaders for the next time).
 */
function loadingProgress(loading: HTMLElement): (ready: number, asked: number) => void {
  const bar = loading.querySelector('progress')
  const words = loading.querySelector('span')
  const help = loading.querySelector('small')
  let shown = 0
  return (ready, asked) => {
    if (asked <= 0) return
    // More may be asked for on the way: the bar never goes back.
    shown = Math.max(shown, Math.min(1, ready / asked))
    if (bar) bar.value = shown
    if (words) words.textContent = 'Getting the graphics ready…'
    if (help) {
      help.textContent = 'The first start on a device takes longer: it is preparing this game’s graphics. Next time is quicker.'
      help.style.animationDelay = '5s'
    }
  }
}

/**
 * Entry point of the game page. The generated bundle entry imports the
 * project's modules and calls `boot()` with them.
 *
 *   inspect mode: collect and report the behaviors, then stop (no WebGL, no physics)
 *   play mode:    also run game.ts, load the scene and start the game loop
 *
 * The mode and start scene come from the page URL (`?mode=play|inspect&scene=<path>`).
 */
import { CONTROLS_FILE } from '@shared/controls'
import { SLIDERS_FILE } from '@shared/sliders/format'
import type { GameBootOptions, GameMode } from '@shared/play'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'
import { loadControls } from './controls'
import { GameRuntime, projectUrl } from './game'
import { errorParts, forwardConsole, Host } from './host'
import { initPhysics } from './physics/world'
import { loadSliders } from './sliders'
import { provideSplatData, setSplatsHosted } from './render/splats/provided'
import { hostBackend } from './save'
import type { DecodedSplat } from './render/splats/decode'

declare global {
  interface Window {
    /** The running game, for debugging from the devtools console. */
    __game?: GameRuntime
  }
}

export async function boot(options: GameBootOptions): Promise<void> {
  const host = new Host(window)
  const printError = console.error.bind(console)
  const query = new URLSearchParams(location.search)
  const mode: GameMode = query.get('mode') === 'inspect' ? 'inspect' : 'play'
  // Play in the editor (the editor sets it on the page URL; a web export inside an itch.io frame has none).
  const editor = query.get('editor') === '1' && host.connected

  const registry = buildRegistry([...(options.modules ?? []), ...BUILTIN_MODULES])
  for (const problem of registry.problems) {
    printError(`[game] ${problem.message}`)
    host.error(problem.message, undefined, problem.behavior ? { behavior: problem.behavior } : undefined)
  }
  for (const note of registry.notes) console.warn(`[game] ${note.message}`)
  // The editor answers "ready" with the controls it has (they may be newer than the saved file);
  // keep them until the runtime exists.
  const early: { controls?: unknown; sliders?: unknown; settings?: string | null } = {}
  // In the editor the project's saved progress comes from the editor, right after "ready".
  let gotSave: (text: string | null) => void = () => {}
  const savedText = new Promise<string | null>((resolve) => {
    gotSave = resolve
    if (!editor || mode !== 'play') resolve(null)
    else setTimeout(() => resolve(null), 3000)
  })
  // Splats the editor already decoded arrive right after "ready" (runtime/render/splats/provided.ts).
  // Only inside the editor: an exported game has no host and decodes its splats itself without waiting.
  if (mode === 'play' && host.connected) setSplatsHosted(true)
  const stopSplatListener = mode === 'play' ? host.listen((message) => {
    if (message.type === 'splat-data') provideSplatData(message.key, message.data as DecodedSplat)
  }) : () => {}
  void stopSplatListener
  const stopEarlyListener = mode === 'play' ? host.listen((message) => {
    if (message.type === 'set-controls') early.controls = message.controls
    if (message.type === 'set-sliders') early.sliders = message.sliders
    // The player's settings come just before the save (runtime/settings.ts), so they are here when it is.
    if (message.type === 'set-settings') early.settings = typeof message.data === 'string' ? message.data : null
    if (message.type === 'set-save') gotSave(typeof message.data === 'string' ? message.data : null)
  }) : () => {}
  host.post({ type: 'ready', mode, behaviors: registry.infos })
  if (mode === 'inspect') return
  const controls = loadControls(projectUrl(CONTROLS_FILE))
  const sliders = loadSliders(projectUrl(SLIDERS_FILE))

  forwardConsole(host)
  let fatalReported = false
  const fatal = (error: unknown) => {
    if (fatalReported) return
    fatalReported = true
    const { message, stack } = errorParts(error)
    printError(`[game] ${message}`)
    host.error(message, stack, undefined, true)
  }

  let runtime: GameRuntime
  try {
    const container = document.body
    container.style.position = 'relative'
    // Rapier's WebAssembly must be ready before the physics world exists.
    await initPhysics()
    const saves = editor ? hostBackend(await savedText, (data) => host.post({ type: 'save', data })) : undefined
    const settings = editor ? hostBackend(early.settings ?? null, (data) => host.post({ type: 'settings', data })) : undefined
    runtime = new GameRuntime({ projectName: options.projectName, registry, host, container, printError, mainScene: options.mainScene, editor, saves, settings, gameId: typeof options.gameId === 'string' && options.gameId ? options.gameId : undefined })
    window.__game = runtime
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
    fatal(new Error(`The game engine could not start: ${errorParts(error).message}`))
    return
  }

  runtime.useControlsFile(await controls)
  const savedSliders = await sliders
  if (savedSliders.error) runtime.warn(savedSliders.error)
  runtime.sliders.useFile(savedSliders.doc)
  if (early.sliders !== undefined) runtime.sliders.fromHost(early.sliders)
  // Reusable objects first: game.ts and behaviors may spawn them right away.
  await runtime.objects.load(options.objectFiles ?? [])
  await runtime.runEntry(options.entry)
  const scene = query.get('scene') || options.mainScene
  try {
    await runtime.loadScene(scene)
  } catch {
    // Already reported as fatal by loadScene.
    return
  }
  runtime.start()
}

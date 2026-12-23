/**
 * Play mode for agents: the renderer side of the `game.*` Engine RPC methods.
 * Results are compact and bounded so they fit in a tool result.
 */
import type {
  EngineRpcParams,
  GameBuildSummary,
  GameConsoleLine,
  GamePickMaker,
  GamePickReport,
  GamePlayReport,
  GameStateReport,
  ViewPoint,
} from '@shared/engine-rpc'
import { bridge } from '@/lib/bridge'
import { sharedMoment } from './replay/share'
import { waitForPlayState as until } from './wait-for-state'
import { frameAdvice } from '@shared/performance-help'
import { PICK_MAX, type ConsoleEntry, type HandsAsk, type PlayStatus, type SpawnOrigin, type SyntheticInput } from '@shared/play'
import type { Transform, Vec3 } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { playStore } from '@/store/play'
import { projectStore, whySceneDidNotOpen } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { formatLocation, isTypeEntry } from './console'
import { askHands, behaviorsSettled, captureGameCanvas, captureSubjects, compareGameQuality, currentSession, flushConsole, nextConsoleId, playRunToken, placementLines, startReplay, tryGameTransition } from './controller'
import { useHudStore } from '@/sliders/hud'
import { DEFAULT_TRANSITION, transitionLook } from '@shared/transition/format'
import { cardTransition } from '@/transitions/preview'
import { playFrameRect } from './frames'
import { pictureSizeNow, withUi } from './picture'
import type { ViewSize } from '@shared/player-view'
import { checkSceneLinks, linkProblemLines, traceSummary } from '@shared/event-trace'
import { useTraceStore } from './trace-store'
import { liveStart, madeAt } from './edit/actions'
import { getPauseEditHandle } from './edit/handle'
import { pick, poses, sceneIsLive } from './edit/session'
import { pauseEditStore } from './edit/store'

const MAX_TEXT = 1000
const STACK_LINES = 6
const MAX_BUILD_MESSAGES = 20
const LOOK_INTERVAL_MS = 50
/** Shortest time a key or action is held, so a game that polls once per frame always sees it. */
const MIN_KEY_MS = 50

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function toConsoleLine(entry: ConsoleEntry): GameConsoleLine {
  const line: GameConsoleLine = {
    id: entry.id,
    level: entry.level,
    source: entry.source,
    text: entry.text.length > MAX_TEXT ? `${entry.text.slice(0, MAX_TEXT)}…` : entry.text,
    count: entry.count,
  }
  const at = formatLocation(entry.location)
  if (at) line.at = at
  if (entry.origin && Object.keys(entry.origin).length) line.origin = entry.origin
  if (entry.stack && entry.level === 'error') {
    line.stack = entry.stack.split('\n').filter((l) => l.trim()).slice(0, STACK_LINES).join('\n')
  }
  return line
}

const withEvents = (events: string[] | undefined) => (events ? { events } : {})

export function buildSummary(): GameBuildSummary {
  const { build, buildStatus } = playStore.getState()
  return {
    status: buildStatus,
    buildId: build?.id ?? null,
    errors: (build?.errors ?? []).slice(0, MAX_BUILD_MESSAGES),
    warnings: (build?.warnings ?? []).slice(0, MAX_BUILD_MESSAGES),
  }
}

/**
 * Console lines newer than `sinceId` (exclusive); the newest `limit` of them, oldest first.
 * The type check's entries are left out: Claude gets them from its own type check (play_game's note, check_game_code).
 */
export function selectConsole(entries: readonly ConsoleEntry[], options: { sinceId?: number; limit: number; fromStart?: boolean }) {
  const matching = entries.filter((e) => !isTypeEntry(e) && (options.sinceId === undefined || e.id > options.sinceId))
  const limit = Math.max(0, options.limit)
  const chosen = options.fromStart ? matching.slice(0, limit) : matching.slice(Math.max(0, matching.length - limit))
  return { lines: chosen.map(toConsoleLine), omitted: matching.length - chosen.length }
}

/** Lines of the run's event trace (failures first, capped) after entry `sinceSeq`; undefined when nothing happened. */
export function eventLines(sinceSeq?: number, limit = 14): string[] | undefined {
  const { entries } = useTraceStore.getState()
  const chosen = sinceSeq === undefined ? entries : entries.filter((e) => e.seq > sinceSeq)
  const lines = traceSummary(chosen, { limit })
  return lines.length ? lines : undefined
}

/** The newest entry number of the event trace (0: none yet). */
const lastEventSeq = () => useTraceStore.getState().entries.at(-1)?.seq ?? 0

/** The static link check on the open scene (links whose target, event or action is missing). */
export function sceneLinkLines(): string[] {
  const doc = sceneStore.getState().doc
  if (!doc) return []
  return linkProblemLines(checkSceneLinks(doc.entities as never, playStore.getState().behaviors))
}

async function stateReport(options: { consoleLimit?: number; sinceConsoleId?: number; entities?: boolean; fromStart?: boolean; eventsSince?: number; watch?: string[] } = {}): Promise<GameStateReport> {
  await flushConsole()
  const wantSnapshot = options.entities !== false
  const snapshot = wantSnapshot && currentSession()?.started ? await playStore.getState().snapshot(options.watch) : null
  await flushConsole()
  const state = playStore.getState()
  const { lines, omitted } = selectConsole(state.console, {
    sinceId: options.sinceConsoleId,
    limit: options.consoleLimit ?? 30,
    fromStart: options.fromStart,
  })
  return {
    status: state.status,
    ...(pausedByAgent && state.status === 'paused' ? { pausedByAgent: true as const } : {}),
    scene: state.scene,
    build: buildSummary(),
    errorCount: state.errorCount,
    warningCount: state.warningCount,
    stats: state.stats,
    pointerLocked: state.pointerLocked,
    console: lines,
    consoleOmitted: omitted,
    snapshot,
    ...withEvents(eventLines(options.eventsSince)),
  }
}

export async function listBehaviors() {
  await behaviorsSettled(20_000)
  const state = playStore.getState()
  return { build: buildSummary(), behaviorsLoaded: state.behaviorsLoaded, behaviors: state.behaviors }
}

export async function playGame(params: EngineRpcParams<'game.play'>, by: 'claude' | 'check' = 'claude', replaySeed?: number): Promise<GamePlayReport> {
  if (!projectStore.getState().project) throw new Error('No project is open.')
  if (params.scene && params.scene !== sceneStore.getState().path) {
    const opened = await projectStore.getState().openScene(params.scene)
    if (!opened) throw new Error(whySceneDidNotOpen())
  }
  const firstEntry = nextConsoleId()
  const store = playStore.getState()
  // Agent tests keep a separate save. Reusable checks always start fresh.
  if (by === 'check' && store.status !== 'stopped') throw new Error('Stop Play before running a check.')
  // Files written a moment ago count, also when the file watcher has not told yet.
  if (by === 'claude' && params.restart !== false) await bridge.invoke('game:build', { force: true }).catch(() => undefined)
  const result = by === 'check' && replaySeed !== undefined ? await startReplay(replaySeed)
    : store.status !== 'stopped' && params.restart === false ? { ok: true } : store.status !== 'stopped' ? await store.restart(by) : await store.start(by)
  if (result.ok) await sleep(Math.max(0, Math.min(params.waitMs ?? 1500, 60_000)))
  const report = await stateReport({ sinceConsoleId: firstEntry - 1, consoleLimit: 40, fromStart: true, watch: params.watch })
  // The placement lint (things floating, stuck in walls, off the map), measured on the scene as its file has it.
  const placement = result.ok && by !== 'check' ? await placementLines() : null
  const links = by === 'check' ? [] : sceneLinkLines()
  return { ...report, ok: result.ok, ...(result.error ? { error: result.error } : {}), ...(placement?.length ? { placement } : {}), ...(links.length ? { links } : {}) }
}

export function stopGame() {
  const wasRunning = playStore.getState().status !== 'stopped'
  playStore.getState().stop()
  return { status: playStore.getState().status, wasRunning }
}

export async function gameState(params: EngineRpcParams<'game.state'>): Promise<GameStateReport> {
  const token = playRunToken()
  const report = await stateReport(params)
  if (params.replayFrame) report.sharedMoment = sharedMoment(params.replayFrame)
  if (report.stats?.breakdown && report.status === 'playing') report.performance = frameAdvice(report.stats)
  if (params.compareQuality) {
    if (token !== playRunToken()) throw new Error('Play restarted. Compare the new run instead.')
    report.qualityComparison = await compareGameQuality()
  }
  return report
}

/** Something is still held from a call that asked to (`hold`): the next one lets go first. */
let holding: number | null = null

/** A recorded chord can change while some keys remain down. Only check
 * playback supplies this callback. Ordinary input steps remain separate taps. */
export async function sendGameInput(params: EngineRpcParams<'game.input'>, joinedStep?: (offset: number) => void, speed = 1): Promise<GameStateReport & { inputMs: number; said?: string[] }> {
  // A game that is still starting (or loading its next scene) gets its input once it runs.
  if (currentSession() && playStore.getState().status === 'starting') await until(() => playStore.getState().status !== 'starting' || !currentSession(), 30_000)
  const session = currentSession()
  if (!session || !session.started) throw new Error(`The game is not running. ${playStore.getState().build?.errors.length ? 'Its code does not build: check_game_code. ' : ''}Start it with play_game mode "start".`)
  if (playStore.getState().status === 'paused') {
    // What the agent paused itself goes on by itself; what the user paused stays theirs.
    if (!pausedByAgent) throw new Error('The user paused the game. Continue it with play_game({pause: false}) first (it can go in the same call as input).')
    await pauseGame({ pause: false })
  }
  const firstEntry = nextConsoleId()
  const firstEvent = lastEventSeq()
  const started = performance.now()
  const send = (events: SyntheticInput[]) => playStore.getState().sendInput(events)
  const token = playRunToken()
  const alive = () => playRunToken() === token && playStore.getState().status === 'playing'
  const said: string[] = []
  const ask = async (step: number, what: HandsAsk, wait?: number): Promise<void> => {
    const answer = await askHands(what, wait)
    if (!answer.ok) throw new Error(`Step ${step + 1}: ${answer.said}`)
    if (answer.said) said.push(answer.said)
  }
  if (holding === token) send([{ kind: 'release-all' }])
  holding = null
  let done = false
  try {
    for (const [i, step] of params.steps.entries()) {
      if (!alive()) throw new Error('The game stopped while input was being sent.')
      if (i) joinedStep?.(i)
      if (step.run !== undefined) await ask(i, { do: 'run', code: step.run }, 30_000)
      const previous = joinedStep ? params.steps[i - 1]?.keys : undefined
      const next = joinedStep ? params.steps[i + 1]?.keys : undefined
      const keys = [...new Set(step.keys ?? [])]
      const actions = Object.entries(step.actions ?? {})
      const mouse = step.mouse && Object.keys(step.mouse).length ? step.mouse : null
      const held = keys.length > 0 || actions.length > 0 || !!mouse
      const ms = (held ? Math.max(MIN_KEY_MS, step.ms) : step.ms) / speed
      if (mouse) await ask(i, { do: 'mouse', ...mouse, ms, ...(params.aspect ? { aspect: params.aspect } : {}) })
      const target = step.look && 'at' in step.look ? step.look.at : null
      if (target !== null) await ask(i, { do: 'aim', at: target })
      const press: SyntheticInput[] = [
        ...actions.map(([id, value]): SyntheticInput => ({ kind: 'action', id, value })),
        ...keys.filter((code) => !previous?.includes(code)).map((code): SyntheticInput => ({ kind: 'key', code, down: true })),
      ]
      if (press.length) send(press)
      const look = step.look && 'dx' in step.look && (step.look.dx !== 0 || step.look.dy !== 0) ? step.look : null
      const turning = async () => {
        if (!look) return
        const parts = Math.max(1, Math.ceil(ms / LOOK_INTERVAL_MS))
        let sentX = 0
        let sentY = 0
        for (let i = 1; i <= parts; i++) {
          const x = Math.round((look.dx * i) / parts)
          const y = Math.round((look.dy * i) / parts)
          if (x !== sentX || y !== sentY) send([{ kind: 'look', dx: x - sentX, dy: y - sentY }])
          sentX = x
          sentY = y
          if (i < parts) await sleep(ms / parts)
        }
        if (parts === 1) await sleep(ms)
      }
      if (step.until !== undefined) await Promise.all([ask(i, { do: 'until', code: step.until, ms: Math.max(ms, 50) }, ms + 10_000), turning()])
      else if (look) await turning()
      // By the game's clock: a key held while the game stands still in one long frame would do nothing.
      else if (ms > 0 && !(await askHands({ do: 'pass', ms }, ms + 10_000)).ok) await sleep(0)
      if (params.hold && i === params.steps.length - 1) break
      if ((held || target !== null) && alive()) {
        send([
          ...actions.map(([id]): SyntheticInput => ({ kind: 'action', id, value: false })),
          ...keys.filter((code) => !next?.includes(code)).map((code): SyntheticInput => ({ kind: 'key', code, down: false })),
        ])
        if (mouse || target !== null) await ask(i, { do: 'let-go' })
      }
    }
    done = true
  } finally {
    if (done && params.hold && alive()) holding = token
    else if (playRunToken() === token && currentSession()) send([{ kind: 'release-all' }])
  }
  if (playRunToken() !== token) throw new Error('The game stopped while input was being sent.')
  const inputMs = Math.round(performance.now() - started)
  const report = await stateReport({ sinceConsoleId: firstEntry - 1, consoleLimit: params.consoleLimit ?? 30, eventsSince: firstEvent, watch: params.watch })
  return { ...report, inputMs, ...(said.length ? { said } : {}) }
}

export async function gameCanvasCapture(params: { maxSize?: number; size?: ViewSize }) {
  if (!currentSession()) throw new Error('The game is not running. Start it with play_game first.')
  return captureGameCanvas(params.maxSize ?? 1280, params.size)
}

export async function gameViewRect() {
  if (!currentSession()) throw new Error('The game is not running. Start it with play_game first.')
  const token = playRunToken()
  const points = await captureSubjects()
  if (!currentSession() || playRunToken() !== token) throw new Error('The game changed while capturing it. Try again.')
  const rect = playFrameRect()
  if (!rect) throw new Error('The game view is not visible in the editor right now.')
  if (rect.width < 2 || rect.height < 2) throw new Error('The game view is too small to capture.')
  const { boxes, size } = useHudStore.getState()
  const subjects = withUi(points, boxes, size)
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height, subjects }
}

// --- the paused game (BUILD-PLAN 4g; docs/design/2026-12-08-pause-edit.md §8) ---------------------------

export const NOT_PAUSED = 'The game is not paused. Pause it with play_game({pause: true}) first.'
const NOT_RUNNING = 'The game is not running. Start it with play_game first.'

/** The game is paused in the editor and answers edits (else throws, saying how to pause). */
function requirePausedEditing(): void {
  if (!currentSession()) throw new Error(NOT_RUNNING)
  if (playStore.getState().status !== 'paused' || !pauseEditStore.getState().editing) throw new Error(NOT_PAUSED)
}

/** The pause now is one an agent asked for (else the user's: it is not ended for them). */
let pausedByAgent = false
playStore.subscribe((state, before) => { if (state.status !== before.status && state.status !== 'paused') pausedByAgent = false })

/** play_game pause: true pauses (the user can click and change things), false continues. */
export async function pauseGame({ pause }: { pause: boolean }): Promise<{ status: PlayStatus; note?: string }> {
  const store = playStore.getState()
  if (!currentSession() || store.status === 'stopped') throw new Error(NOT_RUNNING)
  // Pausing waits for the game to have started (a play_game start just before).
  if (pause && store.status === 'starting') await until(() => playStore.getState().status !== 'starting', 10_000)
  if (pause && playStore.getState().status === 'playing') {
    playStore.getState().pause()
    pausedByAgent = true
  }
  if (!pause && playStore.getState().status === 'paused') playStore.getState().resume()
  if (!pause) pausedByAgent = false
  const status = playStore.getState().status
  if (pause && status !== 'paused') throw new Error(`The game could not be paused (it is ${status}).`)
  return pause
    ? { status, note: 'Paused. The user can click and change things in the game now; changes are kept. pick: what is at a point; update_entity fromGame: where it is in the game becomes its start.' }
    : { status }
}

/**
 * Plays a scene transition in the running game, on the scene as it is (play_game's `transition`): the scene's
 * own (`true`) or a kind over its color and times. Says when the view is covered and clear again, so pictures
 * (frames) can be timed.
 */
export async function playGameTransition({ transition }: { transition: boolean | string }): Promise<{ kind: string; out: number; in: number; color: string; note: string }> {
  const store = playStore.getState()
  if (!currentSession() || store.status === 'stopped') throw new Error(NOT_RUNNING)
  if (store.status === 'starting') await until(() => playStore.getState().status !== 'starting', 10_000)
  if (transition === false || transition === 'none') throw new Error('A cut has nothing to play: give true (the scene’s own transition) or a kind: fade, dissolve, iris, wipe, pixelate, shutter.')
  // The editor's scene settings tell the times (the game itself plays its own scene's).
  const spec = cardTransition(sceneStore.getState().doc, playStore.getState().behaviors, transition === true ? 'auto' : transition) ?? { ...DEFAULT_TRANSITION, ...(transitionLook(transition) ?? {}) }
  if (!tryGameTransition(transition === true ? true : transition)) throw new Error(NOT_RUNNING)
  const r2 = (n: number) => Math.round(n * 100) / 100
  const clear = spec.out + 0.35 + spec.in
  return {
    kind: typeof transition === 'string' ? transition : (spec.picture ?? spec.own ?? spec.kind),
    out: r2(spec.out),
    in: r2(spec.in),
    color: spec.color,
    note: `Playing now: covered after ${r2(spec.out)} s, held 0.35 s, clear again after ${r2(clear)} s (real time; it plays while paused too). Take frames now to see it.${typeof transition === 'string' && !transitionLook(transition) ? ` "${transition}" is not a built-in kind or a picture: unless the game's code added it (game.transition.add), it fades, and the game's console says so.` : ''}`,
  }
}

const round = (n: number) => {
  const r = Math.round(n * 100) / 100
  return Object.is(r, -0) ? 0 : r
}
const roundVec = (v: readonly number[]): [number, number, number] => [round(v[0] ?? 0), round(v[1] ?? 0), round(v[2] ?? 0)]

/** What made an object the game made while running, in words, with the code line when it can be found. */
export async function makerOf(origin: SpawnOrigin): Promise<GamePickMaker> {
  const by = origin.by
  const code = await madeAt(origin).catch(() => null)
  return {
    by: by ? `${by.behavior} on “${by.entityName || by.entityId}” (${by.entityId})` : origin.tilemap ? `the tile map ${origin.tilemap}` : "the game's own code",
    ...(code ? { code } : {}),
    ...(origin.template ? { template: origin.template } : {}),
    ...(origin.param ? { param: origin.param } : {}),
    ...(origin.clonedFrom ? { clonedFrom: origin.clonedFrom } : {}),
  }
}

/** play_game pick: the UI piece on top and the objects at a point of the game view (fractions 0..1), front to back. */
/** `x`, `y`: shares of the view as it is laid out now (for a picture, while one is; else in its panel). */
export async function pickInGame({ x, y }: { x: number; y: number }): Promise<GamePickReport> {
  if (!currentSession()) throw new Error(NOT_RUNNING)
  const rect = playFrameRect()
  const size = pictureSizeNow() ?? pauseEditStore.getState().view?.size ?? (rect ? { width: rect.width, height: rect.height } : null)
  if (!size || size.width < 2 || size.height < 2) throw new Error('The game view is not visible in the editor right now.')
  const px = x * size.width
  const py = y * size.height
  // The first question may wait for the game to load its edit side: asked once more.
  const answer = (await pick(px, py, { max: PICK_MAX })) ?? (await pick(px, py, { max: PICK_MAX }))
  if (!answer) throw new Error('The game did not answer (busy, or stopped by an error). play_game({mode: "running"}) reports its state.')
  const objects = await Promise.all(
    answer.hits.slice(0, PICK_MAX).map(async (hit) => ({
      id: hit.id,
      name: hit.name,
      kind: hit.kind,
      inScene: hit.inScene,
      at: roundVec(hit.pose.world.position),
      ...(hit.madeBy ? { madeBy: await makerOf(hit.madeBy) } : {}),
      ...(hit.effect ? { effect: hit.effect } : {}),
    })),
  )
  const ui = answer.ui ? (({ rect: _rect, ...rest }) => rest)(answer.ui) : null
  const notes: string[] = []
  if (objects.some((o) => !o.inScene)) notes.push('inScene false: made while playing, not in the scene file; change what made it (madeBy) instead.')
  if (objects.some((o) => !o.inScene && o.effect)) notes.push('A spawned effect: change the effect file (view_effect set), or the setting of its maker that chose it (madeBy).')
  const open = sceneStore.getState().path
  const game = pauseEditStore.getState().gameScene ?? currentSession()?.scene ?? null
  if (game && game !== open) notes.push(`The game plays ${game}, not the scene open in the editor (${open ?? 'none'}): ids are that scene's.`)
  return { paused: playStore.getState().status === 'paused', ui, objects, ...(notes.length ? { note: notes.join(' ') } : {}) }
}

/** How long the paused game gets to load its edit side and say where its camera is (a big scene, a busy or covered window). */
const VIEW_READY_MS = 12_000

/** Paused game: Look around to a view for a picture (or off again). */
export async function viewPausedGame(params: EngineRpcParams<'game.view'>): Promise<{ wasLookingAround: boolean }> {
  if ('off' in params) {
    requirePausedEditing()
    const handle = getPauseEditHandle()
    const wasLookingAround = handle?.lookingAround === true
    handle?.setLookAround(false)
    await until(() => !pauseEditStore.getState().view?.free, 500)
    return { wasLookingAround }
  }
  // Right after a pause the overlay opens, the game loads its edit side and reports its camera: only then can one start from it.
  // (Asking before that was silently nothing, and the most common failed call of the 2026-12-22 builds.)
  const open = () => pauseEditStore.getState().editing && pauseEditStore.getState().view !== null && getPauseEditHandle() !== null
  if (!currentSession()) throw new Error(NOT_RUNNING)
  if (playStore.getState().status !== 'paused') throw new Error(NOT_PAUSED)
  if (!(await until(open, VIEW_READY_MS))) throw new Error('The paused game does not answer (it may have stopped on an error). play_game({mode: "running"}) reports its state.')
  const names = [params.at, params.from].filter((p): p is string => typeof p === 'string')
  const there = names.length ? await playStore.getState().snapshot(names) : null
  const point = (p: ViewPoint): Vec3 => {
    if (typeof p !== 'string') return p
    const found = there?.entities.find((e) => e.id === p) ?? there?.entities.find((e) => e.name === p) ?? there?.entities.find((e) => e.name.toLowerCase() === p.toLowerCase())
    if (!found) throw new Error(`There is no object "${p}" in the running game (ids and names: play_game({mode: "running"})). A point works too: [x, y, z].`)
    return found.position
  }
  const at = point(params.at)
  const from = params.from === undefined ? undefined : point(params.from)
  const handle = getPauseEditHandle()!
  const wasLookingAround = handle.lookingAround
  // The first try can fall into the moment the overlay takes the game's camera over: asked again until it holds.
  const end = performance.now() + VIEW_READY_MS
  let ready = false
  while (!ready && performance.now() < end && playStore.getState().status === 'paused') {
    getPauseEditHandle()?.viewFrom(at, from)
    let frames = 0
    ready = await until(() => pauseEditStore.getState().view?.free === true && ++frames > 2, 1500)
  }
  if (!ready) {
    if (!wasLookingAround) getPauseEditHandle()?.setLookAround(false)
    throw new Error('The paused game did not draw from there within 12 s (its window may be covered or minimized). capture_viewport({view}) shows the same place in the editor.')
  }
  return { wasLookingAround }
}

/**
 * update_entity fromGame: for each object, the scene file's transform that makes where it is in the
 * paused game its start (asked from the game now). Throws when the game is not paused, plays another
 * scene, or an object is not in it.
 */
export async function startsFromGame(ids: readonly string[]): Promise<Map<string, Transform>> {
  requirePausedEditing()
  const scene = sceneStore.getState()
  if (!sceneIsLive(scene.path)) throw new Error(`The game plays ${pauseEditStore.getState().gameScene ?? 'another scene'}, not the open scene (${scene.path ?? 'none'}): fromGame works on the scene the game plays.`)
  const doc = scene.doc
  const known = doc ? ids.filter((id) => findEntity(doc, id)) : []
  if (!known.length) return new Map()
  if (!(await poses(known))) throw new Error('The paused game did not answer where things are. Nothing was changed; try again.')
  const now = sceneStore.getState().doc
  const out = new Map<string, Transform>()
  const missing: string[] = []
  for (const id of known) {
    const start = liveStart(now, id)
    if (start) out.set(id, start)
    else missing.push(id)
  }
  if (missing.length) throw new Error(`Not in the paused game now (removed or turned off while playing): ${missing.join(', ')}. Nothing was changed.`)
  return out
}

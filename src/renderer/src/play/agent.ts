/**
 * Play mode for agents: the renderer side of the `game.*` Engine RPC methods.
 * Results are compact and bounded so they fit in a tool result.
 */
import type {
  GameBuildSummary,
  GameConsoleLine,
  GameInputStep,
  GamePlayReport,
  GameStateReport,
} from '@shared/engine-rpc'
import type { ConsoleEntry, SyntheticInput } from '@shared/play'
import { playStore } from '@/store/play'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { formatLocation, isTypeEntry } from './console'
import { behaviorsSettled, captureGameCanvas, currentSession, flushConsole, nextConsoleId, placementLines } from './controller'
import { playFrameRect } from './frames'
import { checkSceneLinks, linkProblemLines, traceSummary } from '@shared/event-trace'
import { useTraceStore } from './trace-store'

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

async function stateReport(options: { consoleLimit?: number; sinceConsoleId?: number; entities?: boolean; fromStart?: boolean; eventsSince?: number } = {}): Promise<GameStateReport> {
  await flushConsole()
  const wantSnapshot = options.entities !== false
  const snapshot = wantSnapshot && currentSession()?.started ? await playStore.getState().snapshot() : null
  await flushConsole()
  const state = playStore.getState()
  const { lines, omitted } = selectConsole(state.console, {
    sinceId: options.sinceConsoleId,
    limit: options.consoleLimit ?? 30,
    fromStart: options.fromStart,
  })
  return {
    status: state.status,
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

export async function playGame(params: { scene?: string; restart?: boolean; waitMs?: number }): Promise<GamePlayReport> {
  if (!projectStore.getState().project) throw new Error('No project is open.')
  if (params.scene && params.scene !== sceneStore.getState().path) {
    const opened = await projectStore.getState().openScene(params.scene)
    if (!opened) throw new Error(`Could not open the scene "${params.scene}". ${projectStore.getState().error ?? ''}`.trim())
  }
  const firstEntry = nextConsoleId()
  const store = playStore.getState()
  const result = store.status !== 'stopped' && params.restart === false ? { ok: true } : store.status !== 'stopped' ? await store.restart() : await store.start()
  if (result.ok) await sleep(Math.max(0, Math.min(params.waitMs ?? 1500, 10_000)))
  const report = await stateReport({ sinceConsoleId: firstEntry - 1, consoleLimit: 40, fromStart: true })
  // The placement lint (things floating, stuck in walls, off the map), measured on the scene as its file has it.
  const placement = result.ok ? await placementLines() : null
  const links = sceneLinkLines()
  return { ...report, ok: result.ok, ...(result.error ? { error: result.error } : {}), ...(placement?.length ? { placement } : {}), ...(links.length ? { links } : {}) }
}

export function stopGame() {
  const wasRunning = playStore.getState().status !== 'stopped'
  playStore.getState().stop()
  return { status: playStore.getState().status, wasRunning }
}

export function gameState(params: { consoleLimit?: number; sinceConsoleId?: number; entities?: boolean }): Promise<GameStateReport> {
  return stateReport(params)
}

export async function sendGameInput(params: { steps: GameInputStep[]; consoleLimit?: number }): Promise<GameStateReport & { inputMs: number }> {
  const session = currentSession()
  if (!session || !session.started) throw new Error('The game is not running. Start it with play_game first.')
  if (playStore.getState().status === 'paused') throw new Error('The game is paused. Resume it before sending input.')
  const firstEntry = nextConsoleId()
  const firstEvent = lastEventSeq()
  const started = performance.now()
  const send = (events: SyntheticInput[]) => playStore.getState().sendInput(events)
  const alive = () => currentSession()?.buildId === session.buildId && playStore.getState().status === 'playing'
  try {
    for (const step of params.steps) {
      if (!alive()) throw new Error('The game stopped while input was being sent.')
      const keys = [...new Set(step.keys ?? [])]
      const actions = Object.entries(step.actions ?? {})
      const held = keys.length > 0 || actions.length > 0
      const ms = held ? Math.max(MIN_KEY_MS, step.ms) : step.ms
      const press: SyntheticInput[] = [
        ...actions.map(([id, value]): SyntheticInput => ({ kind: 'action', id, value })),
        ...keys.map((code): SyntheticInput => ({ kind: 'key', code, down: true })),
      ]
      if (press.length) send(press)
      const look = step.look && (step.look.dx !== 0 || step.look.dy !== 0) ? step.look : null
      if (look) {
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
      } else if (ms > 0) await sleep(ms)
      if (held && alive()) {
        send([
          ...actions.map(([id]): SyntheticInput => ({ kind: 'action', id, value: false })),
          ...keys.map((code): SyntheticInput => ({ kind: 'key', code, down: false })),
        ])
      }
    }
  } finally {
    if (currentSession()) send([{ kind: 'release-all' }])
  }
  const inputMs = Math.round(performance.now() - started)
  const report = await stateReport({ sinceConsoleId: firstEntry - 1, consoleLimit: params.consoleLimit ?? 30, eventsSince: firstEvent })
  return { ...report, inputMs }
}

export async function gameCanvasCapture(params: { maxSize?: number }) {
  if (!currentSession()) throw new Error('The game is not running. Start it with play_game first.')
  return captureGameCanvas(params.maxSize ?? 1280)
}

export function gameViewRect() {
  const session = currentSession()
  if (!session) throw new Error('The game is not running. Start it with play_game first.')
  const rect = playFrameRect()
  if (!rect) throw new Error('The game view is not visible in the editor right now.')
  if (rect.width < 2 || rect.height < 2) throw new Error('The game view is too small to capture.')
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
}

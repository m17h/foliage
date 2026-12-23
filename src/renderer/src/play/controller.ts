/**
 * Play controller: implements the play store's actions, hosts the running
 * game in an isolated frame, reads the project's behaviors after each build,
 * and turns everything the game reports into console entries and stats.
 */
import type { ReachFacts } from '@shared/reach'
import { kitPreview } from '@shared/kit2d/catalog'
import { ATLAS_VERSION, atlasPreviewKey, builtinAtlas, builtinAtlasReady, type TileAtlas } from '@shared/tilemap/art/atlas'
import { atlasToBlobs } from '@shared/tilemap/art/atlas-data'
import { getTilemap } from '@/tilemap/store'
import { PALETTE_FILE } from '@shared/kit2d/palette'
import { useSoundSettings } from '@/sound/preview'
import { isAudioPath, isSoundPath } from '@shared/sound/format'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import { whenSongReady } from '@/music/service'
import { DEFAULT_CONTROLS, type ControlsDoc } from '@shared/controls'
import { BEHAVIORS_KEY, type SceneDoc } from '@shared/scene'
import type { GameBuildInfo, GameTypesInfo } from '@shared/ipc'
import type { QualityComparison } from '@shared/performance-help'
import { GAME_ORIGIN, type GameMessage, type GameSnapshot, type HandsAsk, type HostMessage, type SnapshotReading, type SyntheticInput, type UiBox } from '@shared/play'
import type { ViewSize } from '@shared/player-view'
import { isImagePath, isSpriteSheetPath } from '@shared/sprite'
import { isTerrainPath } from '@shared/terrain/format'
import { looksLikeJoint } from '@shared/joint/format'
import { bridge } from '@/lib/bridge'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { controlsStore } from '@/store/controls'
import { noteFight, noteGameValue, slidersStore } from '@/sliders/store'
import { noteHudBoxes } from '@/sliders/hud'
import { adoptLiveBuild, connectLiveGame, liveFileChanged, flushLiveWrites, liveValuesOnly, noteBehaviorsRestarted, noteLiveReads, resetLiveNumbers, setLiveSession, startLiveNumbers } from '@/live-numbers/store'
import { forgetShownSettings } from '@/live-numbers/setting-words'
import { connectCompare } from './edit/compare'
import type { LiveBuildInfo } from '@shared/live-numbers/format'
import { drawableFilters, filtersStore } from '@/filters/store'
import { playStore, type PlayActions, type PlayStartResult } from '@/store/play'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { userChange } from '@/store/user-change'
import { flushPendingSave } from '@/store/persistence'
import { describeUnsaved, flushEditorSaves } from '@/store/flush-editor'
import { uiDocsStore } from '@/ui-docs/store'
import { gameDataStore } from '@/game-data/store'
import { linkTilemapsToGame, type TilemapLink } from './tilemap-changes'
import { appendConsole, buildEntries, formatBuildMessage, isTypeEntry, removeConsole, replaceTypeEntries, sameEntry, typeEntries, type ConsoleInput } from './console'
import { createGameFrame, focusPlayFrame, gameUrl, mountInspectFrame, setPlayFrame } from './frames'
import { envelope, isConsoleMessage, parseGameEnvelope, peekGameMessage, RateLimiter, type ParsedGameMessage } from './protocol'
import { addTrace, beginTraceRun } from './trace-store'
import { setWalkableForCapture, useWalkableView, walkableWanted } from './walkable-view'
import { bindEditSession, bridge as liveBridge, editFromGame, endEditing, setGameScene, startEditing, stopSession, watchHistory } from './edit/session'
import { pauseEditStore } from './edit/store'
import { noteMovers, noteSnapBack } from './edit/snap-backs'
import { clearPlaySave, MAX_PLAY_SAVE, playSaveOwner, setPlaySaveOwner, type PlaySaveOwner, MAX_PLAY_SETTINGS, readPlaySave, readPlaySettings, setPlaySettingValue, setSavedProgressProject, writePlaySave, writePlaySettings } from './saved-progress'
import { playSettingChanged } from './shaking'
import { isObjectPath } from '@shared/objects/format'

const START_TIMEOUT_MS = 20_000
const INSPECT_TIMEOUT_MS = 15_000
const SNAPSHOT_TIMEOUT_MS = 2_000
/** A saved play check asks whether the game does what it should: an answer that comes late (a busy computer, a freeze) is still one. */
const CHECK_SNAPSHOT_TIMEOUT_MS = 15_000
/** Canvas fallback can wait for a scene reload (e.g. Continue) before the game can draw again. */
const CANVAS_CAPTURE_TIMEOUT_MS = 8_000
/** The placement lint may wait up to 4 s for a map's own tilesets to arrive (runtime/game.ts). */
const PLACEMENT_TIMEOUT_MS = 6_000
/** Control messages (not console output) accepted from one frame per second (bursts up to twice that). */
const MESSAGE_RATE = 2000
/** Console lines accepted from the game per second (bursts up to `LOG_BURST`). */
const LOG_RATE = 100
const LOG_BURST = 300
const STATS_RATE = 10
const MAX_PENDING = 1000
const MAX_INPUT_EVENTS = 500

interface PlaySession {
  token: number
  owner: PlaySaveOwner
  /** The current check's private save never enters localStorage or the retired frame list. */
  checkSave: string | null
  closing?: boolean
  firstError?: string
  frame: HTMLIFrameElement
  buildId: number
  hash: string | null
  scene: string
  replayScene?: string
  fixedReplay?: boolean
  replaySeed?: number
  advance?: { id: number; finish: (ok: boolean) => void }
  sentKitPreview?: boolean
  answeredAtlas?: boolean
  started: boolean
  /** `performance.now()` of the last message from the game (or of the frame's creation). */
  lastMessageAt: number
  settle: ((result: PlayStartResult) => void) | null
  timer: ReturnType<typeof setTimeout> | undefined
  messages: RateLimiter
  logs: RateLimiter
  stats: RateLimiter
  /** This run's number in the event trace (trace-store.ts). */
  traceRun: number
  /** The live numbers of the code it runs (Play builds; main/live-numbers). */
  live: LiveBuildInfo | null
}

interface BehaviorBuild {
  id: number
  hash: string | null
  shape: string | null
}

interface InspectRun {
  frame: HTMLIFrameElement
  build: BehaviorBuild
  timer: ReturnType<typeof setTimeout>
  messages: RateLimiter
  logs: RateLimiter
}

interface PendingEntry {
  input: ConsoleInput
  /** Build whose source map applies to `input.stack`. */
  buildId: number | null
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

// --- state ------------------------------------------------------------------

let session: PlaySession | null = null
let token = 0

/** Identifies the current run, including its startup. A fast restart can reuse the same build. */
export function playRunToken(): number {
  return token
}

let starting: Promise<PlayStartResult> | null = null
let projectPath: string | null = null
/** Bumped when the project changes; work started for an older project is dropped. */
let generation = 0
let lastAppliedBuild: number | null = null
let latestOk: BehaviorBuild | null = null
let inspect: InspectRun | null = null
let inspectedHash: string | null | undefined
/** The live numbers shape of the build whose behaviors are known (a build of the same shape has the same behaviors). */
let inspectedShape: string | null = null
let inspectWaiters: Array<() => void> = []
let nextEntryId = 1
let snapshotId = 0
const snapshots = new Map<number, { session: PlaySession; resolve: (snapshot: GameSnapshot | null) => void; timer: ReturnType<typeof setTimeout> }>()

/** No message from a playing game for this long means it is stuck (it posts stats twice a second). */
const HUNG_AFTER_MS = 2000

/** Resolves once the processes of hung frames have been ended; new frames wait for it. */
let released: Promise<unknown> = Promise.resolve()

/** Ends the process of a removed frame that stopped responding (see `game:endFrames`). */
function endHungFrame(removed: HTMLIFrameElement): void {
  const previous = released
  released = previous.then(() => bridge.invoke('game:endFrames', [removed.name])).catch(() => 0)
}

// --- console pipeline -------------------------------------------------------

let pending: PendingEntry[] = []
let flushTimer: ReturnType<typeof setTimeout> | undefined
let flushFrame: number | undefined
let flushChain: Promise<void> = Promise.resolve()
let dropped = 0
let dropTimer: ReturnType<typeof setTimeout> | undefined

/** Queues a console entry. Entries are mapped (stack → project file) and committed once per animation frame. */
export function logEntry(input: ConsoleInput, buildId: number | null = null): void {
  const last = pending.at(-1)
  if (last && last.buildId === buildId && sameEntry(last.input, input)) {
    last.input.count = (last.input.count ?? 1) + (input.count ?? 1)
    last.input.time = input.time
    return
  }
  if (pending.length >= MAX_PENDING) {
    noteDropped()
    return
  }
  pending.push({ input: { ...input }, buildId })
  scheduleFlush()
}

export function logEngine(level: 'info' | 'warn' | 'error', text: string): void {
  logEntry({ time: Date.now(), level, source: 'engine', text })
}

function noteDropped(): void {
  dropped++
  if (dropTimer) return
  dropTimer = setTimeout(() => {
    dropTimer = undefined
    const count = dropped
    dropped = 0
    if (count > 0) logEngine('warn', `${count} message${count === 1 ? '' : 's'} from the game ${count === 1 ? 'was' : 'were'} dropped because it sent too many at once.`)
  }, 1000)
}

function scheduleFlush(): void {
  if (flushTimer !== undefined) return
  const run = () => {
    if (flushTimer !== undefined) clearTimeout(flushTimer)
    if (flushFrame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(flushFrame)
    flushTimer = undefined
    flushFrame = undefined
    void flushConsole()
  }
  // Animation frames pause while the window is hidden; the timer keeps the console moving.
  flushTimer = setTimeout(run, 100)
  if (typeof requestAnimationFrame === 'function') flushFrame = requestAnimationFrame(run)
}

/** Commits queued console entries. Resolves once everything queued so far is in the store. */
export function flushConsole(): Promise<void> {
  const batch = pending
  pending = []
  const batchGeneration = generation
  flushChain = flushChain.then(() => commitBatch(batch, batchGeneration)).catch(() => undefined)
  return flushChain
}

async function commitBatch(batch: PendingEntry[], batchGeneration: number): Promise<void> {
  if (batch.length === 0) return
  const groups = new Map<number, PendingEntry[]>()
  for (const entry of batch) {
    if (!entry.input.stack || entry.buildId === null) continue
    const group = groups.get(entry.buildId) ?? []
    group.push(entry)
    groups.set(entry.buildId, group)
  }
  for (const [buildId, entries] of groups) {
    try {
      const mapped = await bridge.invoke('game:mapStacks', buildId, entries.map((e) => e.input.stack ?? ''))
      entries.forEach((entry, i) => {
        const result = mapped[i]
        if (!result) return
        entry.input.stack = result.stack
        if (result.location && !entry.input.location) entry.input.location = result.location
      })
    } catch {
      // Unmapped stacks are still useful.
    }
  }
  if (batchGeneration !== generation) return
  playStore.setState((state) => appendConsole(state, batch.map((e) => e.input), () => nextEntryId++))
}

/** Id the next console entry will get; entries with a greater or equal id are newer than now. */
export function nextConsoleId(): number {
  return nextEntryId
}

// --- builds -----------------------------------------------------------------

function applyBuild(info: GameBuildInfo): void {
  if (info.projectPath !== projectPath) return
  const { result } = info
  if (lastAppliedBuild !== null && result.id <= lastAppliedBuild) return
  lastAppliedBuild = result.id
  // Update the target before notifying subscribers. A waiter must not see
  // 'ok' and resolve using the previous build's behavior definitions.
  if (result.ok) {
    latestOk = { id: result.id, hash: info.hash, shape: info.live?.shape ?? null }
    if (inspect && inspect.build.hash !== info.hash) cancelInspect()
    // Only live values changed (a value written back from the editor): the behaviors are the same.
    if (info.live && inspectedShape === info.live.shape && inspectedHash !== undefined && !inspect && playStore.getState().behaviorsLoaded) inspectedHash = info.hash
  }
  playStore.setState((state) => ({
    ...appendConsole(
      // The type check's entries stay until the check of this build replaces them (applyTypes); a failed build drops them.
      removeConsole(state, (entry) => entry.source === 'build' && !(result.ok && isTypeEntry(entry))),
      buildEntries(result.errors, result.warnings, Date.now()),
      () => nextEntryId++,
    ),
    build: result,
    buildStatus: result.ok ? 'ok' : 'failed',
  }))
  if (result.ok) {
    const current = session
    if (current && info.hash !== current.hash && liveValuesOnly(current.live, info.live)) {
      // Only values the running game already has changed (written into the file from the editor): it keeps running.
      current.hash = info.hash
      current.live = info.live ?? null
      if (info.live) adoptLiveBuild(info.live)
    } else if (current && info.hash !== current.hash) {
      // While the game is paused (and being changed), a restart would throw away what the person is looking
      // at: the game keeps its code and offers "Restart" (PlayLayer) until they choose to.
      if (playStore.getState().status === 'paused' || pauseEditStore.getState().pendingRestart) pauseEditStore.setState({ pendingRestart: true })
      else void restartAfterChange('code')
    }
    inspectIfNeeded()
  } else {
    if (playStore.getState().behaviorsLoaded === false && latestOk === null) playStore.setState({ behaviorsLoaded: true })
    resolveInspectWaiters()
    if (session) logEngine('warn', 'The code change has errors, so the game keeps running the previous version.')
  }
}

/** The type check of a successful build: its possible mistakes replace the previous ones in the Console. */
function applyTypes(info: GameTypesInfo | null): void {
  if (!info || !info.checked || info.projectPath !== projectPath) return
  // A newer build came since (its own check follows, or it failed and its errors are what matters).
  if (lastAppliedBuild !== null && info.buildId < lastAppliedBuild) return
  playStore.setState((state) => replaceTypeEntries(state, typeEntries(info.errors, info.total, Date.now()), () => nextEntryId++))
}

async function restartAfterChange(reason: 'code' | 'live'): Promise<void> {
  if (!session) return
  if (session.owner === 'check') return stop()
  const pendingStart = restart(playSaveOwner())
  const restartToken = token
  const result = await pendingStart
  // Stop, another edit or a project switch superseded this automatic restart.
  // A cancelled frame must not add an error to the next Play report.
  if (restartToken !== token) return
  if (!result.ok && result.error) logEngine('error', `The game could not restart: ${result.error}`)
  if (result.ok && reason === 'code') logEngine('info', 'Game restarted after a code change.')
}

// --- behaviors (inspect mode) ----------------------------------------------

function needsInspection(): boolean {
  return !!latestOk && (inspectedHash !== latestOk.hash || !playStore.getState().behaviorsLoaded)
}

// A starting Play reports the same registry as a hidden inspector. Fall
// back to inspection if Play is stopped or fails before sending "ready".
function inspectIfNeeded(): void {
  if (!latestOk || starting || inspect || !needsInspection()) return
  const frame = createGameFrame(gameUrl({ mode: 'inspect', build: latestOk.id }), 'inspect')
  const run: InspectRun = {
    frame,
    build: latestOk,
    messages: new RateLimiter(MESSAGE_RATE, MESSAGE_RATE * 2, now()),
    logs: new RateLimiter(LOG_RATE, LOG_BURST, now()),
    timer: setTimeout(() => finishInspect(run, null, 'the game code did not finish loading within 15 seconds (an endless loop at the top of a module?)', true), INSPECT_TIMEOUT_MS),
  }
  inspect = run
  // A frame created before a hung game process is ended could be placed in that process.
  void released.then(() => {
    if (inspect === run) mountInspectFrame(frame)
  })
}

function cancelInspect(hung = false): void {
  const run = inspect
  inspect = null
  if (!run) return
  clearTimeout(run.timer)
  run.frame.remove()
  if (hung) endHungFrame(run.frame)
}

type Ready = Extract<ParsedGameMessage, { type: 'ready' }>

function finishInspect(run: InspectRun, message: Ready | null, failure?: string, hung = false): void {
  if (inspect !== run) return
  cancelInspect(hung)
  publishBehaviors(run.build, message, failure)
}

function publishBehaviors(build: BehaviorBuild, message: Ready | null, failure?: string): void {
  inspectedHash = build.hash
  inspectedShape = message ? build.shape : null
  if (message) {
    playStore.setState({ behaviors: message.behaviors, behaviorsLoaded: true })
    for (const problem of message.invalid) logEngine('warn', `Behavior ignored, its definition is invalid: ${problem}`)
  } else {
    playStore.setState({ behaviorsLoaded: true })
    logEngine('warn', `Could not read the project's behaviors: ${failure ?? 'unknown error'}.`)
  }
  resolveInspectWaiters()
}

function resolveInspectWaiters(): void {
  const waiters = inspectWaiters
  inspectWaiters = []
  for (const resolve of waiters) resolve()
}

/** Resolves once the behaviors of the newest successful build are known (or after `timeoutMs`). */
export function behaviorsSettled(timeoutMs: number): Promise<void> {
  const settled = () => {
    const state = playStore.getState()
    return state.buildStatus !== 'building' && !inspect && !needsInspection() && (state.behaviorsLoaded || state.buildStatus === 'failed' || state.buildStatus === 'idle')
  }
  if (settled()) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs)
    const unsubscribe = playStore.subscribe(() => {
      if (settled()) done()
    })
    function done() {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    inspectWaiters.push(() => {
      if (settled()) done()
    })
  })
}

function handleInspectMessage(run: InspectRun, data: unknown): void {
  const peek = peekGameMessage(data)
  // Only "ready" and errors matter while reading behaviors.
  if (!peek || (peek.type !== 'ready' && peek.type !== 'error')) return
  const limiter = peek.type === 'error' && !peek.fatal ? run.logs : run.messages
  if (!limiter.take(now())) return
  const message = parseGameEnvelope(data)
  if (!message) return
  if (message.type === 'ready') finishInspect(run, message)
  else if (message.type === 'error') {
    logEntry({ time: Date.now(), level: 'error', source: 'game', text: message.message, stack: message.stack, origin: message.origin }, run.build.id)
    if (message.fatal) finishInspect(run, null, message.message)
  }
}

// --- play session -----------------------------------------------------------

/** The frame breakdown is open: the game times GPU passes too (also games started while it stays open). */
let gpuProfiling = false

export function setGameProfiling(gpu: boolean): void {
  gpuProfiling = gpu
  const current = running()
  if (current) post(current, { type: 'profile', gpu })
}

/** Match against the editor's open scene. Never load a file or generate art on a frame's request. */
function openingAtlas(scenePath: string, key?: string): TileAtlas | null {
  const scene = sceneStore.getState()
  if (!scene.doc || scene.path !== scenePath) return null
  for (const entity of scene.doc.entities) {
    const file = entity.components.tilemap?.file
    const doc = file && getTilemap(file)?.doc
    if (!doc || (key !== undefined && atlasPreviewKey(doc.look, doc.view) !== key) || !builtinAtlasReady(doc.look, doc.view)) continue
    const atlas = builtinAtlas(doc.look, doc.view)
    if (atlas.pixels.byteLength + atlas.normals.byteLength > 64 * 1024 * 1024) return null
    return atlas
  }
  return null
}

/** What a scene change means for the running game besides objects and transforms: behavior settings, paths, joints, sequences. */
function sendSettings(target: PlaySession, before: SceneDoc, after: SceneDoc): void {
  for (const change of [...paramChanges(before, after), ...pathChanges(before, after), ...jointChanges(before, after), ...sequenceChanges(before, after)]) post(target, change)
}

/** Shows the game one version of the scene instead of another (Compare). */
function sendScene(target: PlaySession, before: SceneDoc, after: SceneDoc): void {
  liveBridge.sceneChanged(before, after, false, false)
  sendSettings(target, before, after)
}

function post(target: PlaySession, message: HostMessage): void {
  try {
    const transfer = message.type === 'kit-preview'
      ? [...message.preview.sheets.values()].flatMap((s) => [s.image, s.normal])
      : []
    target.frame.contentWindow?.postMessage(envelope(message), GAME_ORIGIN, transfer)
  } catch {
    // The frame is gone.
  }
}

function settle(target: PlaySession, result: PlayStartResult): void {
  const done = target.settle
  target.settle = null
  clearTimeout(target.timer)
  done?.(result)
}

function handlePlayMessage(current: PlaySession, data: unknown): void {
  const t = now()
  const peek = peekGameMessage(data)
  if (!peek) return
  current.lastMessageAt = t
  // Console output has its own budget, checked before parsing; fatal errors always get through.
  const limiter = isConsoleMessage(peek.type) && !peek.fatal ? current.logs : current.messages
  if (!limiter.take(t)) {
    if (current.owner === 'check') current.firstError ??= 'The game sent too many messages to verify the result.'
    noteDropped()
    return
  }
  const message = parseGameEnvelope(data)
  if (!message) return
  switch (message.type) {
    case 'need-atlas':
      if (!current.started && !current.answeredAtlas) {
        current.answeredAtlas = true
        const atlas = openingAtlas(current.scene, message.key)
        post(current, { type: 'atlas-preview', data: atlas ? atlasToBlobs(atlas, ATLAS_VERSION) : null })
      }
      break
    case 'ready':
      sendControlsOnReady(current)
      if (message.mode === 'play' && current.buildId === latestOk?.id && needsInspection()) {
        cancelInspect()
        publishBehaviors(latestOk, message)
      }
      break
    case 'save':
      if (current.owner === 'check') {
        if (message.data !== null && message.data.length > MAX_PLAY_SAVE) current.firstError ??= 'The save is too large to reopen.'
        else current.checkSave = message.data || null
      } else if (projectPath && (message.data === null || message.data.length <= MAX_PLAY_SAVE)) writePlaySave(projectPath, message.data, current.owner)
      break
    case 'settings':
      if (current.owner === 'check') break
      if (projectPath && (message.data === null || message.data.length <= MAX_PLAY_SETTINGS)) writePlaySettings(projectPath, message.data)
      playSettingChanged()
      break
    case 'started': {
      const first = !current.started
      current.started = true
      const status = playStore.getState().status
      playStore.setState({ status: status === 'paused' ? 'paused' : 'playing', scene: message.scene || current.scene })
      // The scene the game is in now: live edits go to it only (it may have moved on to another level).
      setGameScene(message.scene || current.scene)
      if (first) {
        focusPlayFrame()
        settle(current, { ok: true })
        // The values written in its code can be changed while it runs.
        setLiveSession(current.live)
        connectCompare({
          scene: (from, to, poses) => {
            liveBridge.undoing(poses)
            sendScene(current, from, to)
          },
          ui: (path, doc) => post(current, { type: 'set-ui-doc', path, doc }),
        })
      }
      if (gpuProfiling) post(current, { type: 'profile', gpu: true })
      // Tile map changes made while it started (or restarted after a code change) go now.
      tilemapLink?.flush()
      break
    }
    case 'log':
      if (message.level === 'error') current.firstError ??= message.text
      logEntry({ time: Date.now(), level: message.level, source: 'game', text: message.text, stack: message.stack }, current.buildId)
      break
    case 'error':
      current.firstError ??= message.message
      logEntry({ time: Date.now(), level: 'error', source: 'game', text: message.message, stack: message.stack, origin: message.origin }, current.buildId)
      if (message.fatal && !current.started) {
        settle(current, { ok: false, error: message.message })
        teardown(current)
      }
      break
    case 'stats':
      if (current.stats.take(t)) playStore.setState({ stats: message.stats })
      break
    case 'replay-advanced':
      if (current.advance?.id === message.requestId) current.advance.finish(true)
      break
    case 'snapshot': {
      const waiting = snapshots.get(message.requestId)
      if (waiting && waiting.session === current) {
        snapshots.delete(message.requestId)
        clearTimeout(waiting.timer)
        waiting.resolve(message.snapshot)
      }
      break
    }
    case 'trace':
      addTrace(current.traceRun, message.entries, message.lost)
      break
    case 'pointer-lock':
      playStore.setState({ pointerLocked: message.locked })
      break
    case 'quality-comparison':
      if (comparing?.session === current && comparing.id === message.requestId) {
        finishComparison(message.result)
      }
      break
    case 'capture': {
      const waiting = captures.get(message.requestId)
      if (waiting && waiting.session === current) {
        captures.delete(message.requestId)
        clearTimeout(waiting.timer)
        waiting.resolve(message.image)
      }
      break
    }
    case 'picture': {
      const waiting = pictures.get(message.requestId)
      if (waiting && waiting.session === current) {
        pictures.delete(message.requestId)
        clearTimeout(waiting.timer)
        waiting.resolve({ size: message.size, boxes: message.boxes })
      }
      break
    }
    case 'hands': {
      const waiting = hands.get(message.requestId)
      if (waiting && waiting.session === current) {
        hands.delete(message.requestId)
        clearTimeout(waiting.timer)
        waiting.resolve({ ok: message.ok, said: message.said })
      }
      break
    }
    case 'reach': {
      const waiting = reaches.get(message.requestId)
      if (waiting && waiting.session === current) {
        reaches.delete(message.requestId)
        clearTimeout(waiting.timer)
        waiting.resolve(message.facts)
      }
      break
    }
    case 'placement': {
      const waiting = placements.get(message.requestId)
      if (waiting && waiting.session === current) {
        placements.delete(message.requestId)
        clearTimeout(waiting.timer)
        waiting.resolve(message.lines)
      }
      break
    }
    case 'slider-set':
    case 'slider-fought':
      tuningFromGame(message)
      break
    // Where the game's own UI draws: the Tuning panel keeps clear of it.
    case 'ui-boxes':
      noteHudBoxes(message.boxes, message.size)
      break
    // Live numbers: how the game reads a value it was given; behaviors started again for one.
    case 'live-value-applied':
      noteLiveReads(message.id, message.reads, message.behaviors)
      break
    case 'behaviors-restarted':
      noteBehaviorsRestarted(message.names, message.restarted, message.failed)
      break
    // The game opened (or closed) its own pause menu: the toolbar offers F6 to change things.
    case 'game-paused':
      pauseEditStore.setState({ gamePaused: message.paused })
      break
    // A behavior ignored a hand move: the game started it again where the object was put (edit/snap-backs.ts).
    case 'snapped-back':
      noteSnapBack(message)
      break
    case 'slider-pressed':
      for (const waiter of pressWaiters.splice(0)) {
        if (waiter.id === message.id && waiter.session === current) waiter.done({ handlers: message.handlers, failed: message.failed })
        else pressWaiters.push(waiter)
      }
      break
    // Changing the paused game (play/edit/session.ts).
    case 'pick':
    case 'edit-hovered':
    case 'edit-view':
    case 'poses':
    case 'edit-applied':
    case 'edit-ui-rect':
    case 'ui-node-boxes':
      editFromGame(message)
      break
  }
}

/**
 * Frames that just stopped: a game saves where the player is as it closes (Stop), and that
 * message arrives after the frame is gone. Accept final saves and trace entries for a moment.
 */
const FINAL_MESSAGES_MS = 3000
const retired = new Map<MessageEventSource, { owner: PlaySaveOwner; project: string; until: number; traceRun: number }>()

function awaitFinalMessages(source: MessageEventSource, owner: PlaySaveOwner, project: string, traceRun: number): void {
  const receipt = { owner, project, until: now() + FINAL_MESSAGES_MS, traceRun }
  retired.set(source, receipt)
  // Release the detached window even if the user never presses Play again.
  // Capture only the sender and receipt here, never the whole Play session.
  setTimeout(() => {
    if (retired.get(source) === receipt) retired.delete(source)
  }, FINAL_MESSAGES_MS)
}

function onRetiredMessage(event: MessageEvent): boolean {
  const frame = event.source && retired.get(event.source)
  if (!frame || now() > frame.until) return false // timers can be delayed while hidden
  const peek = peekGameMessage(event.data)
  // The last of the event trace (sent as it stops) still belongs to that run.
  if (peek?.type === 'trace') {
    const message = parseGameEnvelope(event.data)
    if (message?.type === 'trace') addTrace(frame.traceRun, message.entries, message.lost)
    return true
  }
  if (peek?.type !== 'save') return true
  const message = parseGameEnvelope(event.data)
  if (message?.type === 'save' && (message.data === null || message.data.length <= MAX_PLAY_SAVE)) writePlaySave(frame.project, message.data, frame.owner)
  return true
}

/** Sets one of the player's settings for Play of the open project (a running game keeps it itself and sends it back). */
export function setPlaySetting(key: string, value: unknown): void {
  if (session && session.owner !== 'check') post(session, { type: 'set-setting', key, value })
  else if (projectPath) setPlaySettingValue(projectPath, key, value)
  playSettingChanged()
}

/** Forgets the open project's saved progress from Play (Play menu › Clear saved progress); a running game forgets it too. */
export function clearSavedProgress(): void {
  clearPlaySave()
  if (session && session.owner !== 'check') post(session, { type: 'set-save', data: null })
}

function onWindowMessage(event: MessageEvent): void {
  if (event.origin !== GAME_ORIGIN || !event.source) return
  if (retired.size && onRetiredMessage(event)) return
  const current = session
  if (current && event.source === current.frame.contentWindow) handlePlayMessage(current, event.data)
  else if (inspect && event.source === inspect.frame.contentWindow) handleInspectMessage(inspect, event.data)
}

/** Removes a session's frame and resets the play state, if it is still the current session. */
function teardown(target: PlaySession): void {
  if (session !== target) return
  // Changing the paused game ends; a drag going on is kept as one step (nothing is lost).
  stopSession()
  session = null
  setLiveSession(null)
  connectCompare(null)
  forgetShownSettings()
  settle(target, { ok: false, error: 'Play was stopped.' })
  for (const [id, waiting] of [...hands]) {
    if (waiting.session !== target) continue
    hands.delete(id)
    clearTimeout(waiting.timer)
    waiting.resolve({ ok: false, said: 'The game was stopped.' })
  }
  // A game that stopped talking (and was not paused) is stuck; its process must not be reused.
  const hung = playStore.getState().status !== 'paused' && now() - target.lastMessageAt > HUNG_AFTER_MS
  const source = target.frame.contentWindow
  if (source && projectPath && !hung) {
    awaitFinalMessages(source, target.owner, projectPath, target.traceRun)
    // Stopping is the game's "quit": it saves where the player is (when it saves) before it goes.
    if (target.started && !target.closing) post(target, { type: 'closing' })
  }
  setPlayFrame(null, { lingerMs: hung || !target.started ? 0 : 400 })
  if (hung) endHungFrame(target.frame)
  target.advance?.finish(false)
  for (const [id, waiting] of snapshots) {
    if (waiting.session !== target) continue
    snapshots.delete(id)
    clearTimeout(waiting.timer)
    waiting.resolve(null)
  }
  if (comparing?.session === target) finishComparison(null)
  for (const [id, waiting] of pictures) {
    if (waiting.session !== target) continue
    clearTimeout(waiting.timer)
    pictures.delete(id)
    waiting.resolve(null)
  }
  for (const [id, waiting] of captures) {
    if (waiting.session !== target) continue
    captures.delete(id)
    clearTimeout(waiting.timer)
    waiting.resolve(null)
  }
  for (const [id, waiting] of reaches) {
    if (waiting.session !== target) continue
    reaches.delete(id)
    clearTimeout(waiting.timer)
    waiting.resolve(null)
  }
  for (const [id, waiting] of placements) {
    if (waiting.session !== target) continue
    placements.delete(id)
    clearTimeout(waiting.timer)
    waiting.resolve(null)
  }
  playStore.setState({ status: 'stopped', scene: null, stats: null, pointerLocked: false })
}

function fail(myToken: number, error: string): PlayStartResult {
  if (myToken === token && !session) playStore.setState({ status: 'stopped', scene: null, stats: null, pointerLocked: false })
  return { ok: false, error }
}

// Keep one set of editor timings even during long automated Play/Stop runs.
function markPlay(phase: string): void {
  if (!DEV_HOOKS) return
  const name = 'foliage:play:' + phase
  performance.clearMarks(name)
  performance.mark(name)
}

async function doStart(checkSave: string | null, replaySeed?: number, fixedReplay?: boolean): Promise<PlayStartResult> {
  markPlay('request')
  const myToken = ++token
  const project = projectStore.getState().project
  const scene = sceneStore.getState()
  if (!project) return fail(myToken, 'Open a project before starting the game.')
  if (!scene.doc || !scene.path) return fail(myToken, 'Open a scene before starting the game.')
  const scenePath = scene.path
  playStore.setState({ status: 'starting', scene: scenePath, stats: null, pointerLocked: false })

  // The game loads the scene file from disk, so unsaved edits must be written first.
  try {
    if (sceneStore.getState().gestureBase) sceneStore.getState().endGesture('Edit')
    // Values written into the code by hand (Live numbers).
    await flushLiveWrites()
    const report = await flushEditorSaves()
    // The scene gets its own retry below. A different unsaved file would
    // make Play test an older version of the game.
    if (report.unsaved.some((file) => file.path !== scenePath)) return fail(myToken, describeUnsaved(report))
  } catch (error) {
    return fail(myToken, `Could not save your changes before Play. ${error instanceof Error ? error.message : String(error)}`)
  }
  if (myToken !== token) return { ok: false, error: 'Play was stopped.' }
  // An edit can land just after the flush (a tool's last step, a reload): save again before giving up.
  for (let i = 0; i < 3 && sceneStore.getState().doc !== sceneStore.getState().savedDoc && !sceneStore.getState().fileError; i++) {
    await new Promise((r) => setTimeout(r, 150))
    try { await flushPendingSave() } catch { /* checked below */ }
  }
  const saved = sceneStore.getState()
  if (projectStore.getState().project !== project || saved.path !== scenePath) {
    return fail(myToken, 'The open scene changed while the game was starting.')
  }
  if (saved.doc !== saved.savedDoc) {
    return fail(myToken, `The scene has unsaved changes that could not be saved${saved.fileError ? `: ${saved.fileError}` : '.'}`)
  }

  let info: GameBuildInfo | null
  try {
    markPlay('saved')
    info = await bridge.invoke('game:build')
    markPlay('built')
  } catch (err) {
    return fail(myToken, `The game code could not be built: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (myToken !== token) return { ok: false, error: 'Play was stopped.' }
  if (info) applyBuild(info)
  if (!info || info.projectPath !== project.path) return fail(myToken, 'The project changed while the game was starting.')
  const { result } = info
  if (!result.ok) {
    const first = result.errors[0]
    const count = result.errors.length
    return fail(myToken, `The game code has ${count} error${count === 1 ? '' : 's'}${first ? `. ${formatBuildMessage(first)}` : '.'}`)
  }

  await released
  if (myToken !== token) return { ok: false, error: 'Play was stopped.' }
  markPlay('frame')
  const frame = createGameFrame(gameUrl({ mode: 'play', build: result.id, scene: scenePath, replaySeed, fixedReplay }), 'play')
  const current: PlaySession = {
    token: myToken,
    owner: playSaveOwner(),
    checkSave,
    frame,
    buildId: result.id,
    hash: info.hash,
    scene: scenePath,
    fixedReplay,
    replaySeed,
    replayScene: replaySeed !== undefined && saved.savedText ? sceneRevision(saved.savedText) : undefined,
    started: false,
    lastMessageAt: now(),
    settle: null,
    timer: undefined,
    messages: new RateLimiter(MESSAGE_RATE, MESSAGE_RATE * 2, now()),
    logs: new RateLimiter(LOG_RATE, LOG_BURST, now()),
    stats: new RateLimiter(STATS_RATE, STATS_RATE, now()),
    traceRun: beginTraceRun(scenePath),
    live: info.live ?? null,
  }
  session = current
  const started = new Promise<PlayStartResult>((resolve) => {
    current.settle = resolve
    current.timer = setTimeout(() => {
      const error = 'The game did not start within 20 seconds. Check the console for errors; an endless loop in game code also causes this.'
      logEngine('error', error)
      settle(current, { ok: false, error })
      teardown(current)
    }, START_TIMEOUT_MS)
  })
  setPlayFrame(frame)
  return started
}

/** `by`: who starts it (the person's Play, or Claude's play test: each has its own saved progress). */
function start(by: PlaySaveOwner = 'player', checkSave: string | null = null, replaySeed?: number, fixedReplay?: boolean): Promise<PlayStartResult> {
  if (starting) return starting
  if (session) return Promise.resolve({ ok: true })
  // Play can be clicked just after the opening build started inspection.
  // Retire that frame now. A failed start will resume discovery below.
  cancelInspect()
  setPlaySaveOwner(by)
  const run = doStart(checkSave, by === 'check' ? replaySeed : undefined, fixedReplay).finally(() => {
    if (starting !== run) return
    starting = null
    inspectIfNeeded()
  })
  starting = run
  return run
}

function stop(): void {
  token++
  // A restart or project switch can replace the target within this turn.
  if (starting) queueMicrotask(inspectIfNeeded)
  starting = null
  const current = session
  if (current) teardown(current)
  else if (playStore.getState().status !== 'stopped') {
    playStore.setState({ status: 'stopped', scene: null, stats: null, pointerLocked: false })
  }
}

async function restart(by: PlaySaveOwner = 'player'): Promise<PlayStartResult> {
  stop()
  if (starting) await starting.catch(() => undefined)
  return start(by)
}

/** Close as the player would. A snapshot after closing acts as a receipt for
 * the frozen game's preceding save, trace and error messages (same source). */
export async function closeCheckForReopen(): Promise<void> {
  const current = running()
  if (current?.owner !== 'check' || current.closing) throw new Error('The check is no longer running.')
  current.closing = true
  post(current, { type: 'closing' })
  if (!await snapshot() || current !== session) throw new Error('The game did not finish closing.')
  if (!current.checkSave) throw new Error('Expected saved progress before reopening. The game had no save.')
}

/** Only pass the save to the immediate successor of this exact run. */
export function reopenCheck(expectedToken: number): Promise<PlayStartResult> {
  const current = running()
  if (current?.owner !== 'check' || current.token !== expectedToken || !current.closing || !current.checkSave) {
    throw new Error('The check was interrupted before reopening.')
  }
  if (current.scene !== sceneStore.getState().path || projectPath !== projectStore.getState().project?.path) {
    throw new Error('The open project or scene changed before reopening.')
  }
  stop()
  return start('check', current.checkSave, current.fixedReplay ? current.replaySeed : undefined, current.fixedReplay)
}

/** A seeded recording always uses the disposable check save and settings. */
export function startReplay(seed: number, fixedReplay = false): Promise<PlayStartResult> {
  if (starting || session || playStore.getState().status !== 'stopped') {
    return Promise.resolve({ ok: false, error: 'Stop Play before starting a replay.' })
  }
  return start('check', null, seed, fixedReplay)
}

/** A single outstanding batch. Stop, a stale frame or a slow load cannot
 * silently drop ticks or let old input advance a replacement game. */
export function advanceReplay(ticks: number): Promise<void> {
  const current = running()
  if (!current?.fixedReplay || current.owner !== 'check' || current.advance || current.closing) {
    return Promise.reject(new Error('The replay is no longer available.'))
  }
  const id = ++snapshotId
  return new Promise((resolve, reject) => {
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      current.advance = undefined
      if (ok) resolve()
      else reject(new Error('The game stopped or took too long to advance the replay.'))
    }
    const timer = setTimeout(() => finish(false), 10_000)
    current.advance = { id, finish }
    post(current, { type: 'replay-advance', requestId: id, ticks })
  })
}

// A compact label for the starting scene saved by the editor. The game
// code hash alone cannot identify edits to scene properties or links.
function sceneRevision(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function replayBuild() {
  if (session?.owner !== 'check') return null
  const sources = Object.entries(session.live?.files ?? {})
    .filter(([path]) => path.length <= 260 && /^(?:behaviors\/.*|game)\.[cm]?[jt]sx?$/i.test(path))
    .slice(0, 128)
  return { id: session.buildId, hash: session.hash, scene: session.scene, revision: session.replayScene, sources }
}

export function setCheckSpeed(speed: 1 | 1.5 | 2): void {
  if (session?.owner === 'check') post(session, { type: 'check-speed', speed })
}

export function checkHasSave(): boolean {
  return session?.owner === 'check' && !!session.checkSave
}

function running(): PlaySession | null {
  return session && session.started ? session : null
}

/** Tile maps changed in the editor reach the running or paused game (./tilemap-changes.ts). */
let tilemapLink: TilemapLink | null = null

function pause(): void {
  const current = running()
  if (!current || playStore.getState().status !== 'playing') return
  post(current, { type: 'pause' })
  playStore.setState({ status: 'paused' })
  // Pausing is changing: the game answers picks and outlines what is selected (play/edit).
  startEditing()
}

function resume(): void {
  const current = running()
  if (!current || playStore.getState().status !== 'paused') return
  // Drags end (kept), the game drops outlines and the Look around camera, then runs on.
  endEditing()
  post(current, { type: 'resume' })
  playStore.setState({ status: 'playing' })
  focusPlayFrame()
}

function step(): void {
  const current = running()
  if (!current || playStore.getState().status !== 'paused') return
  post(current, { type: 'step' })
}

function clearConsole(): void {
  pending = []
  // Build errors describe the code as it is now; they stay until the next build.
  playStore.setState((state) => removeConsole(state, (entry) => entry.source !== 'build'))
}

function sendInput(events: SyntheticInput[]): void {
  const current = running()
  if (!current || !Array.isArray(events) || events.length === 0) return
  post(current, { type: 'input', events: events.slice(0, MAX_INPUT_EVENTS) })
}

let comparing: {
  session: PlaySession
  id: number
  timer: ReturnType<typeof setTimeout>
  resolve: (value: QualityComparison | null) => void
} | null = null

function finishComparison(result: QualityComparison | null): void {
  const request = comparing
  if (!request) return
  comparing = null
  clearTimeout(request.timer)
  request.resolve(result)
}

/** At most one diagnostic draw at a time. Never disrupt recorded checks. */
export function compareGameQuality(): Promise<QualityComparison | null> {
  const current = running()
  if (!current || current.closing || current.owner === 'check' || comparing) return Promise.resolve(null)
  const id = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => finishComparison(null), 5000)
    comparing = { session: current, id, timer, resolve }
    post(current, { type: 'compare-quality', requestId: id })
  })
}

type CanvasImage = Extract<GameMessage, { type: 'capture' }>['image']
const captures = new Map<number, { session: PlaySession; resolve: (image: CanvasImage) => void; timer: ReturnType<typeof setTimeout> }>()

/**
 * The running game's canvas as the game draws it (no HTML over it). Used when a picture of the window
 * comes out empty: a covered or minimized window is not composited, but the game still renders.
 */
export function captureGameCanvas(maxSize: number, size?: ViewSize): Promise<CanvasImage> {
  const current = running()
  if (!current) return Promise.resolve(null)
  const requestId = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      captures.delete(requestId)
      resolve(null)
    }, CANVAS_CAPTURE_TIMEOUT_MS)
    captures.set(requestId, { session: current, resolve, timer })
    post(current, { type: 'capture', requestId, maxSize, ...(size ? { size } : {}) })
  })
}

type PictureAnswer = { size: ViewSize; boxes: UiBox[] }
const pictures = new Map<number, { session: PlaySession; resolve: (answer: PictureAnswer | null) => void; timer: ReturnType<typeof setTimeout> }>()

/** Tells the game its page is about to get another size for a picture (null: the panel's again). Resolves once it is drawn like that; null when it does not answer. */
export function layOutGame(size: ViewSize | null, home: ViewSize): Promise<PictureAnswer | null> {
  const current = running()
  if (!current) return Promise.resolve(null)
  const requestId = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pictures.delete(requestId)
      resolve(null)
    }, CANVAS_CAPTURE_TIMEOUT_MS)
    pictures.set(requestId, { session: current, resolve, timer })
    post(current, { type: 'picture', requestId, size, home })
  })
}

const placements = new Map<number, { session: PlaySession; resolve: (lines: string[] | null) => void; timer: ReturnType<typeof setTimeout> }>()

/** The placement lint of the running game's scene (runtime/placement.ts); null when the game did not answer. */
export function placementLines(): Promise<string[] | null> {
  const current = running()
  if (!current) return Promise.resolve(null)
  const requestId = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      placements.delete(requestId)
      resolve(null)
    }, PLACEMENT_TIMEOUT_MS)
    placements.set(requestId, { session: current, resolve, timer })
    post(current, { type: 'placement', requestId })
  })
}

const hands = new Map<number, { session: PlaySession; resolve: (answer: { ok: boolean; said: string }) => void; timer: ReturnType<typeof setTimeout> }>()

/** Asks the running game's hands for something (runtime/edit/hands.ts): the pointer, turning the view, code run in the game. */
export function askHands(ask: HandsAsk, timeoutMs = 15_000): Promise<{ ok: boolean; said: string }> {
  const current = running()
  if (!current) return Promise.resolve({ ok: false, said: 'The game is not running.' })
  const requestId = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      hands.delete(requestId)
      resolve({ ok: false, said: `The game did not answer within ${Math.round(timeoutMs / 1000)} s (it may still be busy with it).` })
    }, timeoutMs)
    hands.set(requestId, { session: current, resolve, timer })
    post(current, { type: 'hands', requestId, ask })
  })
}

const reaches = new Map<number, { session: PlaySession; resolve: (facts: ReachFacts | null) => void; timer: ReturnType<typeof setTimeout> }>()

/** What a person can't reach by hand in the running game (runtime/reach.ts); null when none runs or it did not answer. */
export function reachFacts(): Promise<ReachFacts | null> {
  const current = running()
  if (!current) return Promise.resolve(null)
  const requestId = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      reaches.delete(requestId)
      resolve(null)
    }, 4000)
    reaches.set(requestId, { session: current, resolve, timer })
    post(current, { type: 'reach', requestId })
  })
}

/**
 * The navmesh over the running game's frames: "user" from Play menu › Show walkable area (kept for later
 * sessions), "capture" for a moment while Claude takes a "navmesh" picture. False when no game runs.
 */
export function setGameNavmesh(on: boolean, source: 'user' | 'capture'): boolean {
  if (source === 'user') useWalkableView.setState({ shown: on })
  else setWalkableForCapture(on)
  const current = running()
  if (!current) return false
  post(current, { type: 'navmesh', on: walkableWanted() })
  return true
}

/** Plays a scene transition in the running game on the scene as it is ("Try it", play_game's transition). False when no game runs. */
export function tryGameTransition(transition: unknown): boolean {
  const current = running()
  if (!current) return false
  post(current, { type: 'try-transition', transition })
  return true
}

/** Collider outlines over the running game's frames (a "colliders" picture), or off again. */
export function setGameOutlines(on: boolean, tiles = true): boolean {
  const current = running()
  if (!current) return false
  post(current, { type: 'outlines', on, tiles })
  return true
}

/** A picture can still be useful when the game is busy. Never wait a full snapshot timeout for hints. */
export async function captureSubjects() {
  return (await snapshot(undefined, undefined, true))?.subjects ?? []
}

function snapshot(watch?: string[], reading?: SnapshotReading, subjectsOnly = false): Promise<GameSnapshot | null> {
  const current = running()
  if (!current) return Promise.resolve(null)
  const requestId = ++snapshotId
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      snapshots.delete(requestId)
      resolve(null)
    }, subjectsOnly ? 100 : current.owner === 'check' ? CHECK_SNAPSHOT_TIMEOUT_MS : SNAPSHOT_TIMEOUT_MS)
    snapshots.set(requestId, { session: current, resolve, timer })
    post(current, { type: 'snapshot', requestId, ...(watch?.length ? { watch } : {}), ...(reading ? { reading } : {}), ...(subjectsOnly ? { subjectsOnly } : {}) })
  })
}

// --- live controls ------------------------------------------------------------

/**
 * The game reads controls.json when it boots, but the editor may know newer
 * controls (an edit not saved yet), so it answers "ready" with them; the game
 * keeps them until its runtime exists. When the project uses the defaults
 * (no file, nothing edited) the game already has the same thing.
 */
export function controlsForReady(state: { doc: ControlsDoc; exists: boolean }): ControlsDoc | null {
  return state.exists || state.doc !== DEFAULT_CONTROLS ? state.doc : null
}

function sendControlsOnReady(target: PlaySession): void {
  const controls = controlsForReady(controlsStore.getState())
  if (controls) post(target, { type: 'set-controls', controls })
  // The editor's sliders may be newer than the saved file.
  const sliders = slidersStore.getState()
  if (sliders.connected && !sliders.loading) post(target, { type: 'set-sliders', sliders: sliders.doc })
  sendTuningOnReady(target)
  // Every table and inventory as the editor has them: tables made since the game code was built are there too.
  for (const entry of Object.values(gameDataStore.getState().files)) if (entry.doc) post(target, { type: 'set-data', path: entry.path, doc: entry.doc })
  // Play menu › Show walkable area, kept from earlier Play.
  if (walkableWanted()) post(target, { type: 'navmesh', on: true })
  // The editor's mute (the speaker in the status bar).
  post(target, { type: 'set-audio', muted: useSoundSettings.getState().muted })
  // The editor and the isolated Play page have separate storage. Share only built-in
  // sheets already drawn for this scene, once per frame even if it repeats ready.
  if (!target.sentKitPreview) {
    target.sentKitPreview = true
    const scene = sceneStore.getState()
    if (scene.doc && scene.path === target.scene) {
      // Let Play begin its own cache lookup while physics and WebGL start.
      // Recheck before sharing any pixels, even when we just sent the hint.
      const atlas = openingAtlas(target.scene)
      if (atlas) post(target, { type: 'atlas-hint', look: atlas.look, view: atlas.view, key: atlasPreviewKey(atlas.look, atlas.view) })
      const preview = kitPreview(scene.doc.entities)
      if (preview) post(target, { type: 'kit-preview', preview })
    }
  }
  // The player's settings from earlier Play (before the save: the game starts once the save is here).
  post(target, { type: 'set-settings', data: projectPath && target.owner !== 'check' ? readPlaySettings(projectPath) : null })
  // The project's saved progress from earlier Play (the game waits for it before it starts).
  const data = target.owner === 'check' ? target.checkSave : projectPath ? readPlaySave(projectPath, target.owner) : null
  post(target, { type: 'set-save', data })
}

// --- live parameter edits ---------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/** `set-params` messages for behavior parameter overrides that differ between two versions of a scene. */
export function paramChanges(before: SceneDoc, after: SceneDoc): Extract<HostMessage, { type: 'set-params' }>[] {
  if (before.entities === after.entities) return []
  const previous = new Map(before.entities.map((entity) => [entity.id, entity]))
  const changes: Extract<HostMessage, { type: 'set-params' }>[] = []
  for (const entity of after.entities) {
    const old = previous.get(entity.id)
    if (!old || old === entity) continue
    const was = (old.components as Record<string, unknown>)[BEHAVIORS_KEY]
    const next = (entity.components as Record<string, unknown>)[BEHAVIORS_KEY]
    if (was === next || !isRecord(was) || !isRecord(next)) continue
    for (const [behavior, params] of Object.entries(next)) {
      const oldParams = was[behavior]
      if (oldParams === undefined || oldParams === params || !isRecord(params) || sameJson(oldParams, params)) continue
      changes.push({ type: 'set-params', entityId: entity.id, behavior, params })
    }
  }
  return changes
}

/** `set-path` messages for Paths whose points or settings differ between two versions of a scene. */
export function pathChanges(before: SceneDoc, after: SceneDoc): Extract<HostMessage, { type: 'set-path' }>[] {
  if (before.entities === after.entities) return []
  const previous = new Map(before.entities.map((entity) => [entity.id, entity]))
  const changes: Extract<HostMessage, { type: 'set-path' }>[] = []
  for (const entity of after.entities) {
    const old = previous.get(entity.id)
    if (!old || old === entity) continue
    const was = (old.components as Record<string, unknown>).path
    const next = (entity.components as Record<string, unknown>).path
    if (was === next || next === undefined || sameJson(was, next)) continue
    changes.push({ type: 'set-path', entityId: entity.id, path: next })
  }
  return changes
}

/** `set-sequence` messages for sequences whose keys or settings changed, or that were added or removed, between two versions of a scene. */
export function sequenceChanges(before: SceneDoc, after: SceneDoc): Extract<HostMessage, { type: 'set-sequence' }>[] {
  if (before.entities === after.entities) return []
  const previous = new Map(before.entities.map((entity) => [entity.id, entity]))
  const changes: Extract<HostMessage, { type: 'set-sequence' }>[] = []
  for (const entity of after.entities) {
    const old = previous.get(entity.id)
    if (!old || old === entity) continue
    const was = (old.components as Record<string, unknown>).sequence
    const next = (entity.components as Record<string, unknown>).sequence
    if (was === next || sameJson(was, next)) continue
    changes.push({ type: 'set-sequence', entityId: entity.id, sequence: next ?? null })
  }
  return changes
}

/** `set-joint` messages for joints whose settings changed, or that were added or removed, between two versions of a scene. */
export function jointChanges(before: SceneDoc, after: SceneDoc): Extract<HostMessage, { type: 'set-joint' }>[] {
  if (before.entities === after.entities) return []
  const previous = new Map(before.entities.map((entity) => [entity.id, entity]))
  const changes: Extract<HostMessage, { type: 'set-joint' }>[] = []
  for (const entity of after.entities) {
    const old = previous.get(entity.id)
    if (!old || old === entity) continue
    const was = (old.components as Record<string, unknown>).joint
    const next = (entity.components as Record<string, unknown>).joint
    if (was === next || sameJson(was, next)) continue
    // Custom data kept under "joint" by old projects is no joint: left alone.
    if (!looksLikeJoint(was) && !looksLikeJoint(next)) continue
    changes.push({ type: 'set-joint', entityId: entity.id, joint: looksLikeJoint(next) ? next : null })
  }
  return changes
}

// --- lifecycle --------------------------------------------------------------

function onProjectChanged(path: string | null): void {
  stop()
  cancelInspect()
  generation++
  pending = []
  projectPath = path
  setSavedProgressProject(path)
  // Another project: the last run's event trace goes.
  beginTraceRun(null)
  lastAppliedBuild = null
  latestOk = null
  inspectedHash = undefined
  inspectedShape = null
  resetLiveNumbers()
  resolveInspectWaiters()
  playStore.setState({
    buildStatus: path ? 'building' : 'idle',
    build: null,
    behaviors: [],
    behaviorsLoaded: false,
    console: [],
    errorCount: 0,
    warningCount: 0,
    stats: null,
    pointerLocked: false,
  })
  if (!path) return
  // The project opened in the main process before this store heard about it; catch up with its build.
  const myGeneration = generation
  void bridge.invoke('game:build').then((info) => {
    if (info && myGeneration === generation) applyBuild(info)
    return bridge.invoke('game:types')
  }).then((types) => {
    if (myGeneration === generation) applyTypes(types ?? null)
  }, () => undefined)
}

const actions: PlayActions = { start, stop, restart, pause, resume, step, clearConsole, sendInput, snapshot }

export function startController(): { actions: PlayActions; stop: () => void } {
  const unsubscribers: Array<() => void> = []
  // Changing the paused game: the session talks to the game through this controller's frame.
  bindEditSession({
    post: (message) => {
      const current = running()
      if (!current) return false
      post(current, message)
      return true
    },
  })
  unsubscribers.push(() => bindEditSession(null))
  // Live numbers: values written in the code, changed in the running game (live-numbers/store.ts).
  connectLiveGame({
    post: (message) => {
      const current = running()
      if (!current) return false
      post(current, message)
      return true
    },
    restartGame: () => void restartAfterChange('live'),
  })
  unsubscribers.push(() => connectLiveGame(null))
  unsubscribers.push(startLiveNumbers())
  unsubscribers.push(watchHistory())
  window.addEventListener('message', onWindowMessage)
  unsubscribers.push(() => window.removeEventListener('message', onWindowMessage))
  unsubscribers.push(bridge.on('game:buildStarted', (event) => {
    if (event.projectPath === projectPath) playStore.setState({ buildStatus: 'building' })
  }))
  unsubscribers.push(bridge.on('game:built', (info) => applyBuild(info)))
  unsubscribers.push(bridge.on('game:types', (info) => applyTypes(info)))
  unsubscribers.push(projectStore.subscribe((state, previous) => {
    if (state.project !== previous.project) onProjectChanged(state.project?.path ?? null)
  }))
  // Controls edited while playing (Controls screen, an agent editing controls.json) apply at once.
  unsubscribers.push(controlsStore.subscribe((state, previous) => {
    if (session && state.doc !== previous.doc) post(session, { type: 'set-controls', controls: state.doc })
  }))
  // The editor's mute applies to a running game at once.
  unsubscribers.push(useSoundSettings.subscribe((state, previous) => {
    if (session && state.muted !== previous.muted) post(session, { type: 'set-audio', muted: state.muted })
  }))
  // Sliders moved while playing (by the user or the AI): the game applies what moved.
  unsubscribers.push(slidersStore.subscribe((state, previous) => {
    if (session && state.connected && (state.doc !== previous.doc || state.dragging !== previous.dragging)) post(session, { type: 'set-sliders', sliders: state.doc, live: state.dragging !== null })
  }))
  unsubscribers.push(watchTuning())
  // Tile maps changed in the editor (settings, painting, undo, Claude, the file on disk): the game's maps follow at once.
  tilemapLink = linkTilemapsToGame(
    (message) => {
      const current = running()
      if (current) post(current, message)
    },
    () => (running() ? 'live' : session || playStore.getState().status === 'starting' ? 'hold' : 'none'),
  )
  unsubscribers.push(() => {
    tilemapLink?.dispose()
    tilemapLink = null
  })
  unsubscribers.push(playStore.subscribe((state, previous) => {
    if (state.status !== previous.status) tilemapLink?.flush()
  }))
  // UI documents changed by hand (the paused game's handles, Preview screens, undo): the game draws them again at once.
  unsubscribers.push(uiDocsStore.subscribe((state, previous) => {
    if (!session || state.docs === previous.docs) return
    for (const [path, entry] of Object.entries(state.docs)) {
      if (entry.doc && entry.doc !== previous.docs[path]?.doc) post(session, { type: 'set-ui-doc', path, doc: entry.doc })
    }
  }))
  // Game data changed (the Data screen, undo, Claude's writes): game.data and inventories follow at once.
  unsubscribers.push(gameDataStore.subscribe((state, previous) => {
    if (!session || state.files === previous.files) return
    for (const [path, entry] of Object.entries(state.files)) {
      if (entry.doc && entry.doc !== previous.files[path]?.doc) post(session, { type: 'set-data', path, doc: entry.doc })
    }
    for (const path of Object.keys(previous.files)) if (!state.files[path]) post(session, { type: 'set-data', path, doc: null })
  }))
  unsubscribers.push(sceneStore.subscribe((state, previous) => {
    const current = session
    if (!current) return
    const gameScene = pauseEditStore.getState().gameScene ?? current.scene
    if (state.path !== previous.path) {
      // Another scene was opened (or the scene was closed); the one the game is in now keeps it running ("Open it here").
      if (state.path !== gameScene) stop()
      else liveBridge.reset()
      return
    }
    if (state.path !== gameScene || !current.started || !state.doc || !previous.doc) return
    // Objects, transforms and components (play/edit/bridge.ts); also the end of a drag, which changes no document.
    if (state.doc.entities !== previous.doc.entities) {
      const was = new Map(previous.doc.entities.map((e) => [e.id, e.transform]))
      noteMovers(state.doc.entities.filter((e) => was.get(e.id) !== e.transform).map((e) => e.id), userChange(state, previous) !== false)
    }
    liveBridge.sceneChanged(previous.doc, state.doc, state.gestureBase !== null, previous.gestureBase !== null)
    if (state.doc !== previous.doc) sendSettings(current, previous.doc, state.doc)
  }))
  // Art changed on disk (a pixel document re-exported, an image replaced): the running game reloads those sprites.
  // Terrain tiles too (a stroke or an agent edit while playing): the game reloads those tiles and their colliders.
  let changedArt: string[] = []
  let artTimer: ReturnType<typeof setTimeout> | null = null
  unsubscribers.push(bridge.on('project:fileChanged', (event) => {
    // Code files shown with their live numbers are read again (one listener for both: the bridge's are counted).
    liveFileChanged(event)
    const terrainFile = isTerrainPath(event.path) || /\.terrain[\\/][hpco]-\d+-\d+\.bin$/.test(event.path)
    // Material files too (a slider moving a material's roughness or color).
    const materialFile = event.path.toLowerCase().endsWith('.material.json')
    // Effect files too (a Particles setting changed by hand or by the AI): the game's effects take it at once.
    const effectFile = event.path.toLowerCase().endsWith('.effect.json')
    // Sounds too (the AI rewrote a recipe): the game renders it again.
    // (Songs come from the song service below, once their new audio is there.)
    const soundFile = isSoundPath(event.path) || isAudioPath(event.path) || event.path.replaceAll('\\', '/') === SOUND_BOOK_FILE
    // UI documents too (Claude rewrote a menu): the game's screens reload them (runtime/ui-doc/screens.ts).
    const uiFile = event.path.toLowerCase().endsWith('.ui.json')
    // The game palette too (its colors changed by hand or by Claude): the game draws its built-in art again.
    // Reusable objects too: copies the game made follow (runtime/follow-original.ts), new ones are made from the new version.
    const objectFile = isObjectPath(event.path)
    const paletteFile = event.path.replaceAll('\\', '/') === PALETTE_FILE
    if (!session || event.isDirectory || !(isImagePath(event.path) || isSpriteSheetPath(event.path) || terrainFile || materialFile || effectFile || soundFile || uiFile || objectFile || paletteFile)) return
    changedArt.push(event.path.replaceAll('\\', '/'))
    artTimer ??= setTimeout(() => {
      artTimer = null
      const paths = [...new Set(changedArt)]
      changedArt = []
      if (session) post(session, { type: 'files-changed', paths })
    }, 60)
  }))
  unsubscribers.push(whenSongReady((path) => {
    if (session) post(session, { type: 'files-changed', paths: [path] })
  }))
  const project = projectStore.getState().project
  if (project) onProjectChanged(project.path)
  return {
    actions,
    stop: () => {
      latestOk = null
      stop()
      cancelInspect()
      for (const unsubscribe of unsubscribers) unsubscribe()
    },
  }
}

// --- the Tuning panel (buttons, screen filters, what the game did to a slider) ------

function filtersMessage(): HostMessage {
  return { type: 'set-filters', filters: drawableFilters() }
}

/** The editor's screen filters (newer than the files the build listed) go to a starting game. */
function sendTuningOnReady(target: PlaySession): void {
  if (filtersStore.getState().connected) post(target, filtersMessage())
}

/** Screen filters changed while playing (a slider, the Look, the AI): the game takes them at once. */
function watchTuning(): () => void {
  return filtersStore.subscribe((state, previous) => {
    if (session && state.filters !== previous.filters) post(session, filtersMessage())
  })
}

function tuningFromGame(message: Extract<ParsedGameMessage, { type: 'slider-set' | 'slider-fought' }>): void {
  if (message.type === 'slider-set') noteGameValue(message.id, message.value)
  else noteFight(message.id, message.target, message.note)
}

/** What pressing a button did: how many `onPress` handlers ran (0: nothing listens; null: the game did not answer in time). */
export interface ButtonPress {
  handlers: number | null
  failed: string[]
}

const pressWaiters: { id: string; session: PlaySession; done: (r: ButtonPress) => void }[] = []

/** Presses a Tuning panel button in the running game (also while paused). Null when no game runs. */
export function pressSliderButton(id: string, timeoutMs = 1500): Promise<ButtonPress> | null {
  const current = running()
  if (!current) return null
  return new Promise<ButtonPress>((resolve) => {
    const waiter = { id, session: current, done: (r: ButtonPress) => { clearTimeout(timer); resolve(r) } }
    const timer = setTimeout(() => {
      const at = pressWaiters.indexOf(waiter)
      if (at >= 0) pressWaiters.splice(at, 1)
      resolve({ handlers: null, failed: [] })
    }, timeoutMs)
    pressWaiters.push(waiter)
    post(current, { type: 'slider-press', id })
  })
}

/** For agent tools: the current play session's build id, or null. */
export function currentSession(): { buildId: number; hash: string | null; scene: string; started: boolean; firstError?: string } | null {
  return session ? { buildId: session.buildId, hash: session.hash, scene: session.scene, started: session.started, firstError: session.firstError } : null
}

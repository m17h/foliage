import { join } from 'node:path'
import { app, shell } from 'electron'
import type { AgentConversationRecord, AgentEvent, AgentReplyReport, AgentRestoreRequest, AgentUsage } from '../../shared/agent'
import type { Result } from '../../shared/project'
import { emit, handle } from '../context'
import { invokeEngine } from '../engine-rpc'
import { playUsage } from '../game/play-usage'
import { DEV_SEAMS } from '../dev-seams'
import { getCurrentProject, onCurrentProjectChanged } from '../project/state'
import { agentConnections } from '../connections'
import { readGuideContext } from './art-guide'
import { AgentHost } from './host'
import { CodexToolCheck } from './codex-check'
import { CodexLogin, profileClient } from './codex-profile'
import { ClaudeLogin } from './claude-login'
import { CodexDiscovery, findCodex } from './codex-discovery'
import { CheckpointError, CheckpointManager, projectCheckpointDir, type RestoreScope } from './checkpoints'
import { ConversationStore } from './conversation-store'
import { replyLedger } from './reply-ledger'
import { pruneReviews, writeReviewFiles } from './review-files'
import { pruneRefused } from './scene-lock-guard'
import { editorWriteSeq, pathKey } from '../project/editor-writes'
import { agentExperiments, currentHome, registerExperimentsIpc, shutdownExperiments } from '../experiments'
import { syncPackages } from '../project/packages'
import { samePath } from '../experiments/registry'

/** Local listeners of agent events (the development live benchmark); the chat panel gets them over IPC. */
const listeners = new Set<(event: AgentEvent) => void>()
/** Restore points of each project (checkpoints.ts), in the app's user data; created on first use, after userData has its final location. */
let checkpointManager: CheckpointManager | null = null
const checkpoints = () => (checkpointManager ??= new CheckpointManager(join(app.getPath('userData'), 'checkpoints'), {
  // A file too large to keep a copy of is never deleted outright: it goes to the system trash.
  trash: (path) => shell.trashItem(path),
}))
/** Each project's kept conversations (conversation-store.ts), by its folder under the app's user data. */
const conversationStores = new Map<string, ConversationStore>()
function conversationsOf(projectDir: string): ConversationStore {
  const dir = projectCheckpointDir(join(app.getPath('userData'), 'conversations'), projectDir)
  let store = conversationStores.get(dir)
  if (!store) conversationStores.set(dir, (store = new ConversationStore(dir)))
  return store
}
/** A project folder's restore points (the game's, or an experiment copy's). */
export const checkpointStore = (projectDir: string) => checkpoints().for(projectDir)
// A live provider benchmark uses disposable editor settings and games but
// must check the same sign-in as Foliage. Never copy the CLI's credentials.
const accountRoot = () => DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_SHOT &&
  !process.env.FOLIAGE_AUTOMATION && process.env.FOLIAGE_SCRIPTED_ONLY !== '1' &&
  process.env.FOLIAGE_LIVE_AGENT === '1' && process.env.FOLIAGE_LIVE_CODEX_PROFILE === '1'
  ? join(app.getPath('appData'), 'Foliage') : app.getPath('userData')
// Conversations belong to the open game, also while one of its experiments is in view (main/experiments).
const agents = new AgentHost({ readGuideContext, emit: (event) => { emit('agent:event', event); for (const listener of listeners) listener(event) }, invokeEngine, getProjectDir: currentHome, connections: agentConnections,
  experiments: agentExperiments,
  async codexClient(project, threadId) {
    const file = await findCodex()
    if (!file) throw Error('Codex not installed')
    return profileClient(accountRoot(), file, project, threadId)
  },
  trashFile: (path) => shell.trashItem(path),
  checkpoints: { create: async (projectDir) => (await checkpoints().for(projectDir).create('before-reply')).id } })
/** The game, or for a conversation of an experiment, its copy. */
const projectOf = (experiment?: string | null): string | null => (experiment ? agentExperiments.dirOf(experiment) : currentHome())
const profile = (file: string) => profileClient(accountRoot(), file)
const accountPeer = (file: string) => profile(file).peer
const codex = new CodexDiscovery(accountPeer)
const codexTools = new CodexToolCheck(profile)
const codexLogin = new CodexLogin(accountPeer, url => shell.openExternal(url))
const claudeLogin = new ClaudeLogin({
  executable: async () => (await agents.status(false)).executablePath,
  confirm: () => agents.status(true),
  busy: () => agents.busy(),
  browse: (url) => shell.openExternal(url),
})
let registered = false
let projectReset: Promise<void> = Promise.resolve()
/** A restore in progress: a new message waits for it. */
let restoring: Promise<unknown> = Promise.resolve()

const checkpointFailure = (error: unknown): { ok: false; error: string } => ({ ok: false, error: error instanceof CheckpointError
  ? error.message : `Couldn't read the restore point: ${error instanceof Error ? error.message : String(error)}` })
const paths = (v: unknown, max = 20_000): v is string[] => Array.isArray(v) && v.length <= max && v.every((p) => typeof p === 'string' && p.length < 2000)
const isRestoreRequest = (r: unknown): r is AgentRestoreRequest => {
  const o = r as Partial<Record<keyof AgentRestoreRequest, unknown>> | null
  const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length < 100
  const seen = o?.seen
  return !!o && id(o.target) && id(o.from) && (o.to === null || id(o.to)) && (o.expected === null || id(o.expected)) &&
    (o.reply === undefined || o.reply === null || id(o.reply)) && (o.include === undefined || paths(o.include)) &&
    (o.redo === undefined || typeof o.redo === 'boolean') && (o.experiment === undefined || o.experiment === null || id(o.experiment)) &&
    (seen === undefined || seen === null || (typeof seen === 'object' && Object.values(seen).every((v) => v === null || typeof v === 'string')))
}
const replyReport = (r: unknown): AgentReplyReport | null => {
  const o = r as Partial<Record<keyof AgentReplyReport, unknown>> | null
  if (!o || typeof o.turnId !== 'string' || o.turnId.length >= 100 || !(o.ai === null || paths(o.ai)) || !paths(o.user) || !(o.others === undefined || paths(o.others))) return null
  const actions: Record<string, string[]> = {}
  if (o.actions && typeof o.actions === 'object') {
    for (const [id, files] of Object.entries(o.actions as Record<string, unknown>).slice(0, 5000)) if (id.length < 200 && paths(files)) actions[id] = files
  }
  return { turnId: o.turnId, ai: o.ai, user: o.user, others: o.others ?? [], actions }
}
/**
 * Which files a restore covers: those Claude changed in the reply (reply-ledger.ts), others
 * offered as conflicts; bringing an undone reply back covers exactly what the undo put back.
 * No reply: every changed file (development tools only).
 */
function scopeOf(request: AgentRestoreRequest): RestoreScope | undefined {
  const reply = request.reply
  if (!reply) return undefined
  const undone = request.redo ? replyLedger.undone(reply) : null
  if (undone) {
    const keys = new Set(undone.map(pathKey))
    return (changed) => ({ claude: changed.filter((p) => keys.has(pathKey(p))), conflicts: [], kept: [] })
  }
  return (changed, existed) => replyLedger.scope(reply, changed, existed)
}
async function withCheckpoints<T>(dir: string | null, run: (store: ReturnType<CheckpointManager['for']>) => Promise<T>): Promise<Result<T>> {
  if (!dir) return { ok: false, error: 'Open a project first.' }
  try { return { ok: true, value: await run(checkpoints().for(dir)) } } catch (error) { return checkpointFailure(error) }
}

export function registerAgentIpc(): void {
  if (registered) return
  registered = true
  // Each reply's actions are kept next to the project's restore points (they outlive a restart).
  replyLedger.configure((projectDir) => join(checkpoints().for(projectDir).dir, 'replies'))
  registerExperimentsIpc({
    checkpoints: checkpointStore, working: (dir) => agents.working(dir), busy: (dir) => agents.busy(dir),
    async replyCopy(home, request) {
      if (!isRestoreRequest(request) || !request.reply || !request.to || request.redo || request.experiment) {
        throw new Error('Choose a completed reply in your main game.')
      }
      await replyLedger.load(home, request.reply)
      return { from: request.from, to: request.to, scope: scopeOf(request)! }
    },
  })
  let home = currentHome()
  onCurrentProjectChanged(() => {
    // Going between the game and its experiments keeps every conversation; another game stops them.
    const next = currentHome()
    if (next === home || (next && home && samePath(next, home))) return
    home = next
    projectReset = projectReset.then(() => agents.shutdown()).catch(() => undefined)
    // Old refused versions of scenes go (the newest few and the last week's stay).
    const project = getCurrentProject()
    if (project) {
      void pruneRefused(project.path).catch(() => undefined)
      void pruneReviews(project.path).catch(() => undefined)
    }
  })
  handle('agent:loginClaude', () => claudeLogin.start())
  handle('agent:cancelClaudeLogin', () => claudeLogin.cancel())
  handle('agent:openClaudeLogin', () => claudeLogin.open())
  handle('agent:claudeLoginCode', (code) => claudeLogin.code(code))
  handle('agent:logoutCodex', async () => {
    if (agents.busy()) return { ok: false, error: 'Wait for active replies to finish before signing out.' }
    return codexLogin.signOut()
  })
  handle('agent:loginCodex', () => codexLogin.start())
  handle('agent:cancelCodexLogin', () => codexLogin.cancel())
  handle('agent:checkCodexTools', () => codexTools.run())
  handle('agent:getStatus', (refresh, checkCodex) => Promise.all([
    agents.status(refresh === true), codex.status(checkCodex === true),
  ]))
  handle('agent:send', async (request) => {
    try {
      await projectReset
      await restoring
      return await agents.send(request)
    } catch { return { ok: false, error: 'The agent host could not accept this message.' } }
  })
  handle('agent:steer', async (request) => {
    try { return await agents.steer(request) } catch { return { ok: false, error: 'The agent host could not accept this message.' } }
  })
  handle('agent:userEdits', (threadId, lines) => { if (typeof threadId === 'string') agents.userEdits(threadId, lines) })
  handle('agent:prepareReview', async (checkpoint, files) => {
    const project = currentHome()
    if (!project || typeof checkpoint !== 'string' || !paths(files, 100)) return null
    try { return await writeReviewFiles(project, files, (path) => checkpoints().for(project).read(checkpoint, path)) } catch { return null }
  })
  handle('agent:listConversations', async () => {
    const project = currentHome()
    return project ? conversationsOf(project).list() : []
  })
  handle('agent:readConversation', async (id) => {
    const project = currentHome()
    return project && typeof id === 'string' ? conversationsOf(project).read(id) : null
  })
  handle('agent:saveConversation', async (project, record) => {
    if (typeof project === 'string' && project) await conversationsOf(project).save(record as AgentConversationRecord)
  })
  handle('agent:deleteConversation', async (project, id) => {
    if (typeof project === 'string' && project && typeof id === 'string') await conversationsOf(project).delete(id)
  })
  handle('agent:interrupt', async (id) => { await agents.interrupt(id).catch(() => undefined) })
  handle('agent:respondPermission', (response) => { agents.respondPermission(response) })
  handle('agent:disposeThread', async (id) => { await agents.disposeThread(id).catch(() => undefined) })
  // "Undo Claude's changes": the renderer saves a checkpoint after each reply (once its own edits are written),
  // asks what a restore would change, then restores. Never while Claude works: files would change under it.
  // With the reply's report (what the editor changed for Claude, and for the user by hand), `changed` counts Claude's files.
  handle('agent:saveCheckpoint', async (since, rawReport) => {
    const report = replyReport(rawReport)
    try {
      return await withCheckpoints((report && agents.cwdOfTurn(report.turnId)) ?? currentHome(), async (store) => {
        const seq = editorWriteSeq()
        const saved = await store.create('after-reply')
        if (report) replyLedger.finish(report.turnId, seq, report.ai ? { ai: report.ai, user: report.user, others: report.others, actions: report.actions } : null)
        let changed = 0
        if (typeof since === 'string' && (await store.has(since))) {
          if (report) {
            const scope = await store.scopedChanges(since, saved.id, (paths, existed) => replyLedger.scope(report.turnId, paths, existed))
            changed = scope.claude.length + scope.conflicts.length
          } else changed = (await store.changes(since, saved.id)).length
        }
        return { id: saved.id, changed }
      })
    } finally {
      // The reply is settled: files may be restored again (host.ts `busy`).
      if (report) agents.replyFinished(report.turnId)
    }
  })
  handle('agent:replyFinished', (turnId) => { if (typeof turnId === 'string') agents.replyFinished(turnId) })
  handle('agent:replyActions', async (replyId) => {
    if (typeof replyId !== 'string') return { ok: false, error: 'Invalid reply.' }
    const project = agents.cwdOfTurn(replyId) ?? currentHome()
    if (!project) return { ok: false, error: 'Open a project first.' }
    await replyLedger.load(project, replyId)
    return { ok: true, value: replyLedger.actions(replyId) }
  })
  handle('agent:history', async (home, save) => {
    const current = currentHome()
    if (!current || current !== home || getCurrentProject()?.path !== current) return { ok: false, error: 'Return to your game to see its history.' }
    if (save && agents.busy(current)) return { ok: false, error: 'Wait for active replies to finish first.' }
    return withCheckpoints(current, async (store) => {
      if (save === true) await store.create('manual')
      return store.history()
    })
  })
  handle('agent:historyPicture', (project, id, hash, picture) => {
    if (!project || project !== getCurrentProject()?.path || typeof id !== 'string' || !/^[a-z0-9]+-[a-f0-9]{8}$/.test(id)) return false
    return checkpoints().for(project).picture(id, hash, picture)
  })
  handle('agent:reviewReply', async (request) => {
    if (!isRestoreRequest(request) || !request.reply || !request.to || request.redo) return { ok: false, error: 'This reply has no completed comparison.' }
    const project = projectOf(request.experiment)
    if (!project) return { ok: false, error: 'Open the project containing this reply first.' }
    await replyLedger.load(project, request.reply)
    const scope = scopeOf(request)!
    const after = request.to
    return withCheckpoints(project, async (store) => {
      const review = await store.review(request.from, after, scope)
      for (const file of review.files) if (playUsage.saw(project, file.path)) file.loadedInPlay = true
      return review
    })
  })
  handle('agent:planRestore', async (request) => {
    if (!isRestoreRequest(request)) return { ok: false, error: 'Invalid restore request.' }
    const project = projectOf(request.experiment)
    if (project && request.reply) await replyLedger.load(project, request.reply)
    return withCheckpoints(project, (store) => store.plan(request, scopeOf(request)))
  })
  handle('agent:restore', async (request) => {
    if (!isRestoreRequest(request)) return { ok: false, error: 'Invalid restore request.' }
    const project = projectOf(request.experiment)
    if (agents.busy(project ?? undefined)) return { ok: false, error: 'A reply is still in progress. Wait for it to finish, or press Stop, then try again.' }
    if (project && request.reply) await replyLedger.load(project, request.reply)
    const result = withCheckpoints(project, async (store) => {
      const outcome = await store.restore(request, scopeOf(request))
      // What "Bring them back" restores: exactly what this undo put back.
      if (!outcome.stale && request.reply) replyLedger.setUndone(request.reply, request.redo ? null : outcome.restored)
      // Installed packages follow the restored list, as far as the user agreed to them. If that fails, the next Play tries again or says so (game/service.ts).
      if (!outcome.stale && project && outcome.restored.some((path) => path === 'package.json' || path === 'package-lock.json')) void syncPackages(project).catch(() => undefined)
      return outcome
    })
    restoring = result
    return result
  })
}

/** A reply is running in any game. */
export const repliesRunning = (): boolean => agents.busy()

export async function shutdownAgents(): Promise<void> {
  await projectReset
  await Promise.all([agents.shutdown(), codex.shutdown(), codexTools.shutdown(), codexLogin.cancel(), claudeLogin.cancel()])
  await shutdownExperiments()
  await Promise.all([...conversationStores.values()].map((store) => store.flush()))
}

export interface LiveTurnReport {
  outcome: 'completed' | 'interrupted' | 'error' | 'timeout' | 'refused'
  error: string | null
  wallMs: number
  usage: AgentUsage | null
  /** Every tool call: name, characters of its input, whether it worked. */
  tools: { name: string; title: string; inputChars: number; ok: boolean | null; error?: string }[]
  /** Characters the AI wrote: text to the user, and tool inputs (scripts, files, calls). */
  textChars: number
  inputChars: number
  permissionRequests: number
  /** The model Claude Code reported for the session (null: not reported). */
  model: string | null
}

/**
 * Listens to one thread's events until its turn finishes; asks for outside services are refused
 * (benchmark runs), unless `answerAsks` is false (scripted replies: the UI test answers the card).
 */
function collectTurn(threadId: string, answerAsks = true): { report: LiveTurnReport; finished: Promise<void>; stop: () => void } {
  const report: LiveTurnReport = { outcome: 'error', error: null, wallMs: 0, usage: null, tools: [], textChars: 0, inputChars: 0, permissionRequests: 0, model: null }
  const byCall = new Map<string, LiveTurnReport['tools'][number]>()
  let done!: () => void
  const finished = new Promise<void>((r) => { done = r })
  const listener = (event: AgentEvent): void => {
    if (event.threadId !== threadId) return
    if (event.type === 'session') report.model = event.model ?? report.model
    else if (event.type === 'text-delta') report.textChars += event.text.length
    else if (event.type === 'tool-started') {
      const entry: LiveTurnReport['tools'][number] = { name: event.name.replace(/^mcp__engine__/, ''), title: event.title, inputChars: JSON.stringify(event.input ?? {}).length, ok: null }
      report.inputChars += entry.inputChars
      byCall.set(event.toolCallId, entry)
      report.tools.push(entry)
    } else if (event.type === 'tool-finished') {
      const entry = byCall.get(event.toolCallId)
      if (entry) {
        entry.ok = event.ok
        if (!event.ok) entry.error = event.output.slice(0, 300)
      }
    } else if (event.type === 'permission-request') {
      report.permissionRequests++
      if (answerAsks) agents.respondPermission({ requestId: event.requestId, decision: 'deny', message: 'Benchmark run: no outside services.' })
    } else if (event.type === 'turn-finished') {
      report.outcome = event.outcome
      report.error = event.error
      report.usage = event.usage
      done()
    }
  }
  listeners.add(listener)
  return { report, finished, stop: () => { listeners.delete(listener) } }
}

/** True when the turn finished within `ms`, false on time out. */
async function finishedWithin(finished: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([finished.then(() => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), ms) })])
  } finally { clearTimeout(timer) }
}

/**
 * Development only (the automation step dev:agent, which requires FOLIAGE_LIVE_AGENT=1): ONE real
 * turn through the same provider the chat panel uses (the user's installed Claude Code and their
 * subscription), in the open project, in full-auto mode so nothing waits for a click; asks for
 * outside services that spend credits are refused. Interrupted cleanly at the time limit.
 */
export async function devAgentTurn(text: string, options: { timeoutMs?: number; model?: string | null; scenePath?: string | null } = {}): Promise<LiveTurnReport> {
  const threadId = `live-bench-${Date.now()}`
  const started = Date.now()
  const { report, finished, stop } = collectTurn(threadId)
  try {
    await projectReset
    const accepted = await agents.send({ threadId, provider: 'claude', text, permissionMode: 'auto', model: options.model ?? null,
      context: { scenePath: options.scenePath ?? 'scenes/main.scene.json', selection: [] } })
    if (!accepted.ok) return { ...report, outcome: 'refused', error: accepted.error, wallMs: Date.now() - started }
    if (!(await finishedWithin(finished, options.timeoutMs ?? 1_200_000))) {
      await agents.interrupt(threadId).catch(() => undefined)
      report.outcome = 'timeout'
    }
    return { ...report, wallMs: Date.now() - started }
  } finally {
    stop()
    await agents.disposeThread(threadId).catch(() => undefined)
  }
}

/** A page the dev step runs JavaScript in (the editor window's webContents). */
export interface DevPage { executeJavaScript(code: string, userGesture?: boolean): Promise<unknown> }

/**
 * Development only (the automation step dev:chat, which requires FOLIAGE_LIVE_AGENT=1): ONE real
 * turn sent exactly as the user sends it from the chat panel (window.__foliage.agent: the editor
 * saves first; the turn's editor context and "Undo Claude's changes" bookkeeping included), in the
 * panel's active conversation, so a later dev:chat continues the same conversation. Full-auto
 * mode; asks for outside services are refused; interrupted at the time limit. Resolves once the
 * panel has finished the reply (its restore point saved); that wait is not in `wallMs`.
 */
/**
 * Development only: a turn sent from the chat panel as `devChatTurn` does, whose engine calls are
 * `calls` instead of Claude's (no Claude Code process, nothing spent). It goes through the real
 * reply path: restore points, stamps, the reply ledger, the editor's report. `results`: each call's.
 */
export async function devScriptedChatTurn(page: DevPage, text: string, calls: [string, unknown][]): Promise<LiveTurnReport & { threadId: string | null; results: unknown[] }> {
  agents.scriptResults = []
  agents.scriptNextTurn(calls)
  try {
    const report = await devChatTurn(page, text, { answerAsks: false })
    return { ...report, results: agents.scriptResults }
  } finally {
    // A message the panel refused must not leave its script for a later, real turn.
    agents.clearScripts()
  }
}

/** Development only: replay app-server calls without starting a model. */
/** `helper`: what its sub-agents do, and how long each takes (scripted-codex.ts). */
export async function devScriptCodexTurn(calls: [string, unknown][], helper?: { calls?: [string, unknown][]; waitMs?: number }): Promise<void> {
  const { ScriptedCodex } = await import('./scripted-codex')
  agents.scriptCodexTurn(() => (scriptedCodex = new ScriptedCodex(calls, helper)))
}

let scriptedCodex: import('./scripted-codex').ScriptedCodex | undefined
/** Development only: exactly what each provider would have been sent as the user's messages. */
export function devReceived(): { claude: unknown[]; codex: unknown[] } {
  return { claude: agents.received, codex: (scriptedCodex?.requests ?? []).filter((r) => r.method === 'turn/start' || r.method === 'turn/steer').map((r) => r.params.input) }
}

export function devScriptNextTurn(calls: [string, unknown][]): void {
  agents.scriptNextTurn(calls)
}

/** Development only: what the calls of the last scripted reply returned. */
export function devScriptResults(): unknown[] {
  return agents.scriptResults
}

export async function devChatTurn(page: DevPage, text: string, options: { timeoutMs?: number; model?: string | null; effort?: string | null; answerAsks?: boolean } = {}): Promise<LiveTurnReport & { threadId: string | null }> {
  const started = Date.now()
  const threadId = await page.executeJavaScript(`(() => {
    const agent = window.__foliage && window.__foliage.agent && window.__foliage.agent.getState()
    if (!agent) return null
    agent.setPermissionMode('auto')
    agent.setModel(${JSON.stringify(options.model || null)})
    if (${JSON.stringify(options.effort ?? null)}) agent.setEffort(${JSON.stringify(options.effort ?? null)})
    return agent.activeThreadId
  })()`, true)
  if (typeof threadId !== 'string') {
    return { outcome: 'refused', error: 'The chat panel is not reachable (a build without the dev hooks?).', wallMs: 0, usage: null, tools: [], textChars: 0, inputChars: 0, permissionRequests: 0, model: null, threadId: null }
  }
  const { report, finished, stop } = collectTurn(threadId, options.answerAsks ?? true)
  const idle = '(() => !window.__foliage.agent.getState().threads.some((t) => t.running || t.finishing))()'
  try {
    await projectReset
    const accepted = await page.executeJavaScript(`window.__foliage.agent.getState().send(${JSON.stringify(text)})`, true)
    if (accepted !== true) {
      const notice = await page.executeJavaScript(`(() => { const s = window.__foliage.agent.getState(); const t = s.threads.find((x) => x.id === s.activeThreadId); const n = t && [...t.items].reverse().find((i) => i.kind === 'notice'); return n ? n.text : null })()`, true).catch(() => null)
      return { ...report, outcome: 'refused', error: typeof notice === 'string' ? notice : 'The chat panel did not send the message.', wallMs: Date.now() - started, threadId }
    }
    if (!(await finishedWithin(finished, options.timeoutMs ?? 1_200_000))) {
      await agents.interrupt(threadId).catch(() => undefined)
      report.outcome = 'timeout'
      await finishedWithin(finished, 30_000)
      report.outcome = 'timeout'
    }
    const wallMs = Date.now() - started
    for (let waited = 0; waited < 120_000 && (await page.executeJavaScript(idle, true).catch(() => true)) !== true; waited += 250) {
      await new Promise((r) => setTimeout(r, 250))
    }
    return { ...report, wallMs, threadId }
  } finally {
    stop()
  }
}

import { randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Options, Query, SdkMcpToolDefinition, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { AGENT_EFFORTS, AGENT_PROVIDERS } from '../../shared/agent'
import { MAX_TAG_LABEL, MAX_TAG_PICTURE, MAX_TAGS } from '../../shared/agent-tags'
import type { GuideContext } from './art-guide'
import { CodexFiles } from './codex-files'
import { CodexAccessError } from './codex-errors'
import type { CodexProgram } from './codex-tools'
import { commandTool, SHELL_NAME } from './commands'
import { paintTool } from '../pictures/tool'
import { PACKAGE_TOOL, packageTool } from './package-tool'
import { serviceTools } from './service-tools'
import { CodexTurn } from './codex-turn'
import type { CodexPeer } from './codex-rpc'
import { projectNotes, SERVICE_TOOLS_GUIDE, turnGuides } from './turn-guide'
import type { AgentEvent, AgentPermissionMode, AgentPermissionResponse, AgentSendRequest, AgentSteerRequest, AgentUsage } from '../../shared/agent'
import type { Result } from '../../shared/project'
import { buildAgentSystemGuide } from '../../shared/agent-guide'
import { z } from 'zod'
import { ClaudeDiscovery, childEnvironment, findNode } from './discovery'
import { createEngineServer } from './engine-tools'
import { addUsage, claudeContent, createMappingState, friendlyError, mapMessage, object, plainToolOutput, resultTotals, turnUsage, userPrompt } from './mapping'
import type { UsageTotals } from './mapping'
import { ThreadPermissions } from './permissions'
import { FileWrites } from './file-writes'
import { typeReportAfterChange } from '../game/type-report'
import { SHELL_START_TOOLS, SHELL_TOOLS, ShellFileCheck } from './shell-file-check'
import { replyLedger } from './reply-ledger'
import { BLENDER_TOOL } from '../../shared/blender'
import { editorWriteSeq } from '../project/editor-writes'
import { Conversations, EngineGate, GameLease, engineChanges, engineTargets } from './conversations'
import { conversationTool } from './conversation-tool'
import { isolationOptions } from './session-options'
import type { AgentHostDependencies, AgentProvider, EngineInvoker } from './types'

/** What the user sees in the editor, sent with a message. */
const contextSchema = z.object({
  scenePath: z.string().nullable(),
  selection: z.array(z.object({ id: z.string(), name: z.string() })),
  board: z.object({
    path: z.string().max(500),
    title: z.string().max(200),
    open: z.boolean(),
    cards: z.array(z.object({ id: z.string().max(300), title: z.string().max(300), status: z.string().max(20) })).max(50),
  }).nullable().optional(),
  pixel: z.object({
    path: z.string().max(500),
    size: z.tuple([z.number().int(), z.number().int()]),
    frame: z.number().int().min(0),
    frames: z.number().int().min(1),
    layer: z.object({ id: z.string().max(40), name: z.string().max(80) }).nullable(),
    selectedFrames: z.array(z.number().int().min(0)).max(256).optional(),
    selection: z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() }).optional(),
    animation: z.string().max(60).optional(),
    approved: z.object({ animations: z.array(z.string().max(60)).max(64), frames: z.array(z.number().int().min(0)).max(256) }).optional(),
    lockedByUser: z.array(z.string().max(80)).max(64).optional(),
  }).nullable().optional(),
  character: z.object({
    path: z.string().max(500),
    mode: z.enum(['rest', 'animate']),
    animation: z.string().max(100).optional(),
    frame: z.number().int().min(0).optional(),
    frames: z.number().int().min(0).optional(),
    facing: z.string().max(40).optional(),
    parts: z.array(z.string().max(80)).max(30).optional(),
    frameRange: z.tuple([z.number().int(), z.number().int()]).optional(),
  }).nullable().optional(),
  screen: z.string().max(40).optional(),
  play: z.string().max(40).optional(),
  pausedGame: z.object({
    scene: z.string().max(500),
    selected: z.array(z.object({ id: z.string().max(300), name: z.string().max(300), at: z.tuple([z.number(), z.number(), z.number()]).optional(), startsAt: z.tuple([z.number(), z.number(), z.number()]).optional() })).max(20).optional(),
    spawned: z.object({ id: z.string().max(300), name: z.string().max(300), madeBy: z.string().max(400) }).optional(),
    ui: z.object({ label: z.string().max(300), param: z.string().max(100).optional(), doc: z.string().max(500).optional(), node: z.string().max(200).optional(), madeBy: z.string().max(400).optional() }).optional(),
  }).optional(),
  recent: z.array(z.string().max(200)).max(5).optional(),
  consoleErrors: z.number().int().min(0).optional(),
  undone: z.array(z.object({
    reply: z.number().int().min(1),
    action: z.enum(['undone', 'brought back']),
    files: z.array(z.string().max(500)).max(40),
    more: z.number().int().min(0).optional(),
  })).max(20).optional(),
  handEdits: z.array(z.string().max(300)).max(25).optional(),
  pixelLimit: z.object({
    path: z.string().max(500),
    frames: z.array(z.number().int().min(0)).max(256).nullable(),
    layer: z.object({ id: z.string().max(40), name: z.string().max(80) }).nullable(),
    area: z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().positive(), h: z.number().int().positive() }).nullable(),
  }).nullable().optional(),
}).nullable()
const tagSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(MAX_TAG_LABEL),
  kind: z.string().min(1).max(40),
  ref: z.record(z.string(), z.unknown()),
  facts: z.record(z.string(), z.unknown()),
  picture: z.object({
    mimeType: z.enum(['image/jpeg', 'image/png']),
    base64: z.string().min(1).max(MAX_TAG_PICTURE).regex(/^[A-Za-z0-9+/]+=*$/),
    width: z.number().positive(), height: z.number().positive(), marked: z.literal(true).optional(),
  }).optional(),
})
const tagsSchema = z.array(tagSchema).max(MAX_TAGS).optional()
const requestSchema = z.object({
  threadId: z.string().min(1).max(200),
  provider: z.enum(AGENT_PROVIDERS),
  text: z.string().min(1),
  permissionMode: z.enum(['ask', 'accept-edits', 'auto']),
  model: z.string().min(1).nullable(),
  effort: z.enum(AGENT_EFFORTS).nullable().optional(),
  title: z.string().max(200).optional(),
  review: z.boolean().optional(),
  experiment: z.string().min(1).max(100).nullable().optional(),
  resume: z.object({
    sessionId: z.string().regex(/^[A-Za-z0-9-]{8,100}$/),
    tools: z.string().max(64).optional(),
    recap: z.string().max(10_000).nullable().optional(),
    totals: z.object({
      input: z.number().min(0), output: z.number().min(0), cost: z.number().min(0),
      cacheReadInputTokens: z.number().int().nonnegative().optional(),
      cacheCreationInputTokens: z.number().int().nonnegative().optional(),
    }).nullable().optional(),
  }).nullable().optional(),
  context: contextSchema,
  tags: tagsSchema,
})
const steerSchema = z.object({ threadId: z.string().min(1).max(200), id: z.uuid(), text: z.string().min(1), context: contextSchema, tags: tagsSchema })
/** How long after a reply another conversation waits for the editor to save and the restore point after it. */
const FINISHING_MS = 30_000
/** Conversations working at once (each is a Claude Code process). */
const MAX_WORKING = 8
/** After a result with messages it has not answered: how long Claude Code gets to start on them. */
const STEER_GRACE_MS = 10_000
/** Engine calls that need the running game (one conversation's test at a time). */
const USES_GAME = /^game\.(?:play|stop|state|input|viewRect|canvasCapture|outlines|navmesh|capture|pause|pick|transition|view)$/
/** Engine calls that change nothing in the editor's documents while they run (or run outside it). */
const OUTSIDE_EDITOR = /^(?:game|blender)\./
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The short description of an action for the reply's log (the command, the object's name...). */
function summarize(input: unknown, keys: readonly string[]): string {
  const o = object(input)
  for (const key of keys) {
    const value = o[key]
    if (typeof value === 'string' && value) return value.replace(/\s+/g, ' ').slice(0, 200)
  }
  return ''
}
/** Scene objects an engine call names (ids). */
function namedObjects(params: unknown): string[] {
  const o = object(params)
  const out: string[] = []
  for (const key of ['id', 'parent', 'entity']) if (typeof o[key] === 'string') out.push(o[key] as string)
  for (const key of ['ids', 'entities']) if (Array.isArray(o[key])) for (const v of o[key] as unknown[]) if (typeof v === 'string') out.push(v)
  return [...new Set(out)].slice(0, 100)
}
const SYSTEM_GUIDE = buildAgentSystemGuide()

interface Turn {
  id: string
  codex?: CodexTurn
  abort: AbortController
  query?: Query
  child?: ChildProcess
  exited?: Promise<void>
  treeKill?: Promise<void>
  done?: Promise<void>
  interrupted: boolean
  finished: boolean
  /** Messages for the reply in progress, not handed to Claude Code yet. */
  inbox: SDKUserMessage[]
  /** A replayed reply (scriptNextTurn): nothing reaches Claude. */
  scripted?: boolean
  wake: () => void
  /** Messages handed over that Claude has not read yet (ids). */
  unread: Set<string>
  /** Calls the user was asked about (tool use ids): a sub-agent's is only shown because of that, and ends like any other. */
  asked: Set<string>
}
interface Thread {
  cwd: string
  provider: AgentSendRequest['provider']
  session?: string
  /** Codex: the tools that session was started with (codex-turn.ts). */
  sessionTools?: string
  /** The session was kept from an earlier run of the app and has not answered yet. */
  reopened: boolean
  totals: UsageTotals
  permissions: ThreadPermissions
  turn?: Turn
  disposed: boolean
}
async function exitedWithin(exited: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([exited.then(() => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), ms) })])
  } finally { clearTimeout(timer) }
}

export class AgentHost implements AgentProvider {
  private readonly threads = new Map<string, Thread>()
  private readonly approvals = new Map<string, ThreadPermissions>()
  private readonly discovery = new ClaudeDiscovery()
  private closing = false
  /** What each conversation is doing, told to the others; and the editor and the game shared between them. */
  readonly conversations = new Conversations(undefined, (group) => {
    for (const { id } of group.members) this.emit({ threadId: id, type: 'together', group: group.id, members: group.members, things: group.things })
  })
  /** Per project folder (the game, each experiment's copy): its editor takes one reply's engine calls at a time, and its game is one test at a time. */
  private readonly gates = new Map<string, EngineGate>()
  private readonly games = new Map<string, GameLease>()
  private gateOf(dir: string): EngineGate {
    let gate = this.gates.get(dir)
    if (!gate) this.gates.set(dir, (gate = new EngineGate()))
    return gate
  }
  private gameOf(dir: string): GameLease {
    let game = this.games.get(dir)
    if (!game) this.games.set(dir, (game = new GameLease()))
    return game
  }
  /** The folder is the open game's or one of its experiments'. */
  private dirActive(dir: string): boolean {
    return this.host.experiments ? this.host.experiments.active(dir) : this.host.getProjectDir() === dir
  }
  /** Replies whose end the editor is still saving and checkpointing (turn id): nothing is restored meanwhile. */
  private readonly finishing = new Map<string, { threadId: string; cwd: string; timer: ReturnType<typeof setTimeout> }>()
  /** Development automation substitutes a scripted peer for exactly one reply. */
  private codexScript?: () => CodexPeer
  scriptCodexTurn(create: () => CodexPeer): void { this.codexScript = create }
  /**
   * Development only (dev-automation `dev:scriptedChat`, never in a packaged app): engine calls
   * the next turn makes instead of Claude, through the same stamped path as Claude's own calls,
   * so a reply and its undo can be replayed without Claude Code. Results of the last one in `scriptResults`.
   */
  private readonly scripted: { calls: [string, unknown][] }[] = []
  scriptResults: unknown[] = []
  /** Development only: what Claude would have been sent, newest last (scripted replies and messages into them). */
  received: unknown[] = []
  constructor(private readonly host: AgentHostDependencies) {}
  /** Development only: the next turn runs these engine calls instead of Claude (see `scripted`). */
  scriptNextTurn(calls: [string, unknown][]): void {
    this.scripted.push({ calls })
  }
  clearScripts(): void {
    this.scripted.length = 0
    this.codexScript = undefined
  }
  status(refresh = false) { return this.discovery.status(refresh) }
  private emit(event: AgentEvent): void {
    if (event.type === 'permission-request') {
      const owner = this.threads.get(event.threadId)
      if (owner?.turn && !owner.turn.finished) {
        this.approvals.set(event.requestId, owner.permissions)
        if (event.toolCallId) owner.turn.asked.add(event.toolCallId)
      }
    } else if (event.type === 'permission-resolved') this.approvals.delete(event.requestId)
    this.conversations.follow(event)
    // Renderer teardown must never break the SDK or leave a permission parked.
    // Connection tokens never leave the main process, even if a tool echoed one.
    try { this.host.emit(this.host.connections ? this.host.connections.redact(event) : event) } catch { /* window is closing */ }
  }
  async send(request: AgentSendRequest): Promise<Result<null>> {
    try {
      const parsed = requestSchema.safeParse(request)
      if (!parsed.success) return { ok: false, error: 'Invalid agent message request.' }
      request = parsed.data
      if (request.provider === 'codex' && !this.codexScript &&
        (!this.host.codexClient || process.env.FOLIAGE_AUTOMATION || process.env.FOLIAGE_SCRIPTED_ONLY === '1')) {
        return { ok: false, error: 'Codex is unavailable for this session. Check AI accounts.' }
      }
      if (this.closing) return { ok: false, error: 'The agent host is stopping. Try again shortly.' }
      const home = this.host.getProjectDir()
      if (!home) return { ok: false, error: 'Open a project before sending a message.' }
      // A conversation of an experiment works in its copy (main/experiments).
      const cwd = request.experiment ? this.host.experiments?.dirOf(request.experiment) ?? null : home
      if (!cwd) return { ok: false, error: 'This experiment is no longer here. Start a new conversation.' }
      let thread = this.threads.get(request.threadId)
      // Moved to an experiment (or back): a new session there, told what was said (the panel's recap).
      if (thread && thread.cwd !== cwd && !thread.turn && !thread.disposed && this.dirActive(thread.cwd)) {
        this.threads.delete(request.threadId)
        thread = undefined
      }
      if (thread && thread.cwd !== cwd) return { ok: false, error: 'This thread belongs to another project. Start a new thread.' }
      // Its last reply is over and only its process is still closing (a queued message follows right away).
      if (thread?.turn?.finished) await thread.turn.done
      if (thread && this.threads.get(request.threadId) !== thread) return { ok: false, error: 'This conversation has changed. Try again.' }
      if (thread?.turn || thread?.disposed) return { ok: false, error: 'This thread is still running or stopping. Interrupt it or wait for it to finish.' }
      if (thread && thread.provider !== request.provider) {
        if ([...this.finishing.values()].some(entry => entry.threadId === request.threadId)) {
          return { ok: false, error: 'Wait for the previous reply to finish saving.' }
        }
        // A switch starts fresh. Never give the new provider another one's
        // session, accounting baseline or remembered permission grants.
        thread = undefined
        request = { ...request, resume: null }
      }
      if (request.provider === 'codex' && this.codexScript) request = { ...request, resume: null }
      // Several conversations work at once (conversations.ts keeps them out of each other's way).
      if ([...this.threads.values()].filter((t) => t.turn && !t.turn.finished).length >= MAX_WORKING) return { ok: false, error: `${MAX_WORKING} conversations are working already. Wait for one to finish, or stop one, then send again.` }
      if (!thread) {
        thread = { cwd, provider: request.provider, ...(request.resume ? { session: request.resume.sessionId, sessionTools: request.resume.tools } : {}), reopened: !!request.resume,
          totals: request.resume?.totals ?? { input: 0, output: 0, cost: 0 }, disposed: false,
          permissions: new ThreadPermissions(request.threadId, cwd, (e) => this.emit(e)) }
        this.threads.set(request.threadId, thread)
      }
      const turn: Turn = { id: randomUUID(), abort: new AbortController(), interrupted: false, finished: false, inbox: [], wake: () => undefined, unread: new Set(), asked: new Set() }
      thread.turn = turn
      this.turnDirs.set(turn.id, cwd)
      while (this.turnDirs.size > 500) this.turnDirs.delete(this.turnDirs.keys().next().value!)
      this.conversations.begin(request.threadId, { cwd, title: request.title ?? '', ask: request.review ? 'Foliage asked it to check that finished conversations fit together' : request.text, scene: request.context?.scenePath ?? null, review: request.review })
      this.emit({ threadId: request.threadId, type: 'turn-started', turnId: turn.id })
      // Not in view: its hidden editor starts while Claude thinks (main/experiments/hosts.ts).
      if (cwd !== home) this.host.experiments?.prepare(cwd)
      turn.done = this.run(thread, turn, request)
      return { ok: true, value: null }
    } catch (error) { return { ok: false, error: friendlyError(error) } }
  }

  /** Hands a message to the reply in progress: Claude reads it between two steps and goes on with it. */
  async steer(request: AgentSteerRequest): Promise<Result<null>> {
    const parsed = steerSchema.safeParse(request)
    if (!parsed.success) return { ok: false, error: 'Invalid message.' }
    const { threadId, id, text } = parsed.data
    const thread = this.threads.get(threadId)
    const turn = thread?.turn
    if (!turn || turn.finished || turn.abort.signal.aborted) return { ok: false, error: 'The reply is already over.' }
    if (thread.provider === 'codex') {
      const accepted = await turn.codex?.steer(userPrompt(parsed.data, { steer: true }), parsed.data.tags)
      if (!accepted) return { ok: false, error: 'Codex could not take this message. Try sending it again.' }
      this.conversations.steered(threadId, text)
      this.emit({ threadId, type: 'steer', id, state: 'read' })
      return { ok: true, value: null }
    }
    turn.unread.add(id)
    const content = claudeContent(userPrompt(parsed.data, { steer: true }), parsed.data.tags)
    if (turn.scripted) this.received.push(content)
    turn.inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, priority: 'next', uuid: id as SDKUserMessage['uuid'] })
    this.conversations.steered(threadId, text)
    turn.wake()
    return { ok: true, value: null }
  }
  /** The user changed these by hand while the reply runs: told at its next step (conversations.ts). */
  userEdits(threadId: string, lines: unknown): void {
    if (Array.isArray(lines)) this.conversations.userChanged(threadId, lines.filter((l): l is string => typeof l === 'string').slice(0, 25))
  }
  /** Another conversation's message into this one's reply in progress; false when that reply is over. */
  private relay(from: string, to: string, text: string): boolean {
    if (this.threads.get(to)?.provider !== 'claude') return false
    const turn = this.threads.get(to)?.turn
    if (!turn || turn.finished || turn.abort.signal.aborted) return false
    const id = randomUUID()
    const title = this.conversations.title(from)
    turn.unread.add(id)
    turn.inbox.push({ type: 'user', parent_tool_use_id: null, priority: 'next', uuid: id,
      message: { role: 'user', content: `<from-other-conversation name=${JSON.stringify(title)}>\n${text}\n</from-other-conversation>\nAnother Claude, working for the same user in this project, passed this on because you are already doing it. Take it on as part of your task where it fits what the user asked you; where it contradicts that, keep what you were asked and say so at the end.` } })
    this.emit({ threadId: to, type: 'relay', id, from: { id: from, title }, text })
    turn.wake()
    return true
  }
  private steerRead(threadId: string, turn: Turn, ids: Iterable<string | undefined>): void {
    for (const id of ids) if (id && turn.unread.delete(id)) this.emit({ threadId, type: 'steer', id, state: 'read' })
  }

  private finish(threadId: string, turn: Turn, outcome: 'completed' | 'interrupted' | 'error', error: string | null = null, usage: AgentUsage | null = null): void {
    if (turn.finished) return
    turn.finished = true
    turn.wake()
    for (const id of turn.unread) this.emit({ threadId, type: 'steer', id, state: 'missed' })
    turn.unread.clear()
    this.conversations.end(threadId)
    for (const lease of this.games.values()) lease.release(threadId)
    // With restore points, the editor now saves and takes the one after the reply (replyFinished); nothing is restored until then.
    if (this.host.checkpoints) {
      clearTimeout(this.finishing.get(turn.id)?.timer)
      const timer = setTimeout(() => this.finishing.delete(turn.id), FINISHING_MS)
      ;(timer as { unref?: () => void }).unref?.()
      this.finishing.set(turn.id, { threadId, cwd: this.threads.get(threadId)!.cwd, timer })
    }
    const owner = this.threads.get(threadId)
    this.emit({ threadId, type: 'turn-finished', turnId: turn.id, outcome, error, usage,
      totals: owner?.provider === 'claude' ? owner.totals : undefined })
  }
  /** The editor saved its edits and the restore point after the reply (or gave up). */
  replyFinished(turnId: string): void {
    clearTimeout(this.finishing.get(turnId)?.timer)
    this.finishing.delete(turnId)
  }
  private notice(threadId: string, text: string, tone: 'error' | 'info' = 'error'): void {
    this.emit({ threadId, type: 'notice', tone, text })
  }
  /**
   * A conversation kept from an earlier run whose session Claude Code no longer has (cleaned up, or
   * the project moved): true, and it starts a new session with the same message.
   */
  private lostSession(threadId: string, thread: Thread, turn: Turn, error: string): boolean {
    if (!thread.reopened || turn.interrupted || turn.finished || !/no conversation found|session (?:id|not found)/i.test(error)) return false
    thread.session = undefined
    thread.reopened = false
    thread.totals = { input: 0, output: 0, cost: 0 }
    this.notice(threadId, "Claude Code no longer has this older conversation, so Claude doesn't remember what was said above.", 'info')
    return true
  }
  private prompt(request: AgentSendRequest, artDirection: GuideContext | undefined) {
    const left = this.conversations.leftover(request.threadId)
    if (left.length && request.context) request = { ...request, context: { ...request.context, handEdits: [...left, ...(request.context.handEdits ?? [])].slice(-25) } }
    return userPrompt(request, { others: this.conversations.brief(request.threadId), artDirection })
  }

  private async run(thread: Thread, turn: Turn, request: AgentSendRequest): Promise<void> {
    const openPeer = thread.provider === 'codex' ? this.codexScript : undefined
    if (openPeer) this.codexScript = undefined
    try {
      // A restore point of the project before Claude works on it ("Undo Claude's changes").
      // The renderer wrote its unsaved edits before sending. A failure is said, never blocks the turn.
      if (this.host.checkpoints) {
        let checkpointId: string | null = null
        let checkpointError: string | null = null
        // What changes from here on, and by whom ("Undo Claude's changes" restores only Claude's).
        replyLedger.start(turn.id, editorWriteSeq(), thread.cwd)
        try { checkpointId = await this.host.checkpoints.create(thread.cwd) } catch (error) { checkpointError = error instanceof Error ? error.message : String(error) }
        this.emit({ threadId: request.threadId, type: 'checkpoint', turnId: turn.id, checkpointId, error: checkpointError })
      }
      if (turn.abort.signal.aborted) return
      if (thread.provider === 'codex') {
        const artDirection = await this.host.readGuideContext?.(thread.cwd)
        if (turn.abort.signal.aborted) return
        const { signal } = turn.abort
        const connections = await this.host.connections?.forTurn(request.permissionMode, signal, true)
        if (signal.aborted) return
        const decide = thread.permissions.callback(request.permissionMode, signal, connections?.verdict)
        const services = connections && serviceTools(connections, signal, (value) => this.host.connections!.redact(value))
        // Claude Code reads the project's notes itself; Codex runs outside the project.
        const guides = turnGuides('codex', SYSTEM_GUIDE, [this.host.experiments?.note(thread.cwd), services?.programs.length ? SERVICE_TOOLS_GUIDE : null, connections?.guide, await projectNotes(thread.cwd)])
        if (signal.aborted) return
        const client = openPeer ? { peer: openPeer(), cwd: thread.cwd } : await this.host.codexClient!(thread.cwd, request.threadId)
        if (signal.aborted || !this.dirActive(thread.cwd)) {
          client.peer.close(true)
          await client.peer.closed
          if (signal.aborted) return
          throw Error('Project closed')
        }
        const writes = this.fileWrites(request.threadId, thread, turn)
        const commands = this.commandCheck(request.threadId, thread)
        turn.codex = new CodexTurn(client.peer, {
          files: new CodexFiles(thread.cwd, writes, signal, async (path) => {
            if (!this.host.trashFile) throw Error('No trash')
            await this.host.trashFile(path)
          }),
          programs: [
            { tool: this.watchedTool(request.threadId, turn, commands, commandTool(thread.cwd, signal), SHELL_NAME), shown: (input) => ({ name: SHELL_NAME, input }) },
            ...[packageTool(thread.cwd, signal), paintTool(thread.cwd, signal), ...(connections?.tools ?? [])].map((t): CodexProgram => ({ tool: this.watchedTool(request.threadId, turn, commands, t) })),
            ...services?.programs ?? [],
          ],
          sessionTools: thread.sessionTools, recap: request.resume?.recap,
          clientCwd: client.cwd,
          cwd: thread.cwd, request, session: thread.session, signal: turn.abort.signal,
          prompt: this.prompt(request, artDirection),
          extra: [conversationTool(this.conversations, request.threadId, (to, message) => this.relay(request.threadId, to, message))],
          news: (tool) => this.newsAfter(request.threadId, tool),
          cancelTools: () => turn.abort.abort(),
          authorize: async (name, input, toolCallId) => {
            if (!this.dirActive(thread.cwd)) return 'Project closed.'
            const decision = await decide(name, input, { signal, toolUseID: toolCallId, requestId: toolCallId })
            if (!decision) return 'Could not confirm permission.'
            if (decision.behavior !== 'allow') return decision.message
            return this.dirActive(thread.cwd) ? null : 'Project closed.'
          },
          instructions: guides.main, helperInstructions: guides.helper,
          invoke: this.engineInvoker(request.threadId, thread, turn),
          helperInvoke: (helper) => this.engineInvoker(request.threadId, thread, turn, helper),
          emit: event => {
            if (turn.finished || turn.abort.signal.aborted) return
            if (event.type === 'session') {
              thread.session = event.sessionId
              thread.sessionTools = event.tools
            }
            this.emit(event)
          },
        })
        const result = await turn.codex.run().finally(() => {
          writes.dispose()
          commands.dispose()
          void services?.close()
        })
        this.finish(request.threadId, turn, result.outcome, result.error, result.usage)
        return
      }
      const script = this.scripted.shift()
      if (script) {
        turn.scripted = true
        this.received.push(claudeContent(this.prompt(request, await this.host.readGuideContext?.(thread.cwd)), request.tags))
        await this.runScript(request.threadId, turn, script.calls, request.permissionMode)
        return
      }
      // A benchmark must fail closed if its scripted replies run out.
      if (process.env.FOLIAGE_AUTOMATION && process.env.FOLIAGE_SCRIPTED_ONLY === '1') {
        throw new Error('No scripted reply left. Live model calls are disabled for this run.')
      }
      await this.runClaude(thread, turn, request)
    } catch (error) {
      const message = thread.provider === 'codex' ? (error instanceof CodexAccessError ? error.message : 'Codex could not start. Check AI accounts and try again.') : friendlyError(error)
      this.finish(request.threadId, turn, turn.interrupted ? 'interrupted' : 'error', turn.interrupted ? null : message)
    } finally {
      thread.permissions.denyPending()
      if (thread.turn === turn) thread.turn = undefined
    }
  }

  private async runClaude(thread: Thread, turn: Turn, request: AgentSendRequest): Promise<void> {
    let state = createMappingState(request.threadId, turn.id, thread.cwd)
    // Project file checks after writes and commands; scenes the user locked things in are guarded (scene-lock-guard.ts).
    // Game code it changes is type-checked against the engine's API too (game/type-report.ts).
    const shellCheck = this.commandCheck(request.threadId, thread)
    const writes = this.fileWrites(request.threadId, thread, turn)
    let releaseInput!: () => void
    const inputDone = new Promise<void>((r) => { releaseInput = r })
    try {
      const status = await this.discovery.status()
      if (turn.abort.signal.aborted) return
      if (!status.installed || !status.executablePath || status.authenticated === false) throw new Error(status.problem ?? 'Claude Code is not installed.')
      const executable = /\.[cm]?js$/i.test(status.executablePath) ? await findNode() : undefined
      // Connected outside services (PixelLab, ...) and programs on this computer (Blender).
      const connections = await this.host.connections?.forTurn(request.permissionMode, turn.abort.signal).catch(() => null) ?? null
      if (turn.abort.signal.aborted) return
      const canUseTool = thread.permissions.callback(request.permissionMode, turn.abort.signal, connections?.verdict)
      // Blender, package installs and connected services write project files in their own ways: what they change is
      // found like a command's (listed before and after), and recorded as theirs.
      const watched = [BLENDER_TOOL, `mcp__engine__${PACKAGE_TOOL}`, ...(connections?.tools ?? []).map((t) => `mcp__engine__${t.name}`)].map(escapeRegex)
      const watchedServers = Object.keys(connections?.servers ?? {}).map((name) => `mcp__${escapeRegex(name)}__.*`)
      const WATCHED = `^(?:${[...watched, ...watchedServers].join('|')})$`
      const engine = createEngineServer(this.engineInvoker(request.threadId, thread, turn), [conversationTool(this.conversations, request.threadId, (to, message) => this.relay(request.threadId, to, message)), packageTool(thread.cwd, turn.abort.signal), paintTool(thread.cwd, turn.abort.signal), ...(connections?.tools ?? [])])
      const guides = turnGuides('claude', SYSTEM_GUIDE, [this.host.experiments?.note(thread.cwd), connections?.guide])
      const options: Options = {
        cwd: thread.cwd, pathToClaudeCodeExecutable: status.executablePath,
        ...(thread.session ? { resume: thread.session } : {}),
        ...(request.model ? { model: request.model } : {}),
        ...(request.effort ? { effort: request.effort } : {}),
        // Claude Code says when it reads a message sent into the reply (`steer`).
        extraArgs: { 'replay-user-messages': null },
        abortController: turn.abort, includePartialMessages: true,
        // The user's login, provider and model settings and the project's CLAUDE.md; not their
        // connectors, MCP servers, plugins or skills (session-options.ts).
        ...isolationOptions(childEnvironment()),
        // The core only: the rest of the engine reference is read on demand from .foliage/ENGINE_GUIDE.md.
        systemPrompt: { type: 'preset', preset: 'claude_code', append: guides.main },
        permissionMode: request.permissionMode === 'auto' ? 'bypassPermissions' : 'default',
        allowDangerouslySkipPermissions: request.permissionMode === 'auto',
        // Full access still routes connection calls that need consent (spending credits) to the user.
        ...(request.permissionMode === 'auto' && !connections ? {} : { canUseTool }),
        // Remote connection servers are added after start (setMcpServers below), over the
        // control channel: their auth header never appears on the CLI's command line.
        mcpServers: { engine },
        // Default mode alone auto-allows safe commands and settings allow-rules.
        // Force an ask via the SDK callback for EVERY non-read action our mode
        // requires, even if a user/project permission rule otherwise allows it.
        hooks: {
        // Sub-agents don't get the instructions above by themselves.
        SubagentStart: [{ hooks: [async () => ({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: guides.helper } })] }],
        PreToolUse: [{ onFailure: 'block', hooks: [async (input) => {
          if (input.hook_event_name !== 'PreToolUse') return {}
          const connection = connections?.verdict(input.tool_name, input.tool_input) ?? null
          if (connection) {
            const declined = thread.permissions.declined(connection)
            if (declined) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: declined } }
            return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: connection.action === 'deny' ? 'deny'
              : connection.action === 'allow' || thread.permissions.granted(connection.grantKey) ? 'allow' : 'ask',
            ...(connection.action === 'deny' ? { permissionDecisionReason: connection.reason } : {}) } }
          }
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision:
            await thread.permissions.shouldAsk(input.tool_name, input.tool_input, request.permissionMode) ? 'ask' : 'allow' } }
        }] },
        // Lists the project files the editor reads before a command, to check the ones it changes (shell-file-check.ts).
        { matcher: SHELL_START_TOOLS.source, hooks: [async (input) => {
          if (input.hook_event_name === 'PreToolUse') {
            this.conversations.commandStarted(request.threadId, input.tool_use_id)
            await shellCheck.start(input.tool_use_id)
          }
          return {}
        }] },
        { matcher: WATCHED, hooks: [async (input) => {
          if (input.hook_event_name === 'PreToolUse') {
            this.conversations.commandStarted(request.threadId, input.tool_use_id)
            await shellCheck.start(input.tool_use_id)
          }
          return {}
        }] },
        // A write to a scene that would change what the user locked is refused before it touches the disk.
        { matcher: 'Write|Edit|MultiEdit', hooks: [async (input) => {
          if (input.hook_event_name !== 'PreToolUse') return {}
          const refusal = await writes.before({ id: input.tool_use_id, name: input.tool_name, input: input.tool_input, helper: input.agent_id })
          return refusal ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refusal } } : {}
        }] }],
        // A project file the agent just wrote that the editor cannot read (or reads with changes) is said right there.
        PostToolUse: [{ matcher: 'Write|Edit|MultiEdit', hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUse') return {}
          const problem = await writes.after({ id: input.tool_use_id, name: input.tool_name, input: input.tool_input })
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: problem } } : {}
        }] },
        // The same check for project files a command changed (a script rewriting a scene, ...).
        { matcher: SHELL_TOOLS.source, hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUse') return {}
          const problem = await this.afterCommand(request.threadId, turn.id, shellCheck, input)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: problem } } : {}
        }] },
        { matcher: WATCHED, hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUse') return {}
          const problem = await this.afterCommand(request.threadId, turn.id, shellCheck, input)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: problem } } : {}
        }] },
        // After any tool: what the other conversations started, finished or plan, as soon as there is something to say.
        { hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUse') return {}
          // Once, to Claude itself: a sub-agent would keep it to itself.
          if (input.agent_id) return {}
          const said = this.newsAfter(request.threadId, input.tool_name)
          return said ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: said } } : {}
        }] }],
        // A command that failed may still have changed files.
        PostToolUseFailure: [{ matcher: SHELL_TOOLS.source, hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUseFailure') return {}
          const problem = await this.afterCommand(request.threadId, turn.id, shellCheck, input)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: problem } } : {}
        }] },
        { matcher: WATCHED, hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUseFailure') return {}
          const problem = await this.afterCommand(request.threadId, turn.id, shellCheck, input)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: problem } } : {}
        }] },
        { matcher: 'Write|Edit|MultiEdit', hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUseFailure') return {}
          const refused = await writes.failed({ id: input.tool_use_id, name: input.tool_name, input: input.tool_input })
          return refused ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: refused } } : {}
        }] }] },
        spawnClaudeCodeProcess: (opts) => {
          // SDK launches native paths directly and JS via its runtime (normally
          // process.execPath, which is Electron in production). Substitute real
          // Node only for npm JS installations. No shell / cmd.exe wrappers.
          const child = spawn(executable ?? opts.command, opts.args, { cwd: opts.cwd,
            env: { ...opts.env, ELECTRON_RUN_AS_NODE: undefined, ELECTRON_NO_ASAR: undefined },
            stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32', signal: opts.signal })
          turn.child = child
          turn.exited = new Promise<void>((r) => { child.once('close', () => r()) })
          const originalKill = child.kill.bind(child)
          // SDK's grace-window fallback calls .kill(). Make that operation a
          // tree/group kill too; otherwise a hung Bash/sub-agent can survive the
          // SDK killing only its immediate parent, especially on Windows.
          child.kill = (signal = 'SIGTERM') => {
            if (!child.pid || child.exitCode !== null || child.signalCode !== null) return false
            const pid = child.pid
            if (process.platform === 'win32') {
              turn.treeKill ??= new Promise<void>((r) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, (error) => {
                if (error) originalKill(signal)
                r()
              }))
              return true
            }
            try { process.kill(-pid, signal); return true } catch { return originalKill(signal) }
          }
          // Drain without logging: stderr may contain private account context.
          child.stderr.on('data', () => undefined)
          return child
        },
      }
      // One query per turn + explicit resume preserves the on-disk conversation
      // without keeping idle subprocesses alive. Streaming input stays open until
      // result so MCP and permission control requests retain their transport.
      const artDirection = await this.host.readGuideContext?.(thread.cwd)
      if (turn.abort.signal.aborted) return
      const prompt = this.prompt(request, artDirection)
      let releasePrompt!: () => void
      const promptReady = new Promise<void>((r) => { releasePrompt = r })
      async function* input(): AsyncGenerator<SDKUserMessage> {
        // Connection servers are in place before the model sees the message.
        await promptReady
        yield { type: 'user', message: { role: 'user', content: claudeContent(prompt, request.tags) }, parent_tool_use_id: null, session_id: thread.session ?? '' }
        // Messages sent into the reply, as they come.
        let over = false
        void inputDone.then(() => { over = true; turn.wake() })
        while (!over) {
          const next = turn.inbox.shift()
          if (next) yield { ...next, session_id: thread.session ?? '' }
          else await new Promise<void>((r) => { turn.wake = r })
        }
      }
      turn.query = query({ prompt: input(), options })
      if (connections && Object.keys(connections.servers).length) {
        // A connection that fails to start never blocks the turn: the agent just lacks its tools.
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([turn.query.setMcpServers({ engine, ...connections.servers }), new Promise((r) => { timer = setTimeout(r, 20_000) })])
        } catch { /* the guide tells the agent what to say */ } finally { clearTimeout(timer) }
      }
      releasePrompt()
      let assistantError: string | undefined
      let usage: AgentUsage | null = null
      let grace: ReturnType<typeof setTimeout> | undefined
      // Sub-agents work in the background by default: Claude may answer while they do, and goes on by
      // itself when one reports. The reply is over only when none works and Claude has read the reports.
      let working = 0
      let reports = false
      let held = false
      const endSoon = () => { grace = setTimeout(() => { this.finish(request.threadId, turn, 'completed', null, usage); turn.abort.abort() }, STEER_GRACE_MS) }
      for await (const message of turn.query) {
        clearTimeout(grace)
        if (turn.finished || turn.abort.signal.aborted) break
        if (message.type === 'system' && message.subtype === 'init') {
          thread.session = message.session_id
          thread.reopened = false
          // Model listing requires an initialized CLI, so status starts with
          // aliases and upgrades cheaply here (no extra process/model request).
          void turn.query.supportedModels().then((models) => this.discovery.rememberModels(models)).catch(() => undefined)
        }
        if (message.type === 'user' && 'isReplay' in message && message.isReplay) this.steerRead(request.threadId, turn, [message.uuid])
        if (message.type === 'assistant' && !message.parent_tool_use_id && message.error) {
          assistantError = `${message.error}: ${message.message.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ')}`
        }
        if (message.type === 'user' && message.parent_tool_use_id && Array.isArray(message.message.content)) {
          for (const b of message.message.content) {
            if (b.type === 'tool_result' && turn.asked.delete(b.tool_use_id)) this.emit({ threadId: request.threadId, type: 'tool-finished', toolCallId: b.tool_use_id, ok: !b.is_error, output: plainToolOutput(b.content) })
          }
        }
        const mapped = mapMessage(state, message)
        state = mapped.state
        for (const event of mapped.events) this.emit(event)
        if (message.type === 'system') {
          if (message.subtype === 'background_tasks_changed') working = message.tasks.filter((t) => t.task_type === 'local_agent' && !t.ambient).length
          else if (message.subtype === 'task_notification' && state.subAgents.get(message.task_id)?.background) reports = true
          // The next request carries every report so far.
          else if (message.subtype === 'status' && message.status === 'requesting') reports = held = false
        } else if (message.type === 'stream_event' && !message.parent_tool_use_id && message.event.type === 'message_start') held = false
        if (held && !working) endSoon()
        if (message.type === 'result') {
          if (!thread.reopened) thread.session = message.session_id
          const total = resultTotals(message)
          usage = addUsage(usage, turnUsage(message, thread.totals, total))
          // A zeroed startup/crash result does not erase the known transcript
          // baseline; doing so would bill the old turns again on the next resume.
          if (!message.is_error || total.input || total.output || total.cost) thread.totals = total
          const error = message.is_error ? ('errors' in message ? message.errors.join('\n') : message.result) : assistantError
          this.steerRead(request.threadId, turn, message.user_message_uuids ?? [])
          // A message arrived just as Claude finished: it goes on with that one in the same reply.
          // Or sub-agents still work: the reply waits for them (Stop ends them too).
          if (!error && !message.is_error && !turn.interrupted && (turn.unread.size || working || reports)) {
            held = true
            if (!working) endSoon()
            continue
          }
          if (error && this.lostSession(request.threadId, thread, turn, error)) {
            releaseInput()
            turn.query.close()
            await this.runClaude(thread, turn, request)
            return
          }
          if (error || message.is_error) this.discovery.invalidate()
          this.finish(request.threadId, turn, turn.interrupted ? 'interrupted' : error || message.is_error ? 'error' : 'completed', error ? friendlyError(error) : message.is_error ? friendlyError(message.subtype) : null, usage)
          break
        }
      }
      clearTimeout(grace)
      if (!turn.finished && !turn.interrupted) throw new Error('The Claude Code process ended before reporting a result.')
    } catch (error) {
      if (this.lostSession(request.threadId, thread, turn, String(error))) {
        releaseInput()
        await this.runClaude(thread, turn, request)
        return
      }
      this.discovery.invalidate()
      this.finish(request.threadId, turn, turn.interrupted ? 'interrupted' : 'error', turn.interrupted ? null : friendlyError(error))
    } finally {
      releaseInput()
      thread.permissions.denyPending()
      shellCheck.dispose()
      writes.dispose()
      try { turn.query?.close() } catch { /* still reap our child */ }
      await this.reap(turn)
    }
  }
  /** The files this reply writes itself: guarded, recorded for its undo and told to the other conversations (file-writes.ts). */
  private fileWrites(threadId: string, thread: Thread, turn: Turn): FileWrites {
    return new FileWrites(thread.cwd, {
      ai: thread.provider === 'codex' ? 'Codex' : 'Claude',
      notice: (text, tone) => this.notice(threadId, text, tone),
      clash: (path, helper) => this.conversations.clash(threadId, [path], [], helper),
      wrote: (path, call) => {
        replyLedger.noteClaudeWrites(turn.id, [path], call.id, call.name)
        this.conversations.touchFiles(threadId, [path], 'own')
      },
    })
  }
  /** The files of a reply that commands, Blender and connected services change (shell-file-check.ts). */
  private commandCheck(threadId: string, thread: Thread): ShellFileCheck {
    return new ShellFileCheck(thread.cwd, undefined, typeReportAfterChange, (path, since) => this.conversations.changedByOther(threadId, path, since))
  }
  /** What the other conversations have to say after a tool call, or null. */
  private newsAfter(threadId: string, tool: string): string | null {
    const unfinished = /(?:^|__)(?:play_game|check_game_code)$/.test(tool) ? this.conversations.unfinishedCode(threadId) : null
    return [this.conversations.news(threadId), unfinished].filter(Boolean).join('\n\n') || null
  }
  /** A tool for Codex that changes files its own way (a command, Blender, art from a service): what it changes is found and recorded as Claude Code's hooks do for Claude. */
  private watchedTool(threadId: string, turn: Turn, check: ShellFileCheck, program: SdkMcpToolDefinition<any>, name = `mcp__engine__${program.name}`): SdkMcpToolDefinition<any> {
    return { ...program, handler: async (args, extra) => {
      const call = { tool_use_id: (extra as { callId?: string }).callId ?? randomUUID(), tool_name: name, tool_input: args }
      this.conversations.commandStarted(threadId, call.tool_use_id)
      await check.start(call.tool_use_id)
      let problem: string | null = null
      const result = await Promise.resolve(program.handler(args, extra)).finally(async () => { problem = await this.afterCommand(threadId, turn.id, check, call) })
      return problem ? { ...result, content: [...result.content, { type: 'text' as const, text: problem }] } : result
    } }
  }
  /**
   * Engine calls of one reply. Each carries the turn's identity and its own (the editor stamps its
   * changes with both), and Stop cancels it in the editor too (engine-rpc.ts). Other conversations
   * are kept apart: calls of two replies never overlap, the game is one's at a time, and the first
   * change to something another is working on is held (conversations.ts).
   */
  private engineInvoker(threadId: string, thread: Thread, turn: Turn, helper?: string): EngineInvoker {
    const { signal } = turn.abort
    return async (method, params) => {
      const active = () => { if (turn.finished || signal.aborted || !this.dirActive(thread.cwd)) throw new Error('The project or turn is no longer active.') }
      active()
      const call = () => {
        active()
        const action = randomUUID()
        replyLedger.action(turn.id, { id: action, kind: 'engine', tool: method, summary: summarize(params, ['name', 'path', 'label', 'preset', 'id']), objects: namedObjects(params) })
        return this.host.invokeEngine(method, params, { turn: turn.id, action, signal, project: thread.cwd })
      }
      // Each project folder has its own editor, so its own game and its own turn order.
      if (USES_GAME.test(method)) return this.gameOf(thread.cwd).run(threadId, signal, (id) => this.conversations.title(id), call, method === 'game.stop')
      if (OUTSIDE_EDITOR.test(method)) return call()
      return this.gateOf(thread.cwd).run(turn.id, signal, async () => {
        const scene = method.startsWith('scene.') || method === 'world.place'
        const moved = scene && method !== 'scene.describe' ? this.conversations.sceneMoved(threadId) : null
        const opens = method === 'editor.run' && object(params).id === 'file.open' ? object(object(params).args).path : null
        const openScene = typeof opens === 'string' && opens.toLowerCase().endsWith('.scene.json') ? opens : null
        const targets = engineTargets(method, params)
        const held = moved ?? (openScene ? this.conversations.sceneInUse(threadId, openScene) : null) ?? this.conversations.clash(threadId, targets.files, targets.objects, helper)
        if (held) throw new Error(held)
        const result = await call()
        const changed = engineChanges(method, params, result)
        this.conversations.touchFiles(threadId, changed.files)
        if (changed.objects.length || (scene && !/describe|getEntities/.test(method))) this.conversations.touchObjects(threadId, changed.objects)
        if (method === 'scene.describe') {
          const path = object(result).path
          if (typeof path === 'string') this.conversations.setScene(threadId, path)
        }
        if (openScene) this.conversations.sceneOpened(threadId, openScene)
        return result
      })
    }
  }

  /** A scripted turn (development only): its engine calls, each an action of the reply as Claude's are. */
  private async runScript(threadId: string, turn: Turn, calls: [string, unknown][], mode: AgentPermissionMode = 'accept-edits'): Promise<void> {
    const results: unknown[] = []
    const thread = this.threads.get(threadId)!
    // Each engine call is an action of the reply, stamped as Claude's are (the `engine` server of `run`).
    const invoke = this.engineInvoker(threadId, thread, turn)
    // Connections' tools too (Blender), asked about as Claude's calls are (consent, Foliage's 3D tools download).
    const connections = await this.host.connections?.forTurn(mode, turn.abort.signal).catch(() => null) ?? null
    const canUseTool = thread.permissions.callback(mode, turn.abort.signal, connections?.verdict)
    // "tool:<name>" goes through the engine tool as Claude calls it (input checks and all).
    type ToolHandler = (request: unknown, extra: unknown) => Promise<unknown>
    const server = createEngineServer(invoke, [conversationTool(this.conversations, threadId, (to, message) => this.relay(threadId, to, message)), packageTool(thread.cwd, turn.abort.signal), paintTool(thread.cwd, turn.abort.signal), ...(connections?.tools ?? [])]) as unknown as { instance: { server: { _requestHandlers: Map<string, ToolHandler> } } }
    const toolCall = server.instance.server._requestHandlers.get('tools/call')
    let id = 0
    for (const [method, params] of calls) {
      if (turn.abort.signal.aborted) break
      try {
        if (method.startsWith('tool:') && toolCall) {
          const name = `mcp__engine__${method.slice(5)}`
          if (connections?.verdict(name, params) || thread.permissions.needsApproval(name, params, mode)) {
            const allowed = await canUseTool(name, params as Record<string, unknown>, { signal: turn.abort.signal, toolUseID: `scripted-${id + 1}`, suggestions: [] } as never)
            if (allowed?.behavior === 'deny') { results.push({ isError: true, denied: true, text: allowed.message }); continue }
          }
          const value = await toolCall({ method: 'tools/call', params: { name: method.slice(5), arguments: params } }, {
            signal: turn.abort.signal, requestId: ++id, sendNotification: async () => {}, sendRequest: async () => { throw new Error('not supported') },
          }) as { content?: { type: string; text?: string }[]; isError?: boolean }
          results.push({ isError: !!value.isError, text: (value.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').slice(0, 4000) })
        } else results.push(await invoke(method as never, params as never))
      } catch (error) { results.push({ error: error instanceof Error ? error.message : String(error) }) }
    }
    this.scriptResults = results
    this.finish(threadId, turn, turn.interrupted ? 'interrupted' : 'completed')
  }
  private async reap(turn: Turn): Promise<void> {
    if (!turn.child || !turn.exited) return
    // close() sends stdin EOF first, giving the CLI time to clean its own tools.
    // Fallback kills the full tree/group, not just the host process.
    const exited = await exitedWithin(turn.exited, 2500)
    if (!exited && turn.child.pid) {
      const pid = turn.child.pid
      if (process.platform === 'win32') await new Promise<void>((r) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => r()))
      else { try { process.kill(-pid, 'SIGKILL') } catch { /* already exited */ } }
      await exitedWithin(turn.exited, 1000)
    }
    await turn.treeKill
  }
  /**
   * After a command (or Blender, a connected service): the files it changed are Claude's, recorded as
   * this action; the message for Claude; the user hears of locks that could not be checked.
   */
  private async afterCommand(threadId: string, turnId: string, check: ShellFileCheck, input: { tool_use_id: string; tool_name: string; tool_input: unknown }): Promise<string | null> {
    try {
      const shared = this.conversations.commandEnded(threadId, input.tool_use_id)
      const result = await check.finish(input.tool_use_id, input.tool_name === BLENDER_TOOL)
      const shell = SHELL_TOOLS.test(input.tool_name)
      replyLedger.action(turnId, { id: input.tool_use_id, kind: shell ? 'command' : 'tool', tool: input.tool_name,
        summary: summarize(input.tool_input, ['command', 'script_path', 'description', 'name', 'prompt']), files: result.changed })
      // Two conversations' commands at once: either may have changed these, so neither claims them alone.
      this.conversations.touchFiles(threadId, result.changed, shared ? 'unsure' : 'own')
      if (result.notice) this.notice(threadId, result.notice)
      for (const kept of result.keptAside) this.notice(threadId, `${this.threads.get(threadId)?.provider === 'codex' ? 'Codex' : 'Claude'}'s version of a scene that touched your locked things was kept in ${kept} (you can open or delete it).`, 'info')
      return result.message
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      this.notice(threadId, `Couldn't check what a command changed (${why}). Locked things in your scenes may have been changed: check them.`)
      return `What this command changed could not be checked (${why}), so things the user locked may have been changed. Tell the user.`
    }
  }
  /** True while any conversation (of the folder `dir`, when given) has a turn running, stopping or finishing (restoring files then is refused). */
  busy(dir?: string): boolean {
    for (const thread of this.threads.values()) if (thread.turn && (dir === undefined || thread.cwd === dir)) return true
    if (dir === undefined) return this.finishing.size > 0
    for (const entry of this.finishing.values()) if (entry.cwd === dir) return true
    return false
  }
  /** The folder a reply worked in (recent replies of this run). */
  cwdOfTurn(turnId: string): string | null {
    return this.turnDirs.get(turnId) ?? null
  }
  private readonly turnDirs = new Map<string, string>()
  /** A reply works in this folder now (its hidden editor stays). */
  working(dir: string): boolean {
    for (const thread of this.threads.values()) if (thread.turn && !thread.turn.finished && thread.cwd === dir) return true
    return false
  }
  async interrupt(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId)
    const turn = thread?.turn
    if (!turn || !thread) return
    turn.interrupted = true
    thread.permissions.denyPending()
    // Abort closes the transport/process even while startup or a permission is
    // blocked. A new turn resumes the transcript, including interrupted history.
    turn.abort.abort()
    // Codex waits for in-flight editor calls to settle before checkpointing.
    if (turn.codex) return turn.done
    // Let permission callbacks publish their denied resolution before the
    // terminal event. No streamed content is emitted after abort is signaled.
    await Promise.resolve()
    this.finish(threadId, turn, 'interrupted')
    await turn.done
  }
  respondPermission(response: AgentPermissionResponse): void {
    const p = object(response)
    if (typeof p.requestId !== 'string' || !['allow', 'allow-always', 'deny'].includes(String(p.decision)) || (p.message !== undefined && typeof p.message !== 'string')) return
    const owner = this.approvals.get(response.requestId)
    this.approvals.delete(response.requestId)
    owner?.respond(response)
  }
  async disposeThread(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId)
    if (!thread) return
    thread.disposed = true
    await this.interrupt(threadId)
    this.threads.delete(threadId)
    this.conversations.forget(threadId)
    // A closed conversation's reply holds no one.
    for (const [turnId, entry] of this.finishing) if (entry.threadId === threadId) this.replyFinished(turnId)
  }
  async shutdown(): Promise<void> {
    this.closing = true
    this.clearScripts()
    this.approvals.clear()
    for (const { timer } of this.finishing.values()) clearTimeout(timer)
    this.finishing.clear()
    try { await Promise.all([...this.threads.keys()].map((id) => this.disposeThread(id))) }
    finally { this.closing = false }
  }
}

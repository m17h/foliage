/**
 * What every conversation of a project is doing, so several can work at once
 * without getting in each other's way.
 *
 * Each conversation is followed as it works: what the user asked, the step it
 * is on, the files and scene objects it changed (file tools, commands, engine
 * calls) and the plan it wrote down for the others. The others hear of it:
 * - with their next message (`brief`): who is working on what, and what others
 *   changed since their last reply;
 * - in the middle of a reply (`news`, added to a tool result): a conversation
 *   started, finished or said what it is taking on;
 * - right before they would change the same thing (`clash`): the first change
 *   to a file or object another working conversation changed is held once,
 *   with who and what, so it is made knowingly or not at all;
 * - whenever they ask (`describe`, the `other_conversations` tool).
 *
 * Two parts of the editor exist once and are shared by taking turns:
 * - engine calls of different conversations never overlap (`EngineGate`), so
 *   every change is stamped for the right reply;
 * - the running game belongs to one conversation's test at a time (`GameLease`).
 *
 * Nothing here blocks the user, and a project with one conversation never
 * notices any of it.
 */
import type { AgentEvent } from '../../shared/agent'
import { pathKey } from '../project/editor-writes'

const MAX_TOUCHED = 400
/** Named in a message at most (the rest are counted). */
const MAX_NAMED = 12
const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

interface Touched {
  /** As shown: the path, or the object's id. */
  name: string
  at: number
  /** When its own file tools or commands last wrote it (0: only through the editor, whose saves are told apart by content). */
  direct: number
}

interface Conversation {
  id: string
  cwd: string
  title: string
  /** What the user asked in the current (or last) reply. */
  ask: string
  working: boolean
  startedAt: number
  endedAt: number
  /** When its reply before the current one ended (what others changed since is told). */
  lastEndedAt: number
  /** The step it is on. */
  doing: string | null
  waiting: boolean
  /** What it wrote down for the others this reply. */
  plan: string | null
  /** The end of what it last said. */
  said: string
  steps: string[]
  files: Map<string, Touched>
  objects: Map<string, Touched>
  /** The scene its scene calls reach. */
  scene: string | null
  /** What it was told about each other conversation (a state key). */
  told: Map<string, string>
  /** Clashes already said this reply. */
  warned: Set<string>
}

const names = (list: Touched[]) => {
  const sorted = list.toSorted((a, b) => b.at - a.at)
  return [...sorted.slice(0, MAX_NAMED).map((t) => t.name), ...(sorted.length > MAX_NAMED ? [`and ${sorted.length - MAX_NAMED} more`] : [])]
}

/** One other conversation, as told with a message. */
export interface OtherConversation {
  conversation: string
  state: 'working now' | 'waiting for the user' | 'finished'
  askedTo: string
  plan?: string
  doing?: string
  changedFiles?: string[]
  changedObjects?: string[]
}

export class Conversations {
  private readonly all = new Map<string, Conversation>()
  /** Commands by tool call, running and done. */
  private readonly commands = new Map<string, { id: string; start: number; end: number | null }>()
  /** The last scene a conversation opened in the editor (it is the one every scene call reaches). */
  private opened: { path: string; by: string; at: number } | null = null
  constructor(private readonly now: () => number = Date.now) {}

  /** A reply starts. */
  begin(id: string, info: { cwd: string; title: string; ask: string; scene?: string | null }): void {
    const known = this.all.get(id)
    this.all.set(id, {
      id, cwd: info.cwd, title: clip(info.title || info.ask, 80) || 'Conversation', ask: clip(info.ask, 400), working: true,
      startedAt: this.now(), endedAt: 0, lastEndedAt: known?.endedAt ?? 0, doing: null, waiting: false, plan: null, said: '', steps: [],
      files: known?.files ?? new Map(), objects: known?.objects ?? new Map(), scene: info.scene ?? known?.scene ?? null,
      told: known?.told ?? new Map(), warned: new Set(),
    })
  }

  /** The user steered the reply. */
  steered(id: string, text: string): void {
    const c = this.all.get(id)
    if (c) c.ask = clip(`${c.ask} / then: ${text}`, 600)
  }

  end(id: string): void {
    const c = this.all.get(id)
    if (!c) return
    Object.assign(c, { working: false, waiting: false, doing: null, endedAt: this.now() })
    for (const command of this.commands.values()) if (command.id === id) command.end ??= this.now()
  }

  forget(id: string): void {
    this.all.delete(id)
    for (const c of this.all.values()) c.told.delete(id)
    for (const [call, c] of this.commands) if (c.id === id) this.commands.delete(call)
  }

  clear(): void {
    this.all.clear()
    this.commands.clear()
    this.opened = null
  }

  /** Follows a conversation's own events (its step, what it says, waiting for the user). */
  follow(event: AgentEvent): void {
    const c = this.all.get(event.threadId)
    if (!c?.working) return
    if (event.type === 'tool-started') {
      c.doing = event.title
      c.steps = [...c.steps, event.title].slice(-10)
    } else if (event.type === 'text-delta') c.said = (c.said + event.text).slice(-800)
    else if (event.type === 'permission-request') c.waiting = true
    else if (event.type === 'permission-resolved') c.waiting = false
  }

  setPlan(id: string, plan: string): void {
    const c = this.all.get(id)
    if (c) c.plan = clip(plan, 300) || null
  }

  private touch(map: Map<string, Touched>, key: string, name: string, direct = false): void {
    const at = this.now()
    const known = map.get(key)
    map.delete(key)
    map.set(key, { name, at, direct: direct ? at : known?.direct ?? 0 })
    if (map.size > MAX_TOUCHED) map.delete(map.keys().next().value!)
  }
  /** `direct`: written by its own file tools or a command (not through the editor). */
  touchFiles(id: string, paths: Iterable<string>, direct = false): void {
    const c = this.all.get(id)
    if (c) for (const path of paths) this.touch(c.files, pathKey(path), path, direct)
  }
  /** A command of this conversation starts (what it changes is found by comparing the files before and after). */
  commandStarted(id: string, call: string): void {
    this.commands.set(call, { id, start: this.now(), end: null })
    if (this.commands.size > 200) this.commands.delete(this.commands.keys().next().value!)
  }
  /** It ended. True when another conversation's command ran meanwhile: which of the two changed a file is not known. */
  commandEnded(id: string, call: string): boolean {
    const mine = this.commands.get(call)
    if (!mine) return false
    mine.end = this.now()
    return [...this.commands.values()].some((c) => c.id !== id && (c.end === null || c.end >= mine.start))
  }
  touchObjects(id: string, ids: Iterable<string>): void {
    const c = this.all.get(id)
    if (!c) return
    for (const object of ids) this.touch(c.objects, object, object)
    if (c.scene) this.touch(c.files, pathKey(c.scene), c.scene)
  }
  setScene(id: string, path: string | null): void {
    const c = this.all.get(id)
    if (c) c.scene = path
  }
  sceneOpened(id: string, path: string): void {
    this.opened = { path, by: id, at: this.now() }
    this.setScene(id, path)
  }

  title(id: string): string {
    return this.all.get(id)?.title ?? 'another conversation'
  }

  private others(id: string): Conversation[] {
    const me = this.all.get(id)
    return me ? [...this.all.values()].filter((c) => c.id !== id && c.cwd === me.cwd) : []
  }
  othersWorking(id: string): boolean {
    return this.others(id).some((c) => c.working)
  }
  /** Another conversation changed this file (with its file tools or commands) since `since`: it is not this one's. */
  changedByOther(id: string, path: string, since: number): boolean {
    const key = pathKey(path)
    return this.others(id).some((c) => (c.files.get(key)?.direct ?? 0) >= since)
  }

  private summary(c: Conversation, since: number): OtherConversation {
    const recent = (map: Map<string, Touched>) => names([...map.values()].filter((t) => t.at >= since))
    const files = recent(c.files)
    const objects = recent(c.objects)
    return {
      conversation: c.title, state: !c.working ? 'finished' : c.waiting ? 'waiting for the user' : 'working now', askedTo: c.ask,
      ...(c.plan ? { plan: c.plan } : {}), ...(c.working && c.doing ? { doing: c.doing } : {}),
      ...(files.length ? { changedFiles: files } : {}), ...(objects.length ? { changedObjects: objects } : {}),
    }
  }
  private stateKey(c: Conversation): string {
    return `${c.startedAt}:${c.working}:${c.plan ?? ''}`
  }

  /** Told with a message: the conversations working now, and the ones that changed something since this one's last reply. */
  brief(id: string): OtherConversation[] {
    const me = this.all.get(id)
    if (!me) return []
    const out: OtherConversation[] = []
    for (const c of this.others(id)) {
      const since = me.lastEndedAt
      const changed = [...c.files.values(), ...c.objects.values()].some((t) => t.at >= since)
      // A conversation's first message needs no history of finished work: the project is as it is.
      if (!c.working && !(me.lastEndedAt && changed)) {
        me.told.set(c.id, this.stateKey(c))
        continue
      }
      me.told.set(c.id, this.stateKey(c))
      out.push(this.summary(c, c.working ? Math.min(since || c.startedAt, c.startedAt) : since))
    }
    return out.slice(0, 8)
  }

  /** For a tool result in the middle of a reply: what changed about the others since this one was last told. Null: nothing. */
  news(id: string): string | null {
    const me = this.all.get(id)
    if (!me?.working) return null
    const lines: string[] = []
    for (const c of this.others(id)) {
      const key = this.stateKey(c)
      const before = me.told.get(c.id)
      if (before === key) continue
      me.told.set(c.id, key)
      if (c.working) {
        lines.push(before?.startsWith(`${c.startedAt}:`)
          ? `"${c.title}" says: ${c.plan ?? 'no plan any more'}`
          : `"${c.title}" started working: ${clip(c.ask, 200)}${c.plan ? ` (${c.plan})` : ''}`)
      } else if (before || c.startedAt >= me.startedAt) {
        // Also one that started and finished between two of this one's steps.
        const files = names([...c.files.values()].filter((t) => t.at >= c.startedAt))
        lines.push(`"${c.title}" finished (${clip(c.ask, 120)})${files.length ? `; it changed ${files.join(', ')}` : ''}`)
      }
    }
    if (!lines.length) return null
    return `Other conversations in this project (the user runs them at the same time; this is for your information, not a request):\n- ${lines.join('\n- ')}\nLeave their parts alone and keep to yours; other_conversations shows details.`
  }

  /**
   * Before this conversation changes these files and objects: the message when another conversation
   * that is working now changed one of them in its current reply. Said once per thing and reply.
   */
  clash(id: string, files: readonly string[], objects: readonly string[] = []): string | null {
    const me = this.all.get(id)
    if (!me) return null
    const found: string[] = []
    let who: Conversation | null = null
    for (const c of this.others(id)) {
      if (!c.working) continue
      const check = (map: Map<string, Touched>, key: string, label: string) => {
        const theirs = map.get(key)
        if (!theirs || theirs.at < c.startedAt || me.warned.has(`${c.id}|${label}`)) return
        me.warned.add(`${c.id}|${label}`)
        found.push(`${label} (changed ${Math.max(1, Math.round((this.now() - theirs.at) / 1000))} s ago)`)
        who ??= c
      }
      for (const path of files) check(c.files, pathKey(path), path)
      for (const object of objects) check(c.objects, object, object)
    }
    if (!who || !found.length) return null
    const other = who as Conversation
    return `Not done yet: the conversation "${other.title}" is working on ${found.slice(0, MAX_NAMED).join(', ')}${found.length > MAX_NAMED ? ` and ${found.length - MAX_NAMED} more` : ''} right now. It was asked: ${clip(other.ask, 200)}${other.plan ? ` Its plan: ${other.plan}` : ''} If your task does not need this change, leave it. If it does, read the current state first, keep what they did, then make the same call again (it goes through the next time).`
  }

  /** Opening another scene would pull the open one away from a conversation working in it. */
  sceneInUse(id: string, path: string): string | null {
    const target = pathKey(path)
    for (const c of this.others(id)) {
      if (!c.working || !c.scene || pathKey(c.scene) === target) continue
      const used = c.files.get(pathKey(c.scene))
      if (!used || used.at < c.startedAt) continue
      return `Not opened: the conversation "${c.title}" is working in the open scene (${c.scene}), and the editor has one scene open at a time. Edit ${path} as a file instead, do other parts of your task first, or tell the user it has to wait.`
    }
    return null
  }

  /** Once, when another conversation opened a different scene since this one last looked. */
  sceneMoved(id: string): string | null {
    const me = this.all.get(id)
    const o = this.opened
    if (!me || !o || o.by === id || o.at < me.startedAt || !me.scene || pathKey(o.path) === pathKey(me.scene) || me.warned.has(`scene|${o.at}`)) return null
    me.warned.add(`scene|${o.at}`)
    const was = me.scene
    me.scene = o.path
    return `Not done: the conversation "${this.title(o.by)}" opened ${o.path}, so scene calls reach that scene now, not ${was}. Check with describe_scene. To go on in ${was}, open it with editor_command("file.open", {path}) if that conversation is done there, or edit the file.`
  }

  /** After a check or play test: files others are changing right now may explain errors. */
  unfinishedCode(id: string): string | null {
    const recent: string[] = []
    for (const c of this.others(id)) {
      if (!c.working) continue
      const code = [...c.files.values()].filter((t) => t.at >= c.startedAt && /\.[cm]?[jt]sx?$/i.test(t.name))
      if (code.length) recent.push(`"${c.title}" is changing ${names(code).join(', ')}`)
    }
    return recent.length ? `${recent.join('; ')}. Errors there may be their unfinished work: don't fix those files, test again later.` : null
  }

  /** Everything known about the others (the other_conversations tool). */
  describe(id: string): (OtherConversation & { lastSteps?: string[]; lastSaid?: string; openScene?: string })[] {
    return this.others(id).toSorted((a, b) => Number(b.working) - Number(a.working) || b.startedAt - a.startedAt).slice(0, 12).map((c) => ({
      ...this.summary(c, c.startedAt),
      ...(c.scene ? { openScene: c.scene } : {}),
      ...(c.steps.length ? { lastSteps: c.steps } : {}),
      ...(c.said.trim() ? { lastSaid: clip(c.said, 600) } : {}),
    }))
  }
}

/**
 * Engine calls of one reply may overlap each other, never those of another
 * reply (the editor tells whose an edit is by the calls in progress). First
 * come, first served, so a busy conversation can't shut another out.
 */
export class EngineGate {
  private owner: string | null = null
  private active = 0
  private readonly waiting: { turn: string; go: () => void }[] = []

  async run<T>(turn: string, signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    await this.enter(turn, signal)
    try { return await call() } finally {
      this.active--
      this.next()
    }
  }
  private enter(turn: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new Error('The turn was stopped.'))
    if (!this.waiting.length && (!this.active || this.owner === turn)) {
      this.owner = turn
      this.active++
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const entry = { turn, go: () => { signal.removeEventListener('abort', stop); resolve() } }
      const stop = () => {
        const index = this.waiting.indexOf(entry)
        if (index < 0) return
        this.waiting.splice(index, 1)
        reject(new Error('The turn was stopped.'))
        this.next()
      }
      signal.addEventListener('abort', stop, { once: true })
      this.waiting.push(entry)
    })
  }
  private next(): void {
    while (this.waiting.length && (!this.active || this.owner === this.waiting[0]!.turn)) {
      const entry = this.waiting.shift()!
      this.owner = entry.turn
      this.active++
      entry.go()
    }
  }
}

/** How long a conversation may wait for the game, and how long one may leave its test alone before another may take the game. */
export const GAME_WAIT_MS = 60_000
export const GAME_IDLE_MS = 20_000

/** The running game is one conversation's test at a time: until it stops the game, ends its reply or leaves it alone for a while. */
export class GameLease {
  private holder: { thread: string; calls: number; last: number } | null = null
  constructor(private readonly wait = GAME_WAIT_MS, private readonly idle = GAME_IDLE_MS, private readonly poll = 250) {}

  private free(thread: string): boolean {
    const h = this.holder
    return !h || h.thread === thread || (h.calls === 0 && Date.now() - h.last >= this.idle)
  }
  /** `who`: the holder's name, for the message when the wait is over. */
  async run<T>(thread: string, signal: AbortSignal, who: (thread: string) => string, call: () => Promise<T>, release = false): Promise<T> {
    const until = Date.now() + this.wait
    while (!this.free(thread)) {
      if (signal.aborted) throw new Error('The turn was stopped.')
      if (Date.now() >= until) throw new Error(`The conversation "${who(this.holder!.thread)}" is testing the game right now, and only one game runs at a time. Go on with something that does not need it (edit, check_game_code, capture_viewport) and test in a minute.`)
      await new Promise((r) => setTimeout(r, this.poll))
    }
    if (this.holder?.thread !== thread) this.holder = { thread, calls: 0, last: Date.now() }
    const mine = this.holder
    mine.calls++
    try { return await call() } finally {
      mine.calls--
      mine.last = Date.now()
      if (release && this.holder === mine && !mine.calls) this.holder = null
    }
  }
  /** The conversation's reply ended. */
  release(thread: string): void {
    if (this.holder?.thread === thread) this.holder = null
  }
}

// --- what an engine call changes ---------------------------------------------------------------------

/** Engine methods that only look. */
const LOOKS = /^(?:game\.|blender\.status|bake\.preview|board\.(?:list|read|show)|editor\.|effect\.view|material\.preview|model\.describe|motion\.search|pixel\.(?:check|inspect|list|preview|reference)|rig\.(?:describe|view)|scene\.(?:describe|getEntities)|sound\.describe|terrain\.view|tilemap\.view|viewport\.)/
const FILE_KEYS = ['path', 'doc', 'file', 'board', 'map', 'tilemap', 'terrain', 'rig', 'character', 'recipe', 'to', 'output'] as const
const isFile = (v: unknown): v is string => typeof v === 'string' && v.length < 500 && /\.[a-z0-9]{2,5}$/i.test(v) && !/^[a-z]+:/i.test(v)
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : [])

/** The scene's own look (light, sky, weather) as a thing conversations can clash over. */
export const SCENE_LOOK = "the scene's look and weather"

/** Files and scene objects an engine call changes, by its params (before it runs). */
export function engineTargets(method: string, params: unknown): { files: string[]; objects: string[] } {
  if (LOOKS.test(method)) return { files: [], objects: [] }
  const p = record(params)
  if (method === 'sliders.edit') return { files: ['sliders.json'], objects: [] }
  if (method === 'scene.setEnvironment') return { files: [], objects: [SCENE_LOOK] }
  const files = FILE_KEYS.map((key) => p[key]).filter(isFile)
  const objects = [...strings(p.entity), ...strings(p.entities), ...(method.startsWith('scene.') ? [...strings(p.id), ...strings(p.ids)] : [])]
  if (method === 'scene.batch') for (const list of [p.create, p.update]) if (Array.isArray(list)) objects.push(...list.flatMap((item) => strings(record(item).id)))
  return { files: [...new Set(files)], objects: [...new Set(objects)] }
}

/** The same once it ran: what it made gets its id or path from the result. */
export function engineChanges(method: string, params: unknown, result: unknown): { files: string[]; objects: string[] } {
  const { files, objects } = engineTargets(method, params)
  if (LOOKS.test(method)) return { files, objects }
  const r = record(result)
  const made = [...strings(record(r.entity).id), ...(Array.isArray(r.created) ? r.created.flatMap((c) => (typeof c === 'string' ? [c] : strings(record(c).id))) : [])]
  return { files: [...new Set([...files, ...(isFile(r.path) && !method.startsWith('scene.') ? [r.path] : [])])], objects: [...new Set([...objects, ...made])] }
}

/**
 * The event trace: "why did this happen, and why didn't it?" in plain
 * sentences. While a game plays in the editor the runtime records what
 * happened between objects (runtime/trace.ts): an object's event ("Lever:
 * on"), each link it ran and how that went ("→ Gate: open ✓", or ✗ with the
 * reason), game events (`game.events.emit`), counters and scene starts. The
 * entries travel to the editor (the Console's Events view, the link rows on
 * behavior cards) and to Claude (play_game's "events" lines).
 *
 * Also here: the static link check (links whose target, event or action no
 * longer exists), for the inspector and Claude, before anything plays.
 */
import { plainWords } from './naming'
import { GAME_ACTIONS, LINKS_KEY, type Link } from './gameplay/links'

/** An object as the trace names it: id, name and what it is (its first behavior). */
export interface TraceRef {
  id: string
  name: string
  /** Its first behavior ("Switch", "Door"), when it has one. */
  kind?: string
}

export type TraceKind =
  /** Physics or trigger contact in an opt-in replay. */
  | 'contact'
  /** An object's event (`fire`): what happened, who heard it, how many links ran. */
  | 'event'
  /** One link of an object ran (or could not): its action, target and result. */
  | 'link'
  /** `game.events.emit(name)` outside an object's event: how many listened. */
  | 'emit'
  /** A scene started. */
  | 'scene'
  /** A counter of the inventory changed ("coins" is now 3). */
  | 'counter'
  /** Something went wrong outside a link (a listener of an object's event threw). */
  | 'error'

export interface TraceEntry {
  /** Rises by one per entry in a run (repeats merged into an entry keep its number). */
  seq: number
  /** Game time (seconds since the scene started) of its latest occurrence. */
  t: number
  kind: TraceKind
  /** How many times it happened in a row (merged repeats). */
  count: number
  /** The object it happened to (events, links, errors). */
  source?: TraceRef
  /** The event or game event name ('on', 'opened'); a link's "when"; a counter's name; a scene's path. */
  event?: string
  /** A short summary of what came with it ("by “Player”, amount 3"). */
  info?: string
  /** Events and game events: listeners that heard it (code, not links). */
  listeners?: number
  /** Events: links of the object that followed it. */
  links?: number
  /** Links: what it does ("open", "message"). */
  action?: string
  /** Links: the object acted on (null: a game action with no object). */
  target?: TraceRef | null
  /** Links: the target as written in the link, when no object answers to it. */
  wanted?: string
  /** Links: the link's value, short. Counters: the new count. */
  value?: string
  /** Links: true when it did what it says; false when it could not (`reason` says why). */
  ok?: boolean
  /** Why it failed, or a note on a success ("but “Gate” is turned off"). Plain words. */
  reason?: string
  /** Links: its index in the object's `links` list. */
  index?: number
}

/** Entries the runtime keeps (oldest drop off) and the editor keeps per run. */
export const TRACE_CAPACITY = 600
/** Entries sent to the editor in one message at most. */
export const TRACE_BATCH = 300

const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** "TriggerArea" → "Trigger area", "FollowCamera2D" → "Follow camera 2D". */
export function plainKind(kind: string): string {
  return plainWords(kind)
}

/** "Switch “Lever”" (or just "“Lever”"). */
export function refText(ref: TraceRef | null | undefined): string {
  if (!ref) return 'something'
  const name = `“${short(ref.name || ref.id, 48)}”`
  return ref.kind ? `${plainKind(ref.kind)} ${name}` : name
}

/** How a link's action reads: "open", "show the message “Hi”", "give “coins 5”". */
function actionText(e: TraceEntry): string {
  const value = e.value ? `“${short(e.value, 48)}”` : ''
  switch (e.action) {
    case 'message': return `show the message ${value}`.trim()
    case 'sound': return `play the sound ${value}`.trim()
    case 'effect': return `play the effect ${value}`.trim()
    case 'spawn': return `spawn ${value}`.trim()
    case 'scene': return `go to the scene ${value}`.trim()
    case 'slider': return `set the slider ${value}`.trim()
    case 'give': return `give ${value}`.trim()
    case 'checkpoint': return 'set the checkpoint'
    case 'enable': return 'turn on'
    case 'disable': return 'turn off'
    case 'destroy': return 'remove'
  }
  return `${e.action ?? '?'}${value ? ` ${value}` : ''}`
}

/** True for entries that say something did not work. */
export function traceFailed(e: TraceEntry): boolean {
  return e.ok === false || e.kind === 'error'
}

/** A piece of a sentence: words, or an object (the editor makes it a link that selects it). */
export type TracePart = string | { ref: TraceRef }

/**
 * One entry as sentence pieces (objects apart, so the editor can make them
 * clickable); `traceSentence` joins them.
 */
export function traceParts(e: TraceEntry): TracePart[] {
  const obj = (r: TraceRef | null | undefined): TracePart[] => (r ? [r.kind ? `${plainKind(r.kind)} ` : '', { ref: r }] : ['something'])
  switch (e.kind) {
    case 'event': {
      // An event the object let pass ("Only once" used up, turned off): why, so "why didn't it happen?" has an answer.
      if (e.reason) return [...obj(e.source), `: ${e.event} ignored: ${e.reason}`]
      const heard = (e.links ?? 0) + (e.listeners ?? 0)
      return [...obj(e.source), `: ${e.event}${e.info ? ` (${e.info})` : ''}${heard ? '' : ' (nothing is linked to it)'}`]
    }
    case 'link': {
      const to: TracePart[] = e.target ? [...obj(e.target), ': '] : e.wanted ? [`“${short(e.wanted, 48)}”: `] : []
      const result = e.ok === false ? `✗ ${e.reason ?? 'it did not work'}` : `✓${e.reason ? ` ${e.reason}` : ''}`
      return [...obj(e.source), ` ${e.event} → `, ...to, `${actionText(e)} ${result}`]
    }
    case 'contact':
      return [...obj(e.source), ` ${e.event} `, ...obj(e.target)]
    case 'emit': {
      const n = e.listeners ?? 0
      return [`Game event “${e.event}”${e.info ? ` (${e.info})` : ''} → ${n ? `${n} listener${n === 1 ? '' : 's'}` : 'nobody listens'}`]
    }
    case 'scene':
      return [`Scene “${e.event}” started`]
    case 'counter':
      return [`Counter “${e.event}” is now ${e.value}`]
    case 'error':
      return [...obj(e.source), `${e.event ? ` ${e.event}` : ''} ✗ ${e.reason ?? 'failed'}`]
  }
}

/**
 * One entry as a plain sentence:
 *   Switch “Lever”: on (by “Player”)
 *   Switch “Lever” on → Door “Gate”: open ✓
 *   Pressure plate “Plate” pressed → “Exit”: open ✗ “Exit” was removed at 12.3 s
 */
export function traceSentence(e: TraceEntry): string {
  return traceParts(e).map((p) => (typeof p === 'string' ? p : `“${short(p.ref.name || p.ref.id, 48)}”`)).join('')
}

/** Does an entry concern this object (by id; names too, for Claude asking by name)? */
export function traceMentions(e: TraceEntry, object: string): boolean {
  const is = (r: TraceRef | null | undefined) => !!r && (r.id === object || r.name === object)
  return is(e.source) || is(e.target) || e.wanted === object
}

/** "12.3 s" */
export const traceTime = (t: number) => `${t < 10 ? t.toFixed(1) : Math.round(t * 10) / 10} s`

/**
 * What Claude reads about a run: failures first (all of them up to the cap,
 * newest last), then the latest other entries; one line each, capped. Empty
 * when nothing happened.
 */
export function traceSummary(entries: readonly TraceEntry[], options: { limit?: number; object?: string } = {}): string[] {
  const limit = Math.max(1, options.limit ?? 14)
  const mine = options.object ? entries.filter((e) => traceMentions(e, options.object!)) : entries
  if (!mine.length) return []
  const failures = mine.filter(traceFailed)
  const rest = mine.filter((e) => !traceFailed(e))
  const shownFailures = failures.slice(-limit)
  const room = Math.max(0, limit - shownFailures.length)
  const shownRest = room ? rest.slice(-room) : []
  const line = (e: TraceEntry) => `[${traceTime(e.t)}] ${traceSentence(e)}${e.count > 1 ? ` ×${e.count}` : ''}`
  const left = mine.length - shownFailures.length - shownRest.length
  const head = `events${options.object ? ` of “${options.object}”` : ''} (${failures.length ? `${failures.length} failed, listed first` : 'none failed'}${left ? `; ${left} older left out` : ''}):`
  return [head, ...shownFailures.map(line), ...shownRest.map(line)]
}

// --- static check ------------------------------------------------------------------------------

/** What the check needs of a behavior's definition. */
export interface LinkBehaviorInfo {
  name: string
  source?: string
  events?: readonly { name: string }[]
  actions?: readonly { name: string }[]
}

/** What the check needs of a scene object. */
export interface LinkCheckEntity {
  id: string
  name: string
  components: Record<string, unknown>
}

export interface LinkProblem {
  /** The object whose link it is. */
  id: string
  name: string
  /** The link's index in its `links`. */
  index: number
  link: Link
  /** Plain words: what is wrong. */
  problem: string
}

const VALUE_ACTIONS = new Set(GAME_ACTIONS.filter((a) => 'value' in a && a.name !== 'sound').map((a) => a.name as string))
const GAME_ACTION_NAMES = new Set(GAME_ACTIONS.map((a) => a.name as string))

function behaviorsOf(e: LinkCheckEntity): string[] {
  const b = e.components.behaviors
  return b && typeof b === 'object' && !Array.isArray(b) ? Object.keys(b) : []
}

/**
 * What every behavior of an object declares (events or actions), or null
 * when that can't be known: a behavior the editor doesn't know, or one that
 * declares none (its code may still fire or answer anything: a link calls
 * any method of that name, so nothing is claimed about it).
 */
function declared(names: readonly string[], infos: ReadonlyMap<string, LinkBehaviorInfo>, field: 'events' | 'actions'): Set<string> | null {
  const out = new Set<string>()
  for (const name of names) {
    const list = infos.get(name)?.[field]
    if (!list) return null
    for (const p of list) out.add(p.name)
  }
  return out
}

/**
 * Links that can't work as written, in plain words: a target that is not
 * in the scene, an event the object never has, an action nothing on the
 * target does, a game action without its value. Quiet about what it can't
 * know (unknown behaviors, project behaviors that declare nothing, objects
 * the game may spawn by name). `behaviors`: the behaviors the editor knows
 * (empty while they load: then only targets and values are checked). `only`: just
 * the links of the object with this id.
 */
export function checkSceneLinks(entities: readonly LinkCheckEntity[], behaviors: readonly LinkBehaviorInfo[], only?: string): LinkProblem[] {
  const infos = new Map(behaviors.map((b) => [b.name, b]))
  const known = behaviors.length > 0
  const byId = new Map(entities.map((e) => [e.id, e]))
  const byName = new Map<string, LinkCheckEntity>()
  for (const e of entities) if (!byName.has(e.name)) byName.set(e.name, e)
  const out: LinkProblem[] = []
  for (const e of only === undefined ? entities : entities.filter((x) => x.id === only)) {
    const links = e.components[LINKS_KEY]
    if (!Array.isArray(links)) continue
    links.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object') return
      const link = raw as Link
      if (typeof link.when !== 'string' || typeof link.do !== 'string') return
      const say = (problem: string) => out.push({ id: e.id, name: e.name, index, link, problem })
      const own = behaviorsOf(e)
      if (known) {
        const events = declared(own, infos, 'events')
        if (!own.length) say(`“${e.name}” has no behaviors, so “${link.when}” never happens`)
        else if (events && !events.has(link.when)) say(`“${e.name}” has no event “${link.when}”${events.size ? ` (its events: ${[...events].slice(0, 8).join(', ')})` : ''}`)
      }
      const wanted = typeof link.target === 'string' && link.target ? link.target : null
      if (GAME_ACTION_NAMES.has(link.do)) {
        if (VALUE_ACTIONS.has(link.do) && (link.value === undefined || String(link.value).trim() === '')) say(`“${link.when} → ${link.do}” has no value, so it does nothing`)
        if (wanted && wanted !== 'self' && wanted !== 'player' && !byId.has(wanted) && !byName.has(wanted) && (link.do === 'enable' || link.do === 'disable' || link.do === 'destroy')) say(`acts on “${wanted}”, which is not in this scene`)
        return
      }
      if (wanted === 'player') return
      const target = !wanted || wanted === 'self' ? e : byId.get(wanted) ?? byName.get(wanted)
      if (!target) {
        say(`acts on “${wanted}”, which is not in this scene`)
        return
      }
      if (!known) return
      const theirs = behaviorsOf(target)
      if (!theirs.length) {
        say(`“${target.name}” has no behaviors, so nothing can “${link.do}” it`)
        return
      }
      const actions = declared(theirs, infos, 'actions')
      if (actions && !actions.has(link.do)) say(`“${target.name}” has no action “${link.do}”${actions.size ? ` (its actions: ${[...actions].slice(0, 8).join(', ')})` : ''}`)
    })
  }
  return out
}

/** The static check as Claude reads it: one line per problem, capped. */
export function linkProblemLines(problems: readonly LinkProblem[], limit = 12): string[] {
  const lines = problems.slice(0, limit).map((p) => `“${p.name}” (${p.id}) link ${p.index + 1} “${p.link.when} → ${p.link.do}”: ${p.problem}`)
  if (problems.length > limit) lines.push(`… ${problems.length - limit} more`)
  return lines
}

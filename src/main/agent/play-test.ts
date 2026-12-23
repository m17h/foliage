/**
 * Testing a game in one call (play_game with input and watch, from the start
 * or on the running game): play, hold inputs step by step, report after every step where the
 * watched objects are, which way they face and what animation shows, then
 * the console, a picture and stopping. The AI never edits game code to fake
 * input or to print positions. Runtime errors during the test and watched
 * objects that are not in the game make it fail, said at the top.
 */
import type { EngineCapture, GameInputStep, GamePlayReport, GameStateReport } from '../../shared/engine-rpc'
import type { PictureSize } from '../../shared/player-view'
import type { SnapshotEntity } from '../../shared/play'
import type { EngineInvoker } from './types'
import { PLACEMENT_HINT } from '../../shared/placement'
import { reachText } from '../../shared/reach'
import { PLAYER_VIEW } from '../../shared/player-view'
import { gameSnippet } from './snippet'

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface PlayTestOptions {
  steps?: GameInputStep[]
  /** Entity ids or names to follow after each step (default: the player, else entities with behaviors, at most 6). */
  watch?: string[]
  /** A picture at the end; "colliders": with the physics outlines drawn over it. */
  capture?: boolean | 'colliders' | 'navmesh'
  /** A strip of pictures over time right after the steps: `count` pictures, `every` ms apart (real time). */
  frames?: { count: number; every: number }
  stop?: boolean
  consoleLimit?: number
  /** Screenshot size limit in px. */
  maxSize?: number
  /** The view the pictures are laid out for (default: a player's window). */
  size?: PictureSize
}

const r2 = (v: number) => Math.round(v * 100) / 100

/** One line per watched entity: position, velocity, animation and facing. */
export function entityLine(e: SnapshotEntity): string {
  const parts = [`${e.name} (${e.id}) at [${e.position.map(r2).join(', ')}]`]
  if (e.velocity && e.velocity.some((v) => Math.abs(v) > 0.01)) parts.push(`moving [${e.velocity.map(r2).join(', ')}]`)
  if (e.sprite) parts.push(`shows "${e.sprite.animation}"${e.sprite.direction ? ` facing ${e.sprite.direction}` : ''}${e.sprite.flipX ? ' (flipped)' : ''}`)
  if (e.animator) parts.push(`animator ${e.animator.state}${e.animator.action ? ` + ${e.animator.action}` : ''}`)
  if (!e.enabled) parts.push('disabled')
  return parts.join(', ')
}

/** Which entities to follow: the asked ones (by id or name), else the player, else those with behaviors. */
export function pickWatched(entities: readonly SnapshotEntity[], watch?: readonly string[]): SnapshotEntity[] {
  if (watch?.length) return entities.filter((e) => watch.includes(e.id) || watch.includes(e.name))
  const player = entities.filter((e) => /player|hero/i.test(e.id) || /player|hero/i.test(e.name) || e.behaviors.some((b) => /Character$/.test(b)))
  return (player.length ? player : entities.filter((e) => e.behaviors.length)).slice(0, 6)
}

/** Asked watch targets (ids or names) that match nothing in the running game. */
export function missingWatched(entities: readonly SnapshotEntity[], watch?: readonly string[]): string[] {
  return (watch ?? []).filter((w) => !entities.some((e) => e.id === w || e.name === w))
}

function stateText(r: GameStateReport, watch?: readonly string[]): string {
  const lines = [`status ${r.status}${r.stats ? `, ${Math.round(r.stats.fps)} fps` : ''}, ${r.errorCount} errors, ${r.warningCount} warnings`]
  if (r.build.errors.length) lines.push(...r.build.errors.slice(0, 8).map((e) => `build error: ${typeof e === 'string' ? e : JSON.stringify(e)}`))
  if (r.snapshot) {
    lines.push(...pickWatched(r.snapshot.entities, watch).map(entityLine))
    if (watch?.length && r.snapshot.truncated) lines.push('Only part of the snapshot was returned. Watch individual ids for a smaller result.')
  }
  return lines.join('\n')
}

function consoleText(r: GameStateReport): string {
  if (!r.console.length) return 'console: nothing new'
  return `console (newest last${r.consoleOmitted ? `, ${r.consoleOmitted} older left out` : ''}):\n${r.console.map((l) => `  ${JSON.stringify(l)}`).join('\n')}`
}

/** Pictures in a strip are at most this big unless maxSize says less (several go back at once). */
export const FRAME_SIZE = 560

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * A strip of pictures over time (play_game `frames`, `every`): an effect, a hit or an animation judged
 * in time with its moment, which one picture cannot show. The game runs in real time meanwhile; each
 * picture says when it was taken (a picture itself takes some milliseconds, so gaps are at least that).
 */
export async function frameStrip(invoke: EngineInvoker, frames: { count: number; every: number }, maxSize?: number, now: () => number = () => Date.now(), view?: PictureSize): Promise<{ text: string; content: Content[] }> {
  const count = Math.max(2, Math.min(8, Math.round(frames.count)))
  const every = Math.max(0, frames.every)
  const size = Math.min(maxSize ?? FRAME_SIZE, FRAME_SIZE)
  const content: Content[] = []
  const times: number[] = []
  const start = now()
  for (let i = 0; i < count; i++) {
    const wait = start + i * every - now()
    if (wait > 0) await sleep(wait)
    const at = now() - start
    const shot = (await invoke('game.capture', { maxSize: size, ...(view ? { size: view } : {}), ...(i < count - 1 ? { more: true } : {}) })) as EngineCapture
    times.push(at)
    content.push({ type: 'text', text: `frame ${i + 1}: ${at} ms` }, { type: 'image', data: shot.base64, mimeType: shot.mimeType })
  }
  return { text: `frames: ${count} pictures at ${times.join(', ')} ms after the last input (in order below)`, content }
}

/** The placement lint's lines as Claude reads them (shared/placement.ts). */
export function placementText(lines: readonly string[]): string {
  return [`placement (checked at the scene file's positions):`, ...lines.map((l) => `  ${l}`), `  ${PLACEMENT_HINT}`].join('\n')
}

/** The event trace's lines (what happened between objects, failures first), at most `limit` after the header. */
export function eventsText(lines: readonly string[] | undefined, limit = 14): string | null {
  if (!lines?.length) return null
  const [head, ...rest] = lines
  const shown = rest.slice(0, limit)
  return [head, ...shown.map((l) => `  ${l}`), ...(rest.length > shown.length ? [`  … ${rest.length - shown.length} more`] : [])].join('\n')
}

/** The static link check's lines (links that can't work as written). */
export function linksText(lines: readonly string[]): string {
  return ["links that can't work as written (fix the link or the object it names):", ...lines.map((l) => `  ${l}`)].join('\n')
}

/** What the person could not change by hand (shared/reach.ts), when there is news. Never makes a test fail. */
async function reachBlock(invoke: EngineInvoker): Promise<string | null> {
  try {
    return reachText((await invoke('game.reach', {})).findings)
  } catch {
    return null
  }
}

/** Adds what the person could not change by hand to a play_game result, when there is news. */
export async function withReach<T extends { content: unknown[]; isError?: boolean }>(invoke: EngineInvoker, result: Promise<T>): Promise<T> {
  const r = await result
  const reach = r.isError ? null : await reachBlock(invoke)
  return reach ? { ...r, content: [...r.content, { type: 'text' as const, text: reach }] } : r
}

/** play_game start without a test: the report, with the placement lint, link check and event trace as their own blocks so they are not lost in the JSON. */
export async function playStarted(invoke: EngineInvoker, params: { scene?: string; restart?: boolean; waitMs?: number }): Promise<{ content: Content[]; isError?: boolean }> {
  try {
    const { placement, links, events, ...report } = (await invoke('game.play', params)) as GamePlayReport
    const content: Content[] = [{ type: 'text', text: JSON.stringify(report) }]
    if (placement?.length) content.push({ type: 'text', text: placementText(placement) })
    if (links?.length) content.push({ type: 'text', text: linksText(links) })
    const happened = eventsText(events)
    if (happened) content.push({ type: 'text', text: happened })
    const reach = report.ok ? await reachBlock(invoke) : null
    if (reach) content.push({ type: 'text', text: reach })
    return { content }
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
  }
}

/** What a step does, in a few words. */
export function stepText(step: GameInputStep): string {
  const at = (point: unknown) => (typeof point === 'string' ? `"${point}"` : JSON.stringify(point))
  const { mouse, look } = step
  return [
    step.run !== undefined ? 'run' : '',
    step.actions ? Object.entries(step.actions).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') : '',
    step.keys?.join('+') ?? '',
    look ? ('at' in look ? `look at ${at(look.at)}` : `look ${look.dx},${look.dy}`) : '',
    mouse ? [`mouse${mouse.button ? ` ${mouse.button} button` : ''}`, mouse.at !== undefined ? at(mouse.at) : '', mouse.to !== undefined ? `to ${at(mouse.to)}` : '', mouse.wheel ? `wheel ${mouse.wheel}` : ''].filter(Boolean).join(' ') : '',
    step.until !== undefined ? 'until' : '',
  ].filter(Boolean).join(' ') || 'wait'
}

/** The step with its code made ready for the game page. */
export async function withSnippets(step: GameInputStep): Promise<GameInputStep> {
  return { ...step, ...(step.run !== undefined ? { run: await gameSnippet(step.run) } : {}), ...(step.until !== undefined ? { until: await gameSnippet(step.until) } : {}) }
}

/**
 * Runs the test: optionally starts the game (play), then each step with a
 * state line after it, then console, picture and stop as asked.
 */
export async function playTest(invoke: EngineInvoker, start: { scene?: string; restart?: boolean; waitMs?: number } | null, options: PlayTestOptions): Promise<{ content: Content[]; isError?: boolean }> {
  const content: Content[] = []
  const out: string[] = []
  const failures: string[] = []
  let started = true
  // Each report's console holds only lines new since its call, so error lines count once;
  // the rise in errorCount also catches errors that fell outside the console limit.
  const errorTexts: string[] = []
  const notes: string[] = []
  let errorLines = 0
  let baseErrors: number | null = null
  let lastErrors = 0
  const targets = options.watch?.length ? { watch: options.watch } : {}
  let latest: GameStateReport['snapshot'] = null
  let held = false
  let at = 0
  const shape = options.size === 'panel' ? null : (options.size ?? PLAYER_VIEW)
  const aspect = shape ? shape.width / shape.height : undefined
  // The step of a `picture` stays held while it is taken; the next step lets go by itself.
  const letGo = async () => { held = false; await invoke('game.input', { steps: [], consoleLimit: 0 }) }
  const seen = (r: GameStateReport) => {
    const errors = r.console.filter((l) => l.level === 'error')
    errorLines += errors.length
    for (const l of errors) if (errorTexts.length < 3) errorTexts.push(`${l.text}${l.at ? ` (${l.at})` : ''}`)
    if (baseErrors === null) baseErrors = r.errorCount - errors.length
    lastErrors = r.errorCount
    latest = r.snapshot
  }
  const finish = () => {
    const runtime = Math.max(errorLines, lastErrors - (baseErrors ?? lastErrors))
    if (runtime > 0) failures.push(`${runtime} runtime error${runtime === 1 ? '' : 's'} while playing${errorTexts.length ? `: ${errorTexts.join(' | ')}` : ''}`)
    if (started && options.watch?.length) {
      if (!latest) failures.push('the watched objects could not be seen (the game did not answer)')
      else {
        const gone = missingWatched(latest.entities, options.watch)
        const missing = gone.map((m) => `"${m}"`).join(', ')
        // Something that is not there yet, or no more, is news, not a failed test. None of them there: most likely a wrong name.
        if (missing) (gone.length === options.watch.length ? failures : notes).push(latest.truncated
          ? `could not verify ${missing} in a partial snapshot. Watch individual ids.`
          : `watched ${missing} not in the running game${gone.length === options.watch.length ? '' : ' now'}`)
      }
    }
    const text = [...failures.map((f) => `FAILED: ${f}`), ...notes, ...out].join('\n')
    return { content: [{ type: 'text' as const, text }, ...content], ...(failures.length ? { isError: true } : {}) }
  }
  try {
    if (start) {
      const played = await invoke('game.play', { ...start, ...targets })
      seen(played)
      out.push(`play: ${played.ok ? 'running' : `FAILED: ${played.error ?? 'did not start'}`}`, stateText(played, options.watch))
      if (played.placement?.length) out.push(placementText(played.placement))
      if (played.links?.length) out.push(linksText(played.links))
      const happened = eventsText(played.events)
      if (happened) out.push(happened)
      if (!played.ok) { started = false; failures.push(`the game did not start: ${played.error ?? 'no reason given'}`); out.push(consoleText(played)); return finish() }
      if (!options.steps?.length && played.console.length) out.push(consoleText(played))
    }
    let last: GameStateReport | null = null
    for (const [i, asked] of (options.steps ?? []).entries()) {
      at = i + 1
      const { picture, ...step } = await withSnippets(asked)
      const played: GameStateReport & { said?: string[] } = last = await invoke('game.input', { steps: [step], consoleLimit: options.consoleLimit ?? 30, ...targets, ...(aspect && (step.mouse || step.look) ? { aspect } : {}), ...(picture ? { hold: true } : {}) })
      held = picture === true
      if (picture) {
        const shot = (await invoke('game.capture', { ...(options.maxSize ? { maxSize: options.maxSize } : {}), ...(options.size ? { size: options.size } : {}) })) as EngineCapture
        content.push({ type: 'text', text: `picture during step ${i + 1}:` }, { type: 'image', data: shot.base64, mimeType: shot.mimeType })
      }
      seen(last)
      const report = stateText(last, options.watch).split('\n').slice(1).join('; ')
      out.push(`after step ${i + 1} (${stepText(asked)}, ${asked.ms} ms): ${report || 'no watched objects'}`)
      for (const line of played.said ?? []) out.push(`  ${line}`)
      if (last.console.length) out.push(consoleText(last))
      const happened = eventsText(last.events, 8)
      if (happened) out.push(happened)
    }
    if (held) await letGo()
    if (last) out.push(`end: ${stateText(last, options.watch).split('\n')[0]}`)
    if (options.frames) {
      const strip = await frameStrip(invoke, options.frames, options.maxSize, undefined, options.size)
      out.push(strip.text)
      content.push(...strip.content)
    }
    if (options.capture) {
      const shot = (await invoke('game.capture', { ...(options.maxSize ? { maxSize: options.maxSize } : {}), ...(options.size ? { size: options.size } : {}), ...(options.capture === 'colliders' ? { colliders: true } : {}), ...(options.capture === 'navmesh' ? { navmesh: true } : {}) })) as EngineCapture & { note?: string }
      content.push({ type: 'image', data: shot.base64, mimeType: shot.mimeType })
      if (shot.note) content.push({ type: 'text', text: shot.note })
    }
    // Errors come first: what is out of reach can wait for a test that passes.
    const reach = failures.length || !(start || options.steps?.length) ? null : await reachBlock(invoke)
    if (reach) out.push(reach)
  } catch (error) {
    started = false
    // Steps are played one call each: the step meant is this one.
    failures.push((error instanceof Error ? error.message : String(error)).replace(/^Step \d+: /, `Step ${at}: `))
    if (held) await letGo().catch(() => undefined)
  } finally {
    if (options.stop) {
      try { await invoke('game.stop', {}); out.push('stopped') } catch { /* already stopped */ }
    }
  }
  return finish()
}

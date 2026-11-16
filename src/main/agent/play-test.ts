/**
 * Testing a game in one call (play_game with input and watch, from the start
 * or on the running game): play, hold inputs step by step, report after every step where the
 * watched objects are, which way they face and what animation shows, then
 * the console, a picture and stopping. The AI never edits game code to fake
 * input or to print positions.
 */
import type { EngineCapture, GameInputStep, GamePlayReport, GameStateReport } from '../../shared/engine-rpc'
import type { SnapshotEntity } from '../../shared/play'
import type { EngineInvoker } from './types'

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface PlayTestOptions {
  steps?: GameInputStep[]
  /** Entity ids or names to follow after each step (default: the player, else entities with behaviors, at most 6). */
  watch?: string[]
  capture?: boolean
  stop?: boolean
  consoleLimit?: number
  /** Screenshot size limit in px. */
  maxSize?: number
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

function stateText(r: GameStateReport, watch?: readonly string[]): string {
  const lines = [`status ${r.status}${r.stats ? `, ${Math.round(r.stats.fps)} fps` : ''}, ${r.errorCount} errors, ${r.warningCount} warnings`]
  if (r.build.errors.length) lines.push(...r.build.errors.slice(0, 8).map((e) => `build error: ${typeof e === 'string' ? e : JSON.stringify(e)}`))
  if (r.snapshot) lines.push(...pickWatched(r.snapshot.entities, watch).map(entityLine))
  return lines.join('\n')
}

function consoleText(r: GameStateReport): string {
  if (!r.console.length) return 'console: nothing new'
  return `console (newest last${r.consoleOmitted ? `, ${r.consoleOmitted} older left out` : ''}):\n${r.console.map((l) => `  ${JSON.stringify(l)}`).join('\n')}`
}

/**
 * Runs the test: optionally starts the game (play), then each step with a
 * state line after it, then console, picture and stop as asked.
 */
export async function playTest(invoke: EngineInvoker, start: { scene?: string; restart?: boolean; waitMs?: number } | null, options: PlayTestOptions): Promise<{ content: Content[]; isError?: boolean }> {
  const content: Content[] = []
  const out: string[] = []
  let failed = false
  try {
    if (start) {
      const played = (await invoke('game.play', start)) as GamePlayReport
      out.push(`play: ${played.ok ? 'running' : `FAILED: ${played.error ?? 'did not start'}`}`, stateText(played, options.watch))
      if (!played.ok) { failed = true; out.push(consoleText(played)); return { content: [{ type: 'text', text: out.join('\n') }], isError: true } }
      if (!options.steps?.length && played.console.length) out.push(consoleText(played))
    }
    let last: GameStateReport | null = null
    for (const [i, step] of (options.steps ?? []).entries()) {
      last = (await invoke('game.input', { steps: [step], consoleLimit: options.consoleLimit ?? 30 })) as GameStateReport
      const what = [step.actions ? Object.entries(step.actions).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') : '', step.keys?.join('+') ?? '', step.look ? `look ${step.look.dx},${step.look.dy}` : ''].filter(Boolean).join(' ') || 'wait'
      out.push(`after step ${i + 1} (${what}, ${step.ms} ms): ${stateText(last, options.watch).split('\n').slice(1).join('; ') || 'no watched objects'}`)
      if (last.console.length) out.push(consoleText(last))
    }
    if (last) out.push(`end: ${stateText(last, options.watch).split('\n')[0]}`)
    if (options.capture) {
      const shot = (await invoke('game.capture', options.maxSize ? { maxSize: options.maxSize } : {})) as EngineCapture & { note?: string }
      content.push({ type: 'image', data: shot.base64, mimeType: shot.mimeType })
    }
  } catch (error) {
    failed = true
    out.push(`ERROR: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    if (options.stop) {
      try { await invoke('game.stop', {}); out.push('stopped') } catch { /* already stopped */ }
    }
  }
  return { content: [{ type: 'text', text: out.join('\n') }, ...content], ...(failed ? { isError: true } : {}) }
}

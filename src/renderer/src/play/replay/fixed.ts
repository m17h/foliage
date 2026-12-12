import { KEY_CODE_PATTERN } from '@shared/engine-rpc'
import type { SyntheticInput } from '@shared/play'
import { CHECK_LIMITS } from '@shared/play-checks'
import { playStore } from '@/store/play'
import { advanceReplay, playRunToken } from '../controller'
import { delay, type TimedStep } from './keyboard'

const SAMPLE_TICKS = 15
const ticksAt = (ms: number) => Math.round(ms * 60 / 1000)
const msAt = (ticks: number) => Math.round(ticks * 1000 / 60)
export type Sample = (ms: number) => Promise<void>

/** Frame boundaries, never render timestamps, define the input tape. Cap
 * catch-up after stalls and loads so the player still has time to react. */
function transport(signal: AbortSignal, speed: number, sample?: Sample) {
  const token = playRunToken()
  let frame = 0
  let held: string[] = []
  let next = performance.now()
  function guard() {
    if (signal.aborted || token !== playRunToken() || playStore.getState().status !== 'playing') {
      throw new Error('Replay was stopped or interrupted.')
    }
  }
  function press(keys: string[]) {
    guard()
    const events: SyntheticInput[] = []
    for (const code of held) if (!keys.includes(code)) events.push({ kind: 'key', code, down: false })
    for (const code of keys) if (!held.includes(code)) events.push({ kind: 'key', code, down: true })
    if (events.length) playStore.getState().sendInput(events)
    held = keys
  }
  async function advance(limit: number) {
    guard()
    if (next > performance.now()) await delay(next - performance.now(), signal)
    guard()
    const period = 1000 / (60 * speed)
    const now = performance.now()
    next = Math.max(next, now - 5 * period)
    const ticks = Math.min(limit - frame, SAMPLE_TICKS - frame % SAMPLE_TICKS, Math.max(1, 1 + Math.floor((now - next) / period)))
    await advanceReplay(ticks)
    guard()
    frame += ticks
    next += ticks * period
    if (frame % SAMPLE_TICKS === 0) await sample?.(msAt(frame))
    guard()
  }
  async function finish() {
    if (frame % SAMPLE_TICKS) await sample?.(msAt(frame))
    press([])
  }
  return { frame: () => frame, press, advance, finish }
}

export async function playFixed(steps: readonly TimedStep[], signal: AbortSignal, speed: number,
  enter: (index: number) => void, sample?: Sample, stopAt = Infinity) {
  const game = transport(signal, speed, sample)
  let ms = 0
  for (const [i, step] of steps.entries()) {
    if (ms >= stopAt) break
    enter(i)
    game.press(step.kind === 'keys' ? step.keys : [])
    ms = Math.min(stopAt, ms + step.ms)
    // Round cumulative endpoints. Rounding each row independently loses
    // time when a fast tap and an overlapping key are only one tick apart.
    const end = ticksAt(ms)
    while (game.frame() < end) await game.advance(end)
    if (step.kind === 'keys' && !step.join) game.press([])
  }
  await game.finish()
}

/** Focused recorder and private continuation share one clock. Never send a
 * transition without storing exactly the frames that received it. */
export function liveKeys(signal: AbortSignal, sample?: Sample) {
  const game = transport(signal, 1, sample)
  const budget = CHECK_LIMITS.maxTotalMs
  const steps: TimedStep[] = []
  let held: string[] = []
  const changes: string[][] = []
  let done = false, cancelled = false
  const change = (keys: string[]) => {
    if (done || changes.length >= CHECK_LIMITS.steps) return
    held = keys
    changes.push(keys)
  }
  const key = (code: string, down: boolean) => {
    if (!KEY_CODE_PATTERN.test(code) || code.startsWith('Mouse') || held.includes(code) === down) return
    if (down && held.length >= CHECK_LIMITS.maxKeys) return
    change(down ? [...held, code] : held.filter(k => k !== code))
  }
  const release = () => { if (held.length) change([]) }
  const finish = () => { done = true }
  const cancel = () => { done = cancelled = true }
  const outcome = (async () => {
    let from = 0, keys: string[] = []
    while ((!done || changes.length) && !cancelled && game.frame() < ticksAt(budget)) {
      const prior = steps.at(-1)
      const changed = changes.shift()
      if (!prior || changed || prior.ms >= CHECK_LIMITS.maxStepMs) {
        if (sample && steps.length === CHECK_LIMITS.steps) break
        from = game.frame()
        keys = changed ?? keys
        game.press(keys)
        if (sample) {
          if (prior?.kind === 'keys' && keys.length) prior.join = true
          steps.push(keys.length ? { kind: 'keys', keys, ms: 0 } : { kind: 'wait', ms: 0 })
        }
      }
      // A queued press and release must each get at least one actual tick.
      const end = Math.min(ticksAt(budget), from + ticksAt(CHECK_LIMITS.maxStepMs))
      await game.advance(changes.length ? game.frame() + 1 : end)
      if (sample) steps.at(-1)!.ms = msAt(game.frame()) - msAt(from)
    }
    if (cancelled) return { steps: [] }
    await game.finish()
    if (sample && !steps.some(s => s.kind === 'keys')) return { steps: [], note: 'No keys recorded. Try again and press a game key.' }
    return { steps, note: !done && sample ? 'Recording reached the limit. Review the steps before saving.' : undefined }
  })()
  return { key, release, finish, cancel, budget, outcome, remaining: () => budget - msAt(game.frame()) }
}

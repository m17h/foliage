/** A recorder owns one temporary Play. Only the focused keyboard surface feeds it. */
import { KEY_CODE_PATTERN } from '@shared/engine-rpc'
import { CHECK_LIMITS, type CheckStep } from '@shared/play-checks'
import { playStore } from '@/store/play'
import { playGame, stopGame } from '../agent'
import { playRunToken } from '../controller'

export type RecordedKeys = { steps: CheckStep[]; note?: string }
export type KeyRecorder = ReturnType<typeof recordKeys>

export function recordKeys(previous: CheckStep[], ready: () => void, replay?: { seed: number; beforeStop(): Promise<void> }) {
  const room = CHECK_LIMITS.steps - previous.length
  const budget = CHECK_LIMITS.maxTotalMs - previous.reduce((n, s) => n + ('ms' in s ? s.ms : 0), 0)
  if (room < 1 || budget < CHECK_LIMITS.minKeyMs) throw new Error('Make room for more steps or start a new check.')
  if (playStore.getState().status !== 'stopped') throw new Error('Stop Play before recording keys.')

  const steps: CheckStep[] = []
  const held = new Set<string>()
  let resolve!: (outcome: RecordedKeys) => void
  const outcome = new Promise<RecordedKeys>((done) => { resolve = done })
  const opening = replay ? playGame({ waitMs: 250 }, 'check', replay.seed) : playGame({ waitMs: 250 }, 'check')
  const token = playRunToken()
  const ours = () => token === playRunToken()
  let finished = false
  let last: number | null = null
  let continuous = false
  let remaining = budget
  const unsubscribe = playStore.subscribe(({ status }) => {
    if (!ours() || status === 'paused' || (status === 'stopped' && last !== null)) {
      end(false, 'Play was interrupted. The check is unchanged.')
    }
  })
  let timer = setTimeout(() => end(false, 'The game took too long to start.'), 30_000)

  function end(keep: boolean, note?: string) {
    if (finished) return
    finished = true
    clearTimeout(timer)
    unsubscribe()
    const active = () => ours() && playStore.getState().status !== 'stopped'
    if (active()) playStore.getState().sendInput([{ kind: 'release-all' }])
    const done = () => {
      if (active()) stopGame()
      if (keep && !steps.some((s) => s.kind === 'keys')) {
        resolve({ steps: [], note: 'No keys recorded. Try again and press a game key.' })
      } else resolve({ steps: keep ? steps : [], note })
    }
    if (replay && keep && active()) void replay.beforeStop().then(done, done)
    else done()
  }

  void opening.then((start) => {
    if (finished) return
    if (!start.ok || !ours() || playStore.getState().status !== 'playing') {
      end(false, start.error ?? 'Play was interrupted.')
      return
    }
    clearTimeout(timer)
    timer = setTimeout(finish, budget)
    last = performance.now()
    ready()
  }).catch((error: unknown) => end(false, error instanceof Error ? error.message : 'Could not start recording.'))

  // Close one interval whenever the set of held keys changes. A quick tap
  // still needs a frame to register. Split long intervals into editable steps.
  function flush(): boolean {
    if (finished || last === null || !ours() || playStore.getState().status !== 'playing') return false
    const now = performance.now()
    const minimum = held.size ? CHECK_LIMITS.minKeyMs : 1
    let ms = Math.max(held.size ? minimum : 0, Math.round(now - last))
    last = now
    // With one free row, let the first actual key use it instead of the
    // delay while the user finds their key.
    if (!held.size && !steps.length && room === 1) ms = 0
    while (ms > 0) {
      if (remaining < minimum || steps.length >= room) break
      let part = Math.min(ms, remaining, CHECK_LIMITS.maxStepMs)
      if (part < ms && part < remaining && ms - part < minimum) part -= minimum - (ms - part)
      const previousStep = steps.at(-1)
      if (continuous && previousStep?.kind === 'keys') previousStep.join = true
      steps.push(held.size ? { kind: 'keys', keys: [...held], ms: part } : { kind: 'wait', ms: part })
      continuous = held.size > 0
      ms -= part
      remaining -= part
    }
    if (ms > 0 || steps.length === room || remaining < CHECK_LIMITS.minKeyMs) {
      end(true, 'Recording reached the limit. Review the steps before saving.')
      return false
    }
    return true
  }

  function key(code: string, down: boolean) {
    if (!KEY_CODE_PATTERN.test(code) || code.startsWith('Mouse') || held.has(code) === down) return
    if (down && held.size >= CHECK_LIMITS.maxKeys) return
    if (!flush()) return
    if (down) held.add(code)
    else held.delete(code)
    if (!held.size) continuous = false
    playStore.getState().sendInput([{ kind: 'key', code, down }])
  }

  function release() {
    if (!held.size || !flush()) return
    held.clear()
    continuous = false
    playStore.getState().sendInput([{ kind: 'release-all' }])
  }

  function finish() {
    if (flush()) end(true)
  }

  return { key, release, finish, cancel: () => end(false), budget, outcome }
}

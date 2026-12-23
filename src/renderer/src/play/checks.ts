/** Run a saved check through Play's real input, error reporting, event trace and snapshots. */
import { parsePlayCheck, type CheckResult, type CheckStep, type PlayCheck } from '@shared/play-checks'
import type { GameSnapshot, SnapshotReading } from '@shared/play'
import { playStore } from '@/store/play'
import { playGame, sendGameInput, stopGame } from './agent'
import { advanceReplay, startReplay, checkHasSave, closeCheckForReopen, currentSession, playRunToken, reopenCheck, setCheckSpeed } from './controller'
import { playFixed, type Sample } from './replay/fixed'
import { playRecording, type TimedStep } from './replay/keyboard'
import { useTraceStore } from './trace-store'

type Assertion = Exclude<CheckStep, { kind: 'keys' | 'wait' | 'reopen' }>
type Options = {
  signal?: AbortSignal
  onStep?: (index: number) => void
  /** Optional timeline observer in the replay window, after startup and just before Stop. */
  onReady?: () => void
  sample?: Sample
  beforeStop?: () => Promise<void>
  /** Preview a prefix of a keyboard recording, never a subset of a saved test. */
  stopAtMs?: number
  onDrift?: (ms: number) => void
}

function readingFor(step: Assertion): SnapshotReading | undefined {
  switch (step.kind) {
    case 'health': return { kind: 'health', id: step.id }
    case 'counter': return { kind: 'counter', name: step.name }
    case 'item': return { kind: 'item', inventory: step.inventory, item: step.item, owner: step.owner }
    case 'score': return { kind: 'score' }
    default: return undefined
  }
}

/** Steps count the time the game ran, so a game that stands still makes its check longer: that is not the game's fault. */
function stoodStill(): string {
  const stop = playStore.getState().stats?.breakdown?.stop
  if (!stop || stop.ms < 500) return ''
  return ` The game stood still ${stop.count === 1 ? 'once' : `${stop.count} times`}, for up to ${(stop.ms / 1000).toFixed(1)} seconds. A computer often does while it prepares a game's graphics the first time: run the check again before changing the game.`
}

function mismatch(step: Assertion, snapshot: GameSnapshot, seen: ReadonlySet<string>): string | null {
  switch (step.kind) {
    case 'saved':
      if (checkHasSave() === step.present) return null
      return step.present ? 'Expected saved progress. The game had no save.' : 'Expected no saved progress. The game had a save.'
    case 'event':
      if (seen.has(step.name)) return null
      if (useTraceStore.getState().lost) return `Could not verify “${step.name}”. Some events were dropped.`
      return `Expected “${step.name}” to have happened. It was not recorded during this run.`
    case 'scene':
      if (snapshot.scene === step.path) return null
      return `Expected scene “${step.path}”. The game is in “${snapshot.scene}”.`
    case 'object': {
      const item = snapshot.entities.find((e) => e.id === step.id)
      if (item?.enabled === step.enabled) return null
      const actual = item ? item.enabled ? 'enabled' : 'disabled' : 'missing'
      return `Expected “${step.id}” to be ${step.enabled ? 'enabled' : 'disabled'}. It was ${actual}.`
    }
    case 'health':
    case 'counter':
    case 'item':
    case 'score': {
      if (snapshot.reading === step.value) return null
      const what = step.kind === 'health' ? `health for “${step.id}”`
        : step.kind === 'counter' ? `inventory count for “${step.name}”`
        : step.kind === 'item' ? `count of “${step.item}” in “${step.inventory}” for “${step.owner ?? 'player'}”`
        : 'score'
      const actual = snapshot.reading !== undefined ? `Actual value was ${snapshot.reading}.`
        : step.kind === 'item' ? 'The inventory or item is missing from Data.'
        : 'The game did not provide that value.'
      return `Expected ${what} to be ${step.value}. ${actual}`
    }
  }
}

export async function runPlayCheck(input: PlayCheck, { signal, onStep, onReady, sample, beforeStop, stopAtMs, onDrift }: Options = {}): Promise<CheckResult> {
  const parsed = parsePlayCheck(input)
  let step = -1
  const failed = (message: string): CheckResult => ({ ok: false, step, message })
  if (!parsed.ok) return failed(parsed.error)
  if (signal?.aborted) return failed('Check cancelled.')
  if (playStore.getState().status !== 'stopped') return failed('Stop Play before running a check.')
  const { steps, speed = 1 } = parsed.check

  const recorded = parsed.check.seed !== undefined
  const fixed = parsed.check.clock === 'fixed'
  if (stopAtMs !== undefined && (!recorded || !beforeStop || !Number.isFinite(stopAtMs) || stopAtMs < 0 ||
      steps.some(s => s.kind !== 'keys' && s.kind !== 'wait'))) return failed('Only a keyboard recording can replay to a moment.')
  const keyboard = new AbortController()

  // Keep only requested event names, even if earlier entries roll out of the trace.
  const wanted = new Set(steps.flatMap((s) => s.kind === 'event' ? [s.name] : []))
  const seen = new Set<string>()
  let priorRun = useTraceStore.getState().run
  const unsubscribe = useTraceStore.subscribe(({ entries, run }) => {
    if (run <= priorRun || seen.size === wanted.size) return
    for (const e of entries) {
      // An ignored trigger is also recorded as an object event, with a reason.
      if ((e.kind === 'event' || e.kind === 'emit') && !e.reason && e.event && wanted.has(e.event)) seen.add(e.event)
    }
  })

  // Starting the current scene takes ownership synchronously, before saving and building.
  // Cancel a slow startup too. Never stop a later Play, even if it runs the same build.
  const opening = fixed ? startReplay(parsed.check.seed!, true) : parsed.check.seed === undefined ? playGame({ waitMs: 250 }, 'check') : playGame({ waitMs: 250 }, 'check', parsed.check.seed)
  let token = playRunToken()
  let reopening = false
  let cancel!: (error: Error) => void
  const cancelled = new Promise<never>((_, reject) => { cancel = reject })
  const onAbort = () => cancel(new Error('Check cancelled.'))
  signal?.addEventListener('abort', onAbort, { once: true })
  const interrupted = playStore.subscribe(({ status }) => {
    // A manual Stop can happen in the middle of a long key press or startup.
    if (!reopening && status === 'stopped' && playRunToken() !== token) cancel(new Error('Play was stopped or interrupted.'))
  })
  const timeout = fixed && beforeStop ? 150 : 90
  const timer = setTimeout(() => cancel(new Error(`The check took longer than ${timeout} seconds.${stoodStill()}`)), timeout * 1000)
  const checkRun = () => {
    if (signal?.aborted) throw new Error('Check cancelled.')
    if (playRunToken() !== token || playStore.getState().status !== 'playing') throw new Error('Play was stopped or interrupted.')
    const error = currentSession()?.firstError
    if (error !== undefined) throw new Error(`The game reported an error. ${error.slice(0, 500)}`)
  }
  try {
    const start = await Promise.race([opening, cancelled])
    if (!start.ok) return failed(start.error ?? 'The game could not start.')
    checkRun()
    if (fixed) await Promise.race([advanceReplay(0), cancelled])
    else if (speed !== 1) setCheckSpeed(speed)
    checkRun()
    onReady?.()
    if (fixed && sample) await Promise.race([sample(0), cancelled])
    const select = (index: number) => {
      // A hold can outlive cancellation. Ignore its next row in a newer run.
      checkRun()
      step = index
      onStep?.(index)
      checkRun()
    }
    for (let index = 0; index < steps.length; index++) {
      const action = steps[index]!
      select(index)
      if (action.kind === 'reopen') {
        await Promise.race([closeCheckForReopen(), cancelled])
        checkRun()
        // The old trace must not satisfy an assertion about the reopened game.
        priorRun = useTraceStore.getState().run
        seen.clear()
        // Only ignore Stop during our own synchronous transition between frames.
        reopening = true
        const next = reopenCheck(token)
        token = playRunToken()
        reopening = false
        const result = await Promise.race([next, cancelled])
        if (!result.ok) return failed(result.error ?? 'The game could not reopen.')
        checkRun()
        if (fixed) await Promise.race([advanceReplay(0), cancelled])
        else if (speed !== 1) setCheckSpeed(speed)
      } else if (action.kind === 'keys' || action.kind === 'wait') {
        const first = index
        if (recorded) {
          const group: TimedStep[] = [action]
          while (index + 1 < steps.length) {
            const next = steps[index + 1]!
            if (next.kind !== 'keys' && next.kind !== 'wait') break
            group.push(next)
            index++
          }
          if (fixed) {
            const playback = playFixed(group, keyboard.signal, speed, offset => { if (offset) select(first + offset) }, sample, stopAtMs)
            await Promise.race([playback, cancelled])
            checkRun()
            continue
          }
          const playback = playRecording(group, {
            signal: keyboard.signal, speed, stopAtMs,
            enter: offset => { if (offset) select(first + offset) },
            send: events => {
              checkRun()
              playStore.getState().sendInput(events)
            },
          })
          const drift = await Promise.race([playback, cancelled])
          checkRun()
          onDrift?.(drift)
          if (!beforeStop) {
            const snapshot = await Promise.race([playStore.getState().snapshot(), cancelled])
            checkRun()
            if (!snapshot) return failed('The game did not respond after the recorded input.')
          }
          continue
        }
        const commands = [action.kind === 'keys' ? { keys: action.keys, ms: action.ms } : { ms: action.ms }]
        let part = action
        while (part.kind === 'keys' && part.join) {
          const next = steps[index + 1]
          if (next?.kind !== 'keys') break
          commands.push({ keys: next.keys, ms: next.ms })
          part = next
          index++
        }
        const input = commands.length > 1 || speed !== 1
          ? sendGameInput({ steps: commands }, (offset) => select(first + offset), speed)
          : sendGameInput({ steps: commands })
        const report = await Promise.race([input, cancelled])
        checkRun()
        if (!report.snapshot) return failed('The game did not respond after the step.')
      } else {
        // Requests flush the trace first and filter by id before the 200-object limit.
        const watch = 'id' in action ? [action.id] : undefined
        const snapshot = await Promise.race([playStore.getState().snapshot(watch, readingFor(action)), cancelled])
        checkRun()
        if (!snapshot) return failed('The game did not report its state.')
        const problem = mismatch(action, snapshot, seen)
        if (problem) return failed(problem)
      }
    }
    if (beforeStop) {
      await Promise.race([beforeStop(), cancelled])
      checkRun()
    }
    return { ok: true, step: -1, message: steps.length === 1 ? 'The step passed.' : `All ${steps.length} steps passed.` }
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  } finally {
    keyboard.abort()
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    unsubscribe()
    interrupted()
    if (playRunToken() === token && playStore.getState().status !== 'stopped') stopGame()
  }
}

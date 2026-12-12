/** Run a saved check through Play's real input, error reporting, event trace and snapshots. */
import { parsePlayCheck, type CheckResult, type CheckStep, type PlayCheck } from '@shared/play-checks'
import type { GameSnapshot, SnapshotReading } from '@shared/play'
import { playStore } from '@/store/play'
import { playGame, sendGameInput, stopGame } from './agent'
import { currentSession, playRunToken } from './controller'
import { useTraceStore } from './trace-store'

type Assertion = Exclude<CheckStep, { kind: 'keys' | 'wait' }>
type Options = { signal?: AbortSignal; onStep?: (index: number) => void }

function readingFor(step: Assertion): SnapshotReading | undefined {
  switch (step.kind) {
    case 'health': return { kind: 'health', id: step.id }
    case 'counter': return { kind: 'counter', name: step.name }
    case 'score': return { kind: 'score' }
    default: return undefined
  }
}

function mismatch(step: Assertion, snapshot: GameSnapshot, seen: ReadonlySet<string>): string | null {
  switch (step.kind) {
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
    case 'score': {
      if (snapshot.reading === step.value) return null
      const what = step.kind === 'health' ? `health for “${step.id}”` : step.kind === 'counter' ? `inventory count for “${step.name}”` : 'score'
      const actual = snapshot.reading === undefined ? 'The game did not provide that value.' : `Actual value was ${snapshot.reading}.`
      return `Expected ${what} to be ${step.value}. ${actual}`
    }
  }
}

export async function runPlayCheck(input: PlayCheck, { signal, onStep }: Options = {}): Promise<CheckResult> {
  const parsed = parsePlayCheck(input)
  let step = -1
  const failed = (message: string): CheckResult => ({ ok: false, step, message })
  if (!parsed.ok) return failed(parsed.error)
  if (signal?.aborted) return failed('Check cancelled.')
  if (playStore.getState().status !== 'stopped') return failed('Stop Play before running a check.')
  const { steps } = parsed.check

  // Keep only requested event names, even if earlier entries roll out of the trace.
  const wanted = new Set(steps.flatMap((s) => s.kind === 'event' ? [s.name] : []))
  const seen = new Set<string>()
  const priorRun = useTraceStore.getState().run
  const unsubscribe = useTraceStore.subscribe(({ entries, run }) => {
    if (run <= priorRun || seen.size === wanted.size) return
    for (const e of entries) {
      // An ignored trigger is also recorded as an object event, with a reason.
      if ((e.kind === 'event' || e.kind === 'emit') && !e.reason && e.event && wanted.has(e.event)) seen.add(e.event)
    }
  })

  // Starting the current scene takes ownership synchronously, before saving and building.
  // Cancel a slow startup too. Never stop a later Play, even if it runs the same build.
  const opening = playGame({ waitMs: 250 }, 'check')
  const token = playRunToken()
  let cancel!: (error: Error) => void
  const cancelled = new Promise<never>((_, reject) => { cancel = reject })
  const onAbort = () => cancel(new Error('Check cancelled.'))
  signal?.addEventListener('abort', onAbort, { once: true })
  const interrupted = playStore.subscribe(({ status }) => {
    // A manual Stop can happen in the middle of a long key press or startup.
    if (status === 'stopped' && playRunToken() !== token) cancel(new Error('Play was stopped or interrupted.'))
  })
  const timer = setTimeout(() => cancel(new Error('The check took longer than 90 seconds.')), 90_000)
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
    for (const [index, action] of steps.entries()) {
      step = index
      onStep?.(index)
      checkRun()
      if (action.kind === 'keys' || action.kind === 'wait') {
        const command = action.kind === 'keys' ? { keys: action.keys, ms: action.ms } : { ms: action.ms }
        const report = await Promise.race([sendGameInput({ steps: [command] }), cancelled])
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
    return { ok: true, step: -1, message: steps.length === 1 ? 'The step passed.' : `All ${steps.length} steps passed.` }
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    unsubscribe()
    interrupted()
    if (playRunToken() === token && playStore.getState().status !== 'stopped') stopGame()
  }
}

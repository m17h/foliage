import type { SyntheticInput } from '@shared/play'
import type { CheckStep } from '@shared/play-checks'

export type TimedStep = Extract<CheckStep, { kind: 'wait' | 'keys' }>

interface Playback {
  speed: number
  signal: AbortSignal
  enter(index: number): void
  send(events: SyntheticInput[]): void
  stopAtMs?: number
}

export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = () => {
      signal.removeEventListener('abort', finish)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    if (signal.aborted) finish()
    else signal.addEventListener('abort', finish, { once: true })
  })
}

/** One clock for all adjacent recorded steps. State queries between key
 * transitions add a variable delay to every subsequent input. Only query
 * when we reach an assertion, the selected moment or the end of the run. */
export async function playRecording(steps: readonly TimedStep[], playback: Playback) {
  const { enter, send, signal, speed, stopAtMs = Infinity } = playback
  const start = performance.now()
  let elapsed = 0
  let maxDrift = 0
  let held: string[] = []

  function transition(keys: string[]) {
    const edges: SyntheticInput[] = []
    for (const code of held) if (!keys.includes(code)) edges.push({ kind: 'key', code, down: false })
    for (const code of keys) if (!held.includes(code)) edges.push({ kind: 'key', code, down: true })
    if (edges.length) send(edges)
    held = keys
  }

  for (const [index, step] of steps.entries()) {
    if (signal.aborted || elapsed >= stopAtMs) break
    enter(index)
    if (signal.aborted) break
    transition(step.kind === 'keys' ? step.keys : [])
    elapsed = Math.min(stopAtMs, elapsed + step.ms)
    const deadline = start + elapsed / speed
    await delay(Math.max(0, deadline - performance.now()), signal)
    if (signal.aborted) return maxDrift
    maxDrift = Math.max(maxDrift, Math.abs(performance.now() - deadline))
    if (step.kind !== 'keys' || !step.join) transition([])
  }
  if (!signal.aborted) transition([])
  return maxDrift
}

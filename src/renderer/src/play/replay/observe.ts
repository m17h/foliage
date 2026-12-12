import { playStore } from '@/store/play'
import { captureGameCanvas, currentSession, playRunToken, replayBuild } from '../controller'
import { useTraceStore } from '../trace-store'
import { appendMoment, moment, SAMPLE_MS, type Run } from './timeline'

/** One observer per private Play. No polling in ordinary Play, no outstanding
 * work pile-up, and a token check on either side of every asynchronous read. */
export function observeReplay(scene: string) {
  const run: Run = { scene, build: { id: 0, hash: null }, moments: [], partial: false }
  let token = -1, started = 0
  let active = false
  let interval: ReturnType<typeof setInterval> | undefined
  let pending: Promise<void> | undefined
  let previous = new Map<number, number>()
  const current = () => active && playRunToken() === token && playStore.getState().status === 'playing'
  async function read() {
    if (!current()) return
    const ms = Math.round(performance.now() - started)
    const [snapshot, photo] = await Promise.all([
      playStore.getState().snapshot(undefined, { kind: 'score' }),
      captureGameCanvas(416),
    ])
    if (!current()) return
    if (!snapshot) { run.partial = true; return }
    const { entries, lost } = useTraceStore.getState()
    // Entries already delivered can receive merged repeats with the same sequence id.
    const fresh = entries.filter((e) => previous.get(e.seq) !== e.count)
    previous = new Map(entries.map((e) => [e.seq, e.count]))
    if (lost || fresh.length > 12 || snapshot.truncated || ms - (run.moments.at(-1)?.ms ?? 0) > 2 * SAMPLE_MS) run.partial = true
    run.error = currentSession()?.firstError?.slice(0, 500)
    appendMoment(run, moment(ms, snapshot, fresh, photo?.base64))
  }
  const sample = () => {
    if (pending || !current()) return
    pending = read().catch(() => { run.partial = true }).finally(() => { pending = undefined })
  }
  const onReady = () => {
    const build = replayBuild()
    if (!build) throw new Error('The replay was interrupted.')
    run.build = build
    token = playRunToken()
    started = performance.now()
    active = true
    sample()
    interval = setInterval(sample, SAMPLE_MS)
  }
  const beforeStop = async () => {
    clearInterval(interval)
    await pending
    if (!current()) return
    await read()
  }
  const dispose = () => {
    clearInterval(interval)
    active = false
  }
  return { run, onReady, beforeStop, dispose }
}

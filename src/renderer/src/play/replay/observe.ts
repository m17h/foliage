import { playStore } from '@/store/play'
import { captureGameCanvas, currentSession, playRunToken, replayBuild } from '../controller'
import { useTraceStore } from '../trace-store'
import { appendMoment, moment, SAMPLE_MS, type Run } from './timeline'

/** Sample only after the game acknowledges a fixed tick, before advancing
 * again. A slow picture or scene load never shifts the next input. */
export function observeReplay(scene: string) {
  const run: Run = { scene, build: { id: 0, hash: null }, moments: [], partial: false, samples: [] }
  let token = -1
  let previous = new Map<number, number>()
  const current = () => playRunToken() === token && playStore.getState().status === 'playing'
  const onReady = () => {
    const build = replayBuild()
    if (!build) throw new Error('The replay was interrupted.')
    if (build.scene !== scene) throw new Error('The starting scene changed before recording began.')
    run.build = build
    token = playRunToken()
  }
  async function sample(ms: number) {
    if (!current()) { run.partial = true; return }
    const [snapshot, photo] = await Promise.all([
      playStore.getState().snapshot(undefined, { kind: 'score' }),
      captureGameCanvas(416),
    ])
    if (!current() || !snapshot) { run.partial = true; return }
    const { entries, lost } = useTraceStore.getState()
    // Entries already delivered can receive merged repeats with the same sequence id.
    const fresh = entries.filter((e) => previous.get(e.seq) !== e.count)
      .map((e) => ({ ...e, count: Math.max(1, e.count - (previous.get(e.seq) ?? 0)) }))
    previous = new Map(entries.map((e) => [e.seq, e.count]))
    if (lost || fresh.length > 12 || snapshot.truncated || ms - (run.moments.at(-1)?.ms ?? 0) > SAMPLE_MS) run.partial = true
    // Compare every reported object, pose, velocity, score and event, even
    // before the 15-second picture window. Retain only a digest per sample.
    const bytes = new TextEncoder().encode(JSON.stringify([snapshot, fresh]))
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    if (!current()) { run.partial = true; return }
    const session = currentSession()
    run.error = session?.firstError?.slice(0, 500)
    if (session?.buildId !== run.build.id || session.hash !== run.build.hash) {
      run.partial = true
      run.error ??= 'The code changed during capture. Record again with a single build.'
    }
    run.samples!.push({ ms, digest: Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('') })
    appendMoment(run, moment(ms, snapshot, fresh, photo?.base64))
  }
  return { run, onReady, sample, dispose: () => { token = -1 } }
}

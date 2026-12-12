/** The last 15 seconds of a private recording. Timed input is kept from
 * the beginning so even a late moment can be reached from an empty save. */
import { traceSentence, type TraceEntry } from '@shared/event-trace'
import type { GameSnapshot } from '@shared/play'
import { CHECK_LIMITS, type CheckStep, type PlayCheck } from '@shared/play-checks'
import type { Vec3 } from '@shared/scene'

export const HISTORY_MS = 15_000
export const SAMPLE_MS = 250
const MAX_POINTS = HISTORY_MS / SAMPLE_MS + 2
const MAX_PHOTO = 150_000
const PICTURE_BUDGET = 4_000_000

export interface Moment {
  ms: number
  scene: string
  frame: number
  gameTime: number
  score?: number
  objects: { id: string; name: string; position: Vec3; enabled: boolean; behaviors: string[] }[]
  events: { text: string; at: number; contact: boolean; pair?: string; kinds: string[]; event: string }[]
  photo?: string
}

export interface Run {
  scene: string
  build: { id: number; hash: string | null; revision?: string; sources?: [string, string][] }
  moments: Moment[]
  samples?: { ms: number; digest: string }[]
  partial: boolean
  error?: string
}

export interface Clip {
  original: Run
  replay?: Run
  /** Index of the original moment where the latest replay stopped. */
  replayEnd?: number
  check: PlayCheck
  path?: string
}

export function moment(ms: number, state: GameSnapshot, events: TraceEntry[], photo?: string): Moment {
  // Players, moving objects and named behaviors first. Never retain a large scene snapshot.
  const rank = (e: GameSnapshot['entities'][number]) =>
    /^(player|hero)$/i.test(e.id) || /^(player|hero)$/i.test(e.name) ? 0 : e.velocity ? 1 : e.behaviors.length ? 2 : 3
  return {
    ms, scene: state.scene.slice(0, 512), gameTime: state.time, frame: state.frame, score: state.reading,
    objects: state.entities.toSorted((a, b) => rank(a) - rank(b)).slice(0, 8).map((e) => ({
      id: e.id.slice(0, 256), name: e.name.slice(0, 160), position: e.position, enabled: e.enabled,
      behaviors: e.behaviors.slice(0, 6).map((name) => name.slice(0, 128)),
    })),
    events: events.slice(-12).map((e) => ({
      text: traceSentence(e).slice(0, 240) + (e.count > 1 ? ' ×' + e.count : ''), at: e.t, contact: e.kind === 'contact',
      event: e.event?.slice(0, 100) ?? '',
      kinds: [e.source?.kind, e.target?.kind].flatMap((kind) => kind ? [kind.slice(0, 128)] : []),
      pair: e.kind === 'contact' ? JSON.stringify([e.event?.slice(0, 100), [e.source?.id.slice(0, 256), e.target?.id.slice(0, 256)].sort()]) : undefined,
    })),
    photo: photo && photo.length <= MAX_PHOTO ? photo : undefined,
  }
}

export function appendMoment(run: Run, next: Moment): void {
  if (run.moments.length && next.ms < run.moments.at(-1)!.ms) return
  run.moments.push(next)
  while (run.moments.length > MAX_POINTS || run.moments[0]!.ms < next.ms - HISTORY_MS) run.moments.shift()
  let remaining = PICTURE_BUDGET
  for (let i = run.moments.length - 1; i >= 0; i--) {
    const m = run.moments[i]!
    remaining -= m.photo?.length ?? 0
    if (remaining < 0) delete m.photo
  }
}

export function nearest(points: Moment[], ms: number): number {
  let best = 0
  for (let i = 1; i < points.length; i++) if (Math.abs(points[i]!.ms - ms) < Math.abs(points[best]!.ms - ms)) best = i
  return best
}

export function chordAt(steps: CheckStep[], ms: number): string[] {
  for (const step of steps) {
    if (!('ms' in step)) continue
    if (ms < step.ms) return step.kind === 'keys' ? step.keys : []
    ms -= step.ms
  }
  return []
}

export const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s'

export interface Verdict {
  level: 'different' | 'similar' | 'unknown'
  message: string
  at?: number
}

/** Timing and random generators outside the engine can vary. Report observed
 * differences, not the absence of every possible divergence. */
export function compareRuns(a: Run, b: Run): Verdict {
  const left = a.moments.at(-1), right = b.moments.at(-1)
  if (b.error && b.error.replace(/^The game reported an error\. /, '') === a.error) {
    return { level: 'unknown', message: 'Both runs reported the same error. ' + a.error }
  }
  if (b.error) return { level: 'different', message: 'Replay stopped. ' + b.error }
  if (!left || !right || a.scene !== b.scene) return { level: 'unknown', message: 'The same starting scene and measurements are needed.' }
  const difference = (at: number, message: string): Verdict => ({ level: 'different', message, at })
  if (left.scene !== right.scene) return difference(left.ms, 'The game finished in a different scene.')
  if ((left.score === undefined) !== (right.score === undefined)) return { level: 'unknown', message: 'A score reading was missing from one run.' }
  if (left.score !== right.score) return difference(left.ms, `Score changed from ${left.score ?? 'unknown'} to ${right.score ?? 'unknown'}.`)
  if (a.error) return difference(left.ms, 'The original error was not reported this time.')
  if (a.samples && b.samples) {
    const expected = a.samples.filter(s => s.ms <= left.ms)
    if (expected.length !== b.samples.length || left.ms !== right.ms || expected.some((s, i) => s.ms !== b.samples![i]!.ms)) {
      return { level: 'unknown', message: 'Replay did not reach the same ticks as the recording.' }
    }
    const changed = expected.find((s, i) => s.digest !== b.samples![i]!.digest)
    if (changed) return difference(changed.ms, `Game state or events differed at ${seconds(changed.ms)}.`)
    if (a.partial || b.partial || !expected.length) return { level: 'unknown', message: 'Some samples or events were missing. Compare the pictures by hand.' }
    return { level: 'similar', message: 'All sampled objects, events, scores and game times matched.' }
  }
  const start = Math.max(a.moments[0]!.ms, b.moments[0]!.ms)
  if (start > Math.min(left.ms, right.ms)) return { level: 'unknown', message: 'The two recordings do not overlap.' }
  const events = (r: Run) => r.moments.flatMap((m) => m.events.map((e) => ({ ...e, ms: m.ms })))
    .filter((e) => start < SAMPLE_MS || e.ms >= start + SAMPLE_MS)
  const leftEvents = events(a), rightEvents = events(b)
  // Contact edges can chatter as an object settles. Keep all counts in the
  // inspector, but compare the pairs once, independent of sampling cadence.
  const contactPairs = (list: typeof leftEvents) => new Map(list.filter((e) => e.contact).map((e) => [e.pair ?? e.text.replace(/ ×\d+$/, ''), e]))
  const original = leftEvents.filter((e) => !e.contact), replay = rightEvents.filter((e) => !e.contact)
  if (!a.partial && !b.partial) {
    for (let i = 0; i < Math.max(original.length, replay.length); i++) {
      const x = original[i], y = replay[i]
      if (!x || !y || x.text !== y.text) return difference(x?.ms ?? y!.ms,
        `Event changed near ${seconds(x?.ms ?? y!.ms)}. Original “${x?.text ?? 'none'}”, replay “${y?.text ?? 'none'}”.`)
      if (Math.abs(x.at - y.at) > 0.35) return difference(x.ms, `“${x.text}” happened at a different game time.`)
    }
  }
  if (Math.abs(left.ms - right.ms) > 500) return { level: 'unknown', message: 'Replay timing drifted. Inspect the two views at the same moment.' }
  for (const item of left.objects) {
    const other = right.objects.find((o) => o.id === item.id)
    if (!other || item.enabled !== other.enabled) return difference(left.ms, `“${item.name}” changed or left the sampled objects.`)
    if (Math.hypot(...item.position.map((v, i) => v - other.position[i]!)) > 0.5) {
      return difference(left.ms, `“${item.name}” ended more than half a unit from its recorded position.`)
    }
  }
  if (!a.partial && !b.partial) {
    const x = contactPairs(leftEvents), y = contactPairs(rightEvents)
    for (const [key, e] of x) if (!y.has(key)) return difference(e.ms, `Contact missing from replay. ${e.text}`)
    for (const [key, e] of y) if (!x.has(key)) return difference(e.ms, `New contact in replay. ${e.text}`)
  }
  if (a.partial || b.partial) return { level: 'unknown', message: 'Some samples or events were missing. Compare the pictures by hand.' }
  const added = right.objects.find((obj) => !left.objects.some((o) => o.id === obj.id))
  if (added) return difference(left.ms, `“${added.name}” appeared in the replay’s sampled objects.`)
  // A detour can end at exactly the same place. Require consecutive aligned
  // readings and allow one sample of timing jitter in either direction.
  let previous: { key: string; ms: number } | undefined
  for (const point of a.moments) {
    if (point.ms < start) continue
    const nearby = b.moments.filter((p) => Math.abs(p.ms - point.ms) <= SAMPLE_MS)
    const aligned = nearby.some((p) => Math.abs(p.ms - point.ms) <= SAMPLE_MS / 2)
    if (!aligned) { previous = undefined; continue }
    const changed = point.objects.find((obj) => nearby.every((p) => {
      const other = p.objects.find((o) => o.id === obj.id)
      return other && (obj.enabled !== other.enabled || Math.hypot(...obj.position.map((v, i) => v - other.position[i]!)) > 0.5)
    }))
    const key = nearby.every((p) => p.scene !== point.scene) ? 'scene'
      : point.score !== undefined && nearby.every((p) => p.score !== undefined && p.score !== point.score) ? 'score'
      : changed ? 'object ' + changed.id : undefined
    if (key && key === previous?.key && point.ms - previous.ms <= SAMPLE_MS * 2) {
      return difference(previous.ms, `The sampled ${key} differed near ${seconds(previous.ms)}, even though the ending matched.`)
    }
    previous = key ? { key, ms: point.ms } : undefined
  }
  return { level: 'similar', message: 'No difference found in sampled events, scenes, score or tracked positions.' }
}

/** Compare only the part actually played. A later failure and inputs beyond
 * the selected point are still available in the original recording. */
export function replayVerdict(clip: Clip): Verdict | undefined {
  const { original, replay, replayEnd } = clip
  if (!replay) return undefined
  if (replayEnd === undefined || replayEnd >= original.moments.length - 1) return compareRuns(original, replay)
  return compareRuns({ ...original, moments: original.moments.slice(0, replayEnd + 1), error: undefined }, replay)
}

/** Replay after edits is useful. Taking control requires stronger evidence
 * that we reached the selected tick in the same version of the game. */
export function continuationProblem(clip: Clip): string | undefined {
  const { original, replay, replayEnd } = clip
  if (!replay || replayEnd === undefined || !original.samples || !replay.samples) return 'Replay this moment first.'
  const a = original.build, b = replay.build
  if (!a.hash || a.hash !== b.hash || !a.revision || a.revision !== b.revision) {
    return 'The code or starting scene changed. Record again to play from here.'
  }
  const target = original.moments[replayEnd]?.ms
  if (target === undefined || replay.samples.at(-1)?.ms !== target || !original.samples.some(s => s.ms === target)) {
    return 'Replay did not reach the selected moment.'
  }
  const verdict = replayVerdict(clip)
  if (verdict?.level !== 'similar') return 'Could not resume safely. ' + (verdict?.message ?? 'The replay could not be verified.')
}

/** The saved check can catch the same regression after the clip is gone. */
export function replayCheck(clip: Clip): PlayCheck {
  const steps = clip.check.steps.slice()
  const last = clip.original.moments.at(-1)
  if (last?.score !== undefined && steps.length < CHECK_LIMITS.steps) steps.push({ kind: 'score', value: last.score })
  if (last && steps.length < CHECK_LIMITS.steps) steps.push({ kind: 'scene', path: last.scene })
  // A title screen can switch scenes before input starts. Assert only
  // an observed starting scene and leave room for the outcome first.
  const first = clip.original.moments[0]
  if (first && first.ms < SAMPLE_MS && first.scene === clip.original.scene && steps.length < CHECK_LIMITS.steps) {
    steps.unshift({ kind: 'scene', path: first.scene })
  }
  return { ...clip.check, steps }
}

export function describeMoment(clip: Clip, point: Moment): string {
  const { original, check } = clip
  return [
    `Scene ${JSON.stringify(point.scene)}, frame ${point.frame} at ${seconds(point.ms)}. Build ${original.build.hash ?? original.build.id}, seed ${check.seed}.`,
    `Started in ${JSON.stringify(original.scene)} (editor revision ${original.build.revision ?? 'unknown'}). Game time ${point.gameTime.toFixed(2)} s.`,
    ...(clip.replay ? [`Replay build ${clip.replay.build.hash ?? clip.replay.build.id}, editor revision ${clip.replay.build.revision ?? 'unknown'}.`] : []),
    `Keys: ${chordAt(check.steps, point.ms).join(' + ') || 'none'}. Score: ${point.score ?? 'unavailable'}.`,
    ...point.objects.slice(0, 4).map((e) => JSON.stringify({ id: e.id, position: e.position, enabled: e.enabled, behaviors: e.behaviors })),
    ...point.events.slice(-5).map((e) => JSON.stringify({ gameTime: Number(e.at.toFixed(3)), event: e.text })),
    ...(original.error ? [JSON.stringify({ error: original.error })] : []),
    ...(clip.replayEnd !== undefined ? ['Replay stopped at ' + seconds(original.moments[clip.replayEnd]!.ms) + '.'] : []),
    ...(clip.replay ? [replayVerdict(clip)!.message] : []),
  ].join('\n')
}

import { describe, expect, it, vi } from 'vitest'
import { codeForQuestion, relevantSources } from './code'
import type { GameSnapshot } from '@shared/play'
import { parsePlayCheck } from '@shared/play-checks'
import { appendMoment, continuationProblem, chordAt, compareRuns, describeMoment, moment, nearest, replayCheck, replayVerdict, type Run } from './timeline'

const scene = 'scenes/main.scene.json'
const snapshot: GameSnapshot = {
  scene, frame: 10, truncated: false, reading: 1, time: 1, paused: false,
  entities: Array.from({ length: 12 }, (_, i) => ({
    id: i === 10 ? 'player' : 'b' + i, name: 'Object ' + i, position: [i, 0, 0], rotation: [0, 0, 0], enabled: true, behaviors: [],
  })),
}
const contact = {
  t: 1, kind: 'contact' as const, seq: 2, count: 1, event: 'touched',
  source: { id: 'player', name: 'Hero' }, target: { id: 'b2', name: 'Box' },
}
function run(): Run {
  return { build: { id: 3, hash: 'abc' }, scene, partial: false, moments: [moment(0, snapshot, []), moment(500, snapshot, [contact], 'base64')] }
}

describe('gameplay replay', () => {
  it('bounds pictures separately from sampled state and keeps the last 15 seconds only', () => {
    const r = run()
    for (let i = 1; i <= 225; i++) appendMoment(r, moment(500 + i * 250, snapshot, [], 'x'.repeat(140_000)))
    expect(r.moments.length).toBe(61)
    expect(r.moments[0]!.ms).toBe(r.moments.at(-1)!.ms - 15_000)
    expect(r.moments.reduce((n, x) => n + (x.photo?.length ?? 0), 0)).toBeLessThanOrEqual(4_000_000)
    expect(r.moments.at(-1)?.photo).toBeDefined()
    expect(moment(0, snapshot, [], 'x'.repeat(150_001)).photo).toBeUndefined()
    expect(r.moments[0]!.objects).toHaveLength(8)
    expect(r.moments[0]!.objects[0]?.id).toBe('player')
  })

  it('scrubs to a nearby retained sample while keeping the complete keyboard track', () => {
    expect(nearest(run().moments, 270)).toBe(1)
    const check = { name: 'Try', seed: 42, steps: [{ kind: 'wait' as const, ms: 100 }, { kind: 'keys' as const, ms: 950, keys: ['KeyD'] }] }
    expect(chordAt(check.steps, 90)).toEqual([])
    expect(chordAt(check.steps, 100)).toEqual(['KeyD'])
    expect(chordAt(check.steps, 1050)).toEqual([])
    const saved = replayCheck({ original: run(), check })
    expect(saved.steps[0]).toEqual({ kind: 'scene', path: scene })
    expect(saved.steps.slice(-2)).toEqual([{ kind: 'score', value: 1 }, { kind: 'scene', path: scene }])
    expect(check.steps).toHaveLength(2)
    expect(parsePlayCheck(check)).toEqual({ ok: true, check })
    expect(parsePlayCheck({ ...check, seed: -1 }).ok).toBe(false)
    const text = describeMoment({ original: run(), check }, run().moments[1]!)
    expect(text).toContain('KeyD')
    expect(text).toContain('Hero” touched “Box')
    expect(text).toContain('seed 42')
    expect(text).toContain('Build abc')
    expect(text).not.toContain('base64')
  })

  it('compares a replay through a selected moment without using later scores, errors or events', () => {
    const original = run(), replay = run()
    original.moments.push(moment(900, { ...snapshot, reading: 11 }, []))
    original.error = 'later'
    const clip = { original, replay, check: { name: 'Test', steps: [], seed: 43 } }
    expect(replayVerdict(clip)?.level).toBe('different')
    expect(replayVerdict({ ...clip, replayEnd: 1 })?.level).toBe('similar')
    expect(replayCheck({ ...clip, replayEnd: 1 }).steps).toContainEqual({ kind: 'score', value: 11 })
    expect(original.moments).toHaveLength(3)
    expect(original.error).toBe('later')
  })

  it('guards takeover using digests from before the picture window, the starting scene and actual tick coverage', () => {
    const original = run()
    original.build.revision = 'start'
    original.samples = [{ ms: 0, digest: 'a' }, { ms: 250, digest: 'b' }, { ms: 500, digest: 'c' }]
    original.moments.shift()
    const replay = structuredClone(original)
    const clip = { original, replay, replayEnd: 0, check: { name: 'Test', steps: [], seed: 1 } }
    expect(continuationProblem(clip)).toBeUndefined()
    replay.samples![0]!.digest = 'different'
    expect(continuationProblem(clip)).toContain('differed at 0.00 s')
    replay.samples![0]!.digest = 'a'
    replay.partial = true
    expect(continuationProblem(clip)).toContain('missing')
    replay.partial = false
    replay.build.revision = 'changed'
    expect(continuationProblem(clip)).toContain('starting scene changed')
    replay.build.revision = 'start'
    replay.samples!.pop()
    expect(continuationProblem(clip)).toContain('selected moment')
  })

  it('reports sustained mid-run divergence even when the game returns to the recorded endpoint', () => {
    const original = run()
    original.moments = [0, 250, 500, 750, 1000, 1250, 1500].map((ms) => moment(ms, snapshot, []))
    const replay = structuredClone(original)
    for (const point of replay.moments.slice(1, -1)) point.objects[0]!.position = [150, 0, 0]
    expect(compareRuns(original, replay)).toMatchObject({ level: 'different', at: 500 })
    const changed = run()
    changed.moments[1] = moment(500, snapshot, [{ ...contact, target: { id: 'other', name: 'Box' } }])
    expect(compareRuns(run(), changed).message).toContain('Contact missing')
    changed.moments[1] = moment(500, snapshot, [{ ...contact, source: contact.target, target: contact.source }])
    expect(compareRuns(run(), changed).level).toBe('similar')
    expect(compareRuns({ ...run(), error: 'oops' }, { ...run(), error: 'The game reported an error. oops' }).level).toBe('unknown')
  })

  it('uses bounded, build-linked excerpts and labels an edited script in the unsent question', async () => {
    const original = run()
    original.build.revision = 'ff0234ab'
    const point = moment(100, snapshot, [{ ...contact, target: { ...contact.target, kind: 'Box' } }])
    original.build.sources = [['behaviors/Box.ts', 'old'], ['behaviors/../Box.ts', 'ignored'], ['other.ts', 'ignored']]
    expect(relevantSources(original, point)).toEqual([['behaviors/Box.ts', 'old']])
    const src = '\n'.repeat(20) + 'onTriggerEnter(other) { /* boom */ }\n' + 'x'.repeat(4000)
    vi.stubGlobal('fetch', async () => new Response(src, { headers: { 'Content-Length': String(src.length) } }))
    try {
      const [code] = await codeForQuestion(original, point, new AbortController().signal)
      expect(code).toContain('onTriggerEnter')
      expect(code).toContain('current file differs')
      expect(code!.length).toBeLessThan(1600)
      expect(describeMoment({ original, check: { name: 'Test', steps: [], seed: 123 } }, point)).toContain('editor revision ff0234ab')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('distinguishes differences, insufficient samples and a similar replay after a rebuild', () => {
    expect(compareRuns(run(), { ...run(), build: { id: 9, hash: 'new' } }).level).toBe('similar')
    expect(compareRuns(run(), { ...run(), partial: true }).level).toBe('unknown')
    expect(compareRuns(run(), { ...run(), moments: [] }).level).toBe('unknown')
    const r = run()
    r.moments[1]!.score = 2
    expect(compareRuns(run(), r)).toMatchObject({ level: 'different', message: expect.stringMatching(/Score changed/), at: 500 })
    const changed = run()
    changed.moments[1]!.events[0]!.contact = false
    const baseline = structuredClone(changed)
    changed.moments[1]!.events[0]!.at += 1
    expect(compareRuns(baseline, changed).message).toContain('different game time')
    changed.moments[1]!.events = []
    expect(compareRuns(baseline, changed).message).toContain('Event changed')
    expect(compareRuns(run(), changed).message).toContain('Contact missing')
    changed.moments[1]!.events = run().moments[1]!.events
    changed.moments[1]!.events[0]!.text += ' ×4'
    expect(compareRuns(run(), changed).level).toBe('similar')
    const moved = run()
    moved.moments[1]!.objects[0]!.position = [55, 10, 5]
    expect(compareRuns(run(), moved).message).toContain('position')
    moved.moments[1]!.scene = 'scenes/two.scene.json'
    expect(compareRuns(run(), moved).message).toContain('different scene')
  })
})

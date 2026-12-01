/**
 * The event trace's recorder: bounded ring, merged repeats, batches for the
 * editor, and what the gameplay kit records (events, links with their
 * results and reasons, game events, counters, scenes), plus its cost.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { traceFailed as traceFailedEntry, traceSentence, traceSummary, type TraceEntry } from '@shared/event-trace'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'
import { fire, inventoryOf } from './gameplay'
import { EventTrace, startTrace, stopTrace, traceOf } from './trace'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
  vi.restoreAllMocks()
})

describe('EventTrace', () => {
  it('keeps at most its capacity, oldest dropping off, and counts entries lost before they were sent', () => {
    let now = 0
    const trace = new EventTrace(() => now, 10)
    for (let i = 0; i < 25; i++) {
      now = i
      trace.record({ kind: 'emit', event: `e${i}`, listeners: 0 })
    }
    const kept = trace.entries()
    expect(kept).toHaveLength(10)
    expect(kept[0]!.event).toBe('e15')
    expect(kept.at(-1)!.event).toBe('e24')
    const batch = trace.takeUnsent()!
    expect(batch.entries.map((e) => e.event)).toEqual(kept.map((e) => e.event))
    expect(batch.lost).toBe(15)
    expect(trace.takeUnsent()).toBeNull()
  })

  it('merges repeats (also an event and its link repeating together) and sends an updated count again', () => {
    let now = 0
    const trace = new EventTrace(() => now)
    const source = { id: 'spikes', name: 'Spikes', kind: 'Hazard' }
    for (let i = 0; i < 50; i++) {
      now = i / 60
      trace.record({ kind: 'event', source, event: 'stayed', info: 'by “Hero”', listeners: 0, links: 1 })
      trace.record({ kind: 'link', source, event: 'stayed', action: 'message', target: null, value: 'Ouch', ok: true })
    }
    expect(trace.entries()).toHaveLength(2)
    expect(trace.entries()[0]!.count).toBe(50)
    const first = trace.takeUnsent()!
    expect(first.entries).toHaveLength(2)
    now = 5
    trace.record({ kind: 'event', source, event: 'stayed', info: 'by “Hero”', listeners: 0, links: 1 })
    const again = trace.takeUnsent()!
    expect(again.entries).toHaveLength(1)
    expect(again.entries[0]).toMatchObject({ seq: first.entries[0]!.seq, count: 51, t: 5 })
  })

  it('keeps one entry per counter with its latest count', () => {
    const trace = new EventTrace(() => 0)
    for (let i = 1; i <= 10; i++) trace.record({ kind: 'counter', event: 'coins', value: String(i) })
    expect(trace.entries()).toHaveLength(1)
    expect(traceSentence(trace.entries()[0]!)).toBe('Counter “coins” is now 10')
  })
})

const Bomb = defineBehavior({
  name: 'Bomb',
  events: [{ name: 'lit' }],
  actions: [{ name: 'explode' }],
  setup: () => ({
    explode() {
      throw new Error('fuse too short')
    },
  }),
})

function scene(extra: unknown[] = []) {
  return {
    format: 'foliage.scene',
    name: 'Trace',
    mode: '2d',
    gravity: [0, 0, 0],
    entities: [
      { id: 'player', name: 'Hero', transform: { position: [0, 0, 0] }, components: { collider: { shape: 'box' }, body: { kind: 'kinematic' }, behaviors: { TopDownCharacter: {} } } },
      { id: 'lever', name: 'Lever', transform: { position: [3, 0, 0] }, components: { collider: { shape: 'box' }, behaviors: { Switch: {} }, links: [
        { when: 'on', do: 'open', target: 'gate' },
        { when: 'on', do: 'open', target: 'ghost' },
        { when: 'on', do: 'fly', target: 'gate' },
        { when: 'on', do: 'message' },
        { when: 'on', do: 'explode', target: 'bomb' },
        { when: 'on', do: 'open', target: 'shed' },
      ] } },
      { id: 'gate', name: 'Gate', transform: { position: [6, 0, 0] }, components: { collider: { shape: 'box' }, behaviors: { Door: { opensWith: 'link' } } } },
      { id: 'shed', name: 'Shed door', enabled: false, transform: { position: [8, 0, 0] }, components: { collider: { shape: 'box' }, behaviors: { Door: { opensWith: 'link' } } } },
      { id: 'bomb', name: 'Bomb', transform: { position: [9, 0, 0] }, components: { behaviors: { Bomb: {} } } },
      ...extra,
    ],
  }
}

async function traced(extra: unknown[] = []) {
  t = await createTestGame(scene(extra), [{ path: 'behaviors/Bomb.ts', exports: { default: Bomb } }])
  const trace = startTrace(t.game, () => t!.clock.elapsed, { bus: t.events })
  t.step(2)
  return trace
}

const sentences = (entries: readonly TraceEntry[]) => entries.map(traceSentence)

describe('the kit records what happened', () => {
  it('a lever: its event, each link with its result, and plain reasons for the ones that failed', async () => {
    const trace = await traced()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const hero = t!.world.getEntity('player')!
    ;(t!.world.getEntity('lever')!.get('Switch') as { interact: (by: unknown) => void }).interact(hero)
    const all = trace.entries()
    const event = all.find((e) => e.kind === 'event' && e.event === 'on')!
    expect(event).toMatchObject({ source: { id: 'lever', name: 'Lever', kind: 'Switch' }, links: 6 })
    expect(traceSentence(event)).toBe('Switch “Lever”: on (by “Hero”)')
    const links = all.filter((e) => e.kind === 'link')
    expect(sentences(links)).toEqual([
      'Switch “Lever” on → Door “Gate”: open ✓',
      'Switch “Lever” on → “ghost”: open ✗ there is no object “ghost” in the game',
      'Switch “Lever” on → Door “Gate”: fly ✗ its behaviors (Door) don\'t do “fly”',
      'Switch “Lever” on → show the message ✗ it has no message, so nothing happened',
      'Switch “Lever” on → Bomb “Bomb”: explode ✗ it broke: fuse too short',
      'Switch “Lever” on → Door “Shed door”: open ✓ but “Shed door” is turned off, so it may not show',
    ])
    expect(links.map((l) => l.index)).toEqual([0, 1, 2, 3, 4, 5])
    // Still said in the console, as before.
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('fuse too short')
    // The gate opened all the same: one failing link doesn't stop the others.
    expect((t!.world.getEntity('gate')!.get('Door') as { opened: boolean }).opened).toBe(true)
  })

  it('a target that was removed says when; a game event says how many listened; an event nothing hears says so', async () => {
    const trace = await traced()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    t!.step(30)
    t!.world.getEntity('gate')!.destroy()
    const hero = t!.world.getEntity('player')!
    ;(t!.world.getEntity('lever')!.get('Switch') as { interact: (by: unknown) => void }).interact(hero)
    const gone = trace.entries().find((e) => e.kind === 'link' && e.index === 0)!
    expect(traceSentence(gone)).toMatch(/^Switch “Lever” on → “gate”: open ✗ “Gate” was removed at 0\.\d s$/)

    t!.events.on('goal-reached', () => {})
    t!.events.on('goal-reached', () => {})
    t!.game.events.emit('goal-reached', { score: 3 })
    t!.game.events.emit('nobody-cares')
    expect(sentences(trace.entries().filter((e) => e.kind === 'emit'))).toEqual(['Game event “goal-reached” (score 3) → 2 listeners', 'Game event “nobody-cares” → nobody listens'])

    fire(t!.game, t!.world.getEntity('bomb')!, 'lit')
    expect(traceSentence(trace.entries().at(-1)!)).toBe('Bomb “Bomb”: lit (nothing is linked to it)')
    // An object's event sends a game event too: that is part of its own entry, not a second one.
    expect(trace.entries().filter((e) => e.kind === 'emit' && e.event === 'lit')).toHaveLength(0)
  })

  it('counters, scene starts and a give link; Claude reads failures first', async () => {
    const pad = { id: 'pad', name: 'Pad', transform: { position: [0, -4, 0] }, components: { collider: { shape: 'box', trigger: true }, behaviors: { TriggerArea: {} }, links: [{ when: 'entered', do: 'give', value: 'coins 5' }, { when: 'entered', do: 'slider', value: 'oops' }] } }
    const trace = await traced([pad])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fire(t!.game, t!.world.getEntity('pad')!, 'entered', { by: t!.world.getEntity('player') })
    inventoryOf(t!.game).add('coins', 2)
    const lines = sentences(trace.entries())
    expect(lines).toContain('Trigger area “Pad” entered → give “coins 5” ✓')
    expect(lines).toContain('Trigger area “Pad” entered → set the slider “oops” ✗ the value should read like “speed = 3” (it is “oops”)')
    expect(lines).toContain('Counter “coins” is now 7')
    await t!.game.loadScene(t!.game.scenePath)
    expect(traceSentence(trace.entries().at(-1)!)).toBe('Scene “scenes/main.scene.json” started')
    const summary = traceSummary(trace.entries(), { limit: 3 })
    expect(summary[0]).toMatch(/^events \(1 failed, listed first; \d+ older left out\):$/)
    expect(summary[1]).toContain('✗ the value should read like')
    expect(summary).toHaveLength(4)
  })

  it('3D: a player walking into a trigger area opens a door; a defeated enemy gives coins', async () => {
    const scene3d = {
      format: 'foliage.scene',
      name: 'Trace 3D',
      mode: '3d',
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [30, 1, 30] }, components: { mesh: { shape: 'box' }, collider: {} } },
        { id: 'player', name: 'Hero', transform: { position: [0, 1, 0] }, components: { mesh: { shape: 'capsule' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { ThirdPersonCharacter: {}, Health: { max: 50 } } } },
        { id: 'plate', name: 'Plate', transform: { position: [0, 0.5, 0] }, components: { collider: { shape: 'box', size: [3, 1, 3], trigger: true }, behaviors: { TriggerArea: {} }, links: [{ when: 'entered', do: 'open', target: 'door' }] } },
        { id: 'door', name: 'Big door', transform: { position: [0, 1, -6] }, components: { mesh: { shape: 'box' }, collider: {}, behaviors: { Door: { opensWith: 'link' } } } },
        { id: 'slime', name: 'Slime', transform: { position: [5, 0.5, 0] }, components: { mesh: { shape: 'sphere' }, collider: {}, behaviors: { Health: { max: 1, team: 'enemy' } }, links: [{ when: 'defeated', do: 'give', value: 'coins 3' }] } },
      ],
    }
    t = await createTestGame(scene3d)
    const trace = startTrace(t.game, () => t!.clock.elapsed, { bus: t.events })
    t.step(30)
    const slime = t.world.getEntity('slime')!
    ;(slime.get('Health') as { damage: (i: unknown) => unknown }).damage({ amount: 5, team: 'player' })
    t.step(5)
    const lines = sentences(trace.entries())
    expect(lines.some((l) => /^Trigger area “Plate”: entered \(by “Hero”\)$/.test(l))).toBe(true)
    expect(lines).toContain('Trigger area “Plate” entered → Door “Big door”: open ✓')
    expect(lines).toContain('Health “Slime” defeated → give “coins 3” ✓')
    expect(lines).toContain('Counter “coins” is now 3')
    expect(trace.entries().filter(traceFailedEntry)).toEqual([])
  })

  it('the static check finds nothing wrong with links between the engine’s own behaviors', async () => {
    const { buildRegistry } = await import('./behaviors')
    const { BUILTIN_MODULES } = await import('./builtin')
    const { checkSceneLinks } = await import('@shared/event-trace')
    const infos = buildRegistry([...BUILTIN_MODULES]).infos
    const e = (id: string, b: string, links: unknown[] = []) => ({ id, name: id, components: { behaviors: { [b]: {} }, links } })
    const problems = checkSceneLinks([
      e('lever', 'Switch', [{ when: 'on', do: 'open', target: 'gate' }, { when: 'off', do: 'close', target: 'gate' }, { when: 'pressed', do: 'turnOff', target: 'lamp' }]),
      e('gate', 'Door', [{ when: 'opened', do: 'message', value: 'Open!' }, { when: 'locked', do: 'sound', value: 'thud' }]),
      e('lamp', 'TriggerArea', [{ when: 'entered', do: 'give', value: 'gems 2' }, { when: 'left', do: 'turnOn', target: 'lamp' }]),
      e('npc', 'Talk', [{ when: 'choice-1', do: 'give', value: 'coins 10' }, { when: 'finished', do: 'open', target: 'chest' }]),
      e('chest', 'Chest', [{ when: 'opened', do: 'checkpoint' }]),
      e('boss', 'Health', [{ when: 'defeated', do: 'enable', target: 'gate' }, { when: 'hurt', do: 'healFull', target: 'boss' }]),
      e('clock', 'Timer', [{ when: 'finished', do: 'scene', value: 'scenes/end' }]),
    ], infos)
    expect(problems.map((p) => `${p.id}: ${p.problem}`)).toEqual([])
  })

  it('says why an event didn’t happen when an object lets it pass (“Only once”, “Works once”)', async () => {
    const pad = { id: 'pad', name: 'Pad', transform: { position: [0, -4, 0] }, components: { collider: { shape: 'box', trigger: true }, behaviors: { TriggerArea: { once: true } }, links: [{ when: 'entered', do: 'give', value: 'keys 1' }] } }
    const once = { id: 'once', name: 'Old lever', transform: { position: [-3, 0, 0] }, components: { collider: { shape: 'box' }, behaviors: { Switch: { once: true } } } }
    const trace = await traced([pad, once])
    const hero = t!.world.getEntity('player')!
    const area = t!.world.getEntity('pad')!.get('TriggerArea') as { onTriggerEnter: (e: unknown) => void; onTriggerExit: (e: unknown) => void }
    area.onTriggerEnter(hero)
    area.onTriggerExit(hero)
    area.onTriggerEnter(hero)
    const lever = t!.world.getEntity('once')!.get('Switch') as { interact: (by: unknown) => void }
    lever.interact(hero)
    lever.interact(hero)
    const lines = sentences(trace.entries())
    expect(lines).toContain('Trigger area “Pad”: entered ignored: it reacts only once (“Only once”)')
    expect(lines).toContain('Switch “Old lever”: off ignored: it works once and stays on (“Works once”)')
    expect(inventoryOf(t!.game).count('keys')).toBe(1)
  })

  it('records nothing for a game without a trace (exported games)', async () => {
    t = await createTestGame(scene(), [{ path: 'behaviors/Bomb.ts', exports: { default: Bomb } }])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(traceOf(t.game)).toBeNull()
    fire(t.game, t.world.getEntity('lever')!, 'on', {})
    expect(traceOf(t.game)).toBeNull()
  })

  it('costs little: a traced event with a link stays within a few microseconds (measured, loose bound)', async () => {
    const quiet = { id: 'q', name: 'Quiet', components: { behaviors: { Bomb: {} }, links: [{ when: 'lit', do: 'give', value: 'sparks 1' }] } }
    await traced([quiet])
    const game = t!.game
    const q = t!.world.getEntity('q')!
    const run = (n: number) => {
      const start = performance.now()
      for (let i = 0; i < n; i++) fire(game, q, 'lit', { i })
      return (performance.now() - start) / n
    }
    run(2000)
    const on = run(20_000)
    stopTrace(game, t!.events)
    run(2000)
    const off = run(20_000)
    // eslint-disable-next-line no-console
    console.info(`event trace cost: ${(on * 1000).toFixed(2)} µs per traced event with a link, ${(off * 1000).toFixed(2)} µs untraced`)
    expect(on).toBeLessThan(0.05)
    expect(on - off).toBeLessThan(0.03)
  })
})

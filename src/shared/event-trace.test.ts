import { describe, expect, it } from 'vitest'
import { checkSceneLinks, linkProblemLines, plainKind, traceMentions, traceParts, traceSentence, traceSummary, type LinkBehaviorInfo, type TraceEntry } from './event-trace'

const lever = { id: 'lever', name: 'Lever', kind: 'Switch' }
const gate = { id: 'gate', name: 'Gate', kind: 'Door' }

let seq = 0
const entry = (e: Partial<TraceEntry>): TraceEntry => ({ seq: ++seq, t: 1, count: 1, kind: 'link', ...e })

describe('sentences', () => {
  it('reads each kind of entry in plain words, objects named with what they are', () => {
    expect(plainKind('TriggerArea')).toBe('Trigger area')
    // Acronyms and 2D/3D keep their capitals ("Follow camera2 d" before).
    expect(plainKind('FollowCamera2D')).toBe('Follow camera 2D')
    expect(plainKind('HUDBar')).toBe('HUD bar')
    expect(plainKind('player_stats')).toBe('Player stats')
    expect(plainKind('Camera3d')).toBe('Camera 3D')
    expect(traceSentence(entry({ kind: 'event', source: lever, event: 'on', info: 'by “Hero”', links: 1, listeners: 0 }))).toBe('Switch “Lever”: on (by “Hero”)')
    expect(traceSentence(entry({ kind: 'event', source: lever, event: 'off', links: 0, listeners: 0 }))).toBe('Switch “Lever”: off (nothing is linked to it)')
    expect(traceSentence(entry({ source: lever, event: 'on', action: 'open', target: gate, ok: true }))).toBe('Switch “Lever” on → Door “Gate”: open ✓')
    expect(traceSentence(entry({ source: lever, event: 'on', action: 'open', target: null, wanted: 'exit', ok: false, reason: 'there is no object “exit” in the game' }))).toBe('Switch “Lever” on → “exit”: open ✗ there is no object “exit” in the game')
    expect(traceSentence(entry({ source: lever, event: 'on', action: 'message', target: null, value: 'Hi', ok: true }))).toBe('Switch “Lever” on → show the message “Hi” ✓')
    expect(traceSentence(entry({ kind: 'emit', event: 'goal', listeners: 1 }))).toBe('Game event “goal” → 1 listener')
    expect(traceSentence(entry({ kind: 'error', source: lever, event: 'on', reason: 'code listening to “on” failed: x' }))).toBe('Switch “Lever” on ✗ code listening to “on” failed: x')
  })

  it('keeps objects apart in the pieces so the editor can make them clickable', () => {
    const parts = traceParts(entry({ source: lever, event: 'on', action: 'open', target: gate, ok: true }))
    expect(parts.filter((p) => typeof p !== 'string')).toEqual([{ ref: lever }, { ref: gate }])
  })

  it('finds entries of an object by id or name', () => {
    const e = entry({ source: lever, event: 'on', action: 'open', target: gate, ok: true })
    expect(traceMentions(e, 'gate')).toBe(true)
    expect(traceMentions(e, 'Lever')).toBe(true)
    expect(traceMentions(e, 'hero')).toBe(false)
  })
})

describe('the summary Claude reads', () => {
  it('lists failures first, then the latest others, capped, and says how many were left out', () => {
    const entries: TraceEntry[] = []
    for (let i = 0; i < 30; i++) entries.push(entry({ kind: 'event', source: lever, event: `e${i}`, links: 1, t: i }))
    entries.splice(5, 0, entry({ source: lever, event: 'on', action: 'open', target: null, wanted: 'exit', ok: false, reason: 'gone', t: 4.5 }))
    const lines = traceSummary(entries, { limit: 4 })
    expect(lines).toHaveLength(5)
    expect(lines[0]).toBe('events (1 failed, listed first; 27 older left out):')
    expect(lines[1]).toBe('[4.5 s] Switch “Lever” on → “exit”: open ✗ gone')
    expect(lines.slice(2).map((l) => l.split('] ')[1])).toEqual(['Switch “Lever”: e27', 'Switch “Lever”: e28', 'Switch “Lever”: e29'])
    expect(traceSummary([], {})).toEqual([])
    expect(traceSummary(entries, { object: 'nobody' })).toEqual([])
    const repeated = traceSummary([entry({ kind: 'emit', event: 'tick', listeners: 0, count: 40, t: 12.34 })])
    expect(repeated[1]).toBe('[12.3 s] Game event “tick” → nobody listens ×40')
  })
})

describe('static link check', () => {
  const behaviors: LinkBehaviorInfo[] = [
    { name: 'Switch', source: 'engine:Switch.ts', events: [{ name: 'on' }, { name: 'off' }, { name: 'used' }], actions: [{ name: 'toggle' }] },
    { name: 'Door', source: 'engine:Door.ts', events: [{ name: 'opened' }, { name: 'closed' }], actions: [{ name: 'open' }, { name: 'close' }] },
    { name: 'Health', source: 'engine:Health.ts', events: [{ name: 'defeated' }], actions: [{ name: 'healFull' }] },
    // A project behavior that declares nothing: its code may fire or answer anything.
    { name: 'Puzzle', source: 'behaviors/Puzzle.ts' },
  ]
  const entity = (id: string, name: string, b: string[], links?: unknown[]) => ({ id, name, components: { behaviors: Object.fromEntries(b.map((x) => [x, {}])), ...(links ? { links } : {}) } })

  it('flags missing targets, events the object never has, actions nothing on the target does and empty values', () => {
    const problems = checkSceneLinks([
      entity('lever', 'Lever', ['Switch'], [
        { when: 'on', do: 'open', target: 'gate' },
        { when: 'pulled', do: 'open', target: 'gate' },
        { when: 'on', do: 'open', target: 'exit' },
        { when: 'on', do: 'smash', target: 'gate' },
        { when: 'on', do: 'message' },
        { when: 'on', do: 'disable', target: 'lamp' },
        { when: 'on', do: 'open', target: 'Gate' },
        { when: 'on', do: 'open', target: 'player' },
        { when: 'on', do: 'toggle' },
      ]),
      entity('gate', 'Gate', ['Door']),
      entity('rock', 'Rock', []),
    ], behaviors)
    expect(problems.map((p) => [p.index, p.problem])).toEqual([
      [1, '“Lever” has no event “pulled” (its events: on, off, used)'],
      [2, 'acts on “exit”, which is not in this scene'],
      [3, '“Gate” has no action “smash” (its actions: open, close)'],
      [4, '“on → message” has no value, so it does nothing'],
      [5, 'acts on “lamp”, which is not in this scene'],
    ])
    expect(linkProblemLines(problems, 2)).toEqual([
      '“Lever” (lever) link 2 “pulled → open”: “Lever” has no event “pulled” (its events: on, off, used)',
      '“Lever” (lever) link 3 “on → open”: acts on “exit”, which is not in this scene',
      '… 3 more',
    ])
  })

  it('stays quiet about what it cannot know, and about objects without links', () => {
    const problems = checkSceneLinks([
      entity('box', 'Puzzle box', ['Puzzle'], [{ when: 'solved', do: 'open', target: 'gate' }]),
      entity('gate', 'Gate', ['Door', 'Puzzle'], []),
      entity('x', 'Odd', ['Unknown'], [{ when: 'whatever', do: 'open', target: 'gate' }]),
      entity('g2', 'Gate 2', ['Door']),
      entity('p', 'Plate', ['Switch'], [{ when: 'on', do: 'anything', target: 'gate' }]),
    ], behaviors)
    // The gate has a project behavior that declares no actions: any action may exist.
    expect(problems).toEqual([])
    // While behaviors load (none known), only targets and values are checked.
    expect(checkSceneLinks([entity('l', 'L', ['Switch'], [{ when: 'nope', do: 'nope', target: 'g2' }]), entity('g2', 'G', ['Door'])], [])).toEqual([])
  })

  it('names objects without behaviors plainly', () => {
    const problems = checkSceneLinks([entity('rock', 'Rock', [], [{ when: 'hit', do: 'give', value: 'coins 1' }]), entity('l', 'Lever', ['Switch'], [{ when: 'on', do: 'open', target: 'rock' }])], behaviors)
    expect(problems.map((p) => p.problem)).toEqual(['“Rock” has no behaviors, so “hit” never happens', '“Rock” has no behaviors, so nothing can “open” it'])
  })
})

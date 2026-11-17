import { describe, expect, it } from 'vitest'
import { findPlayer, playOutcome, runtimeErrors } from '../../../scripts/bench-checks.mjs'

const ent = (id: string, x: number, behaviors: string[] = [], name = id) => ({ id, name, enabled: true, position: [x, 0, 0], rotation: [0, 0, 0], behaviors })
const report = (entities: unknown[], extra: Record<string, unknown> = {}) => ({ status: 'playing', scene: 's', build: { status: 'ok', buildId: 1, errors: [], warnings: [] }, errorCount: 0, warningCount: 0, stats: null, pointerLocked: false, console: [], consoleOmitted: 0, snapshot: { scene: 's', time: 1, frame: 1, paused: false, entities, truncated: false }, ...extra }) as never

describe('live benchmark checks (B14)', () => {
  it('passes a game that starts, has no new errors and whose player moved', () => {
    const r = playOutcome({ ...(report([ent('player', 0, ['TopDownCharacter'])]) as object), ok: true } as never, report([ent('player', 2, ['TopDownCharacter'])]))
    expect(r).toMatchObject({ pass: true, plays: true, playerFound: true, playerMoved: true, runtimeErrors: 0, failures: [] })
  })

  it('fails on runtime errors even when the text would say "0 errors" elsewhere', () => {
    const err = { id: 2, level: 'error', source: 'game', text: 'boom', count: 1 }
    const r = playOutcome({ ...(report([ent('player', 0)]) as object), ok: true } as never, report([ent('player', 3)], { console: [err], errorCount: 1 }))
    expect(r.pass).toBe(false)
    expect(r.plays).toBe(false)
    expect(r.failures).toContain('1 runtime error')
    // Errors that were in the console before the game started do not count.
    expect(runtimeErrors([report([], { errorCount: 4 }), report([], { errorCount: 4 })])).toBe(0)
  })

  it('fails when the player is missing or did not move, or the game did not start', () => {
    const start = { ...(report([ent('tree', 0)]) as object), ok: true } as never
    expect(playOutcome(start, report([ent('tree', 0)])).failures).toEqual(['no player in the game'])
    const still = { ...(report([ent('hero', 0)]) as object), ok: true } as never
    expect(playOutcome(still, report([ent('hero', 0.1)])).failures).toEqual(['the player did not move'])
    expect(playOutcome({ ...(report([]) as object), ok: false, error: 'Build failed' } as never, null).failures).toEqual(['did not start: Build failed'])
  })

  it('chase: an enemy must end closer to the player', () => {
    const start = { ...(report([ent('player', 0), ent('slime', 8, ['Enemy'])]) as object), ok: true } as never
    expect(playOutcome(start, report([ent('player', 0), ent('slime', 3, ['Enemy'])]), 'chase')).toMatchObject({ pass: true, enemyCloser: true })
    expect(playOutcome(start, report([ent('player', 0), ent('slime', 8, ['Enemy'])]), 'chase')).toMatchObject({ pass: false, failures: ['no enemy came closer'] })
  })

  it('finds the player by name first, else by a character behavior', () => {
    expect(findPlayer([ent('a', 0, ['PlatformerCharacter']), ent('b', 0, [], 'Hero')] as never)?.id).toBe('b')
    expect(findPlayer([ent('k', 0, ['PlatformerCharacter'])] as never)?.id).toBe('k')
  })
})

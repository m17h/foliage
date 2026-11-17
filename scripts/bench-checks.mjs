/**
 * Structured pass/fail checks for the live benchmark (scripts/live-bench.mjs), from the engine's
 * own play reports (`game.play` before the input, `game.input` after it) instead of report text.
 * Pure and tested (src/main/agent/bench-checks.test.ts).
 */

const isPlayer = (e) => /player|hero/i.test(e.id) || /player|hero/i.test(e.name) || e.behaviors.some((b) => /Character$/.test(b))
const isEnemy = (e) => e.behaviors.includes('Enemy')
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** The player in a snapshot: by name or id, else the one with a character behavior. */
export function findPlayer(entities) {
  return entities.find((e) => /player|hero/i.test(e.id) || /player|hero/i.test(e.name)) ?? entities.find(isPlayer) ?? null
}

/** Errors new since the game started: error lines in each report (each holds only new lines), or the count's rise if larger. */
export function runtimeErrors(reports) {
  let lines = 0
  let base = null
  let last = 0
  for (const r of reports) {
    if (!r) continue
    const errors = (r.console ?? []).filter((l) => l.level === 'error').length
    lines += errors
    if (base === null) base = r.errorCount - errors
    last = r.errorCount
  }
  return Math.max(lines, last - (base ?? last))
}

/**
 * The outcome of one play test. `expect`: "move" (the player must move during the input) or
 * "chase" (an enemy must end closer to the player than it started).
 */
export function playOutcome(start, after, expect = 'move') {
  const started = !!start && start.ok === true
  const buildErrors = start?.build?.errors?.length ?? 0
  const errors = runtimeErrors([start, after])
  const before = start?.snapshot?.entities ?? []
  const now = after?.snapshot?.entities ?? []
  const player = findPlayer(now)
  const playerBefore = player ? before.find((e) => e.id === player.id) : null
  const playerMoved = !!(player && playerBefore && distance(player.position, playerBefore.position) > 0.25)
  let enemyCloser = null
  if (expect === 'chase') {
    enemyCloser = false
    for (const enemy of now.filter(isEnemy)) {
      const was = before.find((e) => e.id === enemy.id)
      if (player && playerBefore && was && distance(enemy.position, player.position) < distance(was.position, playerBefore.position) - 0.25) enemyCloser = true
    }
  }
  const plays = started && buildErrors === 0 && errors === 0 && !!after
  const failures = [
    !started && `did not start${start?.error ? `: ${start.error}` : ''}`,
    buildErrors > 0 && `${buildErrors} build error${buildErrors === 1 ? '' : 's'}`,
    errors > 0 && `${errors} runtime error${errors === 1 ? '' : 's'}`,
    started && !after && 'no report after the input',
    started && after && !player && 'no player in the game',
    expect === 'move' && player && !playerMoved && 'the player did not move',
    expect === 'chase' && enemyCloser === false && 'no enemy came closer',
  ].filter(Boolean)
  return { pass: failures.length === 0, plays, runtimeErrors: errors, buildErrors, playerFound: !!player, playerMoved, enemyCloser, failures }
}

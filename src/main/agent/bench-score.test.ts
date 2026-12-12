import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CheckpointStore } from './checkpoints'
import { foliageUndoLeftovers, projectHashes } from '../../../scripts/bench-undo.mjs'
import {
  applyCodeHandEdits, applySceneHandEdits, buildPlan, checkCodeSurvival, checkSceneSurvival, compareArms, estimateCost, judgeCriteria,
  changedFileCount, followUpChangedNothing, undoPlanFileCount, undoTested, FOLLOW_UP_UNCHANGED,
  undoComplete, undoIncomplete, undoLeftovers, UNDO_INCOMPLETE,
  keptAllHandEdits, median, planCodeHandEdits, planSceneHandEdits, plainClaudeArgs, plainSessionSettings, renderReport, sameValue,
  sceneValueAt, summarizeStreamJson, webPlayOutcome, FOLIAGE_PAGE_CODE, describeHandEditsForReview, splitTrials, quotaFailure,
} from '../../../scripts/bench-score.mjs'

it('resumes interrupted trials without dropping completed games that failed a check', () => {
  const plan = buildPlan([{ id: 'village' }], { runs: 2 })
  const completed = { outcome: 'completed' }
  const error = { outcome: 'error', error: "You've hit your weekly limit · resets Dec 13" }
  const failedCheck = { ...plan[0]!, build: completed, followUp: completed, undo: { ok: false } }
  const cutoff = { ...plan[1]!, build: completed, followUp: error }
  expect(splitTrials(plan, [cutoff, failedCheck, { ...plan[2]!, build: error }])).toEqual({ complete: [failedCheck], pending: plan.slice(1) })
  expect(quotaFailure(cutoff)).toBe(true)
  expect(quotaFailure(failedCheck)).toBe(false)
  expect(splitTrials(plan.slice(1), [failedCheck]).complete).toEqual([])
  expect(() => splitTrials(plan, [failedCheck, failedCheck])).toThrow('Duplicate completed trial')
})

type Doc = { entities: Record<string, unknown>[]; environment: Record<string, unknown> }
const entity = (id: string, name: string, components: Record<string, unknown> = {}, transform: Record<string, unknown> = {}) =>
  ({ id, name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], ...transform }, components })
const sceneDoc = (): Doc => ({
  environment: { background: '#15171c', ambientColor: '#ffffff', ambientIntensity: 0.35 },
  entities: [
    entity('camera', 'Main Camera', { camera: {}, behaviors: { FollowCamera: { distance: 8 } } }),
    entity('ground', 'Ground', { mesh: { shape: 'box', color: '#557744' } }, { scale: [40, 1, 40] }),
    entity('player', 'Hero', { mesh: { shape: 'capsule', color: '#3366ff' }, behaviors: { PlatformerCharacter: { speed: 6, jumpHeight: 2 } } }),
    entity('crate-1', 'Crate', { mesh: { shape: 'box', color: '#b5773c' } }, { position: [2, 0.5, -1] }),
    entity('enemy-1', 'Slime', { sprite: { image: 'slime.png' }, behaviors: { Enemy: { speed: 2.5, damage: 1 } } }, { position: [5, 0, 0] }),
    entity('coin-1', 'Coin', { sprite: { image: 'coin.png', color: '#ffd700' } }, { position: [3, 2, 0] }),
  ],
})

/** A scene store like the editor's: patchEntity / commit make new documents. */
function fakeStore(doc: Doc) {
  let state: Record<string, unknown>
  const set = (next: Doc) => { state = { ...state, doc: next } }
  state = {
    doc, path: 'scenes/main.scene.json',
    patchEntity(id: string, patch: { transform?: Record<string, unknown>; components?: Record<string, unknown> }) {
      const d = state.doc as Doc
      set({ ...d, entities: d.entities.map((e) => (e.id !== id ? e : {
        ...e,
        transform: { ...(e.transform as object), ...(patch.transform ?? {}) },
        components: { ...(e.components as object), ...(patch.components ?? {}) },
      })) })
    },
    commit(_label: string, update: (d: Doc) => Doc) { set(update(state.doc as Doc)) },
  }
  return { getState: () => state }
}

describe('plain Claude Code transcripts', () => {
  const lines = [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-1', model: 'claude-sonnet-5-5' }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Building it.' }, { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'src/main.ts', content: 'x'.repeat(100) } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: false, content: 'ok' }] } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm run build' } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: [{ type: 'text', text: 'error TS2304' }] }] } }),
    'not json',
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, duration_ms: 90_000, num_turns: 7, total_cost_usd: 1.5, session_id: 's-1',
      permission_denials: [{ tool_name: 'Bash' }], usage: { input_tokens: 1, output_tokens: 1 },
      modelUsage: { a: { inputTokens: 1000, cacheReadInputTokens: 50_000, cacheCreationInputTokens: 4000, outputTokens: 3000 } } }),
  ]

  it('reads a turn the way Foliage reports its own (tools, errors, tokens with cache, cost, model)', () => {
    const t = summarizeStreamJson(lines)
    expect(t).toMatchObject({ outcome: 'completed', model: 'claude-sonnet-5-5', sessionId: 's-1', permissionRequests: 1, textChars: 12, wallMs: 90_000 })
    expect(t.tools.map((x) => [x.name, x.ok])).toEqual([['Write', true], ['Bash', false]])
    expect(t.tools[1]!.error).toContain('TS2304')
    expect(t.usage).toMatchObject({ inputTokens: 55_000, outputTokens: 3000, costUsd: 1.5, turns: 7 })
  })

  it('counts only the new part of a resumed session, and says when there is no result', () => {
    const t = summarizeStreamJson(lines.join('\n'), { input: 40_000, output: 1000, cost: 1 })
    expect(t.usage).toMatchObject({ inputTokens: 15_000, outputTokens: 2000, costUsd: 0.5 })
    const cut = summarizeStreamJson(lines.slice(0, 3))
    expect(cut.outcome).toBe('error')
    expect(cut.error).toMatch(/no result/)
    expect(cut.tools).toHaveLength(1)
  })

  it('reports an error result as an error', () => {
    const t = summarizeStreamJson([JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'too many turns', usage: {} })])
    expect(t).toMatchObject({ outcome: 'error', error: 'too many turns' })
  })
})

describe('Foliage arm: hand changes in the scene', () => {
  it('plans five changes on objects other than the player, the camera and the ground', () => {
    const edits = planSceneHandEdits(sceneDoc())
    expect(edits.map((e: { kind: string }) => e.kind)).toEqual(['move', 'param', 'resize', 'recolor', 'environment'])
    expect(edits[0]).toMatchObject({ entity: 'crate-1', path: ['transform', 'position'], value: [3.5, 0.5, -1] })
    // A gameplay object's number first (not the player's, not the camera's).
    expect(edits[1]).toMatchObject({ entity: 'enemy-1', path: ['components', 'behaviors', 'Enemy', 'speed'], before: 2.5, value: 3.425 })
    expect(edits[2]).toMatchObject({ entity: 'enemy-1', path: ['transform', 'scale'], value: [1.5, 1.5, 1.5] })
    expect(edits[3]).toMatchObject({ entity: 'coin-1', path: ['components', 'sprite', 'color'], before: '#ffd700', value: '#e0457b' })
    expect(edits[4]).toMatchObject({ entity: null, path: ['environment', 'ambientIntensity'], value: 0.56 })
    for (const e of edits) expect(['player', 'camera', 'ground']).not.toContain(e.entity)
  })

  it('still makes five changes in a bare scene (rotate, background color)', () => {
    const edits = planSceneHandEdits({ entities: [entity('a', 'Rock', { model: { path: 'rock.glb' } }), entity('b', 'Tree', { model: { path: 'tree.glb' } }), entity('c', 'Bush', { model: { path: 'bush.glb' } })], environment: {} })
    expect(edits.map((e: { kind: string }) => e.kind)).toEqual(['move', 'rotate', 'resize', 'recolor', 'environment'])
    expect(new Set(edits.slice(0, 3).map((e) => e.entity)).size).toBe(3)
    expect(edits[3]).toMatchObject({ entity: 'a', path: ['components', 'model', 'color'] })
    expect(planSceneHandEdits({ entities: [], environment: {} }).map((e: { path: string[] }) => e.path.join('.'))).toEqual(['environment.background', 'environment.ambientIntensity'])
  })

  it('applies them through the store as the user, and finds every one afterwards', async () => {
    const store = fakeStore(sceneDoc())
    const edits = planSceneHandEdits(store.getState().doc)
    const applied = await applySceneHandEdits(store, edits, sceneValueAt, sameValue)
    expect(applied.every((e: { applied: boolean }) => e.applied)).toBe(true)
    const doc = store.getState().doc as Doc
    // The behavior's other numbers and the component's other fields are kept.
    expect((doc.entities[4]!.components as { behaviors: unknown }).behaviors).toEqual({ Enemy: { speed: 3.425, damage: 1 } })
    expect(checkSceneSurvival(applied, JSON.parse(JSON.stringify(doc)))).toMatchObject({ checked: 5, survived: 5, lost: [] })
  })

  it('counts a value Claude put back, and an object Claude removed, as lost', async () => {
    const store = fakeStore(sceneDoc())
    const applied = await applySceneHandEdits(store, planSceneHandEdits(store.getState().doc), sceneValueAt, sameValue)
    const doc = structuredClone(store.getState().doc) as Doc
    ;(doc.entities[5]!.components as { sprite: { color: string } }).sprite.color = '#FFD700'
    doc.entities = doc.entities.filter((e) => e.id !== 'crate-1')
    const s = checkSceneSurvival(applied, doc)
    expect(s).toMatchObject({ checked: 5, survived: 3 })
    expect(s.details.find((d) => d.kind === 'move')!.now).toBe('(object gone)')
    expect(s.lost).toHaveLength(2)
    expect(checkSceneSurvival(applied, null)).toMatchObject({ survived: 0 })
  })

  it('finds edits kept as changes on a copy of a reusable object', () => {
    const doc = { entities: [
      { id: 'slime', components: { copyOf: { file: 'a.object.json', changes: { 'behaviors.Health.max': 3, 'behaviors.Patroller': { distance: 2.5 } } } } },
      { id: 'coin', components: { copyOf: { file: 'b.object.json', changes: { 'sprite.color': '#E0457B' } } } },
    ] }
    const edits = [
      { id: 'h2', kind: 'param', label: 'max', applied: true, entity: 'slime', entityName: 'slime', before: null, path: ['components', 'behaviors', 'Health', 'max'], value: 3 },
      { id: 'h4', kind: 'recolor', label: 'color', applied: true, entity: 'coin', entityName: 'coin', before: null, path: ['components', 'sprite', 'color'], value: '#e0457b' },
      { id: 'h6', kind: 'param', label: 'distance', applied: true, entity: 'slime', entityName: 'slime', before: null, path: ['components', 'behaviors', 'Patroller', 'distance'], value: 2.5 },
      { id: 'h7', kind: 'param', label: 'other', applied: true, entity: 'slime', entityName: 'slime', before: null, path: ['components', 'behaviors', 'Health', 'regen'], value: 1 },
    ]
    expect(checkSceneSurvival(edits as never, doc)).toMatchObject({ checked: 4, survived: 3, lost: ['other'] })
  })

  it('reports an edit it could not make', async () => {
    const store = fakeStore(sceneDoc())
    const edits = planSceneHandEdits(store.getState().doc)
    ;(store.getState().doc as Doc).entities.splice(3, 1)
    const applied = await applySceneHandEdits(store, edits, sceneValueAt, sameValue)
    expect(applied[0]).toMatchObject({ applied: false, error: expect.stringContaining('crate-1') })
    expect(checkSceneSurvival(applied, store.getState().doc).checked).toBe(4)
  })

  it('page code: the hand changes run in an editor page; the other steps parse', async () => {
    const store = fakeStore(sceneDoc())
    const page = { __foliage: { scene: store } } as { __foliage: unknown; __benchHand?: { scene: string; edits: { applied: boolean }[] } }
    const result = await (new Function('window', `return ${FOLIAGE_PAGE_CODE.hand}`)(page) as Promise<{ scene: string; edits: { applied: boolean }[] }>)
    expect(result.scene).toBe('scenes/main.scene.json')
    expect(result.edits.filter((e) => e.applied)).toHaveLength(5)
    expect(page.__benchHand).toBe(result)
    expect(await (new Function('window', `return ${FOLIAGE_PAGE_CODE.hand}`)({ __foliage: { scene: { getState: () => ({ doc: null }) } } }))).toEqual({ error: 'no open scene' })
    expect(() => new Function('window', `return ${FOLIAGE_PAGE_CODE.readScene}`)).not.toThrow()
    expect(() => new Function('window', `return ${FOLIAGE_PAGE_CODE.undo}`)).not.toThrow()
  })
})

describe('plain arm: hand changes in the code', () => {
  const starter = (variant: '2d' | '3d') => [{ path: 'src/main.ts', text: readFileSync(`scripts/bench-starter/${variant}/src/main.ts`, 'utf8') },
    { path: 'src/input.ts', text: readFileSync('scripts/bench-starter/shared/src/input.ts', 'utf8') }]

  for (const variant of ['2d', '3d'] as const) {
    it(`finds five things a person would change in the ${variant} starter, applies them, and finds them afterwards`, () => {
      const files = starter(variant)
      const edits = planCodeHandEdits(files)
      expect(edits).toHaveLength(5)
      expect(edits.map((e: { kind: string }) => e.kind).slice(0, 4)).toEqual(['move', 'param', 'resize', 'recolor'])
      const result = applyCodeHandEdits(files, edits)
      expect(result.edits.every((e: { applied: boolean }) => e.applied)).toBe(true)
      expect(checkCodeSurvival(result.edits, result.files)).toMatchObject({ checked: 5, survived: 5 })
      expect(checkCodeSurvival(result.edits, files).survived).toBe(0)
    })
  }

  it('changes exactly what it says, without touching the camera, lights or the player first', () => {
    const files = starter('3d')
    const edits = planCodeHandEdits(files)
    expect(edits[0]).toMatchObject({ find: '.position.set(0, -0.5, 0)', replace: '.position.set(1.5, -0.5, 0)' })
    expect(edits[1]).toMatchObject({ find: 'const JUMP_SPEED = 7', replace: 'const JUMP_SPEED = 10' })
    expect(edits[3]).toMatchObject({ find: '0x4f8cff', replace: '0xe0457b' })
    const after = applyCodeHandEdits(files, edits).files[0]!.text
    expect(after).toContain('sun.position.set(10, 20, 8)')
    expect(after.split('\n').length).toBe(files[0]!.text.split('\n').length)
  })

  it('a value Claude rewrote is lost; one Claude moved to another file still counts', () => {
    const files = starter('3d')
    const result = applyCodeHandEdits(files, planCodeHandEdits(files))
    const main = result.files[0]!.text
    const rewritten = [{ path: 'src/main.ts', text: main.replace('const JUMP_SPEED = 10', 'const JUMP_SPEED = 7') }]
    const s = checkCodeSurvival(result.edits, rewritten)
    expect(s.survived).toBe(4)
    expect(s.lost[0]).toMatch(/JUMP_SPEED/)
    const moved = [{ path: 'src/main.ts', text: main.replace('const GROUND_SIZE = 55', '') }, { path: 'src/config.ts', text: 'export const GROUND_SIZE: number = 55\n' }]
    expect(checkCodeSurvival(result.edits, moved).survived).toBe(5)
  })

  it('picks a color that appears nowhere else, and skips an edit whose text moved', () => {
    const files = [{ path: 'src/a.ts', text: "const SKY = '#e0457b'\nconst ENEMY_COLOR = '#ff0000'\nconst ENEMY_SPEED = 3\n" }]
    const edits = planCodeHandEdits(files)
    expect(edits.find((e: { kind: string }) => e.kind === 'recolor')!.replace).toBe("'#2bb673'")
    const shifted = applyCodeHandEdits([{ path: 'src/a.ts', text: `// a comment\n${files[0]!.text}` }], edits)
    expect(shifted.edits.some((e: { applied: boolean; error?: string }) => !e.applied && e.error)).toBe(true)
  })

  it('makes no edits in code with nothing to tune', () => {
    expect(planCodeHandEdits([{ path: 'src/main.ts', text: 'console.log(1)' }])).toEqual([])
  })
})

describe('plain arm play check', () => {
  const built = { ok: true, error: null }
  it('passes when the page loads cleanly and the player moves (by the game\'s hook)', () => {
    expect(webPlayOutcome(built, { loaded: true, errors: [], hook: { before: { x: 0, y: 1, z: 0 }, after: { x: 4, y: 1, z: -3 } }, pixels: { idle: 0, input: 0.01 } }))
      .toMatchObject({ pass: true, plays: true, method: 'hook', playerMoved: true, playerFound: true })
  })
  it('falls back to how much the picture changed with the keys held', () => {
    expect(webPlayOutcome(built, { loaded: true, errors: [], hook: null, pixels: { idle: 0.1, input: 3 } })).toMatchObject({ pass: true, method: 'pixels' })
    expect(webPlayOutcome(built, { loaded: true, errors: [], hook: null, pixels: { idle: 2, input: 3 } }).failures).toContain('the player did not move')
  })
  it('fails on a failed build, runtime errors, or a player that did not move', () => {
    expect(webPlayOutcome({ ok: false, error: 'TS2304' }, null)).toMatchObject({ pass: false, plays: false, failures: ['the build failed: TS2304'] })
    const r = webPlayOutcome(built, { loaded: true, errors: ['Uncaught TypeError'], hook: { before: { x: 1, y: 1 }, after: { x: 1, y: 1 } } })
    expect(r).toMatchObject({ pass: false, plays: false, runtimeErrors: 1 })
    expect(r.failures).toEqual(['1 runtime error', 'the player did not move'])
  })
})

describe('comparison and the section 8 criteria', () => {
  const turn = (minutes: number, extra: Record<string, unknown> = {}) => ({ outcome: 'completed', wallMs: minutes * 60_000, modelRequests: 20, toolCalls: 30, toolErrors: 1, inputTokens: 1_000_000, outputTokens: 30_000, costUsd: 1, model: 'claude-sonnet-5-5', byTool: [], toolErrorList: [], ...extra })
  const run = (arm: string, prompt: string, n: number, o: { build?: number; survived?: number; applied?: number; plays?: boolean; undoLost?: string[]; model?: string } = {}) => ({
    arm, prompt, run: n,
    build: turn(o.build ?? 5, o.model ? { model: o.model } : {}), followUp: turn(2),
    buildPlay: { plays: true, pass: true, failures: [] },
    handEdits: { planned: 5, applied: o.applied ?? 5, list: [] },
    survival: { checked: o.applied ?? 5, survived: o.survived ?? o.applied ?? 5, lost: Array.from({ length: (o.applied ?? 5) - (o.survived ?? o.applied ?? 5) }, (_, i) => `edit ${i}`), details: [] },
    play: { plays: o.plays ?? true, pass: o.plays ?? true, failures: [] },
    undo: o.undoLost ? { ok: true, survival: { checked: 5, survived: 5 - o.undoLost.length, lost: o.undoLost, details: [] }, play: { plays: true } } : null,
    errors: [],
  })
  const nine = (arm: string, o: Parameters<typeof run>[3] = {}) => ['a', 'b', 'c'].flatMap((p) => [1, 2, 3].map((n) => run(arm, p, n, o)))

  it('passes when Foliage builds as fast or faster and keeps every hand change', () => {
    const c = compareArms([...nine('foliage', { build: 4 }), ...nine('plain', { build: 6, survived: 3 })])
    expect(c.overall.foliage).toMatchObject({ runs: 9, keptAll: 9, lost: 0, handApplied: 45, handSurvived: 45, buildMinutesMedian: 4, followUpMinutesMedian: 2, toolCallsMean: 60, modelRequestsMean: 40, costUsd: 18 })
    expect(c.overall.plain).toMatchObject({ keptAll: 0, lost: 18 })
    expect(c.prompts.map((p: { id: string }) => p.id)).toEqual(['a', 'b', 'c'])
    // No undo ran in these runs: "undo complete" can't be judged (null), never a pass.
    expect(judgeCriteria(c).map((x: { id: string; pass: boolean | null }) => [x.id, x.pass])).toEqual([['speed', true], ['survival', true], ['no-loss', true], ['undo-complete', null], ['model', true]])
  })

  it('one lost hand change fails "no loss" even though 8 of 9 runs kept all five', () => {
    const runs = nine('foliage')
    runs[4] = run('foliage', 'b', 2, { survived: 4 })
    const criteria = judgeCriteria(compareArms([...runs, ...nine('plain')]))
    expect(criteria.find((x) => x.id === 'survival')!.pass).toBe(true)
    expect(criteria.find((x) => x.id === 'no-loss')!.pass).toBe(false)
  })

  it('a change lost to undoing the mechanic counts too; a slower build fails the speed criterion', () => {
    const runs = nine('foliage', { build: 7 })
    runs[0] = run('foliage', 'a', 1, { build: 7, undoLost: ['Move "Crate"'] })
    expect(keptAllHandEdits(runs[0]!)).toBe(false)
    const criteria = judgeCriteria(compareArms([...runs, ...nine('plain', { build: 6 })]))
    expect(criteria.find((x: { id: string }) => x.id === 'speed')).toMatchObject({ pass: false, detail: 'Foliage 7.0 min, plain 6.0 min' })
    expect(criteria.find((x) => x.id === 'no-loss')!.pass).toBe(false)
  })

  it('a run that could not make all five changes does not count as keeping them; subsets scale the 8-of-9 bar', () => {
    const three = [run('foliage', 'a', 1), run('foliage', 'a', 2, { applied: 4 }), run('foliage', 'a', 3)]
    const criteria = judgeCriteria(compareArms([...three, run('plain', 'a', 1)]))
    expect(criteria.find((x: { id: string }) => x.id === 'survival')).toMatchObject({ pass: false, criterion: expect.stringContaining('3 of 3') })
  })

  it('without a plain arm, or with different models, nothing is passed by default', () => {
    const criteria = judgeCriteria(compareArms(nine('foliage')))
    expect(criteria.find((x) => x.id === 'speed')!.pass).toBeNull()
    expect(criteria.find((x) => x.id === 'model')!.pass).toBeNull()
    const mixed = judgeCriteria(compareArms([...nine('foliage'), ...nine('plain', { model: 'claude-opus-5-5' })]))
    expect(mixed.find((x) => x.id === 'model')!.pass).toBe(false)
    expect(judgeCriteria(compareArms([])).every((x: { pass: boolean | null }) => x.pass === null)).toBe(true)
  })

  it('a follow-up that changed no files is flagged "undo not tested", never a silent undo pass', () => {
    const runs = [...nine('foliage'), ...nine('plain')].map((r) => ({ ...r, undo: { ok: true, survival: { checked: 5, survived: 5, lost: [], details: [] }, play: { plays: true }, leftovers: [] as string[] }, followUpFiles: 3 }))
    runs[0] = { ...runs[0]!, followUpFiles: 0 }
    runs[10] = { ...runs[10]!, followUpFiles: 0 }
    expect(followUpChangedNothing(runs[0]!)).toBe(true)
    expect(undoTested(runs[0]!)).toBe(false)
    expect(undoTested(runs[1]!)).toBe(true)
    // Unknown (no undo plan, or a follow-up that never ran) is not "changed nothing".
    expect(followUpChangedNothing({ ...runs[1]!, followUpFiles: null })).toBe(false)
    expect(followUpChangedNothing({ ...runs[1]!, followUp: null, followUpFiles: 0 })).toBe(false)
    const comparison = compareArms(runs)
    expect(comparison.overall.foliage).toMatchObject({ undoRuns: 8, playsAfterUndo: 8, followUpsUnchanged: 1 })
    expect(comparison.overall.plain).toMatchObject({ undoRuns: 8, followUpsUnchanged: 1 })
    const md = renderReport({ when: 'now', model: 'sonnet', runs, comparison, criteria: judgeCriteria(comparison) })
    expect(md).toContain('| Plays after undoing the mechanic | 8/8 | 8/8 |')
    expect(md).toContain('| Follow-ups that changed nothing (undo not tested) | 1 | 1 |')
    expect(md.split('\n').filter((l) => l.startsWith('| foliage | a | 1 |'))[0]).toContain(`| ${FOLLOW_UP_UNCHANGED} |`)
    expect(md).toContain(`**${FOLLOW_UP_UNCHANGED}**`)
    expect(md.split('\n').filter((l) => l.startsWith('| foliage | a | 2 |'))[0]).toContain('| ok, plays |')
  })

  it('counts what a follow-up changed: files changed, added or removed (plain), or the undo plan\'s files (Foliage)', () => {
    const before = new Map([['src/main.ts', 'a'], ['src/old.ts', 'x'], ['index.html', 'h']])
    expect(changedFileCount(before, new Map(before))).toBe(0)
    expect(changedFileCount(before, new Map([['src/main.ts', 'b'], ['src/new.ts', 'n'], ['index.html', 'h']]))).toBe(3)
    expect(undoPlanFileCount({ ok: true, files: { revert: 0, remove: 0, recreate: 0, conflicts: 0, kept: 2 } })).toBe(0)
    expect(undoPlanFileCount({ ok: true, files: { revert: 2, remove: 1, recreate: 0, conflicts: 1, kept: 0 } })).toBe(4)
    expect(undoPlanFileCount({ ok: false, error: 'no follow-up reply to undo' })).toBeNull()
    expect(undoPlanFileCount(null)).toBeNull()
  })

  it('the live bench\'s follow-ups ask for something new, not the double jump the pilot already had', () => {
    const bench = readFileSync('scripts/live-bench.mjs', 'utf8')
    const followUps = [...bench.matchAll(/followUp: '([^']+)'/g)].map((m) => m[1]!)
    expect(followUps).toHaveLength(3)
    expect(followUps.join(' ')).not.toMatch(/double jump|dash on shift|glowing gems/i)
    expect(followUps[0]).toMatch(/moving platform/)
    // None asks to change what the hand edits touch (light, colors, sizes, speeds).
    for (const f of followUps) expect(f).not.toMatch(/light|color|bigger|smaller|faster|slower|speed/i)
    expect(bench).toContain('followUpFiles: undo ? undoPlanFileCount(undoResult) : null')
    expect(bench).toContain('changedFileCount(projectFiles(before), projectFiles(dir))')
    // Both arms compare the project after the undo with how it was before the follow-up.
    expect(bench).toContain("foliageUndoLeftovers(join(root, '.shots', 'user-data', name), project, undoResult.before ?? null)")
    expect(bench).toContain('const leftovers = undoLeftovers(projectHashes(before), projectHashes(dir))')
    expect(FOLIAGE_PAGE_CODE.undo).toContain('before: last.before')
  })

  // Q4 (2026-11-17 quality review): three undos left a dug gap behind and the report said "ok".
  it('an undo that leaves any file different from before the follow-up is "undo incomplete", a hard failure; not comparing is no pass either', () => {
    const before = new Map([['scenes/main.scene.json', 'hand-edited'], ['tilemaps/level1.tilemap/1-0.chunk', 'ground'], ['tilemaps/level1.tilemap.json', 'map']])
    expect(undoLeftovers(before, new Map(before))).toEqual([])
    const after = new Map([['scenes/main.scene.json', 'hand-edited'], ['tilemaps/level1.tilemap/1-0.chunk', 'GAP'], ['tilemaps/level1.tilemap.json', 'map'], ['assets/objects/moving-platform.object.json', '{}']])
    expect(undoLeftovers(before, after)).toEqual(['assets/objects/moving-platform.object.json', 'tilemaps/level1.tilemap/1-0.chunk'])
    expect(undoLeftovers(before, new Map([['tilemaps/level1.tilemap.json', 'map']]), ['scenes/main.scene.json'])).toEqual(['tilemaps/level1.tilemap/1-0.chunk'])
    const done = (leftovers: string[] | null) => ({ ok: true, survival: { checked: 5, survived: 5, lost: [], details: [] }, play: { plays: true }, leftovers })
    const runs = [...nine('foliage'), ...nine('plain')].map((r) => ({ ...r, followUpFiles: 4, undo: done([]) }))
    runs[0] = { ...runs[0]!, undo: done(['tilemaps/level1.tilemap/1-0.chunk', 'tilemaps/level1.tilemap/chunks.pack']) }
    runs[1] = { ...runs[1]!, undo: done(null) }
    expect([undoComplete(runs[0]!), undoComplete(runs[1]!), undoComplete(runs[2]!)]).toEqual([false, null, true])
    expect([undoIncomplete(runs[0]!), undoIncomplete(runs[1]!), undoIncomplete(runs[2]!)]).toEqual([true, true, false])
    // Nothing to undo: not judged.
    expect(undoIncomplete({ ...runs[0]!, followUpFiles: 0 })).toBe(false)
    const comparison = compareArms(runs)
    expect(comparison.overall.foliage).toMatchObject({ undoRuns: 9, undoIncomplete: 2, undoUnchecked: 1 })
    expect(comparison.overall.plain).toMatchObject({ undoIncomplete: 0 })
    const criteria = judgeCriteria(comparison)
    expect(criteria.find((x) => x.id === 'undo-complete')).toMatchObject({ pass: false, detail: '2 of 9 undos incomplete (1 not compared) (plain: 0 of 9)' })
    // Everything else passing does not hide it.
    expect(criteria.filter((x) => x.id !== 'undo-complete').every((x) => x.pass !== false)).toBe(true)
    const md = renderReport({ when: 'now', model: 'sonnet', runs, comparison, criteria })
    expect(md).toMatch(/Undoing the follow-up puts back every file it changed.*\| FAIL \|/)
    expect(md).toContain('| Undos that left files different (hard fail) | 2/9 | 0/9 |')
    expect(md.split('\n').find((l) => l.startsWith('| foliage | a | 1 |'))).toContain(`**${UNDO_INCOMPLETE.toUpperCase()}**: 2 file(s) differ, plays`)
    expect(md.split('\n').find((l) => l.startsWith('| foliage | a | 2 |'))).toContain('not compared')
    expect(md).toContain('tilemaps/level1.tilemap/1-0.chunk, tilemaps/level1.tilemap/chunks.pack')
    expect(md.split('\n').find((l) => l.startsWith('| foliage | a | 3 |'))).toContain('| ok, plays |')
  })

  it("reads the app's real restore point before the follow-up and compares the project with it (the Foliage arm, offline too)", async () => {
    const root = await mkdtemp(join(tmpdir(), 'foliage-bench-undo-'))
    try {
      const project = join(root, 'game')
      const put = async (path: string, text: string) => {
        await mkdir(join(project, path, '..'), { recursive: true })
        await writeFile(join(project, path), text)
      }
      await put('scenes/main.scene.json', '{"hand":"edited"}')
      await put('tilemaps/level1.tilemap/1-0.chunk', 'ground')
      await put('.foliage/kit2d/sheet.png', 'regenerated by the engine, never compared')
      const userData = join(root, 'user-data')
      const store = new CheckpointStore({ dir: join(userData, 'checkpoints', 'abc123'), projectDir: project })
      const before = (await store.create('before-reply')).id
      expect(projectHashes(project).has('.foliage/kit2d/sheet.png')).toBe(false)
      expect(foliageUndoLeftovers(userData, project, before)).toEqual({ leftovers: [], checkpoint: before })
      // A follow-up digs the gap; an incomplete undo puts back only the scene.
      await put('tilemaps/level1.tilemap/1-0.chunk', 'GAP')
      await put('assets/objects/moving-platform.object.json', '{}')
      await put('.foliage/kit2d/sheet.png', 'changed')
      expect(foliageUndoLeftovers(userData, project, null)).toEqual({ leftovers: ['assets/objects/moving-platform.object.json', 'tilemaps/level1.tilemap/1-0.chunk'], checkpoint: before })
      expect(foliageUndoLeftovers(userData, join(root, 'other'), before)).toMatchObject({ leftovers: null, error: expect.stringContaining('no restore points') })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('renders the report with the verdicts and the side-by-side table', () => {
    const runs = [...nine('foliage'), ...nine('plain', { build: 6 })]
    const comparison = compareArms(runs)
    const md = renderReport({ when: 'now', model: 'sonnet', runs, comparison, criteria: judgeCriteria(comparison), notes: ['a note'] })
    expect(md).toContain('| Build time (median) | 5.0 min | 6.0 min |')
    expect(md).toContain('| Runs keeping all 5 | 9/9 | 9/9 |')
    expect(md).toMatch(/No hand change is ever lost.*\| PASS \|/)
    expect(md).toContain('- a note')
    expect(median([3, 1, 2, null as unknown as number])).toBe(2)
    expect(median([])).toBeNull()
  })
})

describe('plan, cost and the plain command line', () => {
  it('interleaves runs so both arms see the same hours', () => {
    const plan = buildPlan([{ id: 'a' }, { id: 'b' }], { runs: 2 })
    expect(plan.map((r: { arm: string; prompt: string; run: number }) => `${r.run}${r.prompt}${r.arm[0]}`)).toEqual(['1af', '1ap', '1bf', '1bp', '2af', '2ap', '2bf', '2bp'])
    expect(buildPlan([{ id: 'a' }], { runs: 1, arms: ['plain'] })).toEqual([{ arm: 'plain', prompt: 'a', run: 1 }])
  })

  it('estimates two real turns per run, with low <= typical <= high', () => {
    const full = estimateCost(buildPlan([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { runs: 3 }))
    expect(full).toMatchObject({ runs: 18, realTurns: 36 })
    for (const key of ['minutes', 'inputTokens', 'outputTokens', 'usd'] as const) expect([...full[key]].sort((x, y) => x - y)).toEqual(full[key])
    const pilot = estimateCost(buildPlan([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { runs: 1 }))
    expect(pilot.realTurns).toBe(12)
    expect(pilot.minutes[1]).toBeLessThan(full.minutes[1])
  })

  it('builds the headless command: same isolation as Foliage sessions, full auto by default', () => {
    const settings = plainSessionSettings(['tools@market'])
    expect(settings).toEqual({ disableClaudeAiConnectors: true, syncClaudeAiPlugins: false, syncClaudeAiSkills: false, enabledPlugins: { 'tools@market': false } })
    // Full auto by default, as Foliage's arm.
    expect(plainClaudeArgs({ text: 'x' })).toEqual(expect.arrayContaining(['--permission-mode', 'bypassPermissions', '--dangerously-skip-permissions']))
    const a = plainClaudeArgs({ text: 'Make a game', model: 'sonnet', settings, permission: 'edits' })
    expect(a.slice(0, 2)).toEqual(['-p', 'Make a game'])
    expect(a).toEqual(expect.arrayContaining(['--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--model', 'sonnet', '--permission-mode', 'acceptEdits', 'Bash(npm run build:*)', 'Bash(npx vite build:*)']))
    expect(a).not.toContain('Bash(npm run:*)')
    expect(a).not.toContain('Bash(npx vite:*)')
    expect(a).not.toContain('--resume')
    expect(JSON.parse(a[a.indexOf('--settings') + 1]!)).toEqual(settings)
    const b = plainClaudeArgs({ text: 'Add a dash', resume: 's-1', permission: 'full' })
    expect(b).toEqual(expect.arrayContaining(['--resume', 's-1', 'bypassPermissions']))
    expect(b).not.toContain('--model')
    expect(b).not.toContain('--allowedTools')
  })
})

describe('hand edits for blind reviewers', () => {
  it('never rounds a small tunable to 0 (a mouse sensitivity of 0.0035)', () => {
    const files = [{ path: 'src/camera.ts', text: 'export const MOUSE_SENSITIVITY = 0.0035\nexport const TURN_SPEED = 2.2\n' }]
    const edits = planCodeHandEdits(files)
    for (const e of edits) expect(e.replace).not.toMatch(/=\s*0\s*$/)
    const sens = edits.find((e) => e.find.includes('MOUSE_SENSITIVITY'))
    if (sens) expect(Number(sens.replace.split('=')[1])).toBeGreaterThan(0.004)
  })

  it('describes edits without file paths, code syntax or the arm', () => {
    const foliage = describeHandEditsForReview([
      { kind: 'move', label: 'Move "Wall North" 1.5 to the right', applied: true },
      { kind: 'recolor', label: 'Color "Wall East" #e0457b', applied: true },
      { kind: 'environment', label: 'Ambient light 0.31', applied: true },
    ])
    const plain = describeHandEditsForReview([
      { kind: 'move', label: 'Move x 0 -> 40 (src/main.ts:23)', applied: true },
      { kind: 'param', label: 'Change RUN_SPEED 280 -> 384 (src/main.ts:15)', applied: true },
      { kind: 'recolor', label: 'Color 0x5a6b3a -> 0xe0457b (src/main.ts:13)', applied: true },
      { kind: 'resize', label: 'Resize COIN_RADIUS 10 -> 14 (src/main.ts:36)', applied: false },
    ])
    expect(foliage).toEqual(['Moved "wall north" a short way to the right.', 'Recolored "wall east" to #e0457b.', 'Raised the ambient light a little.'])
    expect(plain).toEqual(['Moved one object a short way to the right.', 'Changed a setting (run speed) by about a third.', 'Recolored one thing to #e0457b.'])
    for (const line of [...foliage, ...plain]) expect(line).not.toMatch(/src\/|\.ts|0x|->|[A-Z]{2,}_/)
  })
})

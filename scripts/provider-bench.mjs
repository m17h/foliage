#!/usr/bin/env node
/** Opt-in subscription smoke test. Only the account is shared with the editor.
 * The game, conversations, restore points and preferences are throwaways.
 * Run without flags for usage. No headless sign-in or credential copying. */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { turnNumbers } from './bench-score.mjs'
import { removeTree } from './lib/housekeeping.mjs'

const { values } = parseArgs({ options: {
  yes: { type: 'boolean' }, 'claude-only': { type: 'boolean' }, 'check-only': { type: 'boolean' },
} })
if (!values.yes || process.env.FOLIAGE_LIVE_AGENT !== '1') {
  console.log('Dry run. With FOLIAGE_LIVE_AGENT=1 and --yes, use Claude, Codex and Claude again (three subscription turns).')
  console.log('Add --check-only for account status without a prompt, or --claude-only for two Claude turns with a restart.')
  process.exit(0)
}
if (process.env.FOLIAGE_SCRIPTED_ONLY === '1' || process.env.FOLIAGE_AUTOMATION ||
  Object.keys(process.env).some(k => /^ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)$/i.test(k) && process.env[k])) {
  throw Error('Use an ordinary subscription session without scripted automation, API keys or custom endpoints.')
}
const providers = values['claude-only'] ? ['claude', 'claude'] : ['claude', 'codex', 'claude']
const name = 'providers-' + randomUUID()
const root = resolve(import.meta.dirname, '..')
const shots = join(root, '.shots')
const dir = mkdtempSync(join(tmpdir(), 'foliage-providers-'))
const project = join(dir, 'Trial')
const scene = join(project, 'scenes/main.scene.json')

// Executed in the editor before each turn. Throwing here stops the shot
// before the paid command. A clean restart must recover the same conversation.
async function prepare({ providers, step, threadId, check, handEdit }) {
  const { agent, scene } = window.__foliage
  const state = () => agent.getState()
  const active = () => state().threads.find(t => t.id === state().activeThreadId)
  const wait = async predicate => {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error('The project or saved thread did not reopen.')
  }
  await wait(() => scene.getState().doc && active()?.loaded && !state().statusLoading)
  await state().refreshStatus(true, providers.includes('codex'))
  const accounts = providers.filter((v, i) => providers.indexOf(v) === i).map(id => {
    const p = state().providers.find(v => v.id === id)
    return { id, ready: !!p?.installed && p.authenticated === true }
  })
  if (check) return { accounts }
  if (accounts.some(a => !a.ready)) throw Error('Sign in under Settings > AI accounts before running the benchmark.')
  if (step && (threadId !== active().id || active().provider !== providers[step - 1] ||
    active().items.filter(i => i.kind === 'user').length !== step)) throw Error('Wrong provider or incomplete conversation after restart.')
  if (step === providers.length) {
    const item = active().items.findLast(i => i.kind === 'reply-end')
    const plan = await state().planReplyRestore(threadId, item.id)
    if (!plan.ok || plan.value.laterEdits.length || plan.value.conflicts.length) throw Error('Unexpected undo conflict.')
    const restored = await state().restoreReply(threadId, item.id, { plan: plan.value, include: [] })
    if (!restored.ok || restored.value.failed?.length || restored.value.stale) throw Error('Undo failed.')
    return { undone: true }
  }
  if (step === 0) scene.getState().createFromPreset('box', { name: 'Marker' })
  if (handEdit) {
    const marker = scene.getState().doc.entities.find(e => e.name === 'Marker')
    scene.getState().renameEntity(marker.id, 'Hand edit')
    await wait(() => !scene.getState().dirty)
    return { edited: true }
  }
  const provider = providers[step]
  if (provider !== active().provider) {
    state().switchProvider(provider, true)
    if (!active().pendingHandoff) throw Error('Missing handoff.')
  }
  if (active().provider !== provider || active().running) throw Error('Provider switch failed.')
  return { provider, threadId: active().id }
}

function launch(step, threadId, handEdit = false) {
  const check = !!values['check-only']
  const text = 'Use only the Foliage editor tools. Call describe_scene, then create_entity exactly once with preset box and name "Trial ' +
    (step + 1) + '". Keep every existing object unchanged. Do nothing else. Reply in one short sentence.'
  const calls = check || handEdit || !providers[step] ? [] : [['dev:chat', { text, timeoutMs: 180_000 }]]
  const setup = '(' + prepare.toString() + ')(' + JSON.stringify({ providers, step, threadId, check, handEdit }) + ')'
  const result = spawnSync(process.execPath, ['scripts/shot.mjs', '--name', name, '--project', project, '--template', '3d',
    '--keep', '--delay', '1200', '--eval', setup], {
    cwd: root, stdio: 'ignore', windowsHide: true,
    env: { ...process.env, FOLIAGE_LIVE_CODEX_PROFILE: providers.includes('codex') ? '1' : '0',
      FOLIAGE_SHOT_QUIET: '1', FOLIAGE_ENGINE_CALLS: JSON.stringify(calls) },
  })
  const report = JSON.parse(readFileSync(join(shots, name + '.json'), 'utf8'))
  if (result.status !== 0 || report.automationError) throw Error(report.automationError ?? 'Editor failed to start.')
  return report
}

try {
  if (values['check-only']) console.log(launch(0).accounts)
  else {
    let threadId, previous
    for (const [i, provider] of providers.entries()) {
      if (i === 1) {
        launch(i, threadId, true)
        if (!JSON.parse(readFileSync(scene, 'utf8')).entities.some(e => e.name === 'Hand edit')) throw Error('Hand edit was not saved.')
      }
      if (i === providers.length - 1) previous = readFileSync(scene, 'utf8')
      const report = launch(i, threadId)
      threadId = report.threadId
      const result = report.__engine[0]?.result
      const turn = turnNumbers(result)
      const { outcome, model, wallMs, toolCalls, toolErrors, inputTokens, outputTokens } = turn
      const { cacheReadInputTokens, cacheCreationInputTokens } = result?.usage ?? {}
      console.log({ provider, outcome, model, wallMs, toolCalls, toolErrors, inputTokens, outputTokens,
        modelRequests: turn.modelRequests, cacheReadInputTokens, cacheCreationInputTokens })
      if (outcome !== 'completed' || !turn.byTool.some(([name]) => name.endsWith('create_entity'))) throw Error('No completed editor action.')
      const saved = readFileSync(scene, 'utf8')
      const names = JSON.parse(saved).entities.map(e => e.name)
      for (const label of [i ? 'Hand edit' : 'Marker', ...providers.slice(0, i + 1).map((_, j) => 'Trial ' + (j + 1))]) {
        if (names.filter(n => n === label).length !== 1) throw Error('Expected one saved ' + label)
      }
    }
    if (!launch(providers.length, threadId).undone || readFileSync(scene, 'utf8') !== previous) throw Error('Undo changed earlier edits.')
    console.log('Verified saved edits, conversation and provider after restart, and exact undo.')
  }
} finally {
  removeTree(dir)
  removeTree(join(shots, 'user-data', name))
  for (const ext of ['png', 'json']) rmSync(join(shots, name + '.' + ext), { force: true })
}

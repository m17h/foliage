#!/usr/bin/env node
/**
 * LIVE benchmark: sends real prompts to the user's own installed Claude Code through the app's
 * real agent path (the chat panel's provider, every engine tool), one fresh scratch project per
 * prompt, and records per prompt: wall time, model requests ("turns"), tool calls, characters the
 * AI wrote (tool inputs: scripts, files, calls; and text to the user), errors, whether the game
 * plays (a scripted play test afterwards, judged from the engine's structured play reports by
 * scripts/bench-checks.mjs: started, no runtime errors, the player exists and moved, an enemy
 * closes in), and pictures of the result. One report:
 * .shots/live-bench/report.md (+ report.json, pictures).
 *
 *   node scripts/live-bench.mjs              explains what it would do and what it costs; runs nothing
 *   node scripts/live-bench.mjs --yes        runs all prompts (spends the user's subscription)
 *   node scripts/live-bench.mjs --yes --only rpg,chaser [--model sonnet] [--minutes 20]
 *
 * Safety: projects and the app's user data live under .shots/ (never Documents: shot.mjs sets the
 * app's project folder and user data there); the agent runs in full-auto mode inside that scratch
 * project and asks for outside services (PixelLab credits) are refused. Each turn stops (a clean
 * interrupt) at --minutes. Ctrl+C stops the run: the app and the Claude Code process it started are
 * ended, nothing else. Claude Code keeps its own session files in the user's Claude folder, as any
 * use of the chat panel does.
 */
import { spawn, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { playOutcome } from './bench-checks.mjs'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }

const PROMPTS = [
  { id: 'rpg', template: '2d', text: 'I want a top down 2d old school rpg but with beautiful graphics. help me get a simple level going (simple but detailed) and a player character with full animations. character should look like a knight with no helmet and a red cloak',
    test: [{ actions: { move: [1, 0] }, ms: 1000 }, { actions: { move: [0, 1] }, ms: 800 }, { actions: { primary: true }, ms: 300 }, { ms: 400 }] },
  { id: 'platformer', template: '2d', text: 'Make me a platformer level: a hero who can run and jump, a few platforms at different heights, some coins to collect and a couple of enemies. Make it look nice.',
    test: [{ actions: { move: [1, 0] }, ms: 1200 }, { actions: { jump: true }, ms: 250 }, { actions: { move: [1, 0] }, ms: 900 }] },
  { id: 'village', template: '3d', text: 'Make a small 3D village I can walk around in: a few houses, a well, trees and some props, at golden hour.',
    test: [{ actions: { move: [0, 1] }, ms: 1500 }, { actions: { move: [1, 0] }, ms: 800 }] },
  { id: 'chaser', template: '3d', text: 'Add an enemy that chases me.',
    // An empty 3D project has no player: this prompt runs after a playable character exists.
    setup: [['tool:editor_command', { id: 'add:playable-character' }]],
    test: [{ ms: 3000 }], expect: 'chase' },
]

const only = option('only', '').split(',').filter(Boolean)
const chosen = PROMPTS.filter((p) => !only.length || only.includes(p.id))
const minutes = Number(option('minutes', '20'))
const model = option('model', '')

if (!args.includes('--yes')) {
  console.log(`Live benchmark (nothing was run).
It would send ${chosen.length} prompt(s) to your installed Claude Code through Foliage's agent path, one fresh scratch project each under .shots/live-bench/:
${chosen.map((p) => `  - ${p.id} (${p.template}): "${p.text.slice(0, 90)}${p.text.length > 90 ? '...' : ''}"`).join('\n')}
Cost: ${chosen.length} chat turn(s) on your subscription (one message each, model ${model || 'your default'}). Inside a turn Claude makes many model requests (one per step: expect about 15-60 each; the owner's session made about 75 in its first turn); the report counts them. Each turn stops at ${minutes} min.
Run it with: node scripts/live-bench.mjs --yes${only.length ? ` --only ${only.join(',')}` : ''}`)
  process.exit(0)
}

const out = join(root, '.shots', 'live-bench')
mkdirSync(join(out, 'pictures'), { recursive: true })
let child = null
let stopping = false
function killTree(pid) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else process.kill(-pid, 'SIGTERM')
  } catch { /* already gone */ }
}
process.on('SIGINT', () => {
  if (stopping) return
  stopping = true
  console.log('\nStopping: ending the app and the Claude Code process it started...')
  if (child?.pid) killTree(child.pid)
})

function runShot(prompt, built) {
  const project = join(out, 'projects', prompt.id)
  rmSync(project, { recursive: true, force: true })
  const calls = [
    ...(prompt.setup ?? []),
    ['dev:agent', { text: prompt.text, timeoutMs: minutes * 60_000, ...(model ? { model } : {}) }],
    // Raw engine calls, so the checks read structured reports (positions, errors), not text.
    ['game.play', { waitMs: 2000 }],
    ['game.input', { steps: prompt.test, consoleLimit: 50 }],
    ['game.capture', { maxSize: 1400 }],
    ['game.stop', {}],
    ['tool:capture_viewport', { maxSize: 1400 }],
  ]
  const shotArgs = ['scripts/shot.mjs', '--name', 'live-bench', '--project', project, '--template', prompt.template, '--size', '1600x1000', '--eval', 'true', '--delay', '1500', ...(built ? ['--no-build'] : [])]
  return new Promise((resolveRun) => {
    child = spawn(process.execPath, shotArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
      env: { ...process.env, FOLIAGE_LIVE_AGENT: '1', FOLIAGE_ENGINE_CALLS: JSON.stringify(calls) } })
    let log = ''
    child.stdout.on('data', (d) => { log += d })
    child.stderr.on('data', (d) => { log += d })
    child.on('exit', (code) => { child = null; resolveRun({ code, log }) })
  })
}

const rows = []
let built = false
for (const prompt of chosen) {
  if (stopping) break
  console.log(`[${prompt.id}] running (up to ${minutes} min)...`)
  const started = Date.now()
  const { code, log } = await runShot(prompt, built)
  built = true
  const resultFile = join(root, '.shots', 'live-bench.json')
  let engine = []
  try { engine = JSON.parse(readFileSync(resultFile, 'utf8')).__engine ?? [] } catch { /* no result */ }
  const offset = (prompt.setup ?? []).length
  const turn = engine[offset]?.result ?? null
  const start = engine[offset + 1]?.result ?? null
  const after = engine[offset + 2]?.result ?? null
  const gameShot = engine[offset + 3] ?? null
  const view = engine[offset + 5] ?? null
  const check = playOutcome(start, after, prompt.expect ?? 'move')
  const pictures = []
  for (const [label, entry] of [['game', { images: gameShot?.result?.file ? [gameShot.result.file] : [] }], ['editor', view]]) {
    for (const [n, file] of (entry?.images ?? []).entries()) {
      const target = join(out, 'pictures', `${prompt.id}-${label}${n ? `-${n}` : ''}${file.slice(file.lastIndexOf('.'))}`)
      try { copyFileSync(file, target); pictures.push(target) } catch { /* missing */ }
    }
  }
  const tools = turn?.tools ?? []
  const playErrors = [engine[offset + 1], engine[offset + 2]].map((e) => e?.error).filter(Boolean)
  const playReport = [...playErrors.map((e) => `error: ${e}`), ...check.failures.map((f) => `FAILED: ${f}`),
    ...(after?.console ?? start?.console ?? []).slice(-15).map((l) => `${l.level}: ${l.text}`)].join('\n')
  rows.push({
    id: prompt.id, exit: code, runMs: Date.now() - started, outcome: turn?.outcome ?? 'no result', error: turn?.error ?? null,
    wallMs: turn?.wallMs ?? null, modelTurns: turn?.usage?.turns ?? null, costUsd: turn?.usage?.costUsd ?? null,
    inputTokens: turn?.usage?.inputTokens ?? null, outputTokens: turn?.usage?.outputTokens ?? null,
    toolCalls: tools.length, charsWritten: turn?.inputChars ?? null, textChars: turn?.textChars ?? null,
    toolErrors: tools.filter((t) => t.ok === false).map((t) => `${t.name}: ${t.error ?? ''}`.slice(0, 200)),
    byTool: Object.entries(tools.reduce((m, t) => ({ ...m, [t.name]: (m[t.name] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]),
    plays: check.plays, pass: check.pass && !playErrors.length, runtimeErrors: check.runtimeErrors, playerFound: check.playerFound,
    playerMoved: check.playerMoved, enemyCloser: check.enemyCloser, checkFailures: check.failures, playReport: playReport.slice(0, 1500), pictures,
    log: code ? log.slice(-2000) : undefined,
  })
  console.log(`[${prompt.id}] ${rows.at(-1).outcome}, ${Math.round((rows.at(-1).wallMs ?? 0) / 1000)} s, ${rows.at(-1).toolCalls} tool calls`)
}

const minutesOf = (ms) => (ms == null ? '-' : `${(ms / 60_000).toFixed(1)} min`)
const md = [`# Live benchmark (${new Date().toISOString()})`, '', 'Through the app\'s real agent path with the user\'s Claude Code, one fresh scratch project per prompt.', '',
  '| Prompt | Outcome | Wall time | Model requests | Tool calls | Chars written (tools / text) | Tool errors | Plays | Runtime errors | Player moved | Passed |', '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.id} | ${r.outcome} | ${minutesOf(r.wallMs)} | ${r.modelTurns ?? '-'} | ${r.toolCalls} | ${r.charsWritten ?? '-'} / ${r.textChars ?? '-'} | ${r.toolErrors.length} | ${r.plays ? 'yes' : 'no'} | ${r.runtimeErrors} | ${r.playerMoved ? 'yes' : 'no'} | ${r.pass ? 'yes' : 'no'} |`),
  '', 'Reference (the owner\'s real session, first answer): 13 min, 73 tool calls, 83,071 characters written, 4 tool errors; glitchy movement.', '',
  ...rows.flatMap((r) => [`## ${r.id}`, '', `Tools: ${r.byTool.map(([n, c]) => `${n} ${c}`).join(', ') || 'none'}`, '',
    ...(r.toolErrors.length ? ['Errors:', ...r.toolErrors.map((e) => `- ${e}`), ''] : []),
    ...(r.error ? [`Turn error: ${r.error}`, ''] : []),
    'Play test:', ...(r.checkFailures.length ? [`Failed: ${r.checkFailures.join('; ')}`] : ['Passed every check.']), '```', r.playReport || '(none)', '```', '', ...r.pictures.map((p) => `![${r.id}](${p.replace(out, '.').replace(/\\/g, '/')})`), '']),
].join('\n')
writeFileSync(join(out, 'report.md'), md)
writeFileSync(join(out, 'report.json'), JSON.stringify(rows, null, 1))
console.log(`Report: ${join(out, 'report.md')}${stopping ? ' (stopped early)' : ''}`)
if (!existsSync(join(out, 'report.md'))) process.exit(1)

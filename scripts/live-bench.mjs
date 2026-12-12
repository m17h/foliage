#!/usr/bin/env node
/**
 * LIVE A/B benchmark (BUILD-PLAN.md section 8): is building a game in Foliage better than plain
 * Claude Code? The same prompts in two arms, several runs each, every run a small session:
 *
 *   1. Claude builds the game.
 *   2. Five scripted hand changes, the way a user makes them. Foliage: through the editor's own
 *      stores (the inspector's path: the user's undo steps, never stamped as Claude's): move an
 *      object, change a behavior's number, resize, recolor, the ambient light. Plain: edits to the
 *      code Claude wrote (a position, a gameplay constant, a size, a color, one more number).
 *   3. A follow-up prompt for one more mechanic, in the same conversation.
 *   4. Are all five hand values still there?
 *   5. Does it play? Foliage: the engine's structured play reports (scripts/bench-checks.mjs).
 *      Plain: `npm run build`, then the built page in Electron (scripts/bench-web-play.mjs): it
 *      loads, no runtime errors, the player moves under the movement keys.
 *   6. (unless --no-undo) Undo just the mechanic: Foliage's "Undo Claude's changes" on the
 *      follow-up reply; plain: put the files back as they were before it (what git would do).
 *      Then the hand values and the play check again.
 *
 * Foliage arm: the app (scripts/shot.mjs), the chat panel's own send (dev:chat). Plain arm: the
 * user's installed `claude` CLI headless (`claude -p`, stream-json) in a fresh copy of the starter
 * project in scripts/bench-starter (TypeScript + Vite; three.js + Rapier for 3D, a 2D canvas for
 * 2D). Same model for both (--model, else both use the user's default; the report checks).
 *
 *   node scripts/live-bench.mjs                    dry run: what would run and what it would cost
 *   FOLIAGE_LIVE_AGENT=1 node scripts/live-bench.mjs --yes [--runs 3] [--only platformer,arena]
 *       [--arm foliage|plain|both] [--model sonnet] [--minutes 20] [--no-undo]
 *       [--plain-permission full|edits] [--plain-git on|off] [--work <folder>] [--claude <path>] [--keep] [--jobs 1..4]
 *       [--resume <report.json>] [--build-id <existing automation build>]
 *
 * Report: .shots/live-bench/report.md and report.json (side-by-side table and the section 8
 * verdict), pictures and transcripts beside them; rewritten after every run.
 *
 * Safety: the real runs need both --yes and FOLIAGE_LIVE_AGENT=1. Scratch projects live in a
 * folder outside this repository (default: <temp>/foliage-live-bench; Claude's shell commands
 * never touch this repository's git), the app's user data under .shots/. Both are removed at the
 * end (the report, pictures and transcripts stay) unless --keep is given; a --work folder you
 * choose is always kept. Foliage runs in its
 * full-auto mode, and so does the plain arm by default (--plain-permission edits: edits in its
 * folder and only the npm commands listed in bench-score.mjs). The plain project is a git
 * repository with the starter committed, as a Claude Code user's usually is (--plain-git off:
 * none); Foliage keeps its own restore points. Outside services are refused. Each turn
 * stops at --minutes. Ctrl+C ends the app or the claude process this started, nothing else.
 */
import { spawn, execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { playOutcome } from './bench-checks.mjs'
import { appBuild, formatBytes, removeTree } from './lib/housekeeping.mjs'
import { foliageUndoLeftovers, projectHashes } from './bench-undo.mjs'
import {
  applyCodeHandEdits, buildPlan, changedFileCount, checkCodeSurvival, checkSceneSurvival, compareArms, estimateCost, judgeCriteria,
  planCodeHandEdits, plainClaudeArgs, plainSessionSettings, renderReport, summarizeStreamJson, FOLIAGE_PAGE_CODE,
  turnNumbers, undoLeftovers, undoPlanFileCount, webPlayOutcome, FOLLOW_UP_UNCHANGED, PLAIN_ALLOWED_COMMANDS, splitTrials, quotaFailure,
} from './bench-score.mjs'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }

/**
 * Three small, representative games: one 2D, two 3D. Each follow-up asks for one mechanic that
 * none of the hand changes is about (they move, resize and recolor what is there, tune a behavior
 * number and the ambient light) and that the build is unlikely to have made already: the pilot's
 * "Add a double jump" was there by default, so the follow-up changed nothing and the undo step
 * tested nothing (the report now says so: FOLLOW_UP_UNCHANGED). Each adds a new, separate thing.
 */
const PROMPTS = [
  { id: 'platformer', template: '2d',
    text: 'Make a small 2D platformer: a hero who can run and jump, a few platforms at different heights, some coins to collect with a coin counter, and one enemy that walks back and forth.',
    followUp: 'Add a moving platform that carries the hero back and forth over a gap.',
    test: [{ actions: { move: [1, 0] }, ms: 1200 }, { actions: { jump: true }, ms: 250 }, { actions: { move: [1, 0] }, ms: 900 }], jump: true },
  { id: 'village', template: '3d',
    text: 'Make a small 3D village I can walk around in with a third-person character: a few houses, a well, trees and some props.',
    followUp: 'Add a friendly villager by the well who says hello when I walk up and press E.',
    test: [{ actions: { move: [0, 1] }, ms: 1500 }, { actions: { move: [1, 0] }, ms: 800 }] },
  { id: 'arena', template: '3d',
    text: 'Make a small 3D arena game: a player who can run and jump, some crates to hide behind, and two enemies that chase the player.',
    followUp: 'Add a jump pad in the arena that launches the player high into the air when stepped on.',
    test: [{ actions: { move: [1, 0] }, ms: 1000 }, { actions: { jump: true }, ms: 250 }, { actions: { move: [0, 1] }, ms: 800 }], jump: true },
]

const only = option('only', '').split(',').filter(Boolean)
const prompts = PROMPTS.filter((p) => !only.length || only.includes(p.id))
const runsPerPrompt = Math.max(1, Number(option('runs', '3')) || 3)
const armOption = option('arm', 'both')
const arms = armOption === 'both' ? ['foliage', 'plain'] : [armOption]
const minutes = Number(option('minutes', '20')) || 20
const model = option('model', '')
const undo = !args.includes('--no-undo')
const plainPermission = option('plain-permission', 'full') === 'edits' ? 'edits' : 'full'
const plainGit = option('plain-git', 'on') !== 'off'
const work = resolve(option('work', join(tmpdir(), 'foliage-live-bench-' + process.pid)))
// The scratch projects (with their node_modules) are removed at the end unless --keep or a --work folder was chosen.
const keepScratch = args.includes('--keep') || Boolean(option('work', ''))
const claudeBin = option('claude', 'claude')
const out = join(root, '.shots', 'live-bench')
const jobs = Number(option('jobs', '1'))
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 4) throw Error('--jobs must be 1 to 4')

if (!prompts.length || arms.some((a) => a !== 'foliage' && a !== 'plain')) {
  console.error(`Nothing to run: --only takes ${PROMPTS.map((p) => p.id).join(', ')}; --arm takes foliage, plain or both.`)
  process.exit(1)
}
const fullPlan = buildPlan(prompts, { runs: runsPerPrompt, arms })
const resume = option('resume', '')
if (args.includes('--resume') && (!resume || resume.startsWith('--'))) throw Error('Pass the previous report.json to --resume')
const prior = resume ? JSON.parse(readFileSync(resume, 'utf8')) : null
if (prior && (prior.model !== (model || null) || prior.undo !== undo || prior.plainGit !== plainGit ||
  prior.plainPermission !== plainPermission || JSON.stringify(prior.prompts) !== JSON.stringify(prompts))) {
  throw Error('Use the same model, prompts, Undo, permissions and Git settings as the previous report.')
}
const { complete: records, pending: plan } = splitTrials(fullPlan, prior?.runs ?? [])
if (!plan.length) {
  console.log('All requested trials already completed. No model calls needed.')
  process.exit(0)
}

// --- dry run (the default) ----------------------------------------------------------------------

function describeCost(label, p) {
  const c = estimateCost(p)
  const range = (v, f) => `${f(v[0])}-${f(v[2])} (typical ${f(v[1])})`
  const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`)
  return `${label}: ${c.runs} runs = ${c.realTurns} real Claude turns; about ${range(c.minutes, (m) => `${Math.round(m)} min`)};` +
    ` ${range(c.inputTokens, tok)} input tokens (mostly cached re-reads), ${range(c.outputTokens, tok)} output;` +
    ` API-equivalent $${c.usd[0]}-${c.usd[2]} at Sonnet-class prices (about 5x on Opus; on a subscription it is usage quota).`
}

if (!args.includes('--yes') || process.env.FOLIAGE_LIVE_AGENT !== '1') {
  const command = (n) => `FOLIAGE_LIVE_AGENT=1 node scripts/live-bench.mjs --yes${resume ? ` --resume "${resume}"` : ''}${jobs > 1 ? ` --jobs ${jobs}` : ''}${only.length ? ` --only ${only.join(',')}` : ''}${n !== 3 ? ` --runs ${n}` : ''}${armOption !== 'both' ? ` --arm ${armOption}` : ''}${model ? ` --model ${model}` : ''}${plainPermission === 'edits' ? ' --plain-permission edits' : ''}${plainGit ? '' : ' --plain-git off'}${undo ? '' : ' --no-undo'}`
  const pilot = resume ? [] : plan.filter(r => r.run === 1)
  const sample = plainClaudeArgs({ text: '<prompt>', model: model || null, permission: plainPermission, settings: plainSessionSettings(['<your plugins, off>']) })
  if (args.includes('--yes')) console.log('FOLIAGE_LIVE_AGENT=1 is not set, so this stays a dry run.\n')
  console.log(`Live A/B benchmark: DRY RUN (nothing was run, nothing was spent).

It would run ${plan.length} of ${fullPlan.length} sessions (${records.length} already complete), up to ${jobs} concurrently.
Model: ${model || "the user's default (pass --model to pin it; both arms get the same)"}. Each Claude turn stops at ${minutes} min.

Prompts (build, then the follow-up in the same conversation):
${prompts.map((p) => `  - ${p.id} (${p.template}): "${p.text}"\n      follow-up: "${p.followUp}"`).join('\n')}

Each session:
  1. Claude builds the game                                 (real turn: time, model requests, tool calls, tokens, cost, errors)
  2. Play check after the build                             (no Claude)
  3. Five hand changes                                      (no Claude; Foliage through the editor as the user, plain in the code)
  4. Follow-up prompt for one more mechanic                 (real turn, same conversation)
  5. Are the five hand values still there? Does it play?    (no Claude)${undo ? `
  6. Undo just the mechanic, check again                    (no Claude)` : ''}

Foliage arm: the app (scripts/shot.mjs, build reused after the first), the chat panel's own send, full-auto mode,
  one fresh project per session from the bare ${[...new Set(prompts.map((p) => p.template))].join('/')} template.
Plain arm: a fresh copy of scripts/bench-starter/<2d|3d> in the work folder, \`npm install\`${plainGit ? ', `git init` and a commit of the starter' : ' (no git: --plain-git off)'} (not timed), then
  ${claudeBin} ${sample.map((a) => (/[\s"{]/.test(a) ? JSON.stringify(a) : a)).join(' ')}
  and \`--resume <session>\` for the follow-up. ${plainPermission === 'edits' ? `Edits in the folder are accepted; commands allowed: ${PLAIN_ALLOWED_COMMANDS.join(', ')}; anything else is refused (counted).` : 'No permission checks (as Foliage full-auto).'}
Scratch projects: ${work} (outside this repository). Report: ${join(out, 'report.md')}.

Cost estimate (rough; real numbers go in the report):
  ${describeCost('This run', plan)}
  ${pilot.length ? describeCost('Pilot (--runs 1)', pilot) : ''}

To run it for real (spends the owner's Claude subscription):
  ${command(runsPerPrompt)}
${pilot.length ? `Pilot first (1 run per prompt per arm):\n  ${command(1)}` : ''}`)
  process.exit(0)
}

// --- real runs ----------------------------------------------------------------------------------

if (existsSync(work) && readdirSync(work).length) throw Error('Use a fresh --work folder. Existing projects are left untouched.')
mkdirSync(join(out, 'pictures'), { recursive: true })
mkdirSync(join(out, 'transcripts'), { recursive: true })
mkdirSync(work, { recursive: true })
// Keep a resumed report self-contained even when the original .shots was archived.
for (const record of records) {
  record.pictures = (record.pictures ?? []).filter(path => {
    if (!/^\.\/pictures\/[\w-]+\.(?:jpg|png)$/.test(path)) return false
    const source = resolve(dirname(resume), path)
    if (!existsSync(source)) return false
    if (source !== resolve(out, path)) copyFileSync(source, resolve(out, path))
    return true
  })
}
const children = new Set()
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
  console.log('\nStopping: ending the app or claude process this benchmark started...')
  for (const child of children) if (child.pid) killTree(child.pid)
})

/** Runs a process; resolves with its exit code and output. Killed (with its children) after `timeoutMs`. */
function run(command, commandArgs, { cwd = root, env = process.env, timeoutMs = 0, shell = false, onLine } = {}) {
  return new Promise((done) => {
    const started = Date.now()
    const child = spawn(command, commandArgs, { cwd, env, shell, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
    children.add(child)
    let stdout = ''
    let stderr = ''
    let partial = ''
    let timedOut = false
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; if (child.pid) killTree(child.pid) }, timeoutMs) : null
    child.stdout.on('data', (d) => {
      stdout += d
      if (onLine) {
        partial += d
        const lines = partial.split(/\r?\n/)
        partial = lines.pop() ?? ''
        for (const line of lines) onLine(line)
      }
    })
    child.stderr.on('data', (d) => { stderr += d })
    const finish = (code, error) => {
      if (timer) clearTimeout(timer)
      children.delete(child)
      if (onLine && partial) onLine(partial)
      done({ code, stdout, stderr: error ? `${stderr}\n${error}` : stderr, timedOut, ms: Date.now() - started })
    }
    child.on('error', (err) => finish(-1, err.message))
    child.on('exit', (code) => finish(code ?? -1))
  })
}
const npm = (cwd, npmArgs, timeoutMs) => run(process.platform === 'win32' ? 'npm.cmd' : 'npm', npmArgs, { cwd, timeoutMs, shell: process.platform === 'win32' })
const electron = createRequire(import.meta.url)('electron')
const runId = (r) => `${r.arm}-${r.prompt}-${r.run}`
const keepPicture = (file, name) => {
  if (!file || !existsSync(file)) return null
  const target = join(out, 'pictures', `${name}${file.slice(file.lastIndexOf('.'))}`)
  try { copyFileSync(file, target); return `./pictures/${name}${file.slice(file.lastIndexOf('.'))}` } catch { return null }
}

// Foliage arm --------------------------------------------------------------------------------------

// Hold the same automation build for all sessions, including when another tool rebuilds.
const editor = plan.some(r => r.arm === 'foliage') ? await appBuild(root, { buildId: option('build-id', ''), keep: [out] }) : null
async function foliageRun(r, prompt) {
  const project = join(work, 'foliage', runId(r))
  mkdirSync(join(work, 'foliage'), { recursive: true })
  const calls = []
  const at = {}
  const call = (key, method, params) => { at[key] = calls.length; calls.push([method, params]) }
  const turn = (text) => ({ text, timeoutMs: minutes * 60_000, ...(model ? { model } : {}) })
  call('build', 'dev:chat', turn(prompt.text))
  call('play1', 'game.play', { waitMs: 2000 }); call('input1', 'game.input', { steps: prompt.test, consoleLimit: 50 }); call('stop1', 'game.stop', {})
  call('hand', 'dev:eval', { code: FOLIAGE_PAGE_CODE.hand })
  call('save', 'dev:wait', { ms: 1500 })
  call('follow', 'dev:chat', turn(prompt.followUp))
  call('read1', 'dev:eval', { code: FOLIAGE_PAGE_CODE.readScene })
  call('play2', 'game.play', { waitMs: 2000 }); call('input2', 'game.input', { steps: prompt.test, consoleLimit: 50 })
  call('gameShot', 'game.capture', { maxSize: 1200 }); call('stop2', 'game.stop', {})
  call('viewShot', 'tool:capture_viewport', { maxSize: 1200 })
  if (undo) {
    call('undo', 'dev:eval', { code: FOLIAGE_PAGE_CODE.undo }); call('settle', 'dev:wait', { ms: 2000 })
    call('read2', 'dev:eval', { code: FOLIAGE_PAGE_CODE.readScene })
    call('play3', 'game.play', { waitMs: 2000 }); call('input3', 'game.input', { steps: prompt.test, consoleLimit: 50 }); call('stop3', 'game.stop', {})
  }
  const name = 'live-bench-' + runId(r)
  const shotArgs = ['scripts/shot.mjs', '--name', name, '--keep', '--project', project, '--template', prompt.template, '--size', '1600x1000', '--eval', 'true', '--delay', '500', '--build-id', relative(join(root, '.shots', 'build'), editor.dir)]
  const resultFile = join(root, '.shots', `${name}.json`)
  rmSync(resultFile, { force: true })
  const proc = await run(process.execPath, shotArgs, { env: { ...process.env, FOLIAGE_LIVE_AGENT: '1', FOLIAGE_SHOT_QUIET: '1', FOLIAGE_BENCH_STOP_ON_CHAT_ERROR: '1', FOLIAGE_ENGINE_CALLS: JSON.stringify(calls) }, timeoutMs: (2 * minutes + 20) * 60_000 })
  const errors = []
  let engine = []
  try { engine = JSON.parse(readFileSync(resultFile, 'utf8')).__engine ?? [] } catch { errors.push(`no result from the app (exit ${proc.code}${proc.timedOut ? ', timed out' : ''}): ${(proc.stderr || proc.stdout).slice(-600)}`) }
  const got = (key) => engine[at[key]] ?? null
  const value = (key) => got(key)?.result?.value ?? null
  for (const key of Object.keys(at)) if (got(key)?.error) errors.push(`${key}: ${got(key).error}`)
  const readDoc = (key) => { try { return JSON.parse(value(key)?.text ?? 'null') } catch { return null } }
  const hand = value('hand')
  if (hand?.error) errors.push(`hand changes: ${hand.error}`)
  const edits = hand?.edits ?? []
  const after = value('read1')
  if (after && after.open !== after.scene) errors.push(`the open scene changed to ${after.open} (hand changes were made in ${after.scene})`)
  writeFileSync(join(out, 'transcripts', `${runId(r)}.json`), JSON.stringify({ calls: calls.map(([m]) => m), engine }, null, 1))
  const undoResult = undo ? value('undo') : null
  // Did the undo put back everything the follow-up changed? The project now against the restore point before it.
  const left = undo && undoResult?.ok ? foliageUndoLeftovers(join(root, '.shots', 'user-data', name), project, undoResult.before ?? null) : null
  const record = {
    arm: 'foliage', prompt: r.prompt, run: r.run,
    build: got('build')?.result ? turnNumbers(got('build').result) : null,
    buildPlay: got('play1') ? playOutcome(got('play1')?.result, got('input1')?.result) : null,
    handEdits: { planned: edits.length, applied: edits.filter((e) => e.applied).length, list: edits.map((e) => ({ id: e.id, kind: e.kind, label: e.label, applied: e.applied, ms: e.ms, error: e.error })) },
    followUp: got('follow')?.result ? turnNumbers(got('follow').result) : null,
    // What the follow-up changed: the files "Undo Claude's changes" would put back (known when the undo runs).
    followUpFiles: undo ? undoPlanFileCount(undoResult) : null,
    // Only a follow-up that ran can have kept or lost the hand changes.
    survival: after && got('follow')?.result && got('follow').result.outcome !== 'refused' ? checkSceneSurvival(edits, readDoc('read1')) : null,
    play: got('play2') ? playOutcome(got('play2')?.result, got('input2')?.result) : null,
    undo: undo ? { ok: !!undoResult?.ok, error: undoResult?.error ?? (got('undo')?.error ?? null), files: undoResult?.files ?? null,
      survival: value('read2') ? checkSceneSurvival(edits, readDoc('read2')) : null,
      play: got('play3') ? playOutcome(got('play3')?.result, got('input3')?.result) : null,
      leftovers: left?.leftovers ?? null, leftoversError: left ? left.error ?? null : (undoResult?.ok ? null : 'the undo did not run') } : null,
    pictures: [keepPicture(got('gameShot')?.result?.file, `${runId(r)}-game`), keepPicture(got('viewShot')?.images?.[0], `${runId(r)}-editor`)].filter(Boolean),
    errors,
  }
  // The app's user data (restore points...) was kept for the undo check above (--keep); now it goes.
  if (!keepScratch) removeTree(join(root, '.shots', 'user-data', name))
  return record
}

// Plain arm ----------------------------------------------------------------------------------------

function userEnabledPlugins() {
  try {
    const settings = JSON.parse(readFileSync(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'), 'utf8'))
    return Object.entries(settings.enabledPlugins ?? {}).filter(([, on]) => on !== false).map(([id]) => id)
  } catch { return [] }
}
const SKIP = new Set(['node_modules', 'dist', '.git'])
function sourceFiles(dir) {
  const files = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (SKIP.has(name)) continue
      const full = join(d, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name) && !/\.config\./.test(name)) files.push({ path: relative(dir, full).replaceAll('\\', '/'), text: readFileSync(full, 'utf8') })
    }
  }
  // Paths are relative to the project folder already ("src/main.ts").
  if (existsSync(join(dir, 'src'))) walk(join(dir, 'src'))
  return files
}
/** Every file of a project (but node_modules, dist, .git) by relative path, for "what did the follow-up change". */
function projectFiles(dir) {
  const files = new Map()
  const walk = (d) => {
    if (!existsSync(d)) return
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue
      const full = join(d, entry.name)
      if (entry.isDirectory()) walk(full)
      else files.set(relative(dir, full).replaceAll('\\', '/'), readFileSync(full, 'utf8'))
    }
  }
  walk(dir)
  return files
}
function snapshot(dir, target) {
  rmSync(target, { recursive: true, force: true })
  // A walk, not cpSync's filter (Node 22's native copy ignores it below the top folder).
  const copy = (from, to) => {
    mkdirSync(to, { recursive: true })
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue
      if (entry.isDirectory()) copy(join(from, entry.name), join(to, entry.name))
      else copyFileSync(join(from, entry.name), join(to, entry.name))
    }
  }
  copy(dir, target)
}
/** The project files as they were in the snapshot (node_modules and the git repository stay as they are). */
function restore(snapshotDir, dir) {
  for (const name of readdirSync(dir)) if (name !== 'node_modules' && name !== '.git') rmSync(join(dir, name), { recursive: true, force: true })
  cpSync(snapshotDir, dir, { recursive: true })
}

async function plainTurn(dir, r, step, text, previous) {
  const transcript = join(out, 'transcripts', `${runId(r)}-${step}.jsonl`)
  const lines = []
  const proc = await run(claudeBin, plainClaudeArgs({ text, model: model || null, permission: plainPermission, resume: previous?.sessionId ?? null, settings: plainSessionSettings(userEnabledPlugins()) }),
    { cwd: dir, env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }, timeoutMs: minutes * 60_000, onLine: (l) => lines.push(l) })
  writeFileSync(transcript, lines.join('\n'))
  const turn = summarizeStreamJson(lines, previous?.totals ?? undefined)
  // Wall time from start to exit, as Foliage's is from send to the end of the turn (CLI start included in both).
  turn.wallMs = proc.ms
  if (proc.timedOut) { turn.outcome = 'timeout'; turn.error = `stopped at ${minutes} min` }
  else if (!lines.length) turn.error = `claude printed nothing (exit ${proc.code}): ${proc.stderr.slice(-400)}`
  return turn
}

async function plainPlay(dir, r, label, jump) {
  const build = await npm(dir, ['run', 'build'], 5 * 60_000)
  const buildInfo = { ok: build.code === 0, error: build.code === 0 ? null : (build.stderr + build.stdout).slice(-800) }
  if (!buildInfo.ok) return { outcome: webPlayOutcome(buildInfo, null), picture: null }
  const resultFile = join(work, 'plain', `${runId(r)}-${label}.json`)
  const shot = join(work, 'plain', `${runId(r)}-${label}.png`)
  rmSync(resultFile, { force: true })
  await run(electron, ['scripts/bench-web-play.mjs', '--user-data-dir=' + join(work, 'plain', runId(r) + '-profile'), '--dir', join(dir, 'dist'), '--out', resultFile, '--shot', shot, ...(jump ? ['--jump'] : [])], { timeoutMs: 90_000 })
  let play = null
  try { play = JSON.parse(readFileSync(resultFile, 'utf8')) } catch { play = { loaded: false, error: 'the play check gave no result', errors: [] } }
  return { outcome: webPlayOutcome(buildInfo, play), picture: keepPicture(shot, `${runId(r)}-${label}`) }
}

async function plainRun(r, prompt) {
  const dir = join(work, 'plain', runId(r))
  const before = `${dir}.before-follow-up`
  mkdirSync(dir, { recursive: true })
  cpSync(join(root, 'scripts', 'bench-starter', 'shared'), dir, { recursive: true })
  cpSync(join(root, 'scripts', 'bench-starter', prompt.template), dir, { recursive: true })
  const errors = []
  const install = await npm(dir, ['install', '--no-audit', '--no-fund', '--prefer-offline'], 10 * 60_000)
  if (install.code !== 0) return { arm: 'plain', prompt: r.prompt, run: r.run, build: null, errors: [`npm install failed: ${(install.stderr || install.stdout).slice(-600)}`] }
  if (plainGit) {
    // A git repository with the starter committed, as a Claude Code user's project usually is.
    // A neutral author for the commit (nothing of the user's is put in it).
    const git = (gitArgs) => run('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', '-c', 'commit.gpgsign=false', ...gitArgs], { cwd: dir, timeoutMs: 60_000 })
    for (const step of [['init', '-q'], ['add', '-A'], ['commit', '-q', '-m', 'Starter project']]) {
      const done = await git(step)
      if (done.code !== 0) { errors.push(`git ${step[0]} failed: ${(done.stderr || done.stdout).slice(-300)}`); break }
    }
  }

  const build = await plainTurn(dir, r, 'build', prompt.text, null)
  if (build.outcome !== 'completed') return { ...r, build: turnNumbers(build), errors: [build.error ?? 'Build did not complete'] }
  const buildPlay = await plainPlay(dir, r, 'after-build', prompt.jump)
  // A person's five edits to the code Claude wrote.
  const planned = planCodeHandEdits(sourceFiles(dir))
  const applied = applyCodeHandEdits(sourceFiles(dir), planned)
  for (const f of applied.files) writeFileSync(join(dir, f.path), f.text)
  snapshot(dir, before)
  const followUp = build.sessionId && !stopping ? await plainTurn(dir, r, 'follow-up', prompt.followUp, build) : null
  if (!build.sessionId) errors.push('no session to continue: the follow-up was not sent')
  const survival = followUp ? checkCodeSurvival(applied.edits, sourceFiles(dir)) : null
  // What the follow-up changed (0: the mechanic was there already, so undoing it tests nothing).
  const followUpFiles = followUp ? changedFileCount(projectFiles(before), projectFiles(dir)) : null
  const play = await plainPlay(dir, r, 'after-follow-up', prompt.jump)
  let undoRecord = null
  if (undo) {
    // What a person with git does to drop the mechanic: the files as they were before the follow-up.
    restore(before, dir)
    // Did putting the files back leave anything different from before the follow-up? Compared before the build below writes.
    const leftovers = undoLeftovers(projectHashes(before), projectHashes(dir))
    const again = await plainPlay(dir, r, 'after-undo', prompt.jump)
    undoRecord = { ok: true, error: null, files: null, survival: checkCodeSurvival(applied.edits, sourceFiles(dir)), play: again.outcome, leftovers, leftoversError: null }
  }
  return {
    arm: 'plain', prompt: r.prompt, run: r.run,
    build: turnNumbers(build), buildPlay: buildPlay.outcome,
    handEdits: { planned: applied.edits.length, applied: applied.edits.filter((e) => e.applied).length, list: applied.edits.map((e) => ({ id: e.id, kind: e.kind, label: e.label, applied: e.applied, ms: 0, error: e.error })) },
    followUp: followUp ? turnNumbers(followUp) : null, followUpFiles,
    survival, play: play.outcome, undo: undoRecord,
    pictures: [play.picture].filter(Boolean),
    errors: [...errors, ...(build.error ? [`build turn: ${build.error}`] : []), ...(followUp?.error ? [`follow-up: ${followUp.error}`] : [])],
  }
}

// The loop -----------------------------------------------------------------------------------------

const carried = records.length
const notes = [
  ...(carried ? [`Retained ${carried} completed sessions from the previous report (${prior.when}, ${prior.buildId ?? 'unrecorded build'}). Results span runs.`] : []),
  `Concurrency: ${jobs} session(s). Concurrent timings include resource contention.`,
  `Plain arm permission mode: ${plainPermission === 'edits' ? `accept edits, commands ${PLAIN_ALLOWED_COMMANDS.join(', ')}` : 'no checks (full auto)'}; Foliage arm: full auto.`,
  `Plain arm project: ${plainGit ? 'a git repository with the starter committed' : 'no git'}; undoing the mechanic puts its files back as they were before the follow-up (the repository itself is left as it is).`,
  'Hand changes are scripted, so their time is not a person\'s; in Foliage each is one inspector edit, in the plain arm one code edit a person has to find first.',
  'A lost hand change is any of the five that is not there after the follow-up (or after the undo); none of the follow-ups asks to change them.',
  `A follow-up that changed no files is reported as "${FOLLOW_UP_UNCHANGED}" and its undo is not counted.`,
  'After the undo, every project file is compared with how it was before the follow-up (Foliage: the restore point the app took then; plain: the snapshot), the five hand changes included; any file that differs marks the run "undo incomplete", a hard failure.',
]
function writeReport() {
  const { complete, pending } = splitTrials(fullPlan, records)
  const comparison = compareArms(complete)
  const criteria = pending.length ? [{ id: 'partial', pass: null, criterion: 'Incomplete run', detail: `${complete.length} of ${fullPlan.length} sessions completed both turns. Only these are summarized.` }] : judgeCriteria(comparison)
  const when = new Date().toISOString()
  writeFileSync(join(out, 'report.md'), renderReport({ when, model, runs: records, comparison, criteria, notes }))
  writeFileSync(join(out, 'report.json'), JSON.stringify({ when, model: model || null, prompts, runsPerPrompt, arms, plainPermission, plainGit, undo, jobs, buildId: editor && relative(join(root, '.shots', 'build'), editor.dir), comparison, criteria, runs: records }, null, 1))
  return criteria
}

const queue = plan.entries()
async function runNext([i, r]) {
  const prompt = PROMPTS.find((p) => p.id === r.prompt)
  console.log(`[${i + 1}/${plan.length}] ${runId(r)}: running (each Claude turn up to ${minutes} min)...`)
  let record
  try { record = r.arm === 'foliage' ? await foliageRun(r, prompt) : await plainRun(r, prompt) } catch (err) {
    record = { arm: r.arm, prompt: r.prompt, run: r.run, build: null, errors: [`the harness failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`] }
  }
  records.push(record)
  if (quotaFailure(record)) {
    stopping = true
    console.warn('Subscription limit reached. Finishing active sessions. Resume with --resume and the saved report.json.')
  }
  writeReport()
  console.log(`[${i + 1}/${plan.length}] ${runId(r)}: build ${record.build ? `${(record.build.wallMs / 60_000).toFixed(1)} min` : 'failed'}, hand changes kept ${record.survival ? `${record.survival.survived}/${record.handEdits?.applied ?? 0}` : '-'}, plays ${record.play?.plays ? 'yes' : 'no'}${record.errors?.length ? `; ${record.errors[0].slice(0, 160)}` : ''}`)
}
await Promise.all(Array.from({ length: jobs }, async () => {
  for (const entry of queue) {
    if (stopping) break
    await runNext(entry)
  }
}))
const criteria = writeReport()
if (splitTrials(fullPlan, records).pending.length) process.exitCode = 1
console.log(`\n${criteria.map((c) => `${c.pass === true ? 'PASS' : c.pass === false ? 'FAIL' : '----'}  ${c.criterion}: ${c.detail}`).join('\n')}`)
console.log(`Report: ${join(out, 'report.md')}${stopping ? ' (stopped early)' : ''}`)
if (!keepScratch) {
  const freed = removeTree(work)
  console.log(`Removed the scratch projects in ${work} (${formatBytes(freed.bytes)})${freed.failed.length ? `; ${freed.failed.length} file(s) were in use and stay` : ''}. Pass --keep to keep them.`)
}

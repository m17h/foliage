#!/usr/bin/env node
/**
 * One-prompt game builds: the prompt sent from the app's own chat to a real agent, as a user would, to
 * see what the instructions lead to. One at a time; model, effort and time limit in game-builds/lib.mjs.
 *
 *   node scripts/game-builds.mjs                                       what is done (spends nothing)
 *   FOLIAGE_LIVE_AGENT=1 node scripts/game-builds.mjs build farm-1 --yes    a real build, its record and a web copy
 *   node scripts/game-builds.mjs web farm-1                            the web copy again
 *   node scripts/game-builds.mjs numbers farm-1 castle-1               minutes, calls, reading, pictures, stock parts
 *
 * A build is <prompt>-<try> (prompts: game-builds/prompts.mjs) and is never built twice. Everything is kept in
 * %LOCALAPPDATA%\Foliage\benchmarks\<GAME_BUILDS>: games/ (web copies), pictures/ and records/<id>/ (record,
 * transcripts, the project). Pictures: game-builds/capture.mjs; what the agent did: game-builds/steps.mjs;
 * what hands can reach: game-builds/editable.mjs; a page of all pictures: game-builds/page.mjs.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { turnNumbers } from './bench-score.mjs'
import { appBuild, removeTree } from './lib/housekeeping.mjs'
import { buildOf, cleanEnv, durable, EFFORT, gameDir, keptProject, killLeftovers, MINUTES, MODEL, projectOf, PROMPTS, readRecord, recordDir, recordFile, root, run, sourceOf } from './game-builds/lib.mjs'

const [command = 'list', ...args] = process.argv.slice(2)
const builds = args.filter((a) => !a.startsWith('--')).map(buildOf)
const files = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)])) : [])

/** Runs the app on a project with these automation calls; resolves with each call's answer. */
async function app(name, project, template, calls, { env = {}, timeoutMs = 10 * 60_000 } = {}) {
  const editor = await appBuild(root)
  const proc = await run(process.execPath, ['scripts/shot.mjs', '--name', name, '--project', project, '--template', template, '--size', '1600x1000', '--eval', 'true', '--delay', '500', '--build-id', relative(join(root, '.shots', 'build'), editor.dir)],
    { env: cleanEnv({ FOLIAGE_SHOT_QUIET: '1', FOLIAGE_ENGINE_CALLS: JSON.stringify(calls), ...env }), timeoutMs })
  const file = join(root, '.shots', `${name}.json`)
  let engine = null
  try { engine = JSON.parse(readFileSync(file, 'utf8')).__engine ?? null } catch { /* said below */ }
  rmSync(file, { force: true })
  for (const f of readdirSync(join(root, '.shots'))) if (f.startsWith(name) && /\.(png|jpg)$/.test(f)) rmSync(join(root, '.shots', f), { force: true })
  if (!engine) throw new Error(`no answer from the app (exit ${proc.code}${proc.timedOut ? ', timed out' : ''}): ${(proc.stderr + proc.stdout).slice(-800)}`)
  return engine
}

/** Claude Code's own transcript of the build, sub-agents included. */
function keepTranscripts(b) {
  const from = join(homedir(), '.claude', 'projects', projectOf(b).replace(/[^a-zA-Z0-9]/g, '-'))
  if (existsSync(from)) cpSync(from, join(recordDir(b), 'transcripts'), { recursive: true })
  return existsSync(from)
}

async function build(b) {
  const project = projectOf(b)
  if (existsSync(project)) throw new Error(`${project} is there already from an unfinished build: look at it, then move it away.`)
  mkdirSync(recordDir(b), { recursive: true })
  mkdirSync(join(project, '..'), { recursive: true })
  const startedAt = new Date().toISOString()
  let result
  try {
    const [chat, start] = await app(`game-build-${b.id}`, project, b.prompt.template, [
      ['dev:chat', { text: b.prompt.text, timeoutMs: MINUTES * 60_000, model: MODEL, effort: EFFORT }],
      ['tool:play_game', { mode: 'start', waitMs: 4000 }],
      ['tool:play_game', { mode: 'stop' }],
    ], { env: { FOLIAGE_LIVE_AGENT: '1', FOLIAGE_BENCH_STOP_ON_CHAT_ERROR: '1' }, timeoutMs: (MINUTES + 15) * 60_000 })
    result = chat?.result ? { turn: turnNumbers(chat.result), playReport: start?.text ?? start?.error ?? null } : { turn: turnNumbers({ outcome: 'error', error: chat?.error ?? 'no reply' }) }
  } catch (e) { result = { harnessError: e instanceof Error ? e.message : String(e) } }
  const record = { id: b.id, prompt: b.prompt.id, text: b.prompt.text, model: MODEL, effort: EFFORT, minuteLimit: MINUTES, startedAt, endedAt: new Date().toISOString(), ...result, leftovers: killLeftovers(join(project, '..')), transcripts: keepTranscripts(b) }
  writeFileSync(recordFile(b), JSON.stringify(record, null, 1))
  return record
}

async function webCopy(b) {
  const folder = join(recordDir(b), 'web-export')
  removeTree(folder)
  // A big level keeps the editor busy right after it opens, so it settles before the export.
  const settle = '(async () => { await new Promise((r) => setTimeout(r, 5000)); for (let calm = 0, last = performance.now(); calm < 60;) { await new Promise((r) => requestAnimationFrame(r)); const now = performance.now(); calm = now - last < 100 ? calm + 1 : 0; last = now } return true })()'
  const [, done] = await app(`game-web-${b.id}`, sourceOf(b), b.prompt.template, [['dev:eval', { code: settle }], ['tool:export_game', { webOnly: true, zip: false, name: 'game', folder }]])
  if (done?.isError || done?.error) return `export failed: ${done.text ?? done.error}`
  const index = files(folder).find((f) => f.endsWith('index.html'))
  if (!index) return 'export has no index.html'
  removeTree(gameDir(b))
  mkdirSync(join(durable, 'games'), { recursive: true })
  cpSync(join(index, '..'), gameDir(b), { recursive: true })
  removeTree(folder)
  return 'ok'
}

/** The project moves from the neutral build folder to the records. */
function keepProject(b) {
  if (!existsSync(projectOf(b))) return
  cpSync(projectOf(b), keptProject(b), { recursive: true })
  removeTree(join(projectOf(b), '..'))
}

/** From the transcripts and the project: what the agent read, looked at and wrote, and ready-made parts in it. */
function numbers(b) {
  const record = readRecord(b)
  const calls = new Map(), topics = {}
  let reference = 0, pictures = 0, written = 0
  for (const f of files(join(recordDir(b), 'transcripts')).filter((x) => x.endsWith('.jsonl'))) for (const line of readFileSync(f, 'utf8').split('\n')) {
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.type === 'assistant') for (const c of m.message?.content ?? []) if (c.type === 'tool_use' && !calls.has(c.id)) { calls.set(c.id, c); written += JSON.stringify(c.input).length }
    if (m.type === 'user' && Array.isArray(m.message?.content)) for (const r of m.message.content) {
      const call = r.type === 'tool_result' && calls.get(r.tool_use_id)
      if (!call) continue
      const parts = Array.isArray(r.content) ? r.content : [{ type: 'text', text: String(r.content ?? '') }]
      const size = parts.reduce((n, p) => n + (p.text?.length ?? 0), 0)
      pictures += parts.filter((p) => p.type === 'image').length
      if (/engine_reference|blender_reference/.test(call.name) || (call.name === 'Read' && /ENGINE_GUIDE|tool-results/.test(call.input.file_path ?? ''))) {
        reference += size
        const key = call.name === 'Read' ? 'Read' : [...(call.input.topics ?? []), ...(call.input.question ? ['question'] : [])].join('+') || 'blender'
        topics[key] = (topics[key] ?? 0) + size
      }
    }
  }
  const stock = {}
  for (const f of files(sourceOf(b)).filter((x) => /\.(scene|object)\.json$/.test(x) || (x.endsWith('.ts') && !/[\\/]\.foliage[\\/]/.test(x)))) {
    const n = (readFileSync(f, 'utf8').match(/builtin:(kit|hero|sprout)|objects\/(kit|kit2d)\/|2D kit\/|Starter kit\//g) ?? []).length
    if (n) stock[relative(sourceOf(b), f)] = n
  }
  const builders = files(sourceOf(b)).filter((x) => x.endsWith('.py')).map((f) => [relative(sourceOf(b), f), readFileSync(f, 'utf8').match(/foliage\.(kit|building|tree|bush|rocks|fence|well|barrel|crate|table|chair|bench|shelf|bed|sign|lamp|character)\(/g)]).filter(([, m]) => m)
  return { id: b.id, outcome: record?.turn?.outcome ?? record?.harnessError, minutes: record?.turn?.wallMs ? +(record.turn.wallMs / 60_000).toFixed(1) : null, toolCalls: record?.turn?.toolCalls, failed: record?.turn?.toolErrors, model: record?.turn?.model, cost: record?.turn?.costUsd, reference, pictures, written, stock, builders: Object.fromEntries(builders.map(([f, m]) => [f, [...new Set(m)].join(' ')])), topics }
}

const say = (text) => console.log(`[${new Date().toLocaleTimeString()}] ${text}`)
if (command === 'list') {
  console.log(`${MODEL}, effort ${EFFORT}, up to ${MINUTES} min each. Prompts: ${PROMPTS.map((p) => p.id).join(', ')}. Kept in ${durable}`)
  const dir = join(durable, 'records')
  for (const id of existsSync(dir) ? readdirSync(dir) : []) { const r = readRecord(buildOf(id)); console.log(`${id}: ${r ? `${r.turn?.outcome ?? 'harness error'}, ${((r.turn?.wallMs ?? 0) / 60_000).toFixed(1)} min` : 'started, no record'}`) }
} else if (command === 'build') {
  if (!args.includes('--yes') || process.env.FOLIAGE_LIVE_AGENT !== '1') { console.log('Real builds need FOLIAGE_LIVE_AGENT=1 and --yes. Nothing was run.'); process.exit(0) }
  for (const b of builds) {
    if (readRecord(b)) { say(`${b.id} is done already`); continue }
    say(`${b.id} building`)
    const r = await build(b)
    say(`${b.id} ${r.harnessError ? `HARNESS ERROR: ${r.harnessError}` : `${r.turn.outcome} in ${(r.turn.wallMs / 60_000).toFixed(1)} min, ${r.turn.toolCalls} tool calls (${r.turn.toolErrors} failed)${r.turn.error ? `: ${r.turn.error}` : ''}`}`)
    if (r.harnessError || r.turn.outcome === 'error') break
    say(`${b.id} web copy: ${await webCopy(b)}`)
    keepProject(b)
  }
} else if (command === 'web') for (const b of builds) say(`${b.id} web copy: ${await webCopy(b)}`)
else if (command === 'numbers') for (const b of builds) console.log(JSON.stringify(numbers(b), null, 1))
else { console.error(`Unknown command ${command}`); process.exitCode = 1 }

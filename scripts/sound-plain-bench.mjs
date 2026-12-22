#!/usr/bin/env node
/**
 * Does Foliage's sound system help? The same briefs to a plain agent with nothing but code and to an
 * agent in Foliage (BUILD-PLAN 4m, M7). One run each, same model, effort and time limit, one at a time.
 *
 *   plain      the user's `claude` CLI, headless, in an empty folder; it leaves WAV files
 *   foliage    a new project in the app as it is in this checkout, asked from the chat panel
 *   prototype  the same with the app of another checkout (--prototype <folder>), effects only
 *
 *   node scripts/sound-plain-bench.mjs                    the briefs and what is done (spends nothing)
 *   node scripts/sound-plain-bench.mjs check [--prototype <folder>]      every step without a model
 *   FOLIAGE_LIVE_AGENT=1 node scripts/sound-plain-bench.mjs run --yes [--only s1] [--prototype <folder>]
 *   ... --test as-code   the second test (sound as code): Foliage only, the same four briefs and two more,
 *                        named by brief and as often as it takes, 12 runs at most: run --yes --only train,diner
 *   ... --test in-tune   the same with the agents of the next version (M7 e), in a folder of its own
 *
 * The briefs were written before the first run and hold no word about technique. Runs that are done
 * are never made again. Everything (records, transcripts, projects, sounds as WAV, the key to the
 * blind letters) is in %LOCALAPPDATA%\Foliage\benchmarks\2026-12-22-sound-plain\private (the
 * later tests: 2026-12-22-sound-as-code\private and 2026-12-22-in-tune\private).
 */
import { execFileSync, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, relative, resolve } from 'node:path'
import { plainClaudeArgs, plainSessionSettings, summarizeStreamJson, turnNumbers } from './bench-score.mjs'
import { appBuild, removeTree } from './lib/housekeeping.mjs'
import { App } from './ui-tests/driver.mjs'

const root = resolve(import.meta.dirname, '..')
const local = process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share')
/** The later tests: agents whose guide starts with sound as code, and where each keeps its runs. */
const LATER = Object.entries({ 'as-code': '2026-12-22-sound-as-code', 'in-tune': '2026-12-22-in-tune' }).find(([test]) => process.argv.includes(test))?.[1]
const AS_CODE = !!LATER
const MOST_RUNS = 12
export const out = join(local, 'Foliage', 'benchmarks', LATER ?? '2026-12-22-sound-plain')
export const priv = join(out, 'private')
/** A plain name, the same for every arm: an agent sees its folder. Holds one run at a time. */
const work = join(local, 'sound-briefs')
const MODEL = 'claude-opus-5-6'
const EFFORT = 'high'
const MINUTES = 60

const LOOP = 'It should last about a minute and then keep going round, without anyone noticing where it starts again.'
const ALONE = `Nobody is at the PC, so please don't ask me anything and don't play anything out loud. You have up to an hour.`
const DELIVER = {
  music: {
    plain: 'This folder is empty and has Node. Write any code you like and use any npm package with a free licence. When you are done, leave the finished music here as music.wav.',
    foliage: 'When you are done, leave the finished music in my project.',
  },
  effects: {
    plain: 'This folder is empty and has Node. Write any code you like and use any npm package with a free licence. When you are done, leave every sound here as a WAV file.',
    foliage: 'When you are done, leave every sound in my project.',
  },
}
export const BRIEFS = [
  { id: 'train', kind: 'music', template: '3d', title: 'Boss fight on a train',
    text: `Please make the music for a boss fight in my game. You fight a huge machine on the roof of a train that races through the mountains at night. It should get your heart going and make you feel like you can win. ${LOOP}` },
  { id: 'home', kind: 'music', template: '3d', title: 'The empty house',
    text: `Please make the music for a quiet moment in my game. After many years you come back to the house you grew up in. Nobody lives there anymore. You walk from room to room and look at the things that were left behind. It should be sad and warm at the same time. ${LOOP}` },
  { id: 'shop', kind: 'music', template: '2d', title: 'The memory shop',
    text: `Please make the music for a shop in my game. The shop stands at the bottom of a sea that dried up long ago, and a creature with far too many smiles sells other people's memories there. It should sound like nothing I've heard before, funny and a bit wrong, but so that you want to stay. ${LOOP}` },
  { id: 'chapel', kind: 'effects', template: '3d', title: 'The drowned chapel',
    text: `Please make the sounds for a scene in my horror game. At night you walk through a swamp into an old stone chapel that is half under water. Something big lives in there and it attacks you. I need these sounds, please use these names:
- swamp: the swamp at night around you. It keeps going round, without anyone noticing where it starts again.
- footstep: one step on wet stone. The game plays it every time you put a foot down.
- gate: the rusty iron gate of the chapel opens slowly.
- growl: the creature notices you, still somewhere in the dark.
- attack: the creature screams and comes at you.
- shotgun: you fire an old double-barreled shotgun.
- reload: you put two new shells in and close it.
- death: the creature dies and falls into the water.
- relic: you pick up the old holy relic you came for.
- menu: you choose something in the menu.
They should sound great and belong together.` },
  ...(AS_CODE ? [
    { id: 'courier', kind: 'music', template: '3d', title: 'The food courier',
      text: `Please make the music for the title screen of my game. You ride an old cargo bike through a huge, hot city and bring people their dinner before it gets cold. It is the first thing people hear, so it should make them want to move and stay in their head for the rest of the day. ${LOOP}` },
    { id: 'diner', kind: 'effects', template: '2d', title: 'The robot diner',
      text: `Please make the sounds for my cooking game. You run a tiny diner on a space station and all your guests are little robots. I need these sounds, please use these names:
- diner: the diner around you. It keeps going round, without anyone noticing where it starts again.
- chop: one cut through a vegetable. You do this many times in a row.
- fry: something fries in the pan. It keeps going round for as long as the pan is on the stove.
- scooter: the little space scooter you bring orders with. It goes faster and slower while you drive.
- happy: a robot guest likes the food.
- angry: a robot guest has waited too long and leaves.
- served: you put a finished plate on the counter.
- paid: a guest pays.
- button: you press a button on the order screen.
They should be charming and belong together.` },
  ] : []),
]
const ARMS = { music: ['plain', 'foliage'], effects: ['plain', 'foliage', 'prototype'] }
export const promptOf = (run) => { const b = BRIEFS.find((x) => x.id === run.brief); return `${b.text}\n\n${ALONE} ${DELIVER[b.kind][run.arm === 'plain' ? 'plain' : 'foliage']}` }

const shuffled = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }
/** The nine runs with their blind letters: made once, then always read back. */
export function plan() {
  const file = join(priv, AS_CODE ? 'plan.json' : 'key.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  if (AS_CODE) return []
  const runs = BRIEFS.flatMap((b) => { const letters = shuffled(ARMS[b.kind].map((_, i) => 'ABC'[i])); return ARMS[b.kind].map((arm, i) => ({ brief: b.id, arm, letter: letters[i] })) })
  const ids = shuffled(runs.map((_, i) => `s${i + 1}`))
  runs.forEach((r, i) => { r.id = ids[i] })
  mkdirSync(priv, { recursive: true })
  writeFileSync(file, JSON.stringify(runs, null, 1))
  return runs
}
/** Second test: one more run of a brief. Its letter is drawn when the page is made. */
function another(brief) {
  if (!BRIEFS.some((b) => b.id === brief)) throw Error(`There is no brief "${brief}".`)
  const runs = plan()
  if (runs.length >= MOST_RUNS) throw Error(`${MOST_RUNS} runs is the most.`)
  const run = { id: `s${runs.length + 1}`, brief, arm: 'foliage' }
  mkdirSync(priv, { recursive: true })
  writeFileSync(join(priv, 'plan.json'), JSON.stringify([...runs, run], null, 1))
  return run
}
export const recordDir = (r) => join(priv, 'runs', r.id)
const recordFile = (r) => join(recordDir(r), 'record.json')
export const readRecord = (r) => { try { return JSON.parse(readFileSync(recordFile(r), 'utf8')) } catch { return null } }

const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Nothing of the session that runs this benchmark reaches an agent, in any arm. */
function cleanProcessEnv() {
  for (const key of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC_|T3CODE|AI_AGENT|ELECTRON_|NODE_OPTIONS)/i.test(key) || (/^FOLIAGE_/i.test(key) && key !== 'FOLIAGE_LIVE_AGENT')) delete process.env[key]
}
function killTree(pid) { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch { /* gone */ } }
/** Ends what an agent left running: only processes whose command line names this run's folder. */
function killLeftovers(dir) {
  const script = `$d = '${dir.replaceAll("'", "''")}'; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine.Replace('/','\\').ToLower().Contains($d.ToLower())) } | ForEach-Object { "$($_.ProcessId) $($_.Name)"; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
  try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/).filter(Boolean) } catch { return [] }
}
/** The person's own projects are not a source for a plain agent (deny rules hold in every permission mode); the transcripts are checked for the rest. */
const offLimits = () => ['Documents', '.t3'].map((d) => `Read(//${join(homedir(), d).replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, x) => x.toLowerCase())}/**)`)
const transcriptsOf = (folder) => join(homedir(), '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
function userPlugins() {
  try { return Object.entries(JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8')).enabledPlugins ?? {}).filter(([, on]) => on !== false).map(([id]) => id) } catch { return [] }
}
function files(dir, skip = /^(node_modules|\.git)$/) {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => skip.test(e.name) ? [] : e.isDirectory() ? files(join(dir, e.name), skip) : [join(dir, e.name)]) : []
}

/** 32-bit float WAV from interleaved samples. */
function writeWav(file, channels, sampleRate) {
  const n = channels[0].length, c = channels.length, b = Buffer.alloc(44 + n * c * 4)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * c * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(c, 22)
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * c * 4, 28); b.writeUInt16LE(c * 4, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * c * 4, 40)
  for (let i = 0, p = 44; i < n; i++) for (let k = 0; k < c; k++, p += 4) b.writeFloatLE(channels[k][i], p)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, b)
}

function runPlain(r, dir, prompt) {
  mkdirSync(dir, { recursive: true })
  return new Promise((done) => {
    const started = Date.now(), lines = []
    let partial = '', stderr = '', timedOut = false
    const child = spawn('claude', [...plainClaudeArgs({ text: prompt, model: MODEL, settings: { ...plainSessionSettings(userPlugins()), permissions: { deny: offLimits() } } }), '--effort', EFFORT],
      { cwd: dir, env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid) }, MINUTES * 60_000)
    child.stdout.setEncoding('utf8').on('data', (d) => { const parts = (partial + d).split(/\r?\n/); partial = parts.pop(); lines.push(...parts) })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('exit', (code) => setTimeout(() => {
      clearTimeout(timer)
      if (partial) lines.push(partial)
      writeFileSync(join(recordDir(r), 'stream.jsonl'), lines.join('\n'))
      const turn = summarizeStreamJson(lines)
      turn.wallMs = Date.now() - started
      if (timedOut) { turn.outcome = 'timeout'; turn.error = `stopped at ${MINUTES} min` } else if (!lines.length) turn.error = `claude printed nothing (exit ${code}): ${stderr.slice(-400)}`
      done(turn)
    }, 500))
  })
}

const S = 'window.__foliage'
/** Opens a new project in the app of `checkout`, runs `during`, and always closes the app. */
async function inApp(checkout, home, template, logs, during) {
  const build = await appBuild(checkout, { stdio: ['ignore', 'ignore', 'inherit'], logLevel: 'error' })
  const app = new App({ mainScript: build.mainScript, userData: join(home, 'user'), projectsDir: home, shotBase: join(logs, 'app'), logFile: join(logs, 'app.log') })
  try {
    await app.start()
    const made = await app.eval(`${S}.project.getState().create({ name: 'game', parentDir: ${JSON.stringify(home)}, template: ${JSON.stringify(template)} })`, 60_000)
    if (made !== true) throw Error('The project could not be made.')
    await app.waitFor(`${S}.project.getState().project && ${S}.scene.getState().doc && !${S}.project.getState().busy`, 'the project to open', 30_000)
    return await during(app)
  } finally { await app.quit().catch(() => undefined); if (app.child?.exitCode === null) killTree(app.child.pid) }
}

/** Waits until the rendered songs stand still, so the audio kept is the last version. */
async function rendered(project) {
  const folder = join(project, '.foliage', 'music')
  const look = () => (existsSync(folder) ? readdirSync(folder).filter((f) => !f.startsWith('.')).sort().join() : '')
  for (let last = look(), still = 0, waited = 0; still < 25 && waited < 240; waited++) { await sleep(1000); const now = look(); still = now === last && now ? still + 1 : 0; last = now }
}

/**
 * Every effect of the project as the game would hear it: the variants the app renders, caught where
 * they become audio buffers. A sound that follows the game is rendered at the value its author set.
 */
async function captureEffects(app, project, to) {
  const list = []
  await app.eval(`(() => { const P = BaseAudioContext.prototype, make = P.createBuffer, read = P.decodeAudioData; window.__caught = []; P.createBuffer = function (...a) { const b = make.apply(this, a); window.__caught.push(b); return b }; return true })()`)
  for (const file of files(project, /^(node_modules|\.git|\.foliage)$/).filter((f) => f.endsWith('.sound.json'))) {
    const ref = relative(project, file).replaceAll('\\', '/')
    const text = readFileSync(file, 'utf8')
    const entry = { ref, wavs: [] }
    list.push(entry)
    try {
      const doc = JSON.parse(text)
      entry.doc = doc
      // What a program made is in the project as audio (.foliage/music).
      if (doc.code) continue
      if (doc.live) { const { live: _live, ...still } = doc; writeFileSync(file, JSON.stringify(still)); await sleep(1500) }
      if (doc.files) { entry.files = doc.files; continue }
      await app.eval('window.__caught.length = 0')
      const said = await app.call('tool:describe_sound', { sound: ref }, 180_000)
      if (said.isError) throw Error(said.text)
      entry.describe = said.text
      // Later variants may still be rendering.
      await app.eval(`(async () => { for (let still = 0, n = -1; still < 20;) { await new Promise((r) => setTimeout(r, 200)); still = window.__caught.length === n ? still + 1 : 0; n = window.__caught.length } return true })()`, 180_000)
      const shapes = await app.eval('window.__caught.map((b) => [b.numberOfChannels, b.length, b.sampleRate])')
      for (const [i, [channels, , rate]] of shapes.entries()) {
        const data = []
        for (let c = 0; c < channels; c++) {
          const b64 = await app.eval(`(() => { const d = window.__caught[${i}].getChannelData(${c}); const u = new Uint8Array(d.buffer, d.byteOffset, d.byteLength); let s = ''; for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode(...u.subarray(k, k + 32768)); return btoa(s) })()`, 60_000)
          const raw = Buffer.from(b64, 'base64')
          data.push(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)))
        }
        const wav = join(to, `${basename(ref, '.sound.json')}-${i + 1}.wav`)
        writeWav(wav, data, rate)
        entry.wavs.push(basename(wav))
      }
    } catch (e) { entry.error = e instanceof Error ? e.message : String(e) } finally { writeFileSync(file, text) }
  }
  mkdirSync(to, { recursive: true })
  writeFileSync(join(to, 'effects.json'), JSON.stringify(list, null, 1))
  return list
}

async function runApp(r, checkout, home, prompt) {
  const brief = BRIEFS.find((b) => b.id === r.brief), project = join(home, 'game')
  return inApp(checkout, home, brief.template, recordDir(r), async (app) => {
    await app.eval(`${S}.agent.getState().setEffort(${JSON.stringify(EFFORT)})`)
    const turn = await app.call('dev:chat', { text: prompt, timeoutMs: MINUTES * 60_000, model: MODEL }, (MINUTES + 5) * 60_000)
    turn.effort = await app.eval(`(() => { const s = ${S}.agent.getState(); return s.threads.find((t) => t.id === s.activeThreadId)?.settings?.effort })()`)
    if (brief.kind === 'music' || AS_CODE) await rendered(project)
    await app.shot('end').catch(() => undefined)
    cpSync(project, join(recordDir(r), 'project'), { recursive: true, filter: (f) => !/[\\/](node_modules|\.git)$/.test(f) })
    if (brief.kind === 'effects') await captureEffects(app, project, join(recordDir(r), 'effects'))
    return turn
  })
}

async function one(r, checkout) {
  const home = join(work, r.id), project = join(home, 'game')
  if (existsSync(home)) throw Error(`${home} is there already from an unfinished run: look at it, then move it away.`)
  mkdirSync(recordDir(r), { recursive: true })
  const prompt = promptOf(r), startedAt = new Date().toISOString()
  let turn = null, harnessError
  try { turn = r.arm === 'plain' ? await runPlain(r, project, prompt) : await runApp(r, checkout, home, prompt) } catch (e) { harnessError = e instanceof Error ? e.stack : String(e) }
  if (turn) writeFileSync(join(recordDir(r), 'turn.json'), JSON.stringify(turn, null, 1))
  const leftovers = killLeftovers(home)
  if (existsSync(transcriptsOf(project))) { cpSync(transcriptsOf(project), join(recordDir(r), 'transcript'), { recursive: true }); rmSync(transcriptsOf(project), { recursive: true, force: true }) }
  if (r.arm === 'plain' && existsSync(project)) cpSync(project, join(recordDir(r), 'project'), { recursive: true, filter: (f) => !/[\\/](node_modules|\.git)$/.test(f) })
  const kept = files(join(recordDir(r), 'project')).filter((f) => /\.(wav|ogg|mp3|flac)$|\.(song|sound)\.json$/i.test(f)).map((f) => relative(join(recordDir(r), 'project'), f))
  const record = { ...r, prompt, model: MODEL, effort: EFFORT, minuteLimit: MINUTES, startedAt, endedAt: new Date().toISOString(), harnessError, turn: turn && { ...turnNumbers(turn), effortSeen: turn.effort }, leftovers, sounds: kept }
  writeFileSync(recordFile(r), JSON.stringify(record, null, 1))
  removeTree(home)
  return record
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const command = args[0]?.startsWith('--') || !args[0] ? 'plan' : args[0]
  const prototype = option('prototype', '')
  if (command === 'plan') {
    // Says nothing about letters or which run is which arm.
    for (const b of BRIEFS) console.log(`\n${b.id} (${ARMS[b.kind].join(', ')})\n${b.text}`)
    const done = AS_CODE || existsSync(join(priv, 'key.json')) ? plan().filter((r) => readRecord(r)).length : 0
    if (AS_CODE) for (const r of plan()) { const t = readRecord(r)?.turn; console.log(`${r.id} ${r.brief}: ${t ? `${t.outcome}, ${(t.wallMs / 60_000).toFixed(1)} min, ${t.toolCalls} tool calls, ${t.toolErrors} failed, $${t.costUsd?.toFixed(2)}` : 'not done'}`) }
    console.log(`\n${MODEL}, effort ${EFFORT}, up to ${MINUTES} min each. ${done} of ${AS_CODE ? `at most ${MOST_RUNS}` : 9} runs done. Results: ${out}`)
  } else if (command === 'check') {
    cleanProcessEnv()
    for (const checkout of [root, ...(prototype ? [resolve(prototype)] : [])]) {
      const home = join(work, 'check')
      removeTree(home)
      mkdirSync(home, { recursive: true })
      try {
        const got = await inApp(checkout, home, '3d', home, async (app) => {
          await app.eval(`${S}.agent.getState().setEffort(${JSON.stringify(EFFORT)})`)
          mkdirSync(join(home, 'game', 'sounds'), { recursive: true })
          writeFileSync(join(home, 'game', 'sounds', 'zap.sound.json'), JSON.stringify({ format: 'foliage.sound', version: 1, name: 'Zap', category: 'magic', length: 0.5, variation: { pitch: 1, volume: 1, variants: 3 }, layers: [{ source: { type: 'tone', wave: 'saw', pitch: [900, 1200], to: 180, glide: 0.25 }, envelope: { attack: 0.002, decay: 0.3 } }] }))
          await sleep(1500)
          return { effort: await app.eval(`${S}.agent.getState().threads.map((t) => t.settings.effort)`), effects: await captureEffects(app, join(home, 'game'), join(home, 'caught')), sizes: files(join(home, 'caught')).map((f) => [basename(f), readFileSync(f).length]) }
        })
        console.log(basename(checkout), JSON.stringify(got))
      } finally { killLeftovers(home); removeTree(home) }
    }
  } else if (command === 'run') {
    if (!args.includes('--yes') || process.env.FOLIAGE_LIVE_AGENT !== '1') { console.log('Real runs need FOLIAGE_LIVE_AGENT=1 and --yes. Nothing was run.'); process.exit(0) }
    cleanProcessEnv()
    const only = option('only', '').split(',').filter(Boolean)
    if (AS_CODE && !only.length) throw Error('Say which briefs: --only train,home')
    const runs = AS_CODE ? only.map(another) : plan()
    for (const r of runs.toSorted((a, b) => BRIEFS.findIndex((x) => x.id === a.brief) - BRIEFS.findIndex((x) => x.id === b.brief))) {
      if (readRecord(r) || (!AS_CODE && only.length && !only.includes(r.id))) continue
      if (r.arm === 'prototype' && !prototype) { console.log(`${r.id} needs --prototype <folder>`); continue }
      console.log(`[${new Date().toLocaleTimeString()}] ${r.id} (${r.brief}) starts`)
      const d = await one(r, r.arm === 'prototype' ? resolve(prototype) : root)
      console.log(`[${new Date().toLocaleTimeString()}] ${r.id} ${d.harnessError ? `HARNESS ERROR ${d.harnessError}` : `${d.turn.outcome}${d.turn.error ? ` (${d.turn.error})` : ''}, ${(d.turn.wallMs / 60_000).toFixed(1)} min, ${d.turn.toolCalls} tool calls, ${d.turn.toolErrors} failed`}; ${d.sounds.length} sound files`)
      // A usage limit or a broken harness would spoil the rest as well.
      if (d.harnessError || d.turn.outcome === 'error') { process.exitCode = 1; break }
    }
  } else { console.error(`Unknown command ${extname(command) || command}`); process.exitCode = 1 }
}

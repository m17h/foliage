#!/usr/bin/env node
/**
 * Music benchmark: does an agent that knows only what Foliage tells it write good music? Each brief
 * is ONE real turn of the user's own Claude Code, sent from the chat panel as a person sends it, in a
 * fresh project and a fresh conversation. It keeps what is needed to listen and to read along: the
 * song files and their code, the audio the game would play, every tool call, and Claude Code's own
 * transcript. It judges nothing: listening is a person's work.
 *
 *   node scripts/music-bench.mjs                                        dry run: the briefs, nothing spent
 *   FOLIAGE_LIVE_AGENT=1 node scripts/music-bench.mjs --yes --label before [--only space-menu,village]
 *       [--model claude-opus-5-6] [--minutes 75]
 *
 * Output: .shots/music-bench/<label>/<brief>/ (project/music, audio, turn.json, transcript/). The
 * projects live in <temp>/foliage-live, outside this repository so the agent cannot read
 * about itself, and are removed at the end. One app at a time, always muted.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { App } from './ui-tests/driver.mjs'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }

/** Written the way people ask: short, about the game, without a word about technique. */
export const BRIEFS = [
  { id: 'space-menu', template: '2d', text: 'Can you make the main menu music for my arcade space shooter? It should feel heroic, like you can\'t wait to press start.' },
  { id: 'village', template: '2d', text: 'I\'m making a cozy game about a small fishing village. Please write the song that plays while you walk around the village. Calm, but one that you remember.' },
  { id: 'hospital', template: '3d', text: 'make tense music for the abandoned hospital level in my horror game' },
  // Not looked at while the guide was improved.
  { id: 'raccoon', template: '2d', text: 'I need music for my game where you\'re a raccoon sneaking through houses at night stealing snacks. funny and sneaky' },
  { id: 'dunes', template: '3d', text: 'Write the music for a hover bike race through the desert, please. It should make me want to go faster.' },
]

const only = option('only', '').split(',').filter(Boolean)
if (only.some((id) => !BRIEFS.some((b) => b.id === id))) throw Error('Unknown brief in --only.')
const briefs = BRIEFS.filter((b) => (only.length ? only.includes(b.id) : BRIEFS.indexOf(b) < 3))
const model = option('model', '')
const minutes = Number(option('minutes', '75'))
if (!(minutes > 0 && minutes <= 180)) throw Error('--minutes must be positive and at most 180.')
const label = option('label', 'run').replace(/[^a-z0-9_-]/gi, '_')

if (!args.includes('--yes') || process.env.FOLIAGE_LIVE_AGENT !== '1') {
  console.log(`Music benchmark: DRY RUN (nothing was run, nothing was spent).\n\n${briefs.length} brief(s), one real Claude turn each (up to ${minutes} min):\n${briefs.map((b) => `  - ${b.id}: "${b.text}"`).join('\n')}\n\nTo run: FOLIAGE_LIVE_AGENT=1 node scripts/music-bench.mjs --yes --label <name>`)
  process.exit(0)
}

const out = join(root, '.shots', 'music-bench', label)
// A plain name: the agent sees this path.
const work = join(tmpdir(), 'foliage-live', Date.now().toString(36))
if (briefs.some((b) => existsSync(join(out, b.id)))) throw Error('This label has results for one of these briefs already. Use a fresh --label.')
const S = 'window.__foliage'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const build = await appBuild(root, { keep: [out], stdio: ['ignore', 'ignore', 'inherit'], logLevel: 'error' })

/** Where Claude Code keeps the conversation of a folder. */
const transcriptsOf = (folder) => join(homedir(), '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))

/** Waits until the rendered songs stand still, so the audio kept is the last version. */
async function rendered(project) {
  const folder = join(project, '.foliage', 'music')
  const look = () => (existsSync(folder) ? readdirSync(folder).filter((f) => !f.startsWith('.')).sort().join() : '')
  let last = look()
  for (let still = 0, waited = 0; still < 25 && waited < 240; waited++) {
    await sleep(1000)
    const now = look()
    still = now === last && now ? still + 1 : 0
    last = now
  }
}

let failures = 0
for (const [i, brief] of briefs.entries()) {
  const dir = join(out, brief.id)
  const home = join(work, brief.id)
  mkdirSync(dir, { recursive: true })
  const app = new App({ mainScript: build.mainScript, userData: join(home, 'user'), projectsDir: join(home, 'projects'), shotBase: join(dir, 'app'), logFile: join(dir, 'app.log') })
  const cleanup = cleanupOnExit(() => app.child?.kill())
  console.log(`[${i + 1}/${briefs.length}] ${brief.id}: ${new Date().toLocaleTimeString()}`)
  const project = join(home, 'projects', 'New game')
  try {
    await app.start()
    const made = await app.eval(`${S}.project.getState().create({ name: 'New game', parentDir: ${JSON.stringify(join(home, 'projects'))}, template: ${JSON.stringify(brief.template)} })`, 60_000)
    if (made !== true) throw Error('The project could not be made.')
    await app.waitFor(`${S}.project.getState().project && ${S}.scene.getState().doc && !${S}.project.getState().busy`, 'the project to open', 30_000)
    const turn = await app.call('dev:chat', { text: brief.text, timeoutMs: minutes * 60_000, ...(model ? { model } : {}) }, (minutes + 5) * 60_000)
    writeFileSync(join(dir, 'turn.json'), JSON.stringify({ brief: brief.text, ...turn }, null, 1))
    await rendered(project)
    await app.shot('end').catch(() => undefined)
    if (turn.outcome !== 'completed') failures++
    console.log(`  ${turn.outcome}${turn.error ? ` (${turn.error})` : ''}, ${(turn.wallMs / 60_000).toFixed(1)} min, ${turn.tools?.length ?? 0} tool calls, model ${turn.model}, ${turn.usage?.outputTokens ?? '?'} output tokens`)
  } catch (error) {
    failures++
    console.error(`  ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await app.quit().catch(() => undefined)
    cleanup()
    for (const [from, to] of [[join(project, 'music'), 'music'], [join(project, '.foliage', 'music'), 'audio'], [transcriptsOf(project), 'transcript']]) if (existsSync(from)) cpSync(from, join(dir, to), { recursive: true })
    rmSync(transcriptsOf(project), { recursive: true, force: true })
    removeTree(home)
  }
}
removeTree(work)
for (const { id } of briefs) {
  const folder = join(out, id, 'audio')
  const songs = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')).song) : []
  console.log(`${id}: ${songs.join(', ') || 'no song'}`)
}
if (failures) process.exitCode = 1

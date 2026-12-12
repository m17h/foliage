#!/usr/bin/env node
/**
 * Quality benchmark: one-prompt games built in Foliage exactly as a user builds them (a fresh
 * project from the 2D or 3D template, the prompt sent from the chat panel with the user's own Claude
 * Code and default model, full auto), then looked at with every editor panel hidden (the game fills a
 * 1600 x 1000 window, landscape, as a player sees it): the game when it starts, after moving, a
 * strip of frames right after an attack, a strip of the hero standing (idle), the game further
 * along, the turn's numbers and play report, and contact sheets of every animated sprite the project has (scripts/sprite-strips.mjs).
 * It judges nothing by itself: the pictures are for a person (or Claude) to compare by eye, against
 * an earlier run of the same prompts and against great games.
 *
 *   node scripts/quality-bench.mjs                                   dry run: the prompts, nothing spent
 *   FOLIAGE_LIVE_AGENT=1 node scripts/quality-bench.mjs --yes --label before [--only side-fox,topdown-farm]
 *       [--minutes 35] [--keep]
 *
 * Output: .shots/quality-bench/<label>/<prompt>/ (pictures, strips/, report.json), and
 * .shots/quality-bench/<label>/report.md. The projects are built in <temp>/foliage-quality-bench and
 * removed at the end unless --keep (then they stay there to inspect; delete them when done).
 * Safety: real runs need --yes and FOLIAGE_LIVE_AGENT=1. One app at a time, closed after each prompt.
 */
import { spawn, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { removeTree } from './lib/housekeeping.mjs'
import { turnNumbers } from './bench-score.mjs'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }

/**
 * Written the way people ask, in each pixel-art view. Not tuned to any one game: different heroes,
 * settings, moods and mechanics. `views` says which view the prompt is about (for the report).
 */
export const PROMPTS = [
  { id: 'side-fox', view: 'side', template: '2d',
    text: 'Make a 2D side-scrolling platformer where you play a little fox exploring a mossy underground cave. I want it to look really good: nice pixel art and smooth animations. The fox can run, jump and do a little pounce attack; there are bats to avoid and glowing gems to collect.' },
  { id: 'side-samurai', view: 'side', template: '2d',
    text: 'pixel art side view action game. a samurai fighting ninjas on the rooftops of a japanese town at sunset. slash combo, dash, enemies that attack back. make the animations look awesome and add some juice when you hit things' },
  { id: 'topdown-knight', view: 'top-down', template: '2d',
    text: 'I want a top-down pixel art action adventure: a young knight exploring a small forest village with a river and a bridge, a few villagers to talk to, and slimes and goblins in the woods to fight with a sword. Graphics and animations should look great.' },
  { id: 'topdown-farm', view: 'top-down', template: '2d',
    text: 'Cozy top-down pixel art farming game. A little farm with a house, a pond and fields where you can plant and water crops that grow over time. The farmer walks around in all four directions. Warm colors, everything should feel alive (grass swaying, butterflies, that kind of thing).' },
  { id: 'iso-wizard', view: '2.5d', template: '3d',
    text: 'Make a 2.5D game: a 3D world seen from above at an angle, but everything should look like pixel art. A small wizard explores a ruined temple in the jungle and shoots fireballs at skeletons. Make it look as good as possible.' },
  { id: 'iso-town', view: '2.5d', template: '3d',
    text: 'A cozy 3D pixel-art town at night seen from an angled camera (like an isometric game, but real 3D) where I walk around as an adventurer: cobblestone streets, a tavern, lanterns that glow, a few townsfolk wandering around. Should look like pixel art and feel alive.' },
  // New for the second measure (not seen while fixing).
  { id: 'side-diver', view: 'side', template: '2d',
    text: 'Side view pixel art game about a deep sea diver exploring a sunken ship. Swim around, collect treasure, avoid jellyfish and an angry pufferfish. Bubbles, light rays from above, it should look beautiful.' },
  { id: 'topdown-space', view: 'top-down', template: '2d',
    text: 'top down pixel art space shooter where you fly a small ship around an asteroid field, shoot enemy drones and pick up power-ups. Make it look and feel great: explosions, screen shake, nice ship animation.' },
  // New for the third measure (2026-12-10, round two; not seen while fixing).
  { id: 'topdown-harbor', view: 'top-down', template: '2d',
    text: 'top-down pixel art game in a small fishing village by the sea at sunset. wooden docks, boats, a lighthouse, villagers, seagulls, and you can catch fish. it should look gorgeous, like a real indie game' },
  { id: 'iso-forest', view: '2.5d', template: '3d',
    text: 'A 2.5D adventure in a sunny forest with a river and an old stone bridge: a ranger with a bow, wolves, mushrooms to gather. Real 3D world with an angled camera, but it should look like a beautiful pixel art game.' },
  { id: 'iso-mine', view: '2.5d', template: '3d',
    text: 'I want a 2.5D pixel art dungeon crawler: real 3D level but rendered so it looks like pixel art, camera at an angle above. A dwarf miner with a pickaxe goes through a torch-lit mine and fights cave spiders.' },
  // New for the fourth measure (2026-12-10, round three; not seen while fixing).
  { id: 'topdown-desert', view: 'top-down', template: '2d',
    text: 'Top-down pixel art game: a young courier delivering letters around a desert oasis town with palm trees, market tents, a well and scorpions. Make it look polished, like a real indie game.' },
  { id: 'iso-castle', view: '2.5d', template: '3d',
    text: '2.5D pixel art game with a real 3D world and an angled camera: a knight defends a small castle courtyard in autumn from goblins. Trees with orange leaves, a well, banners. Make it look gorgeous.' },
  { id: 'side-hedgehog', view: 'side', template: '2d',
    text: 'A side-scrolling pixel art platformer through an autumn forest at sunset: a little hedgehog rolls, jumps and collects acorns while avoiding wasps. Make the level look rich and alive.' },
]

const only = option('only', '').split(',').filter(Boolean)
const prompts = PROMPTS.filter((p) => (only.length ? only.includes(p.id) : PROMPTS.indexOf(p) < 6))
if (only.some(id => !prompts.some(p => p.id === id))) throw Error('Unknown prompt in --only.')
const minutes = Number(option('minutes', '35'))
if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 180) throw Error('--minutes must be positive and at most 180.')
const label = option('label', 'run').replace(/[^a-z0-9_-]/gi, '_')
const keep = args.includes('--keep')
const out = join(root, '.shots', 'quality-bench', label)
const work = join(tmpdir(), 'foliage-quality-bench', label)

if (!args.includes('--yes') || process.env.FOLIAGE_LIVE_AGENT !== '1') {
  console.log(`Quality benchmark: DRY RUN (nothing was run, nothing was spent).\n\n${prompts.length} one-prompt build(s), one real Claude turn each (up to ${minutes} min):\n${prompts.map((p) => `  - ${p.id} (${p.view}, ${p.template} template): "${p.text}"`).join('\n')}\n\nTo run: FOLIAGE_LIVE_AGENT=1 node scripts/quality-bench.mjs --yes --label <name>${only.length ? ` --only ${only.join(',')}` : ''}`)
  process.exit(0)
}

/** Inputs that make every view show its hero moving and acting: move, jump, attack, other moves. */
const MOVE = [
  { actions: { move: [1, 0] }, ms: 700 }, { actions: { move: [1, 0], jump: true }, ms: 200 }, { actions: { move: [1, 0] }, ms: 400 },
  { actions: { move: [0, 1] }, ms: 500 }, { actions: { move: [-1, 0] }, ms: 300 }, { ms: 300 },
]
const ATTACK = [{ actions: { move: [1, 0] }, ms: 150 }, { actions: { primary: true }, ms: 60 }]
/** On through the level (right, then up for top-down and 2.5D), for a second look at more of it. */
const FURTHER = [
  { actions: { move: [1, 0] }, ms: 1400 }, { actions: { move: [1, 0], jump: true }, ms: 250 }, { actions: { move: [1, 0] }, ms: 900 },
  { actions: { move: [0, 1] }, ms: 900 }, { ms: 400 },
]

function runShot(calls, project, template, name) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ['scripts/shot.mjs', '--name', name, '--project', project, '--template', template, '--size', '1600x1000', '--eval', 'true', '--delay', '500'], {
      cwd: root, env: { ...process.env, FOLIAGE_LIVE_AGENT: '1', FOLIAGE_ENGINE_CALLS: JSON.stringify(calls) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    let log = ''
    child.stdout.on('data', (d) => { log += d }); child.stderr.on('data', (d) => { log += d })
    const timer = setTimeout(() => { try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { child.kill() } }, (minutes + 12) * 60_000)
    child.on('exit', (code) => { clearTimeout(timer); done({ code, log }) })
  })
}

if (process.env.FOLIAGE_SCRIPTED_ONLY === '1') throw Error('Scripted runs cannot spend a subscription turn.')
if (existsSync(work)) throw Error('A previous run kept projects here. Use a fresh --label.')
mkdirSync(work, { recursive: true })
mkdirSync(out, { recursive: true })
const summary = [`# Quality bench "${label}" (${new Date().toISOString()})`, '']
let failures = 0
for (const [i, prompt] of prompts.entries()) {
  const project = join(work, prompt.id)
  const dir = join(out, prompt.id)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  console.log(`[${i + 1}/${prompts.length}] ${prompt.id}: building (up to ${minutes} min)...`)
  const calls = [
    ['dev:chat', { text: prompt.text, timeoutMs: minutes * 60_000 }],
    // Hide all panels (F11) so the game fills the window: landscape, framed as a player sees it.
    ['dev:key', { key: 'F11', ms: 800 }],
    // A title card waits for Enter (as a player presses it); in games without one Enter does nothing much.
    ['tool:play_game', { mode: 'start', waitMs: 2500, input: [{ keys: ['Enter'], ms: 120 }, { ms: 900 }], capture: true, maxSize: 1280 }],
    ['tool:play_game', { mode: 'running', input: MOVE, capture: true, maxSize: 1280 }],
    ['tool:play_game', { mode: 'running', input: ATTACK, frames: 8, every: 70, maxSize: 900 }],
    ['tool:play_game', { mode: 'running', entities: false }],
    ['tool:play_game', { mode: 'running', input: [{ ms: 600 }], frames: 6, every: 160, maxSize: 900 }],
    ['tool:play_game', { mode: 'running', input: FURTHER, capture: true, maxSize: 1280 }],
    ['tool:play_game', { mode: 'stop' }],
  ]
  const name = `qb-${label}-${prompt.id}`.slice(0, 60)
  const started = Date.now()
  const proc = await runShot(calls, project, prompt.template, name)
  let engine = []
  try { engine = JSON.parse(readFileSync(join(root, '.shots', `${name}.json`), 'utf8')).__engine ?? [] } catch { /* none */ }
  const pictures = []
  const keepPic = (file, as) => { if (file && existsSync(file)) { copyFileSync(file, join(dir, as)); pictures.push(as) } }
  const [build, , start, moved, attack, report, idle, further] = engine
  const ext = (f) => (f && f.toLowerCase().endsWith('.jpg') ? 'jpg' : 'png')
  keepPic(start?.images?.[0], `1-start.${ext(start?.images?.[0])}`)
  keepPic(moved?.images?.[0], `2-moved.${ext(moved?.images?.[0])}`)
  ;(attack?.images ?? []).forEach((f, n) => keepPic(f, `3-attack-${n}.${ext(f)}`))
  ;(idle?.images ?? []).forEach((f, n) => keepPic(f, `4-idle-${n}.${ext(f)}`))
  keepPic(further?.images?.[0], `5-further.${ext(further?.images?.[0])}`)
  for (const f of [start, moved, attack, idle, further].flatMap((e) => e?.images ?? [])) rmSync(f, { force: true })
  rmSync(join(root, '.shots', `${name}.png`), { force: true })
  const turn = build?.result ?? null
  if (proc.code !== 0 || turn?.outcome !== 'completed' || !pictures.length) failures++
  const record = {
    id: prompt.id, view: prompt.view, prompt: prompt.text, minutes: +((Date.now() - started) / 60_000).toFixed(1),
    turn: turn ? turnNumbers(turn) : { error: build?.error ?? `no result (exit ${proc.code}): ${proc.log.slice(-500)}` },
    tools: (turn?.tools ?? []).map((t) => t.name),
    playStart: start?.text ?? start?.error ?? null, playMoved: moved?.text ?? moved?.error ?? null, playAttack: attack?.text ?? attack?.error ?? null, playReport: report?.text ?? report?.error ?? null,
    playFurther: further?.text ?? further?.error ?? null,
    pictures,
  }
  writeFileSync(join(dir, 'report.json'), JSON.stringify(record, null, 1))
  if (existsSync(project)) {
    try { execFileSync(process.execPath, ['scripts/sprite-strips.mjs', project, join(dir, 'strips'), '--scale', '3'], { cwd: root, stdio: 'ignore' }) } catch { /* no sprites */ }
  }
  summary.push(`## ${prompt.id} (${prompt.view})`, `> ${prompt.text}`, '', `- ${record.minutes} min; ${turn ? `${record.turn.outcome}, ${record.turn.toolCalls} tool calls (${record.turn.toolErrors} failed), ${record.turn.outputTokens ?? '?'} output tokens` : record.turn.error}`, `- pictures: ${pictures.join(', ')}`, '')
  writeFileSync(join(out, 'report.md'), summary.join('\n'))
  removeTree(join(root, '.shots', 'user-data', name))
  console.log(`[${i + 1}/${prompts.length}] ${prompt.id}: done in ${record.minutes} min (${pictures.length} pictures)`)
}
if (!keep) removeTree(work)
if (failures) {
  console.error(`${failures} incomplete build(s). Check the individual reports.`)
  process.exitCode = 1
}
console.log(`Report: ${join(out, 'report.md')}${keep ? `; projects kept in ${work}` : ''}`)

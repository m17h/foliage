#!/usr/bin/env node
/**
 * Builds the folder of anonymized games for a blind quality review of a benchmark.
 *
 *   node scripts/bench-review-set.mjs --out %TEMP%\foliage-quality-r3 \
 *     --report <report.json> [--report <older report.json> ...] \
 *     --foliage-builds <dir with foliage-<prompt>-<n>/web> --plain-builds <dir with plain-<prompt>-<n>/dist>
 *
 * Each playable web build is copied to <out>/games/<prompt>/game-<letter>/, with the letters shuffled
 * for each prompt. Page titles become "Game" and the Foliage bundle's project name is blanked.
 * Each game gets a HAND-EDITS.md that lists, in arm-neutral words, the 5 scripted "user" hand edits
 * made after the build. They are the simulated person's changes (a hot-pink recolor, a moved wall...).
 * Reviewers should note them separately instead of scoring them as build quality. Reports given
 * first win when the same run appears in several. KEY.json (the mapping) is written to <out> only.
 */
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { join, resolve } from 'node:path'
import { describeHandEditsForReview } from './bench-score.mjs'

const args = process.argv.slice(2)
const all = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []))
const one = (flag) => all(flag)[0]
const out = one('--out')
const foliageBuilds = one('--foliage-builds')
const plainBuilds = one('--plain-builds')
const reports = all('--report')
if (!out || !reports.length || (!foliageBuilds && !plainBuilds)) {
  console.error('usage: node scripts/bench-review-set.mjs --out <dir> --report <report.json> [--report ...] [--foliage-builds <dir>] [--plain-builds <dir>]')
  process.exit(2)
}

// Each run's record, by "<arm>-<prompt>-<run>"; earlier reports win.
const records = new Map()
for (const file of reports) {
  const report = JSON.parse(readFileSync(resolve(file), 'utf8'))
  for (const run of report.runs || []) {
    const id = `${run.arm}-${run.prompt}-${run.run}`
    if (!records.has(id)) records.set(id, run)
  }
}

const buildDir = (arm, id) => (arm === 'foliage' ? foliageBuilds && join(foliageBuilds, id, 'web') : plainBuilds && join(plainBuilds, id, 'dist'))
const sources = {}
for (const [id, run] of records) {
  const dir = buildDir(run.arm, id)
  if (!dir || !existsSync(join(dir, 'index.html'))) {
    console.warn(`skipped ${id}: no build at ${dir ?? '(no folder given for this arm)'}`)
    continue
  }
  ;(sources[run.prompt] ??= []).push({ arm: run.arm, source: id, dir, edits: describeHandEditsForReview(run.handEdits?.list) })
}

const shuffle = (list) => {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const games = join(out, 'games')
rmSync(games, { recursive: true, force: true })
const key = { note: 'Mapping of anonymized games to benchmark runs. Reviewers: do not open.', made: new Date().toISOString(), games: {} }
for (const [prompt, list] of Object.entries(sources)) {
  key.games[prompt] = {}
  for (const [i, item] of shuffle(list).entries()) {
    const letter = String.fromCharCode(65 + i)
    const target = join(games, prompt, `game-${letter}`)
    cpSync(item.dir, target, { recursive: true })
    const html = join(target, 'index.html')
    writeFileSync(html, readFileSync(html, 'utf8').replace(/<title>[^<]*<\/title>/, '<title>Game</title>'))
    const bundle = join(target, 'game.js')
    if (existsSync(bundle)) writeFileSync(bundle, readFileSync(bundle, 'utf8').replace(/projectName:"[^"]*"/g, 'projectName:"game"'))
    const lines = item.edits.length ? item.edits.map((l) => `- ${l}`).join('\n') : '- (none recorded)'
    writeFileSync(
      join(target, 'HAND-EDITS.md'),
      `# Hand edits made to this game\n\nAfter the build, a simulated person made these changes by hand, without asking for them:\n\n${lines}\n\nThey are part of the game you play. If one of them causes a problem (a gap, an odd color, a setting turned off), note it, mark it as coming from the hand edits, and don't count it against how the game was built.\n`,
    )
    key.games[prompt][`game-${letter}`] = { arm: item.arm, source: item.source }
  }
}
writeFileSync(join(out, 'KEY.json'), JSON.stringify(key, null, 2))
for (const prompt of Object.keys(sources)) console.log(prompt, readdirSync(join(games, prompt)).join(' '))

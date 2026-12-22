#!/usr/bin/env node
/**
 * Reads the Claude Code transcripts of a build (also while it is going): what the agent did,
 * in order, with times. `node scripts/game-builds/steps.mjs farm-1 [--all] [--since 40]`
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildOf, projectOf, recordDir } from './lib.mjs'

const [id, ...args] = process.argv.slice(2)
const run = buildOf(id)
const live = join(homedir(), '.claude', 'projects', projectOf(run).replace(/[^a-zA-Z0-9]/g, '-'))
const dir = existsSync(live) ? live : join(recordDir(run), 'transcripts')
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.jsonl') ? [join(d, e.name)] : []))
let start = 0
for (const file of files(dir)) {
  console.log(`== ${file.slice(dir.length + 1)}`)
  const seen = new Set()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    let m
    try { m = JSON.parse(line) } catch { continue }
    const at = Date.parse(m.timestamp ?? '')
    if (at) start ||= at
    const min = at ? ((at - start) / 60000).toFixed(1).padStart(5) : '     '
    if (args.includes('--since') && Number(min) < Number(args[args.indexOf('--since') + 1])) continue
    if (m.type === 'assistant') for (const b of m.message?.content ?? []) {
      if (seen.has(b.id ?? b.text)) continue
      seen.add(b.id ?? b.text)
      if (b.type === 'text') console.log(`${min} SAYS ${b.text.replace(/\s+/g, ' ').slice(0, args.includes('--all') ? 4000 : 400)}`)
      if (b.type === 'tool_use') console.log(`${min} ${b.name.replace('mcp__engine__', '')} ${JSON.stringify(b.input).slice(0, args.includes('--all') ? 1500 : 150)}`)
    }
    if (m.type === 'user' && Array.isArray(m.message?.content)) for (const b of m.message.content) if (b.is_error) console.log(`${min}   FAILED ${JSON.stringify(b.content).slice(0, 300)}`)
  }
}

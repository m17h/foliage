#!/usr/bin/env node
/**
 * What a finished project holds as scene objects a person can click, and signs
 * of what they can't (things code makes while playing, HUD drawn in code, bare numbers).
 * Counts only; what they mean is judged by reading the code. `node scripts/game-builds/editable.mjs farm-1,castle-1`
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { buildOf, sourceOf } from './lib.mjs'

const files = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name.startsWith('.') || e.name === 'node_modules' ? [] : e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)])) : [])
const count = (text, re) => (text.match(re) ?? []).length
for (const id of (process.argv[2] ?? '').split(',')) {
  const dir = sourceOf(buildOf(id))
  const all = files(dir)
  console.log(`\n== ${id}`)
  for (const f of all.filter((x) => x.endsWith('.scene.json'))) {
    const scene = JSON.parse(readFileSync(f, 'utf8'))
    const kinds = {}
    let kit = 0
    for (const e of scene.entities) { for (const k of Object.keys(e.components ?? {})) kinds[k] = (kinds[k] ?? 0) + 1; if (/2D kit|kit2d|objects\/kit|Starter kit|builtin:(kit|hero)/.test(JSON.stringify(e))) kit++ }
    console.log(`${relative(dir, f)}: ${scene.entities.length} objects (${kit} from ready-made art); ${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`)
  }
  const code = all.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts')).map((f) => [relative(dir, f), readFileSync(f, 'utf8')])
  let lines = 0
  for (const [name, text] of code) {
    const n = text.split('\n').length
    lines += n
    console.log(`  ${name}: ${n} lines, ${count(text, /label:\s*['"`]/g)} settings, ${count(text, /new THREE\.(Mesh|InstancedMesh|SkinnedMesh|Points|Sprite)\b/g)} meshes made in code, ${count(text, /game\.spawn\(/g)} spawns, ${count(text, /addUI\(|document\.createElement|innerHTML/g)} HUD in code, ${count(text, /^\s*const [A-Z][A-Z_0-9]+ = -?[\d.]+/gm)} named numbers`)
  }
  const by = {}
  for (const f of all) { const ext = f.slice(f.indexOf('.', f.lastIndexOf('\\')) ); by[ext] = (by[ext] ?? 0) + 1 }
  console.log(`  ${lines} lines of game code; files: ${Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, n]) => `${k} ${n}`).join(', ')}`)
}

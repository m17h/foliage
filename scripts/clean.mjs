#!/usr/bin/env node
/**
 * Removes everything the build and the tools make that can be made again, and prints what it
 * removed and the space freed. Run it at the end of a work session.
 *
 *   npm run clean               build outputs, tool outputs, caches, old Foliage temp folders
 *   npm run clean -- --dry-run  only list what would go
 *   npm run clean -- --all      also node_modules (run `npm install` afterwards)
 *
 * In this folder: .shots, out, dist, release, coverage, .vite, .cache and *.tsbuildinfo files.
 * Never node_modules (unless --all) and never anything git tracks. In the system temp folder:
 * Foliage's temp folders (foliage-*, and the older age-* / agent-* names) not touched for an
 * hour, so a running app or test is not disturbed; the RAM watcher's foliage-ram-watch stays.
 *
 * Deletes junctions and symbolic links as links: what they point to is never touched
 * (scripts/lib/housekeeping.mjs).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatBytes, removeTree } from './lib/housekeeping.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run') || args.includes('--dry')
const all = args.includes('--all')
const HOUR = 60 * 60 * 1000

/** Folders (in the project) that only hold things the build and tools make. */
const OUTPUTS = ['.shots', 'out', 'dist', 'release', 'coverage', '.vite', '.cache']

/** Foliage's temp folders (and the names used before the rename). The RAM watcher's folder is never touched. */
const TEMP_NAMES = /^(foliage([-_.].*)?|age-(conn|fake-blender|blender)[-_].*|age-blender-live|agent-engine-smoke-.*|agent-permission-test-.*|agentic-game-engine)$/i
const TEMP_KEEP = new Set(['foliage-ram-watch'])

/** Paths git tracks under `path` (relative to the repo); empty when git or the repo is missing. */
function tracked(path) {
  try {
    return execFileSync('git', ['ls-files', '-z', '--', relative(root, path) || '.'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      .split('\0')
      .filter(Boolean)
  } catch {
    return []
  }
}

function newestTime(path) {
  let newest = 0
  try {
    const stats = lstatSync(path)
    newest = stats.mtimeMs
    if (stats.isDirectory() && !stats.isSymbolicLink()) {
      for (const name of readdirSync(path)) {
        try {
          newest = Math.max(newest, lstatSync(join(path, name)).mtimeMs)
        } catch {
          /* gone */
        }
      }
    }
  } catch {
    /* gone */
  }
  return newest
}

/** *.tsbuildinfo files outside node_modules and .git. */
function buildInfoFiles() {
  const found = []
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        if (!['node_modules', '.git', ...OUTPUTS].includes(entry.name)) stack.push(join(dir, entry.name))
      } else if (entry.name.endsWith('.tsbuildinfo')) found.push(join(dir, entry.name))
    }
  }
  return found
}

const targets = []
for (const name of OUTPUTS) targets.push({ path: join(root, name), label: name })
for (const file of buildInfoFiles()) targets.push({ path: file, label: relative(root, file) })
if (all) targets.push({ path: join(root, 'node_modules'), label: 'node_modules' })

const temp = tmpdir()
let tempEntries = []
try {
  tempEntries = readdirSync(temp)
} catch {
  /* no temp folder */
}
const now = Date.now()
for (const name of tempEntries) {
  if (!TEMP_NAMES.test(name) || TEMP_KEEP.has(name)) continue
  const path = join(temp, name)
  if (now - newestTime(path) < HOUR) continue
  targets.push({ path, label: `<temp>/${name}`, temp: true })
}

let freed = 0
let count = 0
const problems = []
const tempDone = { count: 0, bytes: 0 }
for (const target of targets) {
  if (!existsSync(target.path)) {
    // A dangling link is still something to remove.
    try {
      lstatSync(target.path)
    } catch {
      continue
    }
  }
  const gitFiles = target.path.startsWith(root) ? tracked(target.path) : []
  if (gitFiles.length) {
    problems.push(`${target.label}: skipped, git tracks ${gitFiles.length} file(s) in it (${gitFiles.slice(0, 2).join(', ')}).`)
    continue
  }
  const result = removeTree(target.path, { dryRun })
  freed += result.bytes
  count++
  if (target.temp) {
    tempDone.count++
    tempDone.bytes += result.bytes
  } else console.log(`${dryRun ? 'Would remove' : result.failed.length ? 'Partly removed' : 'Removed'} ${target.label} (${formatBytes(result.bytes)})`)
  if (result.failed.length) problems.push(`${target.label}: ${result.failed.length} file(s) could not be removed (in use?), e.g. ${result.failed[0]}`)
}
if (tempDone.count) console.log(`${dryRun ? 'Would remove' : 'Removed'} ${tempDone.count} old Foliage temp folder${tempDone.count === 1 ? '' : 's'} in ${temp} (${formatBytes(tempDone.bytes)})`)
for (const problem of problems) console.warn(problem)
console.log(count ? `${dryRun ? 'Would free' : 'Freed'} ${formatBytes(freed)} in ${count} item${count === 1 ? '' : 's'}.` : 'Already clean: nothing to remove.')
if (problems.some((p) => p.includes('could not be removed'))) process.exitCode = 1

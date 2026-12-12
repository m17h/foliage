/**
 * Housekeeping for the repo's own tools (scripts/shot.mjs, scripts/ui-tests/run.mjs,
 * scripts/runtime-harness.mjs, scripts/dist.mjs, scripts/clean.mjs...), so the project folder
 * never fills up with build copies and scratch files again (it once reached 30 GB).
 *
 * - removeTree: deletes a folder without ever following a junction or symbolic link into its
 *   target (the link itself is removed). A junction-following delete once emptied the main
 *   node_modules, so every tool deletes through this.
 * - appBuild: ONE automation build of the app per source state, shared by every run
 *   (.shots/build/app-<hash>), reused while the sources are unchanged.
 * - pruneShots: at the start of every tool run, removes .shots outputs older than 7 days and,
 *   while .shots is over 2 GB, the oldest ones.
 * - cleanupOnExit: runs a cleanup when the process ends, also on Ctrl+C or a kill signal.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const GB = 1024 ** 3
const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

/** "1.2 GB", "340 MB", "12 KB". */
export function formatBytes(bytes) {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** A symbolic link or (Windows) a junction or other directory link: never descend into it. */
function isLink(path, stats) {
  if (stats.isSymbolicLink()) return true
  if (process.platform === 'win32' && stats.isDirectory()) {
    try {
      readlinkSync(path)
      return true
    } catch {
      return false
    }
  }
  return false
}

/**
 * Retries briefly: Windows keeps a file locked for a moment after a process ends (and virus
 * scanners hold files), and a folder stays "not empty" for a moment after its last entry went.
 * Kept short: an entry that stays stuck (still open in another program) is reported, not waited on.
 */
function retrying(action) {
  for (let attempt = 0; ; attempt++) {
    try {
      return action()
    } catch (error) {
      if (error.code === 'ENOENT') return undefined
      if (attempt >= 4 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EMFILE'].includes(error.code)) throw error
      pause(25 * (attempt + 1))
    }
  }
}

function removeLink(path) {
  retrying(() => {
    try {
      unlinkSync(path)
    } catch (error) {
      // A directory link or junction on Windows: rmdir removes the link, never its target's contents.
      if (['EPERM', 'EISDIR', 'EACCES'].includes(error.code)) rmdirSync(path)
      else throw error
    }
  })
}

function removeFile(path) {
  retrying(() => {
    try {
      unlinkSync(path)
    } catch (error) {
      // Read-only files (git objects, some packages) cannot be deleted on Windows until made writable.
      if (error.code === 'EPERM' || error.code === 'EACCES') {
        chmodSync(path, 0o666)
        unlinkSync(path)
      } else throw error
    }
  })
}

/**
 * Size of a file or folder in bytes. Links are counted as links (their own size), never followed.
 */
export function treeSize(path) {
  let total = 0
  const stack = [path]
  while (stack.length) {
    const current = stack.pop()
    let stats
    try {
      stats = lstatSync(current)
    } catch {
      continue
    }
    if (stats.isDirectory() && !isLink(current, stats)) {
      let names = []
      try {
        names = readdirSync(current)
      } catch {
        /* unreadable: counted as empty */
      }
      for (const name of names) stack.push(join(current, name))
    } else total += stats.size
  }
  return total
}

/**
 * Deletes a file or folder. A junction or symbolic link (at the top or anywhere inside) is
 * removed as a link: what it points to is never touched. Long Windows paths work (Node adds
 * the \\?\ prefix). Returns { bytes, failed }: the bytes freed and the paths that could not be
 * deleted (still in use, say). With `dryRun`, only measures.
 */
export function removeTree(path, { dryRun = false } = {}) {
  const result = { bytes: 0, failed: [] }
  let top
  try {
    top = lstatSync(path)
  } catch (error) {
    // Present but unreadable (a file Windows is still deleting because a program holds it open).
    if (error.code !== 'ENOENT') result.failed.push(path)
    return result
  }
  // Depth first, children before their folder; an explicit stack so very deep trees cannot
  // overflow. A folder with an entry that could not be removed is skipped at once (it cannot be
  // empty), so a tree another program holds open is reported quickly instead of retried.
  const stack = [{ path, stats: top, expanded: false, parent: null, blocked: false }]
  const fail = (item) => {
    result.failed.push(item.path)
    for (let up = item.parent; up && !up.blocked; up = up.parent) up.blocked = true
  }
  while (stack.length) {
    const item = stack[stack.length - 1]
    try {
      if (item.stats.isDirectory() && !isLink(item.path, item.stats)) {
        if (!item.expanded) {
          item.expanded = true
          for (const name of readdirSync(item.path)) {
            const child = join(item.path, name)
            try {
              stack.push({ path: child, stats: lstatSync(child), expanded: false, parent: item, blocked: false })
            } catch (error) {
              if (error.code !== 'ENOENT') fail({ path: child, parent: item })
            }
          }
          continue
        }
        stack.pop()
        if (item.blocked) {
          if (item.parent) item.parent.blocked = true
          continue
        }
        if (!dryRun) retrying(() => rmdirSync(item.path))
      } else {
        stack.pop()
        if (!dryRun) {
          if (isLink(item.path, item.stats)) removeLink(item.path)
          else removeFile(item.path)
        }
        result.bytes += item.stats.size
      }
    } catch (error) {
      if (stack[stack.length - 1] === item) stack.pop()
      if (error.code !== 'ENOENT') fail(item)
    }
  }
  return result
}

// --- running a cleanup however the process ends ------------------------------------------------

const exitTasks = []
let exitHooked = false
function runExitTasks() {
  while (exitTasks.length) {
    const task = exitTasks.pop()
    try {
      task()
    } catch (error) {
      console.error(`Cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

/**
 * Runs `task` (synchronous) once when the process ends: normally, by process.exit, an uncaught
 * error, or Ctrl+C / a kill signal (then the process exits with the signal's usual code).
 * Returns a function that runs the task now and unregisters it.
 */
export function cleanupOnExit(task) {
  let done = false
  const once = () => {
    if (done) return
    done = true
    task()
  }
  exitTasks.push(once)
  if (!exitHooked) {
    exitHooked = true
    process.on('exit', runExitTasks)
    const codes = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 149 }
    for (const [signal, code] of Object.entries(codes)) {
      try {
        process.on(signal, () => {
          runExitTasks()
          process.exit(code)
        })
      } catch {
        /* signal not supported on this platform */
      }
    }
  }
  return () => {
    const index = exitTasks.indexOf(once)
    if (index >= 0) exitTasks.splice(index, 1)
    once()
  }
}

// --- pruning .shots ------------------------------------------------------------------------------

function newestTime(path) {
  let newest = 0
  try {
    const stats = lstatSync(path)
    newest = stats.mtimeMs
    if (stats.isDirectory() && !isLink(path, stats)) {
      for (const name of readdirSync(path)) {
        try {
          newest = Math.max(newest, lstatSync(join(path, name)).mtimeMs)
        } catch {
          /* gone meanwhile */
        }
      }
    }
  } catch {
    /* gone */
  }
  return newest
}

const pidAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** Process ids registered as using a build (see appBuild), still running. */
function buildUsers(dir) {
  const users = join(dir, '.users')
  if (!existsSync(users)) return []
  return readdirSync(users)
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pidAlive(pid))
}

/**
 * Prunes .shots: removes outputs older than `maxAgeDays` and, while .shots is still over
 * `maxBytes`, the oldest outputs (never anything touched in the last hour, which may be another
 * run's). Builds of the app other than `currentBuild` are removed when no running tool uses them.
 * `keep` lists paths that must stay (this run's project, say). Prints one line.
 */
export function pruneShots(root, { keep = [], currentBuild = null, maxAgeDays = 7, maxBytes = 2 * GB, quiet = false } = {}) {
  const shots = join(root, '.shots')
  if (!existsSync(shots)) return { removed: 0, bytes: 0 }
  const now = Date.now()
  const kept = keep.filter(Boolean).map((p) => resolve(p))
  const protectedPath = (path) => kept.some((k) => k === path || k.startsWith(path + sep) || path.startsWith(k + sep))
  // Units: each entry of .shots, but the run folders inside build/ and user-data/.
  const units = []
  for (const name of readdirSync(shots)) {
    const path = join(shots, name)
    const stats = lstatSync(path)
    if ((name === 'build' || name === 'user-data') && stats.isDirectory() && !isLink(path, stats)) {
      for (const inner of readdirSync(path)) units.push({ path: join(path, inner), container: name })
    } else units.push({ path, container: null })
  }
  // Tools without a build of their own (runtime-harness): the newest complete build stays for the next run.
  const newestBuild = currentBuild ? null : units
    .filter((u) => u.container === 'build' && /[\\/]app-[0-9a-f]+$/.test(u.path) && validBuild(u.path))
    .map((u) => ({ path: u.path, time: statSync(join(u.path, 'build.json')).mtimeMs }))
    .sort((a, b) => b.time - a.time)[0]?.path
  let removed = 0
  let freed = 0
  const failed = []
  const drop = (unit) => {
    const result = removeTree(unit.path)
    freed += result.bytes
    if (result.failed.length) failed.push(relative(root, unit.path))
    else removed++
    unit.gone = true
  }
  for (const unit of units) {
    unit.time = newestTime(unit.path)
    unit.locked = protectedPath(resolve(unit.path)) || (currentBuild && resolve(unit.path) === resolve(currentBuild))
    if (unit.locked) continue
    if (unit.container === 'build') {
      const name = unit.path.slice(unit.path.lastIndexOf(sep) + 1)
      const tmp = /\.tmp-(\d+)$/.exec(name)
      // A build being made by a running tool, or one in use: keep. Older builds: remove.
      if (tmp) {
        if (!pidAlive(Number(tmp[1]))) drop(unit)
        else unit.locked = true
        continue
      }
      if (/^app-[0-9a-f]+$/.test(name)) {
        if (unit.path === newestBuild || buildUsers(unit.path).length) unit.locked = true
        else drop(unit)
        continue
      }
      // Builds made by older versions of the tools (one per run): gone after an hour.
      if (now - unit.time > HOUR) drop(unit)
      continue
    }
    if (now - unit.time > maxAgeDays * DAY) drop(unit)
  }
  let left = units.filter((u) => !u.gone)
  for (const unit of left) unit.size = treeSize(unit.path)
  let total = left.reduce((sum, u) => sum + u.size, 0)
  if (total > maxBytes) {
    for (const unit of left.filter((u) => !u.locked && now - u.time > HOUR).sort((a, b) => a.time - b.time)) {
      if (total <= maxBytes) break
      drop(unit)
      total -= unit.size
    }
  }
  if (!quiet) {
    const size = `.shots is ${formatBytes(Math.max(0, total))}`
    const note = failed.length ? `; could not remove ${failed.length} (in use?): ${failed.slice(0, 3).join(', ')}` : ''
    console.log(removed ? `Housekeeping: removed ${removed} old item${removed === 1 ? '' : 's'} from .shots (${formatBytes(freed)}); ${size}${note}.` : `Housekeeping: nothing to prune; ${size}${note}.`)
  }
  return { removed, bytes: freed }
}

// --- one shared build of the app ------------------------------------------------------------------

/** Files that make up the app build: their paths, sizes and change times (fast; any edit changes them). */
function sourceStamp(root, env) {
  const hash = createHash('sha256')
  hash.update(`dev-hooks=${env.VITE_FOLIAGE_DEV_HOOKS ?? ''}\n`)
  for (const file of ['package.json', 'package-lock.json', 'electron.vite.config.ts', 'tsconfig.json', 'tsconfig.base.json', 'tsconfig.node.json', 'tsconfig.web.json']) {
    try {
      hash.update(`${file}\n`)
      hash.update(readFileSync(join(root, file)))
    } catch {
      /* missing */
    }
  }
  const stack = [join(root, 'src')]
  const entries = []
  while (stack.length) {
    const dir = stack.pop()
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      const path = join(dir, name)
      let stats
      try {
        stats = lstatSync(path)
      } catch {
        continue
      }
      if (stats.isDirectory()) {
        if (name !== 'node_modules' && !isLink(path, stats)) stack.push(path)
      } else if (!name.endsWith('.test.ts')) entries.push(`${relative(root, path)}|${stats.size}|${Math.round(stats.mtimeMs)}`)
    }
  }
  hash.update(entries.sort().join('\n'))
  return hash.digest('hex').slice(0, 16)
}

function runNode(root, script, scriptArgs, env, stdio) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...scriptArgs], { cwd: root, stdio, env })
    const stop = cleanupOnExit(() => {
      if (child.exitCode === null) child.kill()
    })
    child.on('error', (error) => {
      stop()
      fail(error)
    })
    child.on('exit', (code) => {
      stop()
      if (code === 0) done()
      else fail(new Error(`${script} exited with ${code}`))
    })
  })
}

function validBuild(dir) {
  return existsSync(join(dir, 'build.json')) && existsSync(join(dir, 'main', 'index.js'))
}

/**
 * The app built with the automation hooks (VITE_FOLIAGE_DEV_HOOKS=1), shared by every tool run:
 * .shots/build/app-<hash of the sources>. Built only when the sources changed since the last
 * build; older builds are removed by pruneShots once no running tool uses them. With `reuse`
 * (--no-build), the newest existing build is used as it is.
 *
 * Also prunes .shots (see pruneShots; `keep` is passed on). Returns { dir, mainScript, built }.
 * The build is marked as in use by this process until it exits.
 */
export async function appBuild(root, { reuse = false, buildId, keep = [], stdio = ['ignore', 'inherit', 'inherit'], logLevel = 'warn', onBuild } = {}) {
  const env = { ...process.env, VITE_FOLIAGE_DEV_HOOKS: '1' }
  const builds = join(root, '.shots', 'build')
  let dir
  if (buildId) {
    if (!/^app-[0-9a-f]+(?:\.tmp-\d+)?$/.test(buildId) || !validBuild(join(builds, buildId))) throw Error('Missing or invalid pinned automation build')
    dir = join(builds, buildId)
  } else if (reuse) {
    const found = existsSync(builds)
      ? readdirSync(builds)
          .filter((name) => /^app-[0-9a-f]+$/.test(name) && validBuild(join(builds, name)))
          .map((name) => ({ dir: join(builds, name), time: statSync(join(builds, name, 'build.json')).mtimeMs }))
          .sort((a, b) => b.time - a.time)[0]
      : null
    if (!found) throw new Error('There is no earlier build to reuse (.shots/build/app-*). Run without --no-build.')
    dir = found.dir
  } else dir = join(builds, `app-${sourceStamp(root, env)}`)

  // Mark the build as in use before pruning, so a parallel run never removes it.
  const markInUse = (buildDir) => {
    const marker = join(buildDir, '.users', String(process.pid))
    mkdirSync(join(buildDir, '.users'), { recursive: true })
    writeFileSync(marker, '')
    cleanupOnExit(() => {
      try {
        unlinkSync(marker)
      } catch {
        /* gone */
      }
    })
  }
  const marked = existsSync(dir)
  if (marked) markInUse(dir)
  pruneShots(root, { keep, currentBuild: dir })

  let built = false
  if (!validBuild(dir)) {
    if (existsSync(dir)) removeTree(dir) // an interrupted or broken build
    mkdirSync(builds, { recursive: true })
    const temp = `${dir}.tmp-${process.pid}`
    const dropTemp = cleanupOnExit(() => removeTree(temp))
    onBuild?.()
    await runNode(root, join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['build', '--outDir', temp, '--logLevel', logLevel], env, stdio)
    writeFileSync(join(temp, 'build.json'), JSON.stringify({ madeAt: new Date().toISOString() }) + '\n')
    try {
      renameSync(temp, dir)
      dropTemp()
    } catch {
      // Another run finished the same build first: use it. Or the folder could not be renamed (held
      // open by a scanner): use the temp build for this run; it is removed when this process ends.
      if (validBuild(dir)) dropTemp()
      else dir = temp
    }
    built = true
  }
  if (!validBuild(dir)) throw new Error(`The app build at ${relative(root, dir)} is missing or incomplete.`)
  if (!marked || built) markInUse(dir)
  return { dir, mainScript: join(dir, 'main', 'index.js'), built }
}

/** Shared parts of the game builds (scripts/game-builds.mjs): the list of builds, folders and process care. */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { PROMPTS } from './prompts.mjs'

export { PROMPTS }
export const root = resolve(import.meta.dirname, '..', '..')
const local = process.env.LOCALAPPDATA ?? join(process.env.HOME ?? '.', '.local', 'share')
/** Where games, pictures and records are kept: `GAME_BUILDS` names the folder of one round of builds. */
export const durable = join(local, 'Foliage', 'benchmarks', process.env.GAME_BUILDS ?? '2026-12-22-new-instructions')
/** Where the games are built: a neutral path (an agent sees its folder's name). */
export const work = join(local, 'one-prompt-games')

export const MODEL = 'claude-opus-5-6'
export const EFFORT = 'high'
export const MINUTES = 90

/** A build is a prompt and a try: "farm-1", "farm-2". */
export function buildOf(id) {
  const prompt = PROMPTS.find((p) => id.replace(/-\d+$/, '') === p.id)
  if (!prompt || !/-\d+$/.test(id)) throw new Error(`"${id}" is not a build: <prompt>-<try>, prompts ${PROMPTS.map((p) => p.id).join(', ')}.`)
  return { id, prompt }
}
/** The agent's folder: numbered, so its path says nothing about the prompt. */
export const projectOf = (b) => join(work, `n${PROMPTS.indexOf(b.prompt) + 1}${b.id.match(/\d+$/)[0]}`, 'game')
/** The project's source once the build is finished. */
export const keptProject = (b) => join(durable, 'records', b.id, 'project')
export const sourceOf = (b) => (existsSync(keptProject(b)) ? keptProject(b) : projectOf(b))
export const recordDir = (b) => join(durable, 'records', b.id)
export const recordFile = (b) => join(recordDir(b), 'record.json')
export const readRecord = (b) => { try { return JSON.parse(readFileSync(recordFile(b), 'utf8')) } catch { return null } }
export const gameDir = (b) => join(durable, 'games', b.id)
export const picturesDir = (b) => join(durable, 'pictures', b.id)

/** The environment for a build: nothing of the Claude session that runs it leaks in. */
export function cleanEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC_|T3CODE|AI_AGENT|ELECTRON_|FOLIAGE_|NODE_OPTIONS)/i.test(key)))
  return { ...env, ...extra }
}

export function killTree(pid) {
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch { /* gone */ }
}

/**
 * Ends what an agent left running for its own game (a dev server, a headless browser): only processes
 * whose command line names that run's folder.
 */
export function killLeftovers(dir) {
  const script = `$d = '${dir.replaceAll("'", "''")}'; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine.Replace('/','\\').ToLower().Contains($d.ToLower())) } | ForEach-Object { "$($_.ProcessId) $($_.Name)"; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
  try { return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/).filter(Boolean) } catch { return [] }
}

const running = new Set()
process.on('SIGINT', () => { for (const child of running) if (child.pid) killTree(child.pid); process.exit(130) })

/** Runs a process to its end; resolves with { code, stdout, stderr, timedOut, ms }. */
export function run(command, args, { cwd = root, env = cleanEnv(), timeoutMs = 0, shell = false, onLine } = {}) {
  return new Promise((done) => {
    const started = Date.now()
    const child = spawn(command, args, { cwd, env, shell, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    running.add(child)
    let stdout = '', stderr = '', partial = '', timedOut = false
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; if (child.pid) killTree(child.pid) }, timeoutMs) : null
    child.stdout.on('data', (d) => {
      if (!onLine) { stdout += d; return }
      partial += d
      const lines = partial.split(/\r?\n/)
      partial = lines.pop() ?? ''
      for (const line of lines) onLine(line)
    })
    child.stderr.on('data', (d) => { stderr += d })
    let over = false
    const finish = (code) => {
      if (over) return
      over = true
      if (timer) clearTimeout(timer)
      running.delete(child)
      if (partial) onLine?.(partial)
      done({ code, stdout, stderr, timedOut, ms: Date.now() - started })
    }
    child.on('error', (e) => { stderr += e.message; finish(-1) })
    // 'exit', not 'close': a dev server the agent left behind keeps the pipes open.
    child.on('exit', (code) => setTimeout(() => finish(code ?? -1), 500))
  })
}

export const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
  '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.webm': 'video/webm', '.mp4': 'video/mp4' }

/** Serves a folder on this computer only. */
export async function serve(dir) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0])
    const file = normalize(join(dir, path.endsWith('/') ? `${path}index.html` : path))
    if (!file.startsWith(dir + sep)) { res.writeHead(403).end(); return }
    try { const body = await readFile(file); res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' }).end(body) } catch { res.writeHead(404).end() }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

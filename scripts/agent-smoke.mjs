/** Plain Node, no Electron or TS runtime. Builds ONLY the provider, then uses
 * the user's real Claude subscription. Run: node scripts/agent-smoke.mjs --live
 * Without --live this only builds/import-checks, consuming no model quota. */
import { build } from 'vite'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const outDir = resolve('.shots/build/agent-smoke-core')
await build({ configFile: false, logLevel: 'warn', build: {
  outDir, emptyOutDir: false, target: 'node22', minify: false,
  lib: { entry: resolve('src/main/agent/claude.ts'), formats: ['es'], fileName: () => 'provider.mjs' },
  rolldownOptions: { external: (id) => id.startsWith('node:') || id === 'zod' || id.startsWith('@anthropic-ai/') },
} })
const { ClaudeProvider } = await import(pathToFileURL(join(outDir, 'provider.mjs')).href)
if (!process.argv.includes('--live')) {
  console.log('Provider built and imported. Add --live to run five tiny real-subscription turns.')
  process.exit(0)
}

const cwd = await mkdtemp(join(tmpdir(), 'agent-engine-smoke-'))
const threadId = 'smoke'
const events = []
const calls = []
let pendingTurn
let permissionCount = 0
let interruptOnText = false
const provider = new ClaudeProvider({
  getProjectDir: () => cwd,
  invokeEngine: async (method, params) => {
    calls.push({ method, params })
    assert.equal(method, 'scene.describe')
    return { path: 'scenes/main.scene.json', name: 'Smoke Meadow', entityCount: 0, entities: [], selection: [], environment: { background: '#112233', ambientColor: '#ffffff', ambientIntensity: 0.35 } }
  },
  emit: (event) => {
    events.push(event)
    // No raw SDK frames, stderr, auth JSON, account ids or image data.
    console.log(JSON.stringify(event.type === 'session' ? { ...event, sessionId: '[session]' } : event))
    if (event.type === 'permission-request') {
      permissionCount++
      provider.respondPermission({ requestId: event.requestId, decision: permissionCount === 1 ? 'deny' : 'allow', message: permissionCount === 1 ? 'Denied once for smoke testing. Retry the same Write tool exactly once; I will approve.' : undefined })
    }
    if (interruptOnText && event.type === 'text-delta') {
      interruptOnText = false
      void provider.interrupt(threadId)
    }
    if (event.type === 'turn-finished') pendingTurn?.(event)
  },
})

async function turn(text, permissionMode = 'auto') {
  // The terminal event precedes process cleanup; retry acceptance locally only
  // (not a model request) until the previous turn has reaped its process.
  const start = events.length
  let done
  const finished = new Promise((r) => { done = r })
  pendingTurn = done
  const request = { threadId, provider: 'claude', text, permissionMode, model: 'haiku', context: null }
  const deadline = Date.now() + 10000
  for (;;) {
    const accepted = await provider.send(request)
    if (accepted.ok) break
    if (Date.now() >= deadline) throw new Error(accepted.error)
    await new Promise((r) => setTimeout(r, 100))
  }
  let timer
  try {
    const result = await Promise.race([finished, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Smoke turn timed out')), 120000) })])
    assert.notEqual(result.outcome, 'error', result.error ?? '')
    return { result, text: events.slice(start).filter((e) => e.type === 'text-delta').map((e) => e.text).join('') }
  } finally { clearTimeout(timer); pendingTurn = undefined }
}

try {
  const status = await provider.status()
  console.log(JSON.stringify({ installed: status.installed, version: status.version, authenticated: status.authenticated }))
  assert.equal(status.installed, true)
  assert.notEqual(status.authenticated, false)
  const first = await turn('Remember the codeword PINEAPPLE-47. Reply only: remembered')
  assert.match(first.text, /remembered/i)
  const followup = await turn('What codeword did I ask you to remember? Reply only with it.')
  assert.match(followup.text, /PINEAPPLE-47/)
  await turn('Call mcp__engine__describe_scene once. Reply only with the scene name it returns.')
  assert.equal(calls.length, 1)
  interruptOnText = true
  const interrupted = await turn('Print the integers from 1 to 3000, one per line. Start immediately; use no tools.')
  assert.equal(interrupted.result.outcome, 'interrupted')
  await turn('Use Write (not a shell) to create smoke.txt containing just ok. If denied, retry the exact same Write once. Reply only done after it succeeds.', 'ask')
  assert.equal(permissionCount, 2, 'Expected one denial and one approval')
  assert.equal((await readFile(join(cwd, 'smoke.txt'), 'utf8')).trim(), 'ok')
  console.log('PASS: reply, resumed continuity, engine MCP, interruption, permission deny then allow, file verified.')
} finally {
  await provider.shutdown()
  // Explicit bounded temp target, never a project directory.
  assert.equal(resolve(cwd).startsWith(resolve(tmpdir()) + (process.platform === 'win32' ? '\\' : '/')), true)
  await rm(cwd, { recursive: true, force: true })
}

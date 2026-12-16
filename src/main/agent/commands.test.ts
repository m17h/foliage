import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runCommand } from './commands'

const windows = process.platform === 'win32'
let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'foliage-command-')) })
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})
const run = (command: string, ms = 30_000, signal = new AbortController().signal) => runCommand(command, dir, signal, ms)
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const node = windows ? `& '${process.execPath}'` : `'${process.execPath}'`

it('runs in the game folder and gives both outputs, the exit code and special characters back', async () => {
  vi.stubEnv('FOLIAGE_SECRET', 'never-shown')
  const done = await run(`${node} -e "console.log(process.cwd(), 'caf\u00e9 \u2713', process.env.FOLIAGE_SECRET); console.error('warned')"`)
  expect(done).toMatchObject({ code: 0, ended: 'done' })
  expect(done.output).toContain(dir.split(/[\\/]/).at(-1))
  expect(done.output).toContain('café ✓ undefined')
  expect(done.output).toContain('warned')
  expect(done.output).not.toContain('CLIXML')
  expect(await run(`${node} -e "process.exit(3)"`)).toMatchObject({ code: 3 })
  const failed = await run(windows ? 'Get-Item nothing-here' : 'ls nothing-here')
  expect(failed.code).not.toBe(0)
  expect(failed.output).toContain('nothing-here')
  expect(failed.output).not.toContain('CLIXML')
  // Many tools report progress as errors: their exit code decides.
  expect(await run(`${node} -e "console.error(123)" 2>&1`)).toMatchObject({ code: 0, output: expect.stringContaining('123') })
  expect((await run(`${node} -e "process.exit(0)"; ${windows ? 'Get-Item' : 'ls'} nothing-here`)).code).not.toBe(0)
}, 60_000)

it('keeps the start and end of a long output', async () => {
  const { output } = await run(`${node} -e "for (let i = 0; i < 30000; i++) console.log('line ' + i)"`)
  expect(output.length).toBeLessThan(31_000)
  expect(output).toMatch(/^line 0\nline 1\n/)
  expect(output).toContain('left out')
  expect(output).toMatch(/line 29999$/)
}, 40_000)

it.each(['timeout', 'stopped'] as const)('ends the whole process tree on %s', async (how) => {
  const controller = new AbortController()
  const script = `require('fs').writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000)`
  const running = run(`${node} -e "${script}"`, how === 'timeout' ? 4000 : 60_000, controller.signal)
  const pid = Number(await vi.waitFor(() => readFile(join(dir, 'pid.txt'), 'utf8').then((text) => { expect(text).not.toBe(''); return text }), { timeout: 15_000 }))
  if (how === 'stopped') controller.abort()
  expect(await running).toMatchObject({ code: null, ended: how })
  await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5000 })
}, 40_000)

it('does not wait for something left running, and ends it', async () => {
  const started = Date.now()
  const child = `const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit', detached: true, cwd: require('os').homedir() }); c.unref(); console.log('started ' + c.pid)`
  const done = await run(`${node} -e "${child}"`)
  expect(done).toMatchObject({ code: 0, output: expect.stringMatching(/^started \d+$/) })
  expect(Date.now() - started).toBeLessThan(20_000)
  await vi.waitFor(() => expect(alive(Number(done.output.split(' ')[1]))).toBe(false), { timeout: 5000 })
}, 40_000)

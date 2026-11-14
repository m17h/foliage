/**
 * Running Blender as a child process: output capture with a size cap, a time
 * limit, cancellation (the user interrupting the agent), and always killing
 * the whole process tree (Blender can start helper processes; on Windows
 * `taskkill /T`, elsewhere the process group). Spawning is injectable for tests.
 */
import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess
export type KillTreeFn = (child: ChildProcess) => Promise<void>

export interface ProcessResult {
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  /** Why it ended early. */
  stopped: 'timeout' | 'cancelled' | null
  /** The program could not be started at all (missing, not executable). */
  spawnError: string | null
  durationMs: number
}

const MAX_CAPTURE = 2 * 1024 * 1024

/** Keeps the first and last part of a long stream. */
class Capture {
  private head = ''
  private tail = ''
  private dropped = 0
  add(chunk: string): void {
    if (this.head.length < MAX_CAPTURE / 2) {
      const room = MAX_CAPTURE / 2 - this.head.length
      this.head += chunk.slice(0, room)
      chunk = chunk.slice(room)
    }
    if (!chunk) return
    this.tail += chunk
    if (this.tail.length > MAX_CAPTURE / 2) {
      this.dropped += this.tail.length - MAX_CAPTURE / 2
      this.tail = this.tail.slice(this.tail.length - MAX_CAPTURE / 2)
    }
  }
  text(): string {
    return this.dropped ? `${this.head}\n… ${this.dropped} characters of output left out …\n${this.tail}` : this.head + this.tail
  }
}

export const killTree: KillTreeFn = (child) => new Promise<void>((resolve) => {
  const pid = child.pid
  if (!pid || child.exitCode !== null || child.signalCode !== null) return resolve()
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, (error) => {
      if (error) { try { child.kill('SIGKILL') } catch { /* gone */ } }
      resolve()
    })
    return
  }
  try { process.kill(-pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
  resolve()
})

export interface RunProcessOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  signal?: AbortSignal
  spawnFn?: SpawnFn
  killTreeFn?: KillTreeFn
}

export function runProcess(command: string, args: string[], options: RunProcessOptions): Promise<ProcessResult> {
  const started = Date.now()
  const spawnFn = options.spawnFn ?? spawn
  const kill = options.killTreeFn ?? killTree
  return new Promise<ProcessResult>((resolve) => {
    const out = new Capture()
    const err = new Capture()
    let stopped: ProcessResult['stopped'] = null
    let spawnError: string | null = null
    let settled = false
    if (options.signal?.aborted) {
      resolve({ exitCode: null, signal: null, stdout: '', stderr: '', stopped: 'cancelled', spawnError: null, durationMs: 0 })
      return
    }
    let child: ChildProcess
    try {
      child = spawnFn(command, args, {
        cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
        // Its own process group elsewhere, so the whole group can be killed.
        detached: process.platform !== 'win32',
      })
    } catch (error) {
      resolve({ exitCode: null, signal: null, stdout: '', stderr: '', stopped: null, spawnError: error instanceof Error ? error.message : String(error), durationMs: Date.now() - started })
      return
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => out.add(d))
    child.stderr?.on('data', (d: string) => err.add(d))
    const stop = (why: 'timeout' | 'cancelled') => {
      if (stopped || settled) return
      stopped = why
      void kill(child)
    }
    const timer = setTimeout(() => stop('timeout'), options.timeoutMs)
    const onAbort = () => stop('cancelled')
    options.signal?.addEventListener('abort', onAbort, { once: true })
    const finish = (exitCode: number | null, signal: string | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      resolve({ exitCode, signal, stdout: out.text(), stderr: err.text(), stopped, spawnError, durationMs: Date.now() - started })
    }
    child.once('error', (error) => {
      spawnError = error.message
      // 'close' may never come when the process never started.
      setTimeout(() => finish(null, null), 50)
    })
    child.once('close', (code, signal) => finish(code, signal))
  })
}

/** The real computer behind `DetectSystem`: files, folders and running programs without a shell. */
import { execFile } from 'node:child_process'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { DetectSystem } from './detect'

function describeFailure(error: Error & { code?: unknown; killed?: boolean }): string {
  if (error.killed || error.code === 'ETIMEDOUT') return 'it did not answer in time'
  if (error.code === 'ENOENT') return 'the file is missing'
  if (error.code === 'EACCES' || error.code === 'EPERM') return 'it is not allowed to run'
  if (typeof error.code === 'number') return `it stopped with error code ${error.code}`
  return (error.message.split('\n')[0] ?? '').replace(/^Command failed: .*/, 'it stopped with an error')
}

export function nodeSystem(env: NodeJS.ProcessEnv = process.env): DetectSystem {
  return {
    platform: process.platform,
    env,
    home: homedir(),
    async isFile(path) {
      try { return (await stat(path)).isFile() } catch {
        // Windows app execution aliases (Microsoft Store) are reparse points stat can't follow.
        try { return process.platform === 'win32' && (await lstat(path)).isSymbolicLink() === false && /WindowsApps/i.test(path) } catch { return false }
      }
    },
    async listDir(path) {
      try { return await readdir(path) } catch { return [] }
    },
    async readText(path) {
      try { return await readFile(path, 'utf8') } catch { return null }
    },
    run(path, args, timeoutMs) {
      return new Promise((resolve) => {
        try {
          execFile(path, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8',
            env: { ...env, PYTHONPATH: undefined, PYTHONHOME: undefined, ELECTRON_RUN_AS_NODE: undefined } },
          (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''),
            ...(error ? { error: describeFailure(error) } : {}) }))
        } catch (error) {
          resolve({ ok: false, stdout: '', stderr: '', error: error instanceof Error ? error.message : String(error) })
        }
      })
    },
    async realpath(path) {
      try { return await realpath(path) } catch { return path }
    },
  }
}

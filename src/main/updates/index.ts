/** Updates of Foliage itself: the check after opening, and Settings › Updates. */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { emit, handle } from '../context'
import { DEV_SEAMS } from '../dev-seams'
import { updateSource } from './source'
import { Updates, type UpdateSource } from './updates'

declare const __APP_VERSION__: string

/**
 * Other Foliage windows of this installation (each is its own program). The
 * installer ends every one of them without asking about unsaved work.
 */
function othersOpen(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  // A main program is one that another Foliage did not start.
  const script = `$all = @(Get-CimInstance Win32_Process -Filter "Name='Foliage.exe'" | Where-Object { $_.ExecutablePath -eq $env:FOLIAGE_EXE }); $ids = @($all.ProcessId); @($all | Where-Object { $ids -notcontains $_.ParentProcessId }).Count`
  return new Promise((resolve) => {
    execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000, env: { ...process.env, FOLIAGE_EXE: process.execPath } }, (error, out) => resolve(!error && Number(out) > 1))
  })
}

/** Automation only: a release that "downloads" in a moment. FOLIAGE_FAKE_UPDATE: its version, "none" or "offline". */
function fakeSource(version: string): UpdateSource {
  return {
    how: 'install',
    check: () => new Promise((resolve, reject) => setTimeout(() => version === 'offline' ? reject(new Error('net::ERR_INTERNET_DISCONNECTED'))
      : resolve(version === 'none' ? null : { version, date: '2026-12-16T12:00:00.000Z', size: 187_000_000 }), 150)),
    async download(progress, signal) {
      for (let percent = 0; percent <= 100; percent += 4) {
        await new Promise((r) => setTimeout(r, 60))
        if (signal.aborted) throw new Error('cancelled')
        progress(percent)
      }
    },
    install() {},
  }
}

/** `hidden`: an experiment's editor, which never updates. `busy`: a reply is running. `leave`: saves and shuts down before `then` (index.ts). */
export function registerUpdates({ hidden, busy, leave }: { hidden: boolean; busy: () => boolean; leave: (then: () => void) => Promise<boolean> }): void {
  const fake = DEV_SEAMS ? process.env.FOLIAGE_FAKE_UPDATE : undefined
  const updates = new Updates({
    version: __APP_VERSION__,
    source: hidden ? null : fake ? fakeSource(fake) : updateSource(__APP_VERSION__),
    changed: (state) => emit('updates:changed', state),
    leave,
    async blocked() {
      if (busy()) return 'A reply is still in progress. Wait for it to finish, or press Stop, then try again.'
      return await othersOpen() ? 'Another Foliage window is open. Close it first, so nothing in it is lost.' : null
    },
  })
  handle('updates:getState', () => updates.current())
  handle('updates:check', (automatic) => updates.check(automatic === true))
  handle('updates:download', () => updates.fetch())
  handle('updates:cancel', () => updates.cancel())
  handle('updates:install', () => updates.install())
}

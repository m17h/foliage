/** Where updates come from: the releases of Foliage's GitHub repository. */
import { app, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { RELEASES, RELEASES_URL, releasePage, type UpdateState } from '../../shared/updates'
import type { UpdateSource } from './updates'

/** Numbers only ("1.10.2"): Foliage's versions have no suffixes. */
export function newer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) if (a![i] !== b![i]) return (a![i] ?? 0) > (b![i] ?? 0)
  return false
}

/** Windows: electron-updater reads the release's latest.yml, downloads what changed, checks it and runs the installer. */
function windowsSource(): UpdateSource {
  // Loaded on the first check, so it costs the start nothing.
  const load = async () => {
    const { autoUpdater, CancellationToken } = (await import('electron-updater')).default
    autoUpdater.autoDownload = false
    // Only when the user says so: quitting should just quit.
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.logger = null
    // It would send a random id for staged rollouts, which Foliage does not do.
    autoUpdater.requestHeaders = { 'x-user-staging-id': '' }
    // Failures are reported by the calls themselves; without a listener the event would crash the app.
    if (!autoUpdater.listenerCount('error')) autoUpdater.on('error', () => undefined)
    return { autoUpdater, CancellationToken }
  }
  let installer: Awaited<ReturnType<typeof load>>['autoUpdater'] | null = null
  let file: string | undefined
  return {
    how: 'install',
    async check() {
      const { autoUpdater } = await load()
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable) return null
      const { version, releaseDate, files } = result.updateInfo
      return { version, date: releaseDate ?? null, size: files[0]?.size ?? null }
    },
    async download(progress, signal) {
      const { autoUpdater, CancellationToken } = await load()
      const token = new CancellationToken()
      const stop = () => token.cancel()
      const report = ({ percent }: { percent: number }) => progress(percent)
      signal.addEventListener('abort', stop, { once: true })
      autoUpdater.on('download-progress', report)
      try {
        file = (await autoUpdater.downloadUpdate(token))[0]
        installer = autoUpdater
      } finally {
        autoUpdater.off('download-progress', report)
        signal.removeEventListener('abort', stop)
      }
    },
    intact: () => file !== undefined && existsSync(file),
    install() {
      // Everything is shut down by now. If the installer does not start, Foliage opens again as it was:
      // the updater quits either way, but reports a refused start first.
      const reopen = () => { app.relaunch(); app.exit() }
      installer!.once('error', reopen)
      setTimeout(reopen, 15_000)
      installer!.quitAndInstall(true, true)
    },
  }
}

/** macOS: an unsigned app can't replace itself, so the release's page is opened. */
function pageSource(version: string): UpdateSource {
  let latest: UpdateState['latest'] = null
  return {
    how: 'page',
    async check() {
      const response = await fetch(`https://api.github.com/repos/${RELEASES.owner}/${RELEASES.repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Foliage' }, signal: AbortSignal.timeout(20_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const release = await response.json() as { tag_name?: string; published_at?: string; assets?: { name: string; size: number }[] }
      const found = String(release.tag_name ?? '').replace(/^v/, '')
      const file = release.assets?.find((a) => a.name.endsWith('.dmg') && a.name.includes(process.arch)) ?? release.assets?.find((a) => a.name.endsWith('.dmg'))
      latest = file && newer(found, version) ? { version: found, date: release.published_at ?? null, size: file.size } : null
      return latest
    },
    async download() { await shell.openExternal(latest ? releasePage(latest.version) : RELEASES_URL) },
    install() {},
  }
}

/** Null in a development copy, or one packed without knowing where to look. */
export function updateSource(version: string): UpdateSource | null {
  if (!app.isPackaged) return null
  if (process.platform === 'darwin') return pageSource(version)
  return process.platform === 'win32' && existsSync(join(process.resourcesPath, 'app-update.yml')) ? windowsSource() : null
}

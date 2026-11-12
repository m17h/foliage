/**
 * Platform and app info for the shell. The platform is guessed synchronously
 * from the user agent (so the first frame is laid out correctly) and then
 * confirmed by `app:getInfo`.
 */
import { create } from 'zustand'
import type { AppInfo } from '@shared/ipc'
import { isMac } from '@/components/ui'
import { bridge } from '@/lib/bridge'

export type Platform = AppInfo['platform']

interface AppInfoState {
  platform: Platform
  version: string | null
  info: AppInfo | null
}

function guessPlatform(): Platform {
  if (isMac) return 'darwin'
  if (typeof navigator !== 'undefined' && /Linux/.test(navigator.userAgent)) return 'linux'
  return 'win32'
}

export const useAppInfo = create<AppInfoState>(() => ({ platform: guessPlatform(), version: null, info: null }))

let requested = false

/** Fetches app info once. Safe to call repeatedly. */
export function loadAppInfo(): void {
  if (requested) return
  requested = true
  bridge
    .invoke('app:getInfo')
    .then((info) => useAppInfo.setState({ info, platform: info.platform, version: info.version }))
    .catch(() => {
      requested = false
    })
}

/** Name of the OS file manager, for "Reveal in …" labels. */
export function fileManagerName(platform: Platform): string {
  if (platform === 'darwin') return 'Finder'
  if (platform === 'win32') return 'Explorer'
  return 'File Manager'
}

/** Loads the app settings from the main process, follows changes, and saves the user's (lib/app-settings.ts). */
import type { AppSettings } from '@shared/app-settings'
import { bridge } from '@/lib/bridge'
import { useAppSettings } from './app-settings'

let subscribed = false

export async function loadAppSettings(): Promise<void> {
  if (!subscribed) {
    subscribed = true
    bridge.on('settings:changed', (settings) => useAppSettings.setState({ settings, loaded: true }))
  }
  try {
    useAppSettings.setState({ settings: await bridge.invoke('settings:get'), loaded: true })
  } catch { /* the main process is restarting: the defaults stay until the change event */ }
}

export async function setAppSettings(patch: Partial<AppSettings>): Promise<void> {
  useAppSettings.setState((s) => ({ settings: { ...s.settings, ...patch } }))
  try {
    useAppSettings.setState({ settings: await bridge.invoke('settings:set', patch), loaded: true })
  } catch { /* kept for this session */ }
}

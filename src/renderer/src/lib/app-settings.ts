/**
 * App settings in the renderer (shared/app-settings.ts). Pure store, so menus
 * and their tests can read it without a window; app-settings-sync.ts loads
 * what the main process saved and sends changes. Until it loads, the
 * defaults apply (experimental features off).
 */
import { create } from 'zustand'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@shared/app-settings'

interface AppSettingsStore {
  settings: AppSettings
  loaded: boolean
}

export const useAppSettings = create<AppSettingsStore>(() => ({
  settings: { ...DEFAULT_APP_SETTINGS },
  loaded: false,
}))

/** Gaussian splats are switched on in Settings › Experimental. */
export function splatsEnabled(): boolean {
  return useAppSettings.getState().settings.experimentalSplats
}

/** Calls `fn` now and whenever the splat switch changes. Returns the unsubscribe. */
export function onSplatsEnabled(fn: (on: boolean) => void): () => void {
  let last = splatsEnabled()
  fn(last)
  return useAppSettings.subscribe((s) => {
    if (s.settings.experimentalSplats === last) return
    last = s.settings.experimentalSplats
    fn(last)
  })
}

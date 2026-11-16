/** IPC for app settings (Settings dialog): read, change, and tell the window. */
import { app } from 'electron'
import { emit, handle } from './context'
import { appSettings, loadAppSettings, updateAppSettings } from './app-settings'

let registered = false
export function registerAppSettingsIpc(): void {
  if (registered) return
  registered = true
  loadAppSettings(app.getPath('userData'))
  handle('settings:get', () => appSettings())
  handle('settings:set', (patch) => {
    const next = updateAppSettings(patch && typeof patch === 'object' ? patch : {})
    emit('settings:changed', next)
    return next
  })
}

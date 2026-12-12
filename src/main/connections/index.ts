/**
 * Electron adapter for connections: the user-data folder, the OS secure
 * storage, opening the service's pages in the browser, the file dialog for
 * choosing a program's installation, and IPC.
 *
 * Development seam (never in a packaged app): `FOLIAGE_PIXELLAB_FAKE=1` runs a
 * local PixelLab fake and points everything at it; `FOLIAGE_FAKE_NO_SECURE_STORAGE=1`
 * pretends the OS has no secure storage.
 */
import { app, dialog, safeStorage, shell } from 'electron'
import { DEV_SEAMS } from '../dev-seams'
import { connectionInfo, isConnectionId, isProgramId, programInfo } from '../../shared/connections'
import { BLENDER_LICENSE_URL, BLENDER_SOURCE_URL, BUILT_IN_CHOICE } from '../../shared/blender'
import { blenderProgram, registerBlenderRpc } from '../blender'
import { emit, getMainWindow, handle } from '../context'
import type { AgentConnections } from './agent-types'
import { createPixelLabAdapter } from './pixellab/adapter'
import { PIXELLAB_ENDPOINTS, loopbackEndpoints, type PixelLabEndpoints } from './pixellab/endpoints'
import { ConnectionsService } from './service'
import { TokenStore, type SecretCipher } from './token-store'


let pixelLabEndpoints: Promise<PixelLabEndpoints> | null = null
function endpoints(): Promise<PixelLabEndpoints> {
  pixelLabEndpoints ??= DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_PIXELLAB_FAKE === '1'
    ? import('./fake/pixellab-fake').then(({ startFakePixelLab }) => startFakePixelLab({ tokens: ['fake-pixellab-token', 'slow-fake-pixellab-token'] })).then((fake) => loopbackEndpoints(fake.origin))
    : Promise.resolve(PIXELLAB_ENDPOINTS)
  return pixelLabEndpoints
}

function cipher(): SecretCipher {
  if (DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_FAKE_NO_SECURE_STORAGE === '1') {
    const unavailable = () => Promise.reject(new Error('unavailable'))
    return { isAsyncEncryptionAvailable: async () => false, encryptStringAsync: unavailable, decryptStringAsync: unavailable }
  }
  return {
    isAsyncEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    encryptStringAsync: (text: string) => safeStorage.encryptStringAsync(text),
    decryptStringAsync: (data: Buffer) => safeStorage.decryptStringAsync(data),
    getSelectedStorageBackend: () => (process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'os'),
  }
}

let service: ConnectionsService | null = null
/** The connections service (created on first use, after the app is ready). */
export function connections(): ConnectionsService {
  service ??= new ConnectionsService({
    store: new TokenStore(app.getPath('userData'), cipher()),
    adapters: [createPixelLabAdapter(endpoints)],
    programs: [blenderProgram(() => { void service?.refresh() })],
    emit: (state) => { emit('connections:changed', state) },
  })
  return service
}

/**
 * For the agent host, which is created when its module loads: resolve the
 * service on first use, after `userData` has its final location (dev
 * automation moves it before the app is ready).
 */
export const agentConnections: AgentConnections = {
  forTurn: (mode, signal, scope) => connections().forTurn(mode, signal, scope),
  redact: (value) => (service ? service.redact(value) : value),
}

let registered = false
export function registerConnectionsIpc(): void {
  if (registered) return
  registered = true
  registerBlenderRpc()
  handle('connections:getState', () => connections().state())
  handle('connections:setToken', (id, token) => connections().setToken(id, token))
  handle('connections:check', (id) => connections().check(id))
  handle('connections:remove', (id) => connections().remove(id))
  handle('connections:setOptions', (id, options) => connections().setOptions(id, options))
  handle('connections:checkProgram', (id) => connections().checkProgram(id))
  handle('connections:setProgramOptions', (id, options) => connections().setProgramOptions(id, options))
  handle('connections:programBuiltIn', (id, action) => connections().programBuiltIn(id, action))
  handle('connections:chooseProgram', async (id, how) => {
    if (!isProgramId(id)) return { ok: false, error: 'Unknown program.' }
    if (how === 'automatic') return connections().chooseProgram(id, null)
    if (how === 'built-in') return connections().chooseProgram(id, BUILT_IN_CHOICE)
    if (how && typeof how === 'object' && typeof how.path === 'string') {
      // Only an installation the engine itself found (the list in Settings); others go through the dialog.
      const known = (await connections().state()).programs.find((p) => p.id === id)?.candidates.some((c) => c.path === how.path)
      if (!known) return { ok: false, error: 'That installation isn’t on the list anymore. Check again, or choose it yourself.' }
      return connections().chooseProgram(id, how.path)
    }
    const name = programInfo(id).name
    const window = getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: `Choose your ${name} installation`,
      buttonLabel: `Use this ${name}`,
      properties: ['openFile'],
      ...(process.platform === 'win32' ? { filters: [{ name: `${name} (${id}.exe)`, extensions: ['exe'] }] } : {}),
      ...(process.platform === 'darwin' ? { defaultPath: '/Applications', filters: [{ name: 'Applications', extensions: ['app'] }] } : {}),
    }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return { ok: true, value: await connections().state() }
    return connections().chooseProgram(id, picked.filePaths[0])
  })
  handle('connections:openProgramPage', async (id, page) => {
    if (!isProgramId(id)) return
    const info = programInfo(id)
    const url = page === 'download' ? info.downloadUrl : page === 'license' ? BLENDER_LICENSE_URL : page === 'source' ? BLENDER_SOURCE_URL : info.homeUrl
    await shell.openExternal(url)
  })
  handle('connections:openPage', async (id, page) => {
    if (!isConnectionId(id)) return
    const info = connectionInfo(id)
    // Only the registry's own pages: the renderer can't open arbitrary links through here.
    await shell.openExternal(page === 'token' ? info.tokenUrl : info.homeUrl)
  })
}

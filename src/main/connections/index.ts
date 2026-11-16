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
import { blenderProgram, registerBlenderRpc } from '../blender'
import { registerSplatIpc, splatPrograms, withSplatGuide, worldLabsAdapter } from '../splat'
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
    adapters: [createPixelLabAdapter(endpoints), worldLabsAdapter(() => service?.tokenFor('worldlabs') ?? Promise.resolve(null))],
    programs: [blenderProgram(() => { void service?.refresh() }), ...splatPrograms(() => { void service?.refresh() })],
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
  // Settings are read at every turn: switching splats on or off applies from the next message.
  forTurn: async (mode, signal) => withSplatGuide(await connections().forTurn(mode, signal)),
  redact: (value) => (service ? service.redact(value) : value),
}

let registered = false
export function registerConnectionsIpc(): void {
  if (registered) return
  registered = true
  registerBlenderRpc()
  registerSplatIpc()
  handle('connections:getState', () => connections().state())
  handle('connections:setToken', (id, token) => connections().setToken(id, token))
  handle('connections:check', (id) => connections().check(id))
  handle('connections:remove', (id) => connections().remove(id))
  handle('connections:setOptions', (id, options) => connections().setOptions(id, options))
  handle('connections:checkProgram', (id) => connections().checkProgram(id))
  handle('connections:setProgramOptions', (id, options) => connections().setProgramOptions(id, options))
  handle('connections:chooseProgram', async (id, how) => {
    if (!isProgramId(id)) return { ok: false, error: 'Unknown program.' }
    if (how === 'automatic') return connections().chooseProgram(id, null)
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
    await shell.openExternal(page === 'download' ? info.downloadUrl : info.homeUrl)
  })
  handle('connections:openPage', async (id, page) => {
    if (!isConnectionId(id)) return
    const info = connectionInfo(id)
    // Only the registry's own pages: the renderer can't open arbitrary links through here.
    await shell.openExternal(page === 'token' ? info.tokenUrl : info.homeUrl)
  })
}

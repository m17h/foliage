/**
 * Preload bridge. Runs sandboxed; exposes a minimal, allow-listed IPC surface
 * to the renderer as `window.bridge`. No Node APIs leak into the page.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  IPC_EVENT_CHANNELS,
  IPC_INVOKE_CHANNELS,
  IPC_SEND_CHANNELS,
  type IpcBridge,
} from '@shared/ipc'

const invokeChannels = new Set<string>(IPC_INVOKE_CHANNELS)
const eventChannels = new Set<string>(IPC_EVENT_CHANNELS)
const sendChannels = new Set<string>(IPC_SEND_CHANNELS)

const bridge: IpcBridge = {
  invoke(channel, ...args) {
    if (!invokeChannels.has(channel)) {
      return Promise.reject(new Error(`Blocked IPC channel: ${channel}`))
    }
    return ipcRenderer.invoke(channel, ...args)
  },
  on(channel, listener) {
    if (!eventChannels.has(channel)) throw new Error(`Blocked IPC channel: ${channel}`)
    const wrapped = (_event: IpcRendererEvent, payload: unknown) => {
      ;(listener as (payload: unknown) => void)(payload)
    }
    ipcRenderer.on(channel, wrapped)
    return () => {
      ipcRenderer.removeListener(channel, wrapped)
    }
  },
  send(channel, payload) {
    if (!sendChannels.has(channel)) throw new Error(`Blocked IPC channel: ${channel}`)
    ipcRenderer.send(channel, payload)
  },
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
}

contextBridge.exposeInMainWorld('bridge', bridge)

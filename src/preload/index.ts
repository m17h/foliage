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
/** The page's listeners by event channel (see `on`). */
const pageListeners = new Map<string, Set<(payload: unknown) => void>>()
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
    let listeners = pageListeners.get(channel)
    if (!listeners) {
      // One IPC listener per channel, shared by every page listener (many parts of the editor
      // follow `project:fileChanged`; one emitter listener each would pass Node's leak warning).
      const group = new Set<(payload: unknown) => void>()
      listeners = group
      pageListeners.set(channel, group)
      ipcRenderer.on(channel, (_event: IpcRendererEvent, payload: unknown) => {
        // A copy: a listener may unsubscribe (or subscribe another) while this runs.
        for (const each of [...group]) {
          try {
            each(payload)
          } catch (error) {
            // One failing listener does not keep the event from the others.
            console.error(`A ${channel} listener failed:`, error)
          }
        }
      })
    }
    // A wrapper per call: the same function subscribed twice is called twice and unsubscribed apart.
    const entry = (payload: unknown) => (listener as (payload: unknown) => void)(payload)
    listeners.add(entry)
    return () => {
      listeners.delete(entry)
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

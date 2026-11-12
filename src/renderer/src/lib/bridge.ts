/** Typed access to the main process. See `@shared/ipc` for every channel. */
import type { IpcBridge } from '@shared/ipc'

declare global {
  interface Window {
    bridge: IpcBridge
  }
}

export const bridge: IpcBridge = window.bridge

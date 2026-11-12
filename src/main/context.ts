/**
 * Shared main-process plumbing: the main window handle and typed wrappers
 * around Electron IPC. Feature modules use these instead of touching
 * `ipcMain` / `webContents` directly so every channel stays type checked
 * against `@shared/ipc`.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import type {
  IpcEventChannel,
  IpcEventMap,
  IpcInvokeChannel,
  IpcInvokeMap,
  IpcSendChannel,
  IpcSendMap,
} from '@shared/ipc'

let mainWindow: BrowserWindow | null = null

export function setMainWindow(window: BrowserWindow | null): void {
  mainWindow = window
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/** Registers the handler for a renderer -> main request channel. */
export function handle<C extends IpcInvokeChannel>(
  channel: C,
  handler: (
    ...args: IpcInvokeMap[C]['args']
  ) => IpcInvokeMap[C]['result'] | Promise<IpcInvokeMap[C]['result']>,
): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const window = getMainWindow()
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('IPC is only available to the editor main frame.')
    }
    return handler(...(args as IpcInvokeMap[C]['args']))
  })
}

/** Listens to a renderer -> main fire-and-forget channel. */
export function listen<C extends IpcSendChannel>(
  channel: C,
  listener: (payload: IpcSendMap[C]) => void,
): void {
  ipcMain.on(channel, (event, payload) => {
    const window = getMainWindow()
    if (window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame) {
      listener(payload as IpcSendMap[C])
    }
  })
}

/** Pushes an event to the renderer. Silently dropped when no window exists. */
export function emit<C extends IpcEventChannel>(channel: C, payload: IpcEventMap[C]): boolean {
  const window = getMainWindow()
  if (!window || window.webContents.isDestroyed()) return false
  try {
    window.webContents.send(channel, payload)
    return true
  } catch {
    return false
  }
}

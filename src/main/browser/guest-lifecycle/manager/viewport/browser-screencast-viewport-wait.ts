import { randomUUID } from 'node:crypto'
import { ipcMain } from 'electron'
import {
  BROWSER_SCREENCAST_VIEWPORT_CHANNEL,
  BROWSER_SCREENCAST_VIEWPORT_READY_CHANNEL
} from '../../../../../shared/browser/runtime/runtime-browser-screencast-contracts'

export function sendScreencastViewportAndWaitReady(
  renderer: Electron.WebContents,
  browserPageId: string,
  size: { width: number; height: number },
  waitMs: number
): Promise<boolean> {
  const token = randomUUID()
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (delivered: boolean): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      ipcMain.removeListener(BROWSER_SCREENCAST_VIEWPORT_READY_CHANNEL, onReady)
      if (!renderer.isDestroyed()) {
        renderer.removeListener('destroyed', onDestroyed)
      }
      resolve(delivered)
    }
    const onDestroyed = (): void => finish(false)
    const onReady = (event: Electron.IpcMainEvent, reply: unknown): void => {
      if (
        event.sender.id === renderer.id &&
        reply !== null &&
        typeof reply === 'object' &&
        'token' in reply &&
        reply.token === token
      ) {
        finish(true)
      }
    }
    const timer = setTimeout(() => finish(true), waitMs)
    ipcMain.on(BROWSER_SCREENCAST_VIEWPORT_READY_CHANNEL, onReady)
    renderer.once('destroyed', onDestroyed)
    try {
      renderer.send(BROWSER_SCREENCAST_VIEWPORT_CHANNEL, { browserPageId, size, token })
    } catch {
      finish(false)
    }
  })
}

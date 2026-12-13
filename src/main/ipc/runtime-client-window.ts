import { BrowserWindow, ipcMain } from 'electron'
import { isTrustedUIRenderer } from './ui'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { desktopWindowId } from '../window/native-windows/desktop-renderer-registry'
import { markNativeDesktopNotifierReady } from '../window/native-windows/native-desktop-notifiers'
import { openNativeDesktopWindow } from '../window/native-windows/native-desktop-windows'
import type { RuntimeClientWindowOpenResult } from '../../shared/app-lifecycle/windows/runtime-client-window-open-result'

export function registerRuntimeClientWindowHandlers(): void {
  ipcMain.removeHandler?.('window:openRuntimeClientWindow')
  ipcMain.handle(
    'window:openRuntimeClientWindow',
    async (event, args: unknown): Promise<RuntimeClientWindowOpenResult> => {
      if (!isTrustedUIRenderer(event.sender)) {
        return { ok: false, reason: 'untrusted_sender' }
      }
      const worktreeId =
        args && typeof args === 'object' && 'worktreeId' in args ? args.worktreeId : undefined
      const result = await openNativeDesktopWindow(
        typeof worktreeId === 'string' && worktreeId ? { worktreeId } : undefined
      )
      // Why not the window: a BrowserWindow cannot cross IPC, and the renderer only needs the outcome.
      return result.ok ? { ok: true } : { ok: false, reason: result.reason }
    }
  )
}

export function registerNativeDesktopNotifierReadyIpc(runtime: OrcaRuntimeService): void {
  // Why: a native window multiplexes one runtime across many renderers; only an explicit ping
  // proves this one's notifier listeners are mounted (did-finish-load can precede them).
  ipcMain.handle('runtime:notifierReady', (event): void => {
    if (event.senderFrame !== event.sender.mainFrame) {
      return
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window && desktopWindowId(event.sender)) {
      markNativeDesktopNotifierReady(runtime, window.id)
    }
  })
}

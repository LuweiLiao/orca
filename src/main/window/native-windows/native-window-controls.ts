import { ipcMain, Menu, type BrowserWindow, type IpcMainEvent } from 'electron'
import type { TitleBarOverlayColors } from '../presentation/window-title-bar-overlay'

const windows = new Map<number, BrowserWindow>()
const isMaximizedChannel = 'window:isMaximized'

export function installNativeWindowControls(args: {
  window: BrowserWindow
  requestClose: () => void
  confirmClose: () => void
  syncWindowChrome: (zoomFactor: number, colors?: TitleBarOverlayColors) => void
}): () => void {
  const { window } = args
  const renderer = window.webContents
  const rendererId = renderer.id
  const ownsEvent = (event: IpcMainEvent): boolean =>
    !window.isDestroyed() && event.sender === renderer
  const minimize = (event: IpcMainEvent): void => {
    if (ownsEvent(event)) {
      window.minimize()
    }
  }
  const maximize = (event: IpcMainEvent): void => {
    if (!ownsEvent(event)) {
      return
    }
    if (window.isMaximized()) {
      window.unmaximize()
    } else {
      window.maximize()
    }
  }
  const requestClose = (event: IpcMainEvent): void => {
    if (ownsEvent(event)) {
      args.requestClose()
    }
  }
  const confirmClose = (event: IpcMainEvent): void => {
    if (ownsEvent(event)) {
      args.confirmClose()
    }
  }
  const syncWindowChrome = (
    event: IpcMainEvent,
    zoomFactor: number,
    colors?: TitleBarOverlayColors
  ): void => {
    if (ownsEvent(event) && Number.isFinite(zoomFactor) && zoomFactor > 0) {
      const validColors = colors && typeof colors === 'object' ? colors : undefined
      args.syncWindowChrome(zoomFactor, validColors)
    }
  }
  const popupMenu = (event: IpcMainEvent): void => {
    if (ownsEvent(event)) {
      Menu.getApplicationMenu()?.popup({ window })
    }
  }
  windows.set(rendererId, window)
  ipcMain.removeHandler(isMaximizedChannel)
  ipcMain.handle(isMaximizedChannel, (event) => {
    const target = windows.get(event.sender.id)
    return Boolean(
      target && !target.isDestroyed() && target.webContents === event.sender && target.isMaximized()
    )
  })
  ipcMain.on('window:minimize', minimize)
  ipcMain.on('window:maximize', maximize)
  ipcMain.on('window:request-close', requestClose)
  ipcMain.on('window:confirm-close', confirmClose)
  ipcMain.on('ui:sync-window-chrome', syncWindowChrome)
  ipcMain.on('menu:popup', popupMenu)

  return () => {
    ipcMain.removeListener('window:minimize', minimize)
    ipcMain.removeListener('window:maximize', maximize)
    ipcMain.removeListener('window:request-close', requestClose)
    ipcMain.removeListener('window:confirm-close', confirmClose)
    ipcMain.removeListener('ui:sync-window-chrome', syncWindowChrome)
    ipcMain.removeListener('menu:popup', popupMenu)
    if (windows.get(rendererId) === window) {
      windows.delete(rendererId)
    }
    if (windows.size === 0) {
      ipcMain.removeHandler(isMaximizedChannel)
    }
  }
}

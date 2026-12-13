import type { BrowserWindow, Rectangle } from 'electron'

/** Windows applies a restored native window's frame size once short; correct by the difference. */
export function restoreWindowsNativeWindowBounds(
  mainWindow: BrowserWindow,
  savedBounds: Rectangle | undefined,
  windowId: string | undefined
): void {
  if (!windowId || !savedBounds || process.platform !== 'win32') {
    return
  }
  mainWindow.setBounds(savedBounds)
  const restored = mainWindow.getBounds()
  if (restored.width !== savedBounds.width || restored.height !== savedBounds.height) {
    mainWindow.setBounds({
      ...savedBounds,
      width: savedBounds.width * 2 - restored.width,
      height: savedBounds.height * 2 - restored.height
    })
  }
}

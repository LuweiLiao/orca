import { app } from 'electron'

/** Whether this build may check for, download, or install releases. */
export function isUpdaterActive(): boolean {
  // Undeclared outside electron-vite builds, where a bare read throws.
  const disabled = typeof ORCA_AUTO_UPDATE_DISABLED !== 'undefined' && ORCA_AUTO_UPDATE_DISABLED
  return app.isPackaged && !disabled
}

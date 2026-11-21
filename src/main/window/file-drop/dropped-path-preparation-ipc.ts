import { app, ipcMain, type BrowserWindow, type WebContents } from 'electron'
import type {
  PrepareDroppedPathsRequest,
  PreparedDroppedPaths
} from '../../../shared/file-import/native-file-drop-preparation'
import type { DroppedPathPreparationDeps } from './dropped-path-preparation'

type DroppedPathPreparer = (
  request: PrepareDroppedPathsRequest
) => PreparedDroppedPaths | Promise<PreparedDroppedPaths>

type WindowPreparation = {
  getPreparer: () => Promise<DroppedPathPreparer>
  isGone: () => boolean
}

const preparations = new Map<WebContents, WindowPreparation>()

export function registerDroppedPathPreparation(
  mainWindow: BrowserWindow,
  localChatAttachmentStore?: DroppedPathPreparationDeps['localChatAttachmentStore']
): void {
  const prepareChannel = 'fs:prepareDroppedPaths'
  const mainWebContents = mainWindow.webContents
  const isWindowGone = (): boolean => mainWindow.isDestroyed() || mainWebContents.isDestroyed()
  ipcMain.removeHandler(prepareChannel)
  let preparePromise: Promise<DroppedPathPreparer> | null = null
  const getPreparer = (): Promise<DroppedPathPreparer> => {
    if (!preparePromise) {
      preparePromise = Promise.all([
        import('./dropped-path-preparation'),
        import('./dragged-temp-file-copy'),
        import('./darwin-user-temp-dir'),
        import('../../ipc/renderer-requests/renderer-lifetime-abort')
      ]).then(
        ([
          { createDroppedPathPreparationQueue, windowDragTempCopyLane },
          { getDragTempCopyRoot },
          { getDarwinUserTempDir },
          { abortWhenRendererGone }
        ]) =>
          createDroppedPathPreparationQueue(
            {
              platform: process.platform,
              localChatAttachmentStore,
              getCopyEnvironment: async () => ({
                platform: process.platform,
                sourceTempRoot: await getDarwinUserTempDir(),
                copyRoot: getDragTempCopyRoot(app.getPath('temp'))
              }),
              watchRenderer: () => abortWhenRendererGone(mainWebContents)
            },
            windowDragTempCopyLane
          )
      )
    }
    return preparePromise
  }
  const entry: WindowPreparation = { getPreparer, isGone: isWindowGone }
  preparations.set(mainWebContents, entry)
  const prepareHandler = async (
    event: Electron.IpcMainInvokeEvent,
    args: unknown
  ): Promise<PreparedDroppedPaths> => {
    const owner = preparations.get(event.sender)
    if (!owner || owner.isGone()) {
      throw new Error('Dropped paths must come from the owning window')
    }
    if (!isPrepareDroppedPathsRequest(args)) {
      throw new Error('Invalid dropped paths request')
    }
    const { createRejectedNativeFileDropPayload, validateNativeFileDropPaths } =
      await import('../../../shared/file-import/native-file-drop')
    const validation = validateNativeFileDropPaths(args.paths)
    if (validation.status === 'rejected') {
      return {
        paths: [],
        failures: [createRejectedNativeFileDropPayload(validation)]
      }
    }
    const { approveUncPathsForSession } =
      await import('../../ipc/filesystem/access/unc-host-approval')
    approveUncPathsForSession(args.paths)
    const prepare = await owner.getPreparer()
    return prepare(args)
  }
  ipcMain.handle(prepareChannel, prepareHandler)
  mainWindow.on('closed', () => {
    // Why: an old window closing late must not remove the replacement window's handler.
    if (preparations.get(mainWebContents) === entry) {
      preparations.delete(mainWebContents)
    }
    if (preparations.size === 0) {
      ipcMain.removeHandler(prepareChannel)
    }
  })
}

function isPrepareDroppedPathsRequest(value: unknown): value is PrepareDroppedPathsRequest {
  return (
    !!value &&
    typeof value === 'object' &&
    'consumer' in value &&
    (value.consumer === 'agent' ||
      value.consumer === 'main-reader' ||
      value.consumer === 'local-chat') &&
    'paths' in value &&
    Array.isArray(value.paths) &&
    value.paths.every((path: unknown) => typeof path === 'string')
  )
}

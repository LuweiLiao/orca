import { webContents } from 'electron'
import type {
  BrowserDownloadFinishedEvent,
  BrowserDownloadProgressEvent
} from '../../../../../shared/browser/guest-lifecycle/browser-guest-events'
import type { BrowserClientDownloadRoute } from '../../../client-hosts/file-transfers/browser-client-download-routing'

export type BrowserDownloadDoneState = 'completed' | 'cancelled' | 'interrupted'

export type ActiveDownload = {
  downloadId: string
  guestWebContentsId: number
  browserTabId: string | null
  rendererWebContentsId: number | null
  deferredRendererId?: number | null
  lastViewerId?: number
  waitingViewers?: Map<string, (download: BrowserDownloadFinishedEvent) => void>
  claimCommitting?: boolean
  origin: string
  filename: string
  totalBytes: number | null
  mimeType: string | null
  item: Electron.DownloadItem
  savePath: string
  reservationKey: string | null
  clientRoute: BrowserClientDownloadRoute | null
  remoteDestination: BrowserDownloadFinishedEvent['remoteDestination']
  claimLabel: string | null
  receivedBytes: number
  transientState: BrowserDownloadProgressEvent['state']
  terminalEvent: BrowserDownloadFinishedEvent | null
  startedSent: boolean
  cleanup: (() => void) | null
  onFinished: ((event: BrowserDownloadFinishedEvent) => void) | null
}

export function downloadReceivedBytes(item: Electron.DownloadItem): number {
  try {
    return Math.max(0, item.getReceivedBytes())
  } catch {
    return 0
  }
}

/** The renderer that owns a download, else the page's current one; null once it is gone. */
export function liveDownloadRenderer(
  owner: number | null | undefined,
  pageRenderer: () => Electron.WebContents | null | undefined
): Electron.WebContents | null {
  const renderer = owner == null ? pageRenderer() : webContents.fromId(owner)
  return renderer && !renderer.isDestroyed() ? renderer : null
}

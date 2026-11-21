import { randomUUID } from 'node:crypto'
import { noteViewportOnlyDebuggerAttach } from '../../../cdp/debugger/electron-debugger-lease'
import { changeOffscreenPageViewport } from '../../../backends/offscreen-page-viewport-capture-gate'
import { ipcMain, webContents } from 'electron'
import {
  BROWSER_ANNOTATION_VIEWPORT_BRIDGE_WORLD_ID,
  buildBrowserAnnotationViewportBridgeScript
} from '../../../../../shared/browser/annotations/browser-annotation-viewport-bridge'
import type { BrowserAnnotationViewportBridgeOptions } from '../../../../../shared/browser/annotations/browser-annotation-viewport-bridge'
import type { BrowserViewportOverride } from '../../../../../shared/browser/workspaces/browser-workspace-types'
import {
  BROWSER_SCREENCAST_VIEWPORT_CHANNEL,
  BROWSER_SCREENCAST_VIEWPORT_READY_CHANNEL
} from '../../../../../shared/browser/runtime/runtime-browser-screencast-contracts'
import {
  bumpGuestDeviceMetricsEpoch,
  sendGuestCdpCommand
} from '../../../cdp/debugger/guest-cdp-command'
import { touchEmulationParams } from '../../../cdp/input/guest-touch-emulation'
import { BrowserManagerAgentViewport } from './browser-manager-agent-viewport'

// Renderer answers on the next animation frame (~16ms); cap waits for throttled or hidden windows.
const SCREENCAST_HOST_VIEWPORT_READY_TIMEOUT_MS = 250

export abstract class BrowserManagerViewport extends BrowserManagerAgentViewport {
  private readonly screencastHostViewportGenByTabId = new Map<string, number>()

  /** Sizes a webview's hosting box to an active screencast viewport so wider clients aren't cropped; null restores desktop sizing. */
  async setScreencastViewportInPane(
    browserPageId: string,
    guestWebContentsId: number,
    size: { width: number; height: number } | null,
    options?: { deadlineAt?: number; restorePreset?: boolean }
  ): Promise<boolean> {
    const renderer = this.resolveRendererForBrowserTab(browserPageId)
    if (size === null) {
      const restoreGen = this.screencastHostViewportGenByTabId.get(browserPageId) ?? 0
      if (renderer && !renderer.isDestroyed()) {
        try {
          renderer.send(BROWSER_SCREENCAST_VIEWPORT_CHANNEL, { browserPageId, size: null })
        } catch {
          // Disposed frames throw; desktop restore continues.
        }
      }
      if (options?.restorePreset) {
        await this.enqueueViewportOp(guestWebContentsId, () => {
          // Check ownership at execution time so a replacement stream cannot be clobbered by a queued restore.
          if ((this.screencastHostViewportGenByTabId.get(browserPageId) ?? 0) !== restoreGen) {
            return Promise.resolve(false)
          }
          this.screencastHostViewportGenByTabId.delete(browserPageId)
          const preset = this.viewportPresetsByGuestId.get(guestWebContentsId)
          if (preset?.guestWebContentsId !== guestWebContentsId || preset.requested === null) {
            return Promise.resolve(false)
          }
          this.viewportScrollStatesByGuestId.delete(guestWebContentsId)
          return this.doSetViewportOverrideImpl(
            browserPageId,
            preset.requested,
            guestWebContentsId,
            {
              keepUserAgent: this.agentViewportByTabId.get(browserPageId)?.keepUserAgent
            }
          )
        }).catch(() => false)
      }
      return true
    }
    this.screencastHostViewportGenByTabId.set(
      browserPageId,
      (this.screencastHostViewportGenByTabId.get(browserPageId) ?? 0) + 1
    )
    if (!renderer || renderer.isDestroyed()) {
      return false
    }
    const deadlineAt = options?.deadlineAt
    const remainingMs =
      deadlineAt === undefined ? SCREENCAST_HOST_VIEWPORT_READY_TIMEOUT_MS : deadlineAt - Date.now()
    const waitMs = Math.min(SCREENCAST_HOST_VIEWPORT_READY_TIMEOUT_MS, remainingMs)
    if (waitMs <= 0) {
      try {
        renderer.send(BROWSER_SCREENCAST_VIEWPORT_CHANNEL, { browserPageId, size })
        return true
      } catch {
        return false
      }
    }
    const token = randomUUID()
    return await new Promise<boolean>((resolve) => {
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

  protected override async enqueueViewportOp(
    guestWebContentsId: number,
    task: () => Promise<boolean>
  ): Promise<boolean> {
    const prev = this.viewportOpsByGuestId.get(guestWebContentsId) ?? Promise.resolve()
    const next = prev.catch(() => {}).then(task)
    this.viewportOpsByGuestId.set(guestWebContentsId, next)
    try {
      return await next
    } finally {
      // A later request may own the tail; deleting it would break serialization.
      if (this.viewportOpsByGuestId.get(guestWebContentsId) === next) {
        this.viewportOpsByGuestId.delete(guestWebContentsId)
      }
    }
  }

  async setAnnotationViewportBridge(
    browserTabId: string,
    options: BrowserAnnotationViewportBridgeOptions,
    resolveGuest: () => Electron.WebContents | null
  ): Promise<boolean> {
    const guest = resolveGuest()
    if (!guest) {
      return false
    }
    const key = this.annotationViewportBridgeKey(browserTabId, guest.id)
    const prev = this.annotationViewportBridgeOpsByTabId.get(key) ?? Promise.resolve()
    const next = prev
      .catch(() => {})
      .then(() => {
        // Document invalidation retires queued geometry.
        if (this.annotationViewportBridgeOpsByTabId.get(key) !== next) {
          return false
        }
        return this.doSetAnnotationViewportBridgeImpl(options, resolveGuest)
      })
    this.annotationViewportBridgeOpsByTabId.set(key, next)
    try {
      return await next
    } finally {
      if (this.annotationViewportBridgeOpsByTabId.get(key) === next) {
        this.annotationViewportBridgeOpsByTabId.delete(key)
      }
    }
  }

  // Resolve after queueing: document and browsing guests may have changed while this op waited.
  protected async doSetAnnotationViewportBridgeImpl(
    options: BrowserAnnotationViewportBridgeOptions,
    resolveGuest: () => Electron.WebContents | null
  ): Promise<boolean> {
    // The resolver owns stale cleanup; a healthy guest with mismatched ownership must stay alive.
    const guest = resolveGuest()
    if (!guest || guest.isDestroyed()) {
      return false
    }

    try {
      // Isolate the bridge token from page scripts.
      await guest.executeJavaScriptInIsolatedWorld(
        BROWSER_ANNOTATION_VIEWPORT_BRIDGE_WORLD_ID,
        [{ code: buildBrowserAnnotationViewportBridgeScript(options) }],
        false
      )
      return true
    } catch {
      return false
    }
  }

  protected override async doSetViewportOverrideImpl(
    browserTabId: string,
    override: BrowserViewportOverride | null,
    expectedWebContentsId: number | undefined,
    { errors, keepUserAgent }: { errors?: string[]; keepUserAgent?: boolean } = {}
  ): Promise<boolean> {
    if (
      expectedWebContentsId === undefined ||
      !this.isRegisteredPageGuest(browserTabId, expectedWebContentsId)
    ) {
      errors?.push('The page was replaced or closed')
      return false
    }
    const webContentsId = expectedWebContentsId
    const guest = webContents.fromId(webContentsId)
    if (!guest || guest.isDestroyed()) {
      this.selectGuestForEvent(webContentsId)
      this.unregisterGuest(browserTabId)
      errors?.push('The page was closed')
      return false
    }

    try {
      if (!guest.debugger.isAttached()) {
        if (override === null) {
          this.recordAppliedViewportOverride(browserTabId, webContentsId, null)
          if (!this.hasTabIdentityOverrideWork(guest, this.resolveTabNavigationUrl(guest))) {
            return true
          }
        }
        guest.debugger.attach('1.3')
        noteViewportOnlyDebuggerAttach(guest)
        this.invalidateGuestMemoryProtection(guest)
      }
    } catch (err) {
      console.warn('[browser-manager] setViewportOverride: failed to attach debugger', {
        browserTabId,
        webContentsId,
        error: err instanceof Error ? err.message : String(err)
      })
      errors?.push(err instanceof Error ? err.message : String(err))
      return false
    }

    const dbg = guest.debugger
    const step = (name: string, send: () => Promise<unknown>): Promise<boolean> =>
      this.runViewportEmulationStep(browserTabId, name, send, errors)
    const metricsApplied = await step('device metrics', () =>
      override
        ? sendGuestCdpCommand(guest, 'Emulation.setDeviceMetricsOverride', {
            width: override.width,
            height: override.height,
            deviceScaleFactor: override.deviceScaleFactor,
            mobile: override.mobile
          })
        : (() => {
            bumpGuestDeviceMetricsEpoch(guest)
            return changeOffscreenPageViewport(guest, () =>
              dbg.sendCommand('Emulation.clearDeviceMetricsOverride', {})
            )
          })()
    )
    // Record before awaiting again so a later detach cannot be overwritten by stale applied metrics.
    // A kept device user agent stays the page's identity, so Orca's mobile one must not follow.
    if (!this.isRegisteredPageGuest(browserTabId, webContentsId)) {
      return false
    }
    if (metricsApplied) {
      this.recordAppliedViewportOverride(
        browserTabId,
        webContentsId,
        keepUserAgent ? null : override
      )
    }
    const touchApplied = await step('touch emulation', () =>
      dbg.sendCommand(
        'Emulation.setTouchEmulationEnabled',
        touchEmulationParams(override?.mobile === true)
      )
    )
    if (!this.isRegisteredPageGuest(browserTabId, webContentsId)) {
      return false
    }
    // Match identity to accepted device metrics even when the requested preset fails.
    const identityApplied =
      keepUserAgent ||
      (await step('identity', () =>
        this.retargetTabIdentity(guest, this.resolveTabNavigationUrl(guest))
      ))
    return (
      metricsApplied &&
      touchApplied &&
      identityApplied &&
      this.isRegisteredPageGuest(browserTabId, webContentsId)
    )
  }

  private async runViewportEmulationStep(
    browserTabId: string,
    step: string,
    send: () => Promise<unknown>,
    errors?: string[]
  ): Promise<boolean> {
    try {
      if ((await send()) !== false) {
        return true
      }
      errors?.push(`Could not apply the page's ${step}`)
      return false
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[browser-manager] setViewportOverride: ${step} failed`, {
        browserTabId,
        error: message
      })
      errors?.push(message)
      return false
    }
  }
}

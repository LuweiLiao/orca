import { isTrustedBrowserRenderer } from '../../../ipc/browser/browser-renderer-trust'
// oxlint-disable-next-line import/no-cycle -- browser subsystem singleton hub (browserManager); breaking it needs DI and test-mock updates, left for a human
import { setupGuestContextMenu } from '../input/browser-guest-context-menu'
import { setupGrabShortcutForwarding } from '../input/shortcuts/browser-guest-grab-shortcuts'
import { setupGuestMouseWheelZoomForwarding } from '../input/browser-guest-wheel-zoom'
import { setupGuestShortcutForwarding } from '../input/shortcuts/browser-guest-shortcut-forwarding'
import { setupGuestTargetUrlForwarding } from '../input/browser-guest-target-url'
import {
  canHistorySwipeNavigate,
  routeHistorySwipe,
  trackHistorySwipe
} from '../input/history-swipe-tracking'
import { isAgentInjectingInput } from '../../cdp/input/agent-input-injection'
import { BrowserManagerGrab } from './grab/browser-manager-grab'

export abstract class BrowserManagerBindings extends BrowserManagerGrab {
  protected setupContextMenu(browserTabId: string, guest: Electron.WebContents): void {
    this.contextMenuCleanupByTabId.set(
      browserTabId,
      setupGuestContextMenu({
        browserTabId,
        guest,
        resolveRenderer: () => this.getRendererContextForGuest(guest.id)?.renderer ?? null
      })
    )
  }

  protected setupGrabShortcut(browserTabId: string, guest: Electron.WebContents): void {
    const previousCleanup = this.grabShortcutCleanupByTabId.get(browserTabId)
    if (previousCleanup) {
      previousCleanup()
      this.grabShortcutCleanupByTabId.delete(browserTabId)
    }

    this.grabShortcutCleanupByTabId.set(
      browserTabId,
      setupGrabShortcutForwarding({
        browserTabId,
        guest,
        resolveRenderer: () => this.getRendererContextForGuest(guest.id)?.renderer ?? null,
        hasActiveGrabOp: (tabId) => this.hasActiveGrabOp(tabId),
        getKeybindings: () => this.settingsResolver?.().keybindings,
        isCurrentGuest: () =>
          this.getAuthorizedGuest(
            browserTabId,
            this.rendererWebContentsIdByTabId.get(browserTabId) ?? -1
          ) === guest
      })
    )
  }

  protected setupShortcutForwarding(browserTabId: string, guest: Electron.WebContents): void {
    const previousCleanup = this.shortcutForwardingCleanupByTabId.get(browserTabId)
    if (previousCleanup) {
      previousCleanup()
      this.shortcutForwardingCleanupByTabId.delete(browserTabId)
    }

    const resolveRenderer = (): Electron.WebContents | null =>
      this.getRendererContextForGuest(guest.id)?.renderer ?? null
    const cleanupShortcuts = setupGuestShortcutForwarding({
      browserTabId,
      guest,
      resolveRenderer,
      isLocalRenderer: isTrustedBrowserRenderer,
      shouldForwardDictationShortcut: () => this.shouldForwardDictationShortcut?.() ?? false,
      isMobileEmulatorEnabled: () => this.settingsResolver?.().mobileEmulatorEnabled !== false,
      getKeybindings: () => this.settingsResolver?.().keybindings,
      getFloatingWorkspaceShortcutsActive: () => this.getFloatingWorkspaceShortcutsActive(),
      resolveWorktreeId: (tabId) => this.worktreeIdByTabId.get(tabId) ?? null,
      resolveWorkspaceId: (tabId) => this.workspaceIdByPageId.get(tabId) ?? null
    })
    const cleanupHistorySwipe = trackHistorySwipe({
      contents: guest,
      isSuppressed: () =>
        isAgentInjectingInput(guest) || this.isViewportPresetActive(browserTabId, guest.id),
      canNavigate: (direction) =>
        canHistorySwipeNavigate(resolveRenderer(), direction, {
          guest,
          browserPageId: browserTabId
        }),
      onUpdate: (update) =>
        routeHistorySwipe(resolveRenderer(), update, {
          guest,
          browserPageId: browserTabId
        })
    })
    this.shortcutForwardingCleanupByTabId.set(browserTabId, () => {
      cleanupShortcuts()
      cleanupHistorySwipe()
    })
  }

  protected setupMouseWheelZoomForwarding(browserTabId: string, guest: Electron.WebContents): void {
    const previousCleanup = this.mouseWheelZoomCleanupByTabId.get(browserTabId)
    if (previousCleanup) {
      previousCleanup()
      this.mouseWheelZoomCleanupByTabId.delete(browserTabId)
    }

    this.mouseWheelZoomCleanupByTabId.set(
      browserTabId,
      setupGuestMouseWheelZoomForwarding({
        browserTabId,
        guest,
        resolveRenderer: () => this.getRendererContextForGuest(guest.id)?.renderer ?? null,
        isViewportPresetActive: () => this.isViewportPresetActive(browserTabId, guest.id),
        canViewportScroll: (mouse) => this.canViewportScroll(guest.id, mouse),
        onViewportWheelConsumed: (deltaX, deltaY) =>
          this.recordViewportScrollDelta(guest.id, deltaX, deltaY)
      })
    )
  }

  protected setupTargetUrlForwarding(browserTabId: string, guest: Electron.WebContents): void {
    this.targetUrlCleanupByTabId.get(browserTabId)?.()
    this.targetUrlCleanupByTabId.set(
      browserTabId,
      setupGuestTargetUrlForwarding({
        browserTabId,
        guest,
        resolveRenderer: () => this.getRendererContextForGuest(guest.id)?.renderer ?? null
      })
    )
  }
}

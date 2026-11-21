import { readBrowserGuestMetadata } from '../../browser/guest-lifecycle/navigation/browser-guest-metadata'
import { ipcMain, webContents } from 'electron'
import {
  browserCertificateTrustController,
  browserManager
} from '../../browser/guest-lifecycle/manager/browser-manager'
import { isWorkspaceDocPageId } from '../../browser/document-preview/doc-preview-guest-policy'
import { isTrustedBrowserRenderer } from './browser-renderer-trust'
import { selectTrustedBrowserRenderer } from './browser-renderer-selection'
import {
  senderGuestWebContentsId,
  unregisterSenderBrowserGuest,
  type BrowserAgentLifecycle
} from './browser-renderer-guest-unregistration'
import {
  isLiveBrowserWebContentsId,
  resolveTabRegistrationWaiters
} from './browser-tab-registration-wait'
import { registerBrowserGuestViewHandlers } from './browser-guest-view-ipc'
import { registerBrowserGuestDiscardHandlers } from './browser-guest-discard-ipc'
import {
  syncBrowserMemorySaverPolicy,
  type BrowserMemorySaverSettingsSource
} from '../../browser/guest-lifecycle/browser-memory-saver-settings-sync'
import {
  disposeLazyGrabModeStateForPage,
  registerLazyBrowserDictationHandlers,
  registerLazyBrowserGrabHandlers,
  resetLazyGrabModeState
} from './lazy-browser-grab-and-dictation-ipc'
import { registerLazyBrowserSessionProfileHandlers } from './lazy-browser-session-profile-ipc'
import type { BrowserCertificateProceedResult } from '../../../shared/browser/workspaces/browser-workspace-types'
import { cancelBrowserWebAuthnAccountRequests } from '../../browser/webauthn/browser-webauthn-account-picker'
import {
  announceRegisteredBrowserExtensionTabIfLoaded,
  recordActiveBrowserPageIfLoaded
} from '../../browser/extensions/browser-extension-runtime-hooks'
import { isBrowserClientPageGuest } from '../../browser/client-pages/lifecycle/browser-client-page-memory-registry'
import { registerLazyBrowserExtensionIpcHandlers } from './lazy-browser-extension-ipc'
import { registerBrowserPromptHandlers } from './browser-prompt-ipc'
import {
  registerBrowserPasswordsHandlers,
  type BrowserPasswordsSettingsSource
} from './browser-passwords-ipc'
import {
  registerBrowserSignInImportHandlers,
  type BrowserSignInImportSettingsSource
} from './browser-sign-in-import-ipc'

let agentBrowserBridgeRef: BrowserAgentLifecycle | null = null

export type BrowserGuestArgs = {
  browserPageId: string
  workspaceId: string
  worktreeId: string
  sessionProfileId?: string | null
  webContentsId: number
}

export function setAgentBrowserBridgeRef(bridge: BrowserAgentLifecycle | null): void {
  agentBrowserBridgeRef = bridge
}

export function registerBrowserHandlers(
  store: BrowserPasswordsSettingsSource &
    BrowserMemorySaverSettingsSource &
    BrowserSignInImportSettingsSource
): void {
  resetLazyGrabModeState()
  ipcMain.removeHandler('browser:registerGuest')
  ipcMain.removeHandler('browser:isGuestRegistered')
  ipcMain.removeHandler('browser:getGuestMetadata')
  ipcMain.removeHandler('browser:repairGuestRegistration')
  ipcMain.removeHandler('browser:unregisterGuest')
  ipcMain.removeHandler('browser:activeTabChanged')
  ipcMain.removeHandler('browser:proceedCertificate')

  const registerGuest = (
    event: Electron.IpcMainInvokeEvent,
    args: BrowserGuestArgs,
    repairPolicies: boolean
  ): boolean => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      return false
    }
    if (
      !args ||
      typeof args.browserPageId !== 'string' ||
      typeof args.workspaceId !== 'string' ||
      typeof args.worktreeId !== 'string' ||
      typeof args.webContentsId !== 'number'
    ) {
      return false
    }
    if (repairPolicies) {
      const guest = webContents.fromId(args.webContentsId)
      if (
        !guest ||
        guest.isDestroyed() ||
        guest.getType() !== 'webview' ||
        guest.hostWebContents?.id !== event.sender.id
      ) {
        return false
      }
      browserManager.attachGuestPolicies(guest)
    }
    // Guest process swaps require retiring the old proxy; the next command recreates it.
    const previousWcId = browserManager.getGuestWebContentsId(args.browserPageId)
    const registered = browserManager.registerGuest({
      ...args,
      rendererWebContentsId: event.sender.id
    })
    if (!registered) {
      return false
    }
    // A peer native window mounting the same page adds a guest; it is not a process swap.
    if (
      agentBrowserBridgeRef &&
      previousWcId !== null &&
      previousWcId !== args.webContentsId &&
      browserManager.getTabIdForWebContentsId(previousWcId) !== args.browserPageId
    ) {
      agentBrowserBridgeRef.onProcessSwap(args.browserPageId, args.webContentsId, previousWcId)
    }
    resolveTabRegistrationWaiters(args.browserPageId, args.worktreeId)
    announceRegisteredBrowserExtensionTabIfLoaded(args.browserPageId, args.webContentsId)
    return true
  }

  ipcMain.handle('browser:registerGuest', (event, args: BrowserGuestArgs) =>
    registerGuest(event, args, false)
  )

  ipcMain.handle(
    'browser:getGuestMetadata',
    (event, args: { browserPageId: string; webContentsId: number }) => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.webContentsId !== 'number' ||
        typeof args.browserPageId !== 'string'
      ) {
        return undefined
      }
      const guest = webContents.fromId(args.webContentsId)
      if (!guest || guest.isDestroyed()) {
        return null
      }
      if (
        guest.hostWebContents?.id !== event.sender.id ||
        browserManager.getGuestWebContentsIdForRenderer(args.browserPageId, event.sender.id) !==
          guest.id
      ) {
        return undefined
      }
      return readBrowserGuestMetadata(guest)
    }
  )

  // Block SSH webview mounting until its proxy-verified partition is ready.
  ipcMain.handle(
    'browser:prepareSshWorkspacePartition',
    async (
      event,
      args: {
        targetId?: unknown
        browserProfileId?: unknown
        skipProbe?: unknown
        expectedSshTargetGeneration?: unknown
      }
    ) => {
      // Preparation can evict cookie jars; require a trusted renderer and registered target.
      if (!isTrustedBrowserRenderer(event.sender)) {
        throw new Error('browser_local_route_renderer_untrusted')
      }
      if (typeof args?.targetId !== 'string' || args.targetId.length === 0) {
        throw new Error('browser_local_route_target_invalid')
      }
      const { getSshConnectionStore } = await import('../ssh/ssh')
      const { requireLocalSshBrowserRouteTarget } =
        await import('../../browser/routing/local-host-partitions/local-ssh-browser-route')
      requireLocalSshBrowserRouteTarget(
        getSshConnectionStore()?.getTarget(args.targetId),
        args.expectedSshTargetGeneration
      )
      const { prepareLocalSshBrowserPartition } =
        await import('../../browser/routing/local-host-partitions/local-ssh-browser-partitions')
      return prepareLocalSshBrowserPartition({
        targetId: args.targetId,
        browserProfileId:
          typeof args.browserProfileId === 'string' && args.browserProfileId.length > 0
            ? args.browserProfileId
            : 'default',
        skipProbe: args.skipProbe === true
      })
    }
  )

  ipcMain.handle('browser:repairGuestRegistration', (event, args: BrowserGuestArgs) =>
    registerGuest(event, args, true)
  )

  ipcMain.handle(
    'browser:isGuestRegistered',
    (event, args: { browserPageId?: unknown; webContentsId?: unknown }): boolean => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.browserPageId !== 'string' ||
        typeof args.webContentsId !== 'number'
      ) {
        return false
      }
      return (
        browserManager.getGuestWebContentsIdForRenderer(args.browserPageId, event.sender.id) ===
          args.webContentsId && isLiveBrowserWebContentsId(args.webContentsId)
      )
    }
  )

  ipcMain.handle(
    'browser:unregisterGuest',
    (event, args: { browserPageId: string; webContentsId?: number; replacement?: boolean }) => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return false
      }
      // Documents withdraw by grant revocation; dropping their intent here could silently settle an unarmed grab.
      if (typeof args?.browserPageId !== 'string' || isWorkspaceDocPageId(args.browserPageId)) {
        return false
      }
      // A native renderer may only unregister its own guest, never a peer window's.
      if (!unregisterSenderBrowserGuest(event.sender, args, agentBrowserBridgeRef)) {
        return false
      }
      disposeLazyGrabModeStateForPage(args.browserPageId)
      return true
    }
  )

  registerBrowserPromptHandlers()

  ipcMain.handle(
    'browser:proceedCertificate',
    (
      event,
      args: { browserPageId?: unknown; challengeId?: unknown }
    ): BrowserCertificateProceedResult => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.browserPageId !== 'string' ||
        typeof args.challengeId !== 'string'
      ) {
        return { ok: false, reason: 'missing' }
      }
      return browserCertificateTrustController.proceed(
        args.browserPageId,
        args.challengeId,
        senderGuestWebContentsId(event.sender, args.browserPageId)
      )
    }
  )

  // Keep agent commands aligned with the tab the user selected.
  ipcMain.handle('browser:activeTabChanged', (event, args: { browserPageId: string }) => {
    // Explicit activation: this is the one path that may move the shared selection cursor.
    if (!selectTrustedBrowserRenderer(event.sender) || typeof args?.browserPageId !== 'string') {
      return false
    }
    // Why before the bridge check: extensions need the active tab even when no agent bridge exists.
    recordActiveBrowserPageIfLoaded(args.browserPageId)
    if (!agentBrowserBridgeRef) {
      return false
    }
    const wcId = browserManager.getGuestWebContentsId(args.browserPageId)
    // Why skip client-hosted pages: they belong to a paired server, never this desktop's local bridge.
    if (wcId !== null && !isBrowserClientPageGuest(args.browserPageId, wcId)) {
      // Update worktree-scoped active state as well as the global guest.
      agentBrowserBridgeRef.onTabChanged(
        wcId,
        browserManager.getWorktreeIdForTab(args.browserPageId)
      )
    }
    return true
  })

  registerBrowserGuestViewHandlers()
  registerBrowserGuestDiscardHandlers()
  syncBrowserMemorySaverPolicy(store)
  registerLazyBrowserDictationHandlers()

  registerLazyBrowserGrabHandlers()

  registerLazyBrowserSessionProfileHandlers()

  registerLazyBrowserExtensionIpcHandlers()
  registerBrowserPasswordsHandlers(store)
  registerBrowserSignInImportHandlers(store)
}

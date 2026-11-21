import { webContents } from 'electron'
import { BROWSER_AGENT_VIEWPORT_CHANNEL } from '../../../../../shared/browser/automation/browser-agent-activity-contract'
import type {
  BrowserViewportOverride,
  BrowserViewportScrollState
} from '../../../../../shared/browser/workspaces/browser-workspace-types'

type ViewportPresetState = {
  guestWebContentsId: number
  requested: BrowserViewportOverride | null
  /** Metrics Chromium accepted for this guest, independent of the requested preset. */
  applied: BrowserViewportOverride | null
}

export type HeldAgentViewport = {
  override: BrowserViewportOverride
  /** The guest's session when it was set; another session (SSH route, profile) is another page. */
  session: Electron.Session
  /** `set device` keeps agent-browser's device user agent instead of Orca's. */
  keepUserAgent: boolean
}

export abstract class BrowserManagerViewportScrollState {
  protected readonly webContentsIdByTabId = new Map<string, number>()
  protected readonly tabIdByWebContentsId = new Map<number, string>()
  protected readonly rendererWebContentsIdByTabId = new Map<string, number>()
  // Panning follows requested metrics; identity follows applied metrics, both fenced to one guest.
  protected readonly viewportPresetsByGuestId = new Map<number, ViewportPresetState>()
  protected readonly viewportScrollStatesByGuestId = new Map<number, BrowserViewportScrollState>()
  // Main alone owns an agent's size, which outlives loads and guest swaps; renderers mirror it.
  protected readonly agentViewportByTabId = new Map<string, HeldAgentViewport>()
  // The pane's own last request, which an agent's reset restores.
  protected readonly paneViewportByTabId = new Map<string, BrowserViewportOverride | null>()
  protected readonly transientAgentViewportTabIds = new Set<string>() // Unheld; cleared on load.

  /** Holds (or with null drops) an agent's size and tells the page's renderer, its mirror. */
  protected setHeldAgentViewport(browserTabId: string, held: HeldAgentViewport | null): void {
    if (held) {
      this.agentViewportByTabId.set(browserTabId, held)
    } else if (!this.agentViewportByTabId.delete(browserTabId)) {
      return
    }
    this.sendHeldAgentViewport(browserTabId, held?.override ?? null)
  }

  /** Also resent on a held page's loads, so a reloaded renderer's empty mirror catches up. */
  protected sendHeldAgentViewport(
    browserTabId: string,
    override: BrowserViewportOverride | null
  ): void {
    try {
      this.resolveRendererForBrowserTab(browserTabId)?.send(BROWSER_AGENT_VIEWPORT_CHANNEL, {
        browserPageId: browserTabId,
        override
      })
    } catch {
      // Disposed frames throw; the next load's reapply sends it again.
    }
  }

  /** Offscreen guests have no pane to reapply on load; a swapped-in one gets the held size here. */
  protected onOffscreenGuestRegistered(_browserTabId: string, _guestWebContentsId: number): void {}

  protected isViewportPresetActive(browserTabId: string, guestWebContentsId: number): boolean {
    const state = this.viewportPresetsByGuestId.get(guestWebContentsId)
    return this.isRegisteredPageGuest(browserTabId, guestWebContentsId) && state?.requested != null
  }

  protected isRegisteredPageGuest(browserTabId: string, guestId: number): boolean {
    return this.tabIdByWebContentsId.get(guestId) === browserTabId
  }

  protected abstract guestIdForRenderer(pageId: string, rendererId: number): number | undefined

  setViewportScrollState(
    browserTabId: string,
    rendererWebContentsId: number,
    state: BrowserViewportScrollState
  ): void {
    if (
      ![state.scrollLeft, state.scrollTop, state.maxScrollLeft, state.maxScrollTop].every(
        (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
      )
    ) {
      return
    }
    // Resolve the reporting renderer's own guest; a peer's selection must not steal this write.
    const guestId = this.guestIdForRenderer(browserTabId, rendererWebContentsId)
    if (guestId !== undefined) {
      this.viewportScrollStatesByGuestId.set(guestId, state)
    }
  }

  recordViewportScrollDelta(guestId: number, deltaX: number, deltaY: number): void {
    const state = this.viewportScrollStatesByGuestId.get(guestId)
    if (!state) {
      return
    }
    this.viewportScrollStatesByGuestId.set(guestId, {
      ...state,
      scrollLeft: Math.min(state.maxScrollLeft, Math.max(0, state.scrollLeft + deltaX)),
      scrollTop: Math.min(state.maxScrollTop, Math.max(0, state.scrollTop + deltaY))
    })
  }

  protected canViewportScroll(guestId: number, mouse: Electron.MouseWheelInputEvent): boolean {
    const state = this.viewportScrollStatesByGuestId.get(guestId)
    if (!state) {
      return false
    }
    const deltaX = typeof mouse.deltaX === 'number' ? mouse.deltaX : 0
    const deltaY = typeof mouse.deltaY === 'number' ? mouse.deltaY : 0
    const canScrollAxis = (delta: number, position: number, maximum: number): boolean => {
      if (delta < 0) {
        return position > 0
      }
      if (delta > 0) {
        return position < maximum
      }
      return false
    }
    return (
      canScrollAxis(deltaX, state.scrollLeft, state.maxScrollLeft) ||
      canScrollAxis(deltaY, state.scrollTop, state.maxScrollTop)
    )
  }

  protected recordAppliedViewportOverride(
    browserTabId: string,
    guestWebContentsId: number,
    applied: BrowserViewportOverride | null
  ): void {
    const preset = this.viewportPresetsByGuestId.get(guestWebContentsId)
    if (preset && this.isRegisteredPageGuest(browserTabId, guestWebContentsId)) {
      this.viewportPresetsByGuestId.set(guestWebContentsId, { ...preset, applied })
    }
  }

  protected resolveRendererForBrowserTab(browserTabId: string): Electron.WebContents | null {
    const rendererWebContentsId = this.rendererWebContentsIdByTabId.get(browserTabId)
    if (!rendererWebContentsId) {
      return null
    }
    const renderer = webContents.fromId(rendererWebContentsId)
    if (!renderer || renderer.isDestroyed()) {
      return null
    }
    return renderer
  }
}

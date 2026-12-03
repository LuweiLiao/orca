import type { PreloadApi } from '../../../../../preload/api-types'
import { noopUnsubscribe } from '../web-storage'

// A browser tab has no OS window to ask, so its page's own focus and visibility stand in.
function isWebWindowActive(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus()
}

function onWebWindowActiveChanged(callback: (active: boolean) => void): () => void {
  const relay = (): void => callback(isWebWindowActive())
  window.addEventListener('focus', relay)
  window.addEventListener('blur', relay)
  document.addEventListener('visibilitychange', relay)
  return () => {
    window.removeEventListener('focus', relay)
    window.removeEventListener('blur', relay)
    document.removeEventListener('visibilitychange', relay)
  }
}

export function createWebUiNativeWindowApi() {
  return {
    // Why: a paired web client has no OS sleep signal; occlusion-driven visibilitychange already covers wake recovery.
    onSystemResumed: () => noopUnsubscribe,
    syncTrafficLights: () => {},
    setMarkdownEditorFocused: () => {},
    setRichMarkdownContextMenuTarget: () => {},
    markPlainTextContextMenuTarget: () => {},
    setTerminalInputFocused: () => {},
    setFloatingFocus: () => {},
    setShortcutRecorderFocused: () => {},
    onRichMarkdownContextCommand: () => noopUnsubscribe,
    onFullscreenChanged: () => noopUnsubscribe,
    minimize: () => {},
    maximize: () => {},
    onMaximizeChanged: () => noopUnsubscribe,
    isWindowActive: () => Promise.resolve(isWebWindowActive()),
    onWindowActiveChanged: onWebWindowActiveChanged,
    requestClose: () => {},
    popupMenu: () => {},
    onWindowCloseRequested: () => noopUnsubscribe,
    confirmWindowClose: () => {},
    cancelWindowClose: () => {},
    notifyWindowRevealed: () => {},
    // Why: only the desktop main process can open a window; a browser tab has none.
    openRuntimeClientWindow: async () => ({
      ok: false as const,
      reason: 'unsupported_in_web_client'
    })
  } satisfies Partial<PreloadApi['ui']>
}

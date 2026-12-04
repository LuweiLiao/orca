import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { KeybindingActionId } from '../../../shared/keybindings/types'

/** Asks the desktop for an extra window, optionally opened on one workspace (worktree or folder). */
export async function openRuntimeClientWindowFromRenderer(worktreeId?: string): Promise<void> {
  let opened = false
  try {
    const result = await window.api.ui.openRuntimeClientWindow(
      worktreeId ? { worktreeId } : undefined
    )
    opened = result.ok
    if (!result.ok) {
      console.warn(`[runtime-client-window] Not opened: ${result.reason}`)
    }
  } catch (error) {
    console.warn('[runtime-client-window] Open request failed:', error)
  }
  if (!opened) {
    toast.error(translate('multiWindow.openFailed', 'Could not open a new window'))
  }
}

/** The New Window shortcut; false when it did not match or this window cannot open one. */
export function openNewWindowFromShortcut(
  input: { preventDefault: () => void },
  matchShortcut: (actionId: KeybindingActionId) => boolean,
  notifyTerminalCapture: (actionId: KeybindingActionId) => void
): boolean {
  // Why: a web client (including an extra desktop window) has no main process to open one.
  if (!matchShortcut('window.new') || isWebClientLocation()) {
    return false
  }
  input.preventDefault()
  notifyTerminalCapture('window.new')
  void openRuntimeClientWindowFromRenderer()
  return true
}

import { enqueueTerminalSideEffectBatch } from '@/components/terminal-pane/pty-transport/output/terminal-side-effect-facts-handler'
import { applyNativeChatLaunchDraftResolved } from '@/runtime/native-chat/launch-drafts/native-chat-launch-draft-runtime-resolution'
import { toClientPaneKey } from '@/runtime/activity-marks/activity-mark-client-pane-key'
import * as projectFlow from '@/components/project-map/project-flow-app'
import { useAppStore } from '@/store/index'
import { parseRemoteRuntimePtyId } from '#shared/remote-runtime/remote-runtime-pty-id'
import type { TerminalSideEffectBatch } from '#shared/terminal/output/terminal-side-effect-facts'
import { parsePaneKey } from '#shared/workspace-layout/stable-pane-id'
import type { RuntimeClientEvent } from '../../../../../shared/remote-runtime/session-graph/runtime-client-events'

/** Panes here know a host terminal by its handle, not the host's PTY id; the pane key is what both sides share. */
function clientPtyIdOf(batch: TerminalSideEffectBatch, environmentId: string): string | null {
  const pane = parsePaneKey(toClientPaneKey(batch.paneKey ?? ''))
  if (!pane) {
    return null
  }
  const layout = useAppStore.getState().terminalLayoutsByTabId[pane.tabId]
  const ptyId = layout?.ptyIdsByLeafId?.[pane.leafId]
  return ptyId && parseRemoteRuntimePtyId(ptyId)?.environmentId === environmentId ? ptyId : null
}

/** Host events this window only hands on: terminal side effects, launch drafts and project flights. */
export function applyForwardedRuntimeClientEvent(
  environmentId: string,
  event: RuntimeClientEvent
): boolean {
  if (event.type === 'terminalSideEffects') {
    const ptyId = clientPtyIdOf(event.batch, environmentId)
    if (ptyId) {
      enqueueTerminalSideEffectBatch({ ...event.batch, ptyId })
    }
    return true
  }
  if (event.type === 'nativeChatLaunchDraftResolved') {
    applyNativeChatLaunchDraftResolved(useAppStore.getState(), event)
    return true
  }
  return projectFlow.acceptClientEvent(event)
}

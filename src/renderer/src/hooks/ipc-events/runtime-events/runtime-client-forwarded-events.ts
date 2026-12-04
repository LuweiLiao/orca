import { enqueueTerminalSideEffectBatch } from '@/components/terminal-pane/pty-transport/output/terminal-side-effect-facts-handler'
import { applyNativeChatLaunchDraftResolved } from '@/runtime/native-chat/launch-drafts/native-chat-launch-draft-runtime-resolution'
import * as projectFlow from '@/components/project-map/project-flow-app'
import { useAppStore } from '../../../store/index'
import { toRemoteRuntimePtyId } from '../../../../../shared/remote-runtime/remote-runtime-pty-id'
import type { RuntimeClientEvent } from '../../../../../shared/remote-runtime/session-graph/runtime-client-events'

/** Host events this window only hands on: terminal side effects, launch drafts and project flights. */
export function applyForwardedRuntimeClientEvent(
  environmentId: string,
  event: RuntimeClientEvent
): boolean {
  if (event.type === 'terminalSideEffects') {
    enqueueTerminalSideEffectBatch({
      ...event.batch,
      ptyId: toRemoteRuntimePtyId(event.batch.ptyId, environmentId)
    })
    return true
  }
  if (event.type === 'nativeChatLaunchDraftResolved') {
    applyNativeChatLaunchDraftResolved(useAppStore.getState(), event)
    return true
  }
  return projectFlow.acceptClientEvent(event)
}

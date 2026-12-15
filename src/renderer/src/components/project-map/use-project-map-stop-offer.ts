import { useAppStoreEntry } from '@/store/use-app-store-keys'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { AGENT_SESSION_CONVERSATION_STOP_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/lifecycle/stopping/agent-session-stop-capabilities'
import type { ProjectMapAgent } from './project-map-graph'
import type { ProjectMapActionBlock } from './project-map-node-actions'
import { projectMapStopPlan } from './project-map-stop-route'

/**
 * Whether the menu offers Stop on a node, and why it is greyed: absent when the node is not
 * running or has nothing the map can stop. Only a chat needs its host's word; a worker is
 * stopped on this app's runtime.
 */
export function useProjectMapStopOffer(
  agent: ProjectMapAgent | undefined
): { block: ProjectMapActionBlock | null } | undefined {
  const orchestration = useAppStoreEntry(
    'runtimeAgentOrchestrationByPaneKey',
    agent?.card.paneKey ?? null
  )
  const plan = agent ? projectMapStopPlan(agent, orchestration) : null
  const chat = plan && 'route' in plan && plan.route.kind === 'chat' ? plan.route : null
  const state = useStructuredAgentSessionHostCapabilityState(
    chat ? structuredAgentSessionTargetForHost(chat.executionHostId) : null,
    AGENT_SESSION_CONVERSATION_STOP_RUNTIME_CAPABILITY
  )
  if (!plan) {
    return undefined
  }
  if ('block' in plan) {
    return { block: plan.block }
  }
  if (!chat) {
    return { block: null }
  }
  return {
    block:
      state === 'supported'
        ? null
        : state === 'unsupported'
          ? 'stop-host-too-old'
          : 'host-unreachable'
  }
}

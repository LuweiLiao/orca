import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { HostChatAnswer } from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import { structuredLaunchProviderFor } from '../../../../../shared/agent-launch/catalog/claude-cli-launch-agents'
import type { HostStructuredAgentAvailability } from '@/runtime/native-chat/agent-catalogs/host-structured-agent-availability'

/** Narrow a roster answer by the host's published verdict for the agent's chat. */
export function publishedChatAnswer(
  availability: HostStructuredAgentAvailability | null,
  agent: TuiAgent,
  preliminary: HostChatAnswer
): HostChatAnswer {
  // A launcher's (ccb's) chat is the Claude chat it runs, which is what the host lists.
  const id = structuredLaunchProviderFor(agent).agent
  const published = availability?.state === 'received' ? availability.byAgent.get(id) : undefined
  if (published?.state === 'refused') {
    const r = published.reason
    return r === 'windows' || r === 'too-old' ? r : 'not-on-host'
  }
  return published ? preliminary : 'not-on-host'
}

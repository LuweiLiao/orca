import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  isClaudeLauncherAgent,
  type ClaudeLauncherAgent
} from '../../../../../shared/agent-launch/catalog/claude-cli-launch-agents'
import { useChatTabOwner, useStructuredSessionSummaryField } from './structured-conversation-name'

/** The launcher (ccb) running an open tab's Claude chat, from its host; null for native Claude. */
export function useStructuredChatTabLauncher(
  tab: Pick<Tab, 'entityId' | 'worktreeId' | 'executionHostId'> | undefined,
  legacyOwner?: string | null
): ClaudeLauncherAgent | null {
  const owner = useChatTabOwner(tab, legacyOwner)
  const sessionId = tab?.entityId
  return useStructuredSessionSummaryField(owner, sessionId, (_summary, feed) => {
    const launcher = sessionId ? feed.getSnapshot().get(sessionId)?.launcher : undefined
    // Unchecked wire data from a paired host: only a launcher this build knows.
    return isClaudeLauncherAgent(launcher) ? launcher : null
  })
}

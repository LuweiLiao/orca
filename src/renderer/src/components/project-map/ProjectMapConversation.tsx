import { useMemo } from 'react'
import { useAppStoreEntry, useAppStoreFields } from '@/store/use-app-store-keys'
import { workspaceOwnerKeys } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import NativeChatView from '@/components/native-chat/NativeChatView'
import { AgentTerminalPreview } from '@/components/dashboard/terminal-preview/AgentTerminalPreview'
import { terminalPreviewUnavailableMessage } from '@/components/dashboard/terminal-preview/terminal-preview-unavailable-message'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useTranslate } from '@/i18n/use-translate'
import { isStructuredTab } from '../../../../shared/agent-session/view/structured-agent-session-tab'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { OrchestrationChatSession } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ProjectMapChat } from './project-map-lineage'

function findStructuredTab(
  tabs: readonly Tab[] | undefined,
  card: Pick<DashboardCard, 'tabId'>,
  session: OrchestrationChatSession | undefined
): Tab | null {
  const tab = tabs?.find(
    (candidate) =>
      candidate.id === card.tabId ||
      (session !== undefined &&
        candidate.contentType === 'agent-session' &&
        candidate.entityId === session.sessionId)
  )
  return tab && isStructuredTab(tab) && tab.agentSessionAgent ? tab : null
}

/**
 * The live conversation behind a map node: the structured chat itself when Orca hosts it, the
 * live terminal when the agent runs in a PTY, and the last known messages otherwise.
 */
export function ProjectMapConversation({
  card,
  session,
  closedChat
}: {
  card: DashboardCard
  session?: OrchestrationChatSession
  /** A chat whose tab is closed: read by its session, like a released worker's. */
  closedChat?: ProjectMapChat
}): React.JSX.Element {
  const tab = useAppStoreEntry('unifiedTabsByWorktree', card.worktreeId, (tabs) =>
    findStructuredTab(tabs, card, session)
  )
  const owner = useAppStoreFields(workspaceOwnerKeys, (state) =>
    tab
      ? structuredAgentSessionOwnerForTab(state, tab)
      : (session?.executionHostId ?? closedChat?.executionHostId ?? null)
  )
  const target = useMemo(() => structuredAgentSessionTargetForHost(owner), [owner])

  // Why: delegated chats run headless, so this renderer usually has no tab for them; the session
  // id alone reads the same history under the id main would publish its tab with.
  const structured = tab?.agentSessionAgent
    ? { tabId: tab.id, sessionId: tab.entityId, agent: tab.agentSessionAgent }
    : session
      ? {
          tabId: structuredAgentSessionTabId(session.sessionId),
          sessionId: session.sessionId,
          agent: card.agentType
        }
      : closedChat
        ? {
            tabId: structuredAgentSessionTabId(closedChat.sessionId),
            sessionId: closedChat.sessionId,
            agent: closedChat.agent
          }
        : null
  if (structured && target) {
    return (
      <div className="relative flex min-h-0 flex-1">
        <NativeChatView
          mode="structured"
          tabId={structured.tabId}
          sessionId={structured.sessionId}
          agent={structured.agent}
          isVisible
          isFocusedGroup
          target={target}
        />
      </div>
    )
  }
  if (card.ptyId) {
    return (
      <AgentTerminalPreview
        ptyId={card.ptyId}
        terminalInput={card.terminalInput ?? null}
        className="h-auto min-h-0 flex-1"
      />
    )
  }
  return <ProjectMapConversationSummary card={card} />
}

function ProjectMapConversationSummary({ card }: { card: DashboardCard }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-3 text-sm scrollbar-sleek">
      {card.lastUserMessage || card.task ? (
        <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/40 px-3.5 py-2.5">
          {card.lastUserMessage || card.task}
        </div>
      ) : null}
      {card.lastAgentMessage ? (
        <div className="whitespace-pre-wrap break-words leading-relaxed">
          {card.lastAgentMessage}
        </div>
      ) : null}
      <p className="mt-auto text-xs text-muted-foreground">
        {card.hostKind === 'ssh'
          ? terminalPreviewUnavailableMessage({ hostKind: card.hostKind }, t)
          : t(
              'projectMap.window.summaryOnly',
              'This conversation is not running here. Open it to load the full history.'
            )}
      </p>
    </div>
  )
}

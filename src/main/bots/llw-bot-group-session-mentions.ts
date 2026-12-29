import { isOrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import { isBotGroupMemberSession } from '#shared/bots/groups/bot-group'
import {
  botGroupMentionContextLines,
  formatBotGroupReplyMode,
  uniqueBotGroupMentions,
  type BotGroupMentionContextEntry
} from '#shared/bots/llw-bot-group-mention-context'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { structuredWorkerHostScope } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { creatorSession } from '../runtime/rpc/methods/orchestration/messaging/bot-recipient'
import { isBotSessionThreadLinked } from './chats/bot-chat-replacement'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { botOfSession } from './chats/bot-session-tabs'
import { LlwBotGroupPolicyStore } from './llw-bot-group-policy-store'

function eligibleLocalWorkspaceId(runtime: OrcaRuntimeService, sessionId: string): string | null {
  if (!runtime.parts.bots.records.enabled()) {
    return null
  }
  const record = getStructuredAgentSessionHost()?.deps.store.getConversation(sessionId)
  if (!record || !structuredWorkerHostScope(record.location)) {
    return null
  }
  const { workspaceId, workspaceKind } = record.location
  if (workspaceKind !== 'git-worktree' && workspaceKind !== 'folder') {
    return null
  }
  if (
    isBotGroupMemberSession(sessionId) ||
    botOfSession(runtime.parts.bots.records, sessionId) !== null
  ) {
    return null
  }
  const groups = runtimeBotGroups(runtime).store.list()
  if (groups.some((group) => folderWorkspaceKey(group.folderWorkspaceId) === workspaceId)) {
    return null
  }
  if (
    isBotSessionThreadLinked(runtime, sessionId) ||
    runtime.parts.bots.lookAround.botOfLook(sessionId)
  ) {
    return null
  }
  if (!isOrcaSessionId(sessionId)) {
    return null
  }
  const db = runtime.parts.orchestration.getOrchestrationDb()
  const party = resolveOrcaSessionParty(sessionId, db)
  if (
    creatorSession(db, party).dispatchId !== null ||
    db.dispatchLookup.getActiveDispatchForIdentity(party.address, party.paneKey ?? undefined) !==
      undefined
  ) {
    return null
  }
  return workspaceId
}

/** Expands `[Bot Group: <name>](bot-group:<id>)` mentions into `<orca_context>` lines only for eligible local owner workspace chats. */
export function createLlwBotGroupSessionMentions(
  runtime: OrcaRuntimeService
): (sessionId: string, words: string) => string[] {
  return (sessionId, words) => {
    const mentions = uniqueBotGroupMentions(words)
    if (mentions.length === 0) {
      return []
    }
    const workspaceId = eligibleLocalWorkspaceId(runtime, sessionId)
    if (!workspaceId) {
      return []
    }
    const groups = runtimeBotGroups(runtime).store.list()
    const byId = new Map(groups.map((group) => [group.id, group] as const))
    const botNames = new Map(
      runtime.parts.bots.records.list().map((bot) => [bot.id, bot.name] as const)
    )
    const policyStore = new LlwBotGroupPolicyStore(runtime.parts.orchestration.getOrchestrationDb())

    const entries: BotGroupMentionContextEntry[] = mentions.map((mention) => {
      const group = byId.get(mention.id)
      if (!group) {
        return { status: 'deleted', id: mention.id, name: mention.name }
      }
      const policy = policyStore.get(group.id)
      if (!policy.allowWorkspacePosts) {
        return {
          status: 'disabled',
          id: group.id,
          name: group.name,
          reason: 'workspace posts are disabled for this group'
        }
      }
      if (
        policy.allowedWorkspaceIds !== null &&
        !policy.allowedWorkspaceIds.includes(workspaceId)
      ) {
        return {
          status: 'disabled',
          id: group.id,
          name: group.name,
          reason: `workspace "${workspaceId}" is not in its allowed workspace list`
        }
      }
      const memberNames = [
        ...group.members.map((member) => botNames.get(member.botId) ?? member.botId),
        ...(group.remoteMembers ?? []).map((remote) => `${remote.name}@${remote.computer}`)
      ]
      return {
        status: 'allowed',
        id: group.id,
        name: group.name,
        memberNames,
        replyModeText: formatBotGroupReplyMode(group, botNames)
      }
    })

    return botGroupMentionContextLines(entries)
  }
}

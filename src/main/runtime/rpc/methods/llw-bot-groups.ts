import { randomUUID } from 'node:crypto'
import { BotFailureError } from '#shared/bots/core/bot-failure-copy'
import {
  botGroupTurnReplyText,
  type BotGroup,
  type BotGroupMessage
} from '#shared/bots/groups/bot-group'
import {
  LlwBotGroupPolicyGetParams,
  LlwBotGroupPolicySetParams,
  LlwBotGroupWorkspaceReadParams,
  LlwBotGroupWorkspaceSendParams,
  type LlwBotGroupWorkspacePolicy,
  type LlwBotGroupWorkspaceReadMessage,
  type LlwBotGroupWorkspaceReadResult,
  type LlwBotGroupWorkspaceSendResult
} from '#shared/rpc-contract/llw-bot-group-params'
import { runtimeBotGroups } from '../../../bots/groups/bot-group-runtime'
import { LlwBotGroupPolicyStore } from '../../../bots/llw-bot-group-policy-store'
import {
  assertHumanOwnerPolicyCaller,
  assertOwnerWorkspaceChatCaller,
  isOwnerLocalCallerScope
} from '../../../bots/llw-workspace-caller-guard'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, InvalidArgumentError } from '../core'

function resolveBotGroupSelector(runtime: OrcaRuntimeService, selector: string): BotGroup {
  runtime.parts.bots.records.assertEnabled()
  const groups = runtimeBotGroups(runtime).store.list()
  const trimmed = selector.trim()
  const byId = groups.find((entry) => entry.id === trimmed)
  if (byId) {
    return byId
  }
  const needle = trimmed.toLowerCase()
  const matches = groups.filter((entry) => entry.name.trim().toLowerCase() === needle)
  if (matches.length === 1) {
    return matches[0]
  }
  if (matches.length > 1) {
    const candidates = matches.map((entry) => `${entry.name} (${entry.id})`).join(', ')
    throw new InvalidArgumentError(
      `Multiple bot groups are named "${trimmed}": ${candidates}. Pass --group <id> instead.`
    )
  }
  const available = groups.map((entry) => `${entry.name} (${entry.id})`).join(', ')
  throw new InvalidArgumentError(
    available
      ? `No bot group matching "${trimmed}". Available groups: ${available}.`
      : `No bot group matching "${trimmed}". There are no bot groups on this computer.`
  )
}

function assertThreadExists(group: BotGroup, threadId: string | undefined): void {
  if (!threadId) {
    return
  }
  if (!group.threads?.some((thread) => thread.id === threadId)) {
    throw new InvalidArgumentError(
      `Thread "${threadId}" does not exist in bot group "${group.name}".`
    )
  }
}

function summarizeMessage(message: BotGroupMessage): LlwBotGroupWorkspaceReadMessage {
  return {
    id: message.id,
    sequence: message.sequence,
    ...(message.threadId ? { threadId: message.threadId } : {}),
    author: message.author,
    text: message.text,
    createdAt: message.createdAt,
    turns: message.turns.map((turn) => ({
      botId: turn.botId,
      botName: turn.botName,
      operationId: turn.operationId,
      reply: botGroupTurnReplyText(turn.reply, turn.answer),
      ...(turn.outcome ? { outcome: turn.outcome } : {}),
      ...(turn.error ? { error: turn.error } : {})
    })),
    remoteAsks: (message.remoteAsks ?? []).map((ask) => ({
      botId: ask.botId,
      name: ask.name,
      computer: ask.computer,
      state: ask.state,
      replyText: ask.reply?.kind === 'answer' ? ask.reply.text : null,
      ...(ask.error ? { error: ask.error } : {})
    }))
  }
}

function formatPolicy(
  group: Pick<BotGroup, 'id' | 'name'>,
  store: LlwBotGroupPolicyStore
): LlwBotGroupWorkspacePolicy {
  const record = store.get(group.id)
  return {
    groupId: group.id,
    groupName: group.name,
    allowWorkspacePosts: record.allowWorkspacePosts,
    allowedWorkspaceIds: record.allowedWorkspaceIds,
    updatedAt: record.updatedAt
  }
}

function isGroupRevisionConflict(error: unknown): boolean {
  return error instanceof BotFailureError && error.data.botFailure.code === 'groupChangedBeforeSend'
}

export const LLW_BOT_GROUP_RPC_METHODS = [
  defineMethod({
    name: 'bots.groups.workspaceSend',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwBotGroupWorkspaceSendParams,
    handler: async (params, context): Promise<LlwBotGroupWorkspaceSendResult> => {
      const { runtime } = context
      const verified = await assertOwnerWorkspaceChatCaller(runtime, context)
      const group = resolveBotGroupSelector(runtime, params.group)
      assertThreadExists(group, params.threadId)
      const policyStore = new LlwBotGroupPolicyStore(
        runtime.parts.orchestration.getOrchestrationDb()
      )
      policyStore.assertWorkspaceAllowed(group, verified.workspaceId)

      const groups = runtimeBotGroups(runtime)
      // Read latest revision just before sending; retry once if concurrent membership edit bumped revision.
      const sendOnce = async () => {
        const latest = groups.store.get(group.id)
        assertThreadExists(latest, params.threadId)
        return await groups.send(
          {
            groupId: latest.id,
            ...(params.threadId ? { threadId: params.threadId } : {}),
            revision: latest.revision,
            messageId: randomUUID(),
            text: params.text
          },
          { local: true }
        )
      }
      let message: BotGroupMessage
      try {
        message = await sendOnce()
      } catch (error) {
        if (!isGroupRevisionConflict(error)) {
          throw error
        }
        message = await sendOnce()
      }
      return {
        groupId: group.id,
        groupName: group.name,
        ...(message.threadId ? { threadId: message.threadId } : {}),
        messageId: message.id,
        sequence: message.sequence,
        wokenBots: message.turns.map((turn) => ({
          botId: turn.botId,
          botName: turn.botName,
          operationId: turn.operationId
        })),
        remoteAsks: (message.remoteAsks ?? []).map((ask) => ({
          botId: ask.botId,
          name: ask.name,
          computer: ask.computer,
          requestId: ask.requestId
        }))
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.workspaceRead',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwBotGroupWorkspaceReadParams,
    handler: async (params, context): Promise<LlwBotGroupWorkspaceReadResult> => {
      const { runtime } = context
      const verified = await assertOwnerWorkspaceChatCaller(runtime, context)
      const group = resolveBotGroupSelector(runtime, params.group)
      assertThreadExists(group, params.threadId)
      const policyStore = new LlwBotGroupPolicyStore(
        runtime.parts.orchestration.getOrchestrationDb()
      )
      policyStore.assertWorkspaceAllowed(group, verified.workspaceId)

      const page = runtimeBotGroups(runtime).read({
        groupId: group.id,
        ...(params.threadId ? { threadId: params.threadId } : {}),
        ...(params.beforeSequence !== undefined ? { beforeSequence: params.beforeSequence } : {})
      })
      const limit = params.limit ?? 20
      const sliced = page.messages.length > limit ? page.messages.slice(-limit) : page.messages
      const hasEarlier = page.hasEarlier || page.messages.length > limit
      return {
        groupId: group.id,
        groupName: group.name,
        ...(params.threadId ? { threadId: params.threadId } : {}),
        hasEarlier,
        messages: sliced.map(summarizeMessage)
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.llwGetWorkspacePolicy',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwBotGroupPolicyGetParams,
    handler: (params, context): LlwBotGroupWorkspacePolicy => {
      const { runtime } = context
      if (!isOwnerLocalCallerScope(context.callerScope) || context.plugin !== undefined) {
        throw new InvalidArgumentError('Workspace policy can only be queried on this host.')
      }
      const group = resolveBotGroupSelector(runtime, params.group)
      const policyStore = new LlwBotGroupPolicyStore(
        runtime.parts.orchestration.getOrchestrationDb()
      )
      return formatPolicy(group, policyStore)
    }
  }),
  defineMethod({
    name: 'bots.groups.llwSetWorkspacePolicy',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwBotGroupPolicySetParams,
    handler: (params, context): LlwBotGroupWorkspacePolicy => {
      const { runtime } = context
      assertHumanOwnerPolicyCaller(runtime, context)
      const group = resolveBotGroupSelector(runtime, params.group)
      const policyStore = new LlwBotGroupPolicyStore(
        runtime.parts.orchestration.getOrchestrationDb()
      )
      policyStore.set(group.id, {
        ...(params.allowWorkspacePosts !== undefined
          ? { allowWorkspacePosts: params.allowWorkspacePosts }
          : {}),
        ...(params.allowedWorkspaceIds !== undefined
          ? { allowedWorkspaceIds: params.allowedWorkspaceIds }
          : {})
      })
      return formatPolicy(group, policyStore)
    }
  })
] as const

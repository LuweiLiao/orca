import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Methods whose calling local session must be verified by the RPC session-caller gate. */
export const LLW_BOT_GROUP_SESSION_CALLER_METHODS = [
  'bots.groups.workspaceSend',
  'bots.groups.workspaceRead',
  'bots.groups.llwSetWorkspacePolicy'
] as const

export const LLW_BOT_GROUP_POLICY_WRITE_METHOD = 'bots.groups.llwSetWorkspacePolicy' as const

const GroupSelector = lazyZodSchema(() =>
  z.string().trim().min(1, 'Missing --group <name|id>').max(256)
)

const OptionalThreadId = lazyZodSchema(() => z.string().trim().min(1).max(256).optional())

export const LlwBotGroupWorkspaceSendParams = lazyZodSchema(() =>
  z.object({
    group: GroupSelector,
    threadId: OptionalThreadId,
    text: z.string().trim().min(1, 'Message text is required.').max(100_000)
  })
)

export const LlwBotGroupWorkspaceReadParams = lazyZodSchema(() =>
  z.object({
    group: GroupSelector,
    threadId: OptionalThreadId,
    limit: z.number().int().min(1).max(100).optional(),
    beforeSequence: z.number().int().positive().optional()
  })
)

export const LlwBotGroupPolicyGetParams = lazyZodSchema(() =>
  z.object({
    group: GroupSelector
  })
)

export const LlwBotGroupPolicySetParams = lazyZodSchema(() =>
  z
    .object({
      group: GroupSelector,
      allowWorkspacePosts: z.boolean().optional(),
      /** Non-empty list restricts access to those workspace IDs; null clears the whitelist. */
      allowedWorkspaceIds: z.array(z.string().trim().min(1).max(256)).max(200).nullable().optional()
    })
    .refine(
      (value) => value.allowWorkspacePosts !== undefined || value.allowedWorkspaceIds !== undefined,
      'Specify --allow, --deny, --allow-workspace, or --clear-workspaces.'
    )
)

export type LlwBotGroupWorkspacePolicy = {
  groupId: string
  groupName: string
  allowWorkspacePosts: boolean
  allowedWorkspaceIds: string[] | null
  updatedAt: number | null
}

export type LlwBotGroupWokenBot = {
  botId: string
  botName: string
  operationId: string
}

export type LlwBotGroupRemoteAskSummary = {
  botId: string
  name: string
  computer: string
  requestId: string
}

export type LlwBotGroupWorkspaceSendResult = {
  groupId: string
  groupName: string
  threadId?: string
  messageId: string
  sequence: number
  wokenBots: LlwBotGroupWokenBot[]
  remoteAsks: LlwBotGroupRemoteAskSummary[]
}

export type LlwBotGroupWorkspaceReadTurn = {
  botId: string
  botName: string
  operationId: string
  reply: string | null
  outcome?: string
  error?: string
}

export type LlwBotGroupWorkspaceReadMessage = {
  id: string
  sequence: number
  threadId?: string
  author: { kind: 'owner' } | { kind: 'bot'; id: string; name: string }
  text: string
  createdAt: number
  turns: LlwBotGroupWorkspaceReadTurn[]
  remoteAsks: {
    botId: string
    name: string
    computer: string
    state: string
    replyText: string | null
    error?: string
  }[]
}

export type LlwBotGroupWorkspaceReadResult = {
  groupId: string
  groupName: string
  threadId?: string
  hasEarlier: boolean
  messages: LlwBotGroupWorkspaceReadMessage[]
}

import * as z from 'zod'
import type { AgentJournalPlainStatusItem } from '../agent-session/journal/agent-session-journal-types'
import type { NativeChatTextBlock } from '../native-chat/native-chat-types'
import { BotAgentSchema, BotNameSchema } from '../bot-types'
import { BotGroupReplyMode } from './groups/bot-group-schema'
import { BotProposalSchema, botCreateOfferRunText } from './create/bot-proposal'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND = 'llw:workspace-bot-create-offer.v1'
export const LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND = 'llw:bot-group-create-offer.v1'

export const LLW_CHAT_OFFER_KINDS = ['workspace-bot-create', 'bot-group-create'] as const
export type LlwChatOfferKind = (typeof LLW_CHAT_OFFER_KINDS)[number]

export const LLW_CHAT_OFFER_STATUSES = ['open', 'created', 'dismissed'] as const
export type LlwChatOfferStatus = (typeof LLW_CHAT_OFFER_STATUSES)[number]

export const LlwChatOfferStateSchema = lazyZodSchema(() =>
  z.object({
    offerId: z.string().min(1),
    kind: z.enum(LLW_CHAT_OFFER_KINDS),
    status: z.enum(LLW_CHAT_OFFER_STATUSES),
    targetId: z.string().min(1).optional(),
    targetName: z.string().min(1).optional(),
    updatedAt: z.number()
  })
)
export type LlwChatOfferState = z.infer<typeof LlwChatOfferStateSchema>

export const LlwWorkspaceBotCreateOfferSchema = lazyZodSchema(() =>
  z.object({
    offerId: z.string().min(1),
    workspaceId: z.string().min(1),
    workspaceLabel: z.string().min(1).optional(),
    proposal: BotProposalSchema,
    offeredAt: z.number()
  })
)
export type LlwWorkspaceBotCreateOffer = z.infer<typeof LlwWorkspaceBotCreateOfferSchema>

export const LlwBotGroupCreateOfferMemberSchema = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1),
    name: z.string().min(1),
    agent: BotAgentSchema
  })
)
export type LlwBotGroupCreateOfferMember = z.infer<typeof LlwBotGroupCreateOfferMemberSchema>

export const LlwBotGroupCreateOfferSchema = lazyZodSchema(() =>
  z.object({
    offerId: z.string().min(1),
    sourceKind: z.enum(['workspace', 'bot']),
    sourceLabel: z.string().min(1).optional(),
    name: BotNameSchema,
    members: z.array(LlwBotGroupCreateOfferMemberSchema).min(2).max(32),
    replyMode: BotGroupReplyMode.optional(),
    existingNameConflict: z.boolean().optional(),
    offeredAt: z.number()
  })
)
export type LlwBotGroupCreateOffer = z.infer<typeof LlwBotGroupCreateOfferSchema>

export type LlwChatOfferCardData =
  | { kind: 'workspace-bot-create'; offer: LlwWorkspaceBotCreateOffer }
  | { kind: 'bot-group-create'; offer: LlwBotGroupCreateOffer }

export function formatLlwBotGroupReplyModeLabel(
  replyMode: z.infer<typeof BotGroupReplyMode> | undefined,
  members: readonly Pick<LlwBotGroupCreateOfferMember, 'botId' | 'name'>[]
): string {
  if (!replyMode) {
    const first = members[0]?.name
    return first ? `Default responder: ${first}` : 'Default responder'
  }
  if (replyMode.kind === 'all') {
    return 'All members reply'
  }
  if (replyMode.kind === 'mentions') {
    return 'Mentions only'
  }
  const match = members.find((member) => member.botId === replyMode.botId)
  return `Default responder: ${match?.name ?? replyMode.botId}`
}

/** Readable plain-text fallback for mobile clients, copy, and older builds. */
export function llwWorkspaceBotCreateOfferText(offer: LlwWorkspaceBotCreateOffer): string {
  const { proposal } = offer
  const run = botCreateOfferRunText(proposal)
  const parts = [
    `Proposed new bot "${proposal.name}"`,
    run ? `(${run})` : null,
    proposal.destination ? `on ${proposal.destination.label}` : null
  ].filter((part): part is string => part !== null)
  const lines = [`${parts.join(' ')}: ${proposal.purpose}`]
  if (proposal.worktrees && proposal.worktrees.length > 0) {
    lines.push(`Workspaces: ${proposal.worktrees.map((w) => w.name).join(', ')}`)
  }
  lines.push('Open Orca on desktop to approve or dismiss this bot creation card.')
  return lines.join('\n')
}

/** Readable plain-text fallback for mobile clients, copy, and older builds. */
export function llwBotGroupCreateOfferText(offer: LlwBotGroupCreateOffer): string {
  const memberList = offer.members.map((member) => member.name).join(', ')
  const replyModeText = formatLlwBotGroupReplyModeLabel(offer.replyMode, offer.members)
  const lines = [
    `Proposed new bot group "${offer.name}" (${offer.members.length} members: ${memberList})`,
    replyModeText
  ]
  if (offer.existingNameConflict) {
    lines.push(`Note: A bot group named "${offer.name}" already exists.`)
  }
  lines.push('Open Orca on desktop to approve or dismiss this bot group creation card.')
  return lines.join('\n')
}

type ProviderFrameCarrier =
  | Pick<NativeChatTextBlock, 'providerFrame'>
  | Pick<AgentJournalPlainStatusItem, 'providerFrame'>

/** Parses an LLW offer card payload from a status row's providerFrame, or returns null. */
export function readLlwChatOfferFrame(carrier: ProviderFrameCarrier): LlwChatOfferCardData | null {
  const frame = carrier.providerFrame
  if (!frame || frame.provider !== 'orca' || frame.payload.truncated) {
    return null
  }
  if (
    frame.kind !== LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND &&
    frame.kind !== LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND
  ) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(frame.payload.head)
  } catch {
    return null
  }
  if (frame.kind === LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND) {
    const result = LlwWorkspaceBotCreateOfferSchema.safeParse(parsed)
    return result.success ? { kind: 'workspace-bot-create', offer: result.data } : null
  }
  const result = LlwBotGroupCreateOfferSchema.safeParse(parsed)
  return result.success ? { kind: 'bot-group-create', offer: result.data } : null
}

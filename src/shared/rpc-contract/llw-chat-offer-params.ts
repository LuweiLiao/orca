import * as z from 'zod'
import type { Bot } from '../bot-types'
import { BotNameSchema } from '../bot-types'
import type { BotGroup } from '../bots/bot-group'
import type { LlwChatOfferState } from '../bots/llw-chat-offers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BotCreate } from './bots-lifecycle-params'
import { requiredString } from './rpc-param-primitives'

export const LLW_CHAT_OFFER_SESSION_CALLER_METHODS = [
  'bots.createOffer',
  'bots.groups.llwCreateOffer'
] as const

export const LLW_CHAT_OFFER_RPC_METHOD_NAMES = [
  'bots.llwOfferGetStates',
  'bots.llwOfferAcceptBot',
  'bots.llwOfferDismiss',
  'bots.groups.llwCreateOffer',
  'bots.groups.llwAcceptOffer'
] as const

export const LlwChatOfferGetStatesParams = lazyZodSchema(() =>
  z.object({
    offerIds: z.array(z.string().min(1)).max(100)
  })
)
export type LlwChatOfferGetStatesInput = z.infer<typeof LlwChatOfferGetStatesParams>

export type LlwChatOfferGetStatesResult = {
  states: Record<string, LlwChatOfferState>
}

export const LlwChatOfferAcceptBotParams = lazyZodSchema(() =>
  z.object({
    offerId: requiredString('Missing offer id'),
    create: BotCreate.optional(),
    recordedRemoteBot: z
      .object({
        id: requiredString('Missing bot id'),
        name: requiredString('Missing bot name')
      })
      .optional()
  })
)
export type LlwChatOfferAcceptBotInput = z.infer<typeof LlwChatOfferAcceptBotParams>

export type LlwChatOfferAcceptBotResult = {
  bot: Bot | null
  state: LlwChatOfferState
  alreadyCreated: boolean
}

export const LlwChatOfferDismissParams = lazyZodSchema(() =>
  z.object({
    offerId: requiredString('Missing offer id')
  })
)
export type LlwChatOfferDismissInput = z.infer<typeof LlwChatOfferDismissParams>

export type LlwChatOfferDismissResult = {
  state: LlwChatOfferState
}

export const LlwBotGroupCreateOfferParams = lazyZodSchema(() =>
  z.object({
    name: BotNameSchema,
    members: z.array(z.string().trim().min(1)).min(1).max(64),
    replyMode: z.string().trim().min(1).max(160).optional()
  })
)
export type LlwBotGroupCreateOfferInput = z.infer<typeof LlwBotGroupCreateOfferParams>

export type LlwBotGroupCreateOfferResult = {
  offered: boolean
  offerId: string
  groupName: string
  memberNames: string[]
  existingNameConflict: boolean
  message: string
}

export const LlwBotGroupAcceptOfferParams = lazyZodSchema(() =>
  z.object({
    offerId: requiredString('Missing offer id')
  })
)
export type LlwBotGroupAcceptOfferInput = z.infer<typeof LlwBotGroupAcceptOfferParams>

export type LlwBotGroupAcceptOfferResult = {
  group: BotGroup
  state: LlwChatOfferState
  alreadyCreated: boolean
}

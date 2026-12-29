import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import type { AgentJournalPlainStatusItem } from '#shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '#shared/agent-session/journal/agent-session-turn-notice'
import type { Bot } from '#shared/bot-types'
import type { BotGroupReplyMode } from '#shared/bots/groups/bot-group'
import {
  LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND,
  LlwBotGroupCreateOfferSchema,
  llwBotGroupCreateOfferText,
  type LlwBotGroupCreateOffer
} from '#shared/bots/llw-chat-offers'
import {
  LlwBotGroupAcceptOfferParams,
  LlwBotGroupCreateOfferParams,
  type LlwBotGroupAcceptOfferResult,
  type LlwBotGroupCreateOfferResult
} from '#shared/rpc-contract/llw-chat-offer-params'
import { runtimeBotGroups } from '../../../bots/groups/bot-group-runtime'
import {
  LlwChatOfferStore,
  runLlwOfferSerialized,
  toPublicOfferState
} from '../../../bots/llw-chat-offer-store'
import {
  assertLocalBotOrWorkspaceOfferCaller,
  assertStrictUiOwnerCaller
} from '../../../bots/llw-workspace-caller-guard'
import {
  boundPayload,
  PROVIDER_FRAME_PAYLOAD_LIMITS
} from '../../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { defineMethod, InvalidArgumentError } from '../core'

const MIN_GROUP_MEMBERS = 2
const MAX_GROUP_MEMBERS = 32

function resolveMemberBots(bots: readonly Bot[], selectors: readonly string[]): Bot[] {
  const resolved: Bot[] = []
  const seenIds = new Set<string>()
  const missing: string[] = []
  const nonLocal: string[] = []

  for (const raw of selectors) {
    const trimmed = raw.trim()
    if (!trimmed) {
      continue
    }
    const byId = bots.find((entry) => entry.id === trimmed)
    const needle = trimmed.toLowerCase()
    const match = byId ?? bots.find((entry) => entry.name.trim().toLowerCase() === needle)
    if (!match) {
      missing.push(trimmed)
      continue
    }
    if (match.hostId !== 'local') {
      nonLocal.push(match.name)
      continue
    }
    if (!seenIds.has(match.id)) {
      seenIds.add(match.id)
      resolved.push(match)
    }
  }

  if (missing.length > 0) {
    throw new InvalidArgumentError(`Unknown bot member(s): ${missing.join(', ')}.`)
  }
  if (nonLocal.length > 0) {
    throw new InvalidArgumentError(
      `Bot group offers support only local bots on this computer (not remote: ${nonLocal.join(', ')}).`
    )
  }
  if (resolved.length < MIN_GROUP_MEMBERS) {
    throw new InvalidArgumentError(
      `A bot group requires at least ${MIN_GROUP_MEMBERS} distinct local bots.`
    )
  }
  if (resolved.length > MAX_GROUP_MEMBERS) {
    throw new InvalidArgumentError(`A bot group can have at most ${MAX_GROUP_MEMBERS} members.`)
  }
  return resolved
}

function parseReplyMode(
  raw: string | undefined,
  members: readonly Bot[]
): z.infer<typeof BotGroupReplyMode> | undefined {
  if (raw === undefined) {
    return undefined
  }
  const trimmed = raw.trim()
  const lower = trimmed.toLowerCase()
  if (lower === 'all') {
    return { kind: 'all' }
  }
  if (lower === 'mentions') {
    return { kind: 'mentions' }
  }
  if (lower.startsWith('bot:')) {
    const selector = trimmed.slice(4).trim()
    if (!selector) {
      throw new InvalidArgumentError('Use --reply-mode bot:<name|id>, all, or mentions.')
    }
    const match =
      members.find((member) => member.id === selector) ??
      members.find((member) => member.name.trim().toLowerCase() === selector.toLowerCase())
    if (!match) {
      throw new InvalidArgumentError(
        `Reply mode bot "${selector}" must be one of the proposed group members.`
      )
    }
    return { kind: 'bot', botId: match.id }
  }
  throw new InvalidArgumentError(
    `Invalid --reply-mode "${trimmed}". Use bot:<name|id>, all, or mentions.`
  )
}

function groupOfferBody(offer: LlwBotGroupCreateOffer): AgentJournalPlainStatusItem {
  const payload = boundPayload(JSON.stringify(offer), PROVIDER_FRAME_PAYLOAD_LIMITS)
  if (payload.truncated) {
    throw new InvalidArgumentError('This bot group offer is too long to save.')
  }
  return {
    kind: 'status',
    text: llwBotGroupCreateOfferText(offer),
    presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
    providerFrame: {
      provider: 'orca',
      kind: LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND,
      payload
    }
  }
}

export const LLW_BOT_GROUP_OFFER_RPC_METHODS = [
  defineMethod({
    name: 'bots.groups.llwCreateOffer',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwBotGroupCreateOfferParams,
    handler: async (params, context): Promise<LlwBotGroupCreateOfferResult> => {
      const { runtime } = context
      runtime.parts.bots.records.assertEnabled()
      const verified = await assertLocalBotOrWorkspaceOfferCaller(runtime, context)
      const members = resolveMemberBots(runtime.parts.bots.records.list(), params.members)
      const replyMode = parseReplyMode(params.replyMode, members)

      const existingNameConflict = runtimeBotGroups(runtime)
        .store.list()
        .some((group) => group.name.trim().toLowerCase() === params.name.trim().toLowerCase())

      const host = getStructuredAgentSessionHost()
      const chat = await host?.captureAgentStartDestination(verified.sessionId)
      if (!host || !chat) {
        throw new InvalidArgumentError('Run this from your chat in Orca.')
      }

      const offeredAt = Date.now()
      const offerId = randomUUID()
      const offer: LlwBotGroupCreateOffer = {
        offerId,
        sourceKind: verified.sourceKind,
        sourceLabel: verified.sourceLabel,
        name: params.name,
        members: members.map((bot) => ({
          botId: bot.id,
          name: bot.name,
          agent: bot.agent
        })),
        ...(replyMode ? { replyMode } : {}),
        ...(existingNameConflict ? { existingNameConflict: true } : {}),
        offeredAt
      }

      const body = groupOfferBody(offer)
      const appended = await host.appendAgentStart(
        chat,
        { body, messageId: `llw-bot-group-offer:${offerId}` },
        offeredAt
      )
      if (!appended) {
        throw new InvalidArgumentError('Your asking chat changed before the offer could be shown.')
      }

      const store = new LlwChatOfferStore(runtime.parts.orchestration.getOrchestrationDb())
      store.createOpen({
        offerId,
        kind: 'bot-group-create',
        payloadJson: JSON.stringify(offer),
        now: offeredAt
      })

      const memberNames = members.map((member) => member.name)
      const conflictNote = existingNameConflict
        ? ` Note: a group named "${params.name}" already exists.`
        : ''
      return {
        offered: true,
        offerId,
        groupName: params.name,
        memberNames,
        existingNameConflict,
        message: `Your owner now sees a card proposing bot group "${params.name}" (${memberNames.join(', ')}). Nothing is created until they press Create group.${conflictNote}`
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.llwAcceptOffer',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwBotGroupAcceptOfferParams,
    handler: async (params, context): Promise<LlwBotGroupAcceptOfferResult> => {
      assertStrictUiOwnerCaller(
        context,
        'Only the human owner in Orca can approve a bot group creation card.'
      )
      const { runtime } = context
      runtime.parts.bots.records.assertEnabled()
      return runLlwOfferSerialized(params.offerId, async () => {
        const store = new LlwChatOfferStore(runtime.parts.orchestration.getOrchestrationDb())
        const record = store.get(params.offerId)
        if (!record || record.kind !== 'bot-group-create') {
          throw new InvalidArgumentError('Bot group creation offer was not found.')
        }
        if (record.status === 'dismissed') {
          throw new InvalidArgumentError('This bot group creation offer was already dismissed.')
        }
        const groups = runtimeBotGroups(runtime)
        if (record.status === 'created') {
          const existing = groups.store.list().find((entry) => entry.id === record.targetId)
          if (!existing) {
            throw new InvalidArgumentError(
              'A bot group was already created from that card, then deleted.'
            )
          }
          return { group: existing, state: toPublicOfferState(record), alreadyCreated: true }
        }

        const parsed = record.payloadJson
          ? LlwBotGroupCreateOfferSchema.safeParse(JSON.parse(record.payloadJson))
          : null
        if (!parsed?.success) {
          throw new InvalidArgumentError('Stored bot group offer payload is invalid.')
        }
        const offer = parsed.data
        const localBots = runtime.parts.bots.records.list().filter((bot) => bot.hostId === 'local')
        const missing = offer.members.filter(
          (member) => !localBots.some((bot) => bot.id === member.botId)
        )
        if (missing.length > 0) {
          throw new InvalidArgumentError(
            `Cannot create group because proposed member(s) were deleted: ${missing.map((m) => m.name).join(', ')}.`
          )
        }

        const botIds = offer.members.map((member) => member.botId)
        let group = await groups.create({ name: offer.name, botIds })
        const defaultReplyBotId = botIds[0]
        const needsReplyModeUpdate =
          offer.replyMode !== undefined &&
          !(offer.replyMode.kind === 'bot' && offer.replyMode.botId === defaultReplyBotId)
        if (needsReplyModeUpdate) {
          group = await groups.update({
            groupId: group.id,
            revision: group.revision,
            replyMode: offer.replyMode
          })
        }
        const state = store.markCreated(params.offerId, group.id, group.name)
        groups.changed()
        return { group, state, alreadyCreated: false }
      })
    }
  })
] as const

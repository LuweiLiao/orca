import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import type { AgentJournalPlainStatusItem } from '#shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '#shared/agent-session/journal/agent-session-turn-notice'
import { piModelOptionIdRefusal } from '#shared/agent-session/options/catalog-providers/agent-session-option-catalog-pi'
import { parseBotAvatar, randomMascotAvatar } from '#shared/bot-avatar'
import { BOT_AGENTS, isBotAgent, type BotAgent } from '#shared/bot-types'
import { botFirstKickoff } from '#shared/bots/create/bot-import'
import { botMadeForWorkspacesKickoff } from '#shared/bots/workspaces/bot-made-for-workspaces'
import {
  botCreateOfferRunText,
  proposalCreateParams,
  type BotOfferDestination
} from '#shared/bots/create/bot-proposal'
import {
  LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND,
  LlwWorkspaceBotCreateOfferSchema,
  llwWorkspaceBotCreateOfferText,
  type LlwWorkspaceBotCreateOffer
} from '#shared/bots/llw-chat-offers'
import type { BotCreateOfferRequest } from '#shared/rpc-contract/bots-params'
import {
  LlwChatOfferAcceptBotParams,
  LlwChatOfferDismissParams,
  LlwChatOfferGetStatesParams,
  type LlwChatOfferAcceptBotResult,
  type LlwChatOfferDismissResult,
  type LlwChatOfferGetStatesResult
} from '#shared/rpc-contract/llw-chat-offer-params'
import { runtimeBotChats } from '../../../bots/chats/bot-chat-session'
import { createBotFromTemplate } from '../../../bots/create/bot-template-create'
import {
  LlwChatOfferStore,
  runLlwOfferSerialized,
  toPublicOfferState
} from '../../../bots/llw-chat-offer-store'
import {
  assertOwnerWorkspaceChatCaller,
  assertStrictUiOwnerCaller
} from '../../../bots/llw-workspace-caller-guard'
import {
  boundPayload,
  PROVIDER_FRAME_PAYLOAD_LIMITS
} from '../../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { hostBotAgentChoices } from './bots/roster/agent-choices'
import { botShareCreateDeps } from './bots/sharing/share-create-deps'

export type CheckRemoteDestinationFn = (
  runtime: OrcaRuntimeService,
  selector: string,
  name: string,
  agent: BotAgent
) => Promise<{ destination: BotOfferDestination; nameTaken: boolean }>

async function resolveWorkspaceDefaultAgent(
  runtime: OrcaRuntimeService,
  requested: BotAgent | undefined,
  sessionProvider: string | undefined
): Promise<BotAgent> {
  if (requested) {
    return requested
  }
  if (sessionProvider && isBotAgent(sessionProvider)) {
    return sessionProvider
  }
  const choices = await hostBotAgentChoices(runtime).catch(() => null)
  return choices?.defaultAgent ?? BOT_AGENTS[0]
}

function workspaceBotOfferBody(offer: LlwWorkspaceBotCreateOffer): AgentJournalPlainStatusItem {
  const payload = boundPayload(JSON.stringify(offer), PROVIDER_FRAME_PAYLOAD_LIMITS)
  if (payload.truncated) {
    throw new InvalidArgumentError('This bot offer is too long to save.')
  }
  return {
    kind: 'status',
    text: llwWorkspaceBotCreateOfferText(offer),
    presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
    providerFrame: { provider: 'orca', kind: LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND, payload }
  }
}

function parseStoredWorkspaceOffer(payloadJson: string | null): LlwWorkspaceBotCreateOffer | null {
  if (!payloadJson) {
    return null
  }
  try {
    const parsed = LlwWorkspaceBotCreateOfferSchema.safeParse(JSON.parse(payloadJson))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Handles `orca bot create --offer` when called from a verified local owner Workspace Chat. */
export async function handleLlwWorkspaceBotCreateOffer(
  input: z.infer<typeof BotCreateOfferRequest>,
  context: RpcContext,
  checkDestination: CheckRemoteDestinationFn
): Promise<{ offered: boolean; message: string; offerId?: string }> {
  const { runtime } = context
  const { callerSessionId: _ignored, on, ...proposal } = input
  const verified = await assertOwnerWorkspaceChatCaller(runtime, context)
  const wanted = proposal.name.toLowerCase()
  if (
    on === undefined &&
    runtime.parts.bots.records.list().some((entry) => entry.name.toLowerCase() === wanted)
  ) {
    return {
      offered: false,
      message: `Your owner already has a bot named ${proposal.name}; no card was shown. Pick another name.`
    }
  }
  const host = getStructuredAgentSessionHost()
  const chat = await host?.captureAgentStartDestination(verified.sessionId)
  if (!host || !chat) {
    throw new InvalidArgumentError('Run this from your chat in Orca.')
  }
  const agent = await resolveWorkspaceDefaultAgent(runtime, proposal.agent, verified.provider)
  const refusal =
    agent === 'pi' && proposal.launch?.model
      ? piModelOptionIdRefusal(proposal.launch.model)
      : undefined
  if (refusal) {
    throw new InvalidArgumentError(refusal)
  }
  const remote = on === undefined ? null : await checkDestination(runtime, on, proposal.name, agent)
  if (remote?.nameTaken) {
    return {
      offered: false,
      message: `${remote.destination.label} already has a bot named ${proposal.name}; no offer was shown. Pick another name.`
    }
  }
  const mascot = parseBotAvatar(randomMascotAvatar(null))
  const offeredAt = Date.now()
  const offerId = randomUUID()
  const offer: LlwWorkspaceBotCreateOffer = {
    offerId,
    workspaceId: verified.workspaceId,
    proposal: {
      ...proposal,
      agent,
      ...(mascot?.kind === 'mascot' ? { mascot: mascot.id } : {}),
      ...(remote ? { destination: remote.destination } : {})
    },
    offeredAt
  }
  const appended = await host.appendAgentStart(
    chat,
    { body: workspaceBotOfferBody(offer), messageId: `llw-bot-create-offer:${offerId}` },
    offeredAt
  )
  if (!appended) {
    throw new InvalidArgumentError('Your asking chat changed before the offer could be shown.')
  }
  new LlwChatOfferStore(runtime.parts.orchestration.getOrchestrationDb()).createOpen({
    offerId,
    kind: 'workspace-bot-create',
    payloadJson: JSON.stringify(offer),
    now: offeredAt
  })
  const setup = botCreateOfferRunText(offer.proposal)
  return {
    offered: true,
    offerId,
    message: `Your owner now sees a card proposing ${proposal.name}${remote ? ` on ${remote.destination.label}` : ''}${setup ? ` on ${setup}` : ''}. Nothing is created until they press Create bot.`
  }
}

export const LLW_CHAT_OFFER_RPC_METHODS = [
  defineMethod({
    name: 'bots.llwOfferGetStates',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwChatOfferGetStatesParams,
    handler: (params, context): LlwChatOfferGetStatesResult => {
      assertStrictUiOwnerCaller(context, 'Offer states can only be read in Orca.')
      const store = new LlwChatOfferStore(context.runtime.parts.orchestration.getOrchestrationDb())
      return { states: store.getStates(params.offerIds) }
    }
  }),
  defineMethod({
    name: 'bots.llwOfferAcceptBot',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwChatOfferAcceptBotParams,
    handler: async (params, context): Promise<LlwChatOfferAcceptBotResult> => {
      assertStrictUiOwnerCaller(context, 'Only the human owner in Orca can approve a bot card.')
      const { runtime } = context
      runtime.parts.bots.records.assertEnabled()
      return runLlwOfferSerialized(params.offerId, async () => {
        const store = new LlwChatOfferStore(runtime.parts.orchestration.getOrchestrationDb())
        const record = store.get(params.offerId)
        if (!record || record.kind !== 'workspace-bot-create') {
          throw new InvalidArgumentError('Bot creation offer was not found.')
        }
        if (record.status === 'dismissed') {
          throw new InvalidArgumentError('This bot creation offer was already dismissed.')
        }
        const storedOffer = parseStoredWorkspaceOffer(record.payloadJson)
        if (record.status === 'created') {
          if (storedOffer?.proposal.destination) {
            return { bot: null, state: toPublicOfferState(record), alreadyCreated: true }
          }
          const existing = runtime.parts.bots.records
            .list()
            .find((entry) => entry.id === record.targetId)
          if (!existing) {
            throw new InvalidArgumentError(
              'A bot was already created from that card, then deleted.'
            )
          }
          return { bot: existing, state: toPublicOfferState(record), alreadyCreated: true }
        }
        if (!storedOffer) {
          throw new InvalidArgumentError('Stored bot creation offer payload is invalid.')
        }
        if (params.recordedRemoteBot) {
          if (!storedOffer.proposal.destination) {
            throw new InvalidArgumentError('recordedRemoteBot requires a remote destination offer.')
          }
          const { id, name } = params.recordedRemoteBot
          const state = store.markCreated(params.offerId, id, name)
          runtime.parts.bots.notifyBotsChanged({ kinds: ['bot'] })
          return { bot: null, state, alreadyCreated: false }
        }
        const fallbackAgent = storedOffer.proposal.agent ?? BOT_AGENTS[0]
        const raw =
          params.create ??
          proposalCreateParams(storedOffer.proposal, fallbackAgent, { templatePackages: true })
        const { handOff, takingOver, fromOffer: _o, fromShare: _s, fromTemplate, ...rest } = raw
        const bot = fromTemplate
          ? await createBotFromTemplate(botShareCreateDeps(runtime), { ...rest, fromTemplate })
          : await runtime.parts.bots.records.create(rest)
        const state = store.markCreated(params.offerId, bot.id, bot.name)
        if (bot.projectId) {
          runtime.parts.events.notifyMcpServersChanged()
        }
        if (!takingOver) {
          const kickoff = handOff ? botMadeForWorkspacesKickoff(handOff) : botFirstKickoff(bot)
          runtimeBotChats(runtime)
            .sendToChat(bot.id, 'owner', kickoff, 'bot-created')
            .catch((error: unknown) => console.warn('[bots] first-run kickoff failed:', error))
        }
        runtime.parts.bots.notifyBotsChanged({ kinds: ['bot'] })
        return { bot, state, alreadyCreated: false }
      })
    }
  }),
  defineMethod({
    name: 'bots.llwOfferDismiss',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LlwChatOfferDismissParams,
    handler: async (params, context): Promise<LlwChatOfferDismissResult> => {
      assertStrictUiOwnerCaller(context, 'Only the human owner in Orca can dismiss an offer card.')
      const { runtime } = context
      return runLlwOfferSerialized(params.offerId, async () => {
        const store = new LlwChatOfferStore(runtime.parts.orchestration.getOrchestrationDb())
        const record = store.get(params.offerId)
        if (!record) {
          throw new InvalidArgumentError('Approval offer was not found.')
        }
        if (record.status === 'created') {
          throw new InvalidArgumentError('This approval offer was already accepted.')
        }
        if (record.status === 'dismissed') {
          return { state: toPublicOfferState(record) }
        }
        const state = store.markDismissed(params.offerId)
        runtime.parts.bots.notifyBotsChanged({ kinds: ['bot', 'groups'] })
        return { state }
      })
    }
  })
] as const

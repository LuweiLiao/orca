import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  createBot,
  openBotHomeTabById,
  refreshBotHost,
  useBots,
  useHostBots
} from '@/lib/bot-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import { botHostHas } from '@/lib/bot-host-status'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { BOTS_TEMPLATES_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import { BOT_AGENTS, type Bot } from '../../../../shared/bot-types'
import { proposalCreateParams } from '../../../../shared/bots/bot-proposal'
import type {
  LlwChatOfferState,
  LlwWorkspaceBotCreateOffer
} from '../../../../shared/bots/llw-chat-offers'
import {
  LOCAL_EXECUTION_HOST_ID,
  UNRESOLVED_OWNER_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import type { BotCreateParams } from '../../../../shared/rpc-contract/bots-params'
import type {
  LlwChatOfferAcceptBotResult,
  LlwChatOfferDismissResult
} from '../../../../shared/rpc-contract/llw-chat-offer-params'
import { botOfferRoutes, type BotOfferRoute } from '../bots/bot-offer-acceptance'
import { botErrorMessage } from '../bots/bot-presentation'
import type { BotOfferDialogAcceptance } from '../bots/use-bot-offer-host-choice'
import { useOwnInstallation } from '../bots/use-paired-server-client-mentions'
import { useLlwChatOfferState } from './llw-bot-cards'

async function executeWorkspaceBotOfferCreate(input: {
  offer: LlwWorkspaceBotCreateOffer
  target: BotOfferRoute | undefined
  destinationRoute: BotOfferRoute | undefined
  params: BotCreateParams
  applyState: (next: LlwChatOfferState) => void
}): Promise<Bot | null> {
  const { offer, target, destinationRoute, params, applyState } = input
  const { proposal } = offer
  const effectiveTarget = proposal.destination ? (target ?? destinationRoute) : target
  if (
    proposal.destination ||
    (effectiveTarget && effectiveTarget.hostId !== LOCAL_EXECUTION_HOST_ID)
  ) {
    if (!effectiveTarget || effectiveTarget.blocked) {
      throw new Error(
        `Cannot reach ${proposal.destination?.label ?? effectiveTarget?.label ?? 'remote server'}.`
      )
    }
    const remoteBot = await createBot(effectiveTarget.hostId, params)
    if (!remoteBot) {
      return null
    }
    const recorded = await callRuntimeRpc<LlwChatOfferAcceptBotResult>(
      botHostTarget(LOCAL_EXECUTION_HOST_ID),
      'bots.llwOfferAcceptBot',
      {
        offerId: offer.offerId,
        recordedRemoteBot: { id: remoteBot.id, name: remoteBot.name }
      }
    )
    applyState(recorded.state)
    void refreshBotHost(effectiveTarget.hostId)
    return remoteBot
  }
  const result = await callRuntimeRpc<LlwChatOfferAcceptBotResult>(
    botHostTarget(LOCAL_EXECUTION_HOST_ID),
    'bots.llwOfferAcceptBot',
    { offerId: offer.offerId, create: params }
  )
  applyState(result.state)
  void refreshBotHost(LOCAL_EXECUTION_HOST_ID)
  return result.bot
}

export function useLlwWorkspaceBotOffer(offer: LlwWorkspaceBotCreateOffer) {
  const t = useTranslate()
  const { proposal } = offer
  const bots = useBots()
  const localBots = useHostBots(LOCAL_EXECUTION_HOST_ID)
  const { state, applyState } = useLlwChatOfferState(offer.offerId, LOCAL_EXECUTION_HOST_ID)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const inFlight = useRef(false)

  const environments = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    proposal.destination || editing ? runtimeEnvironments : null
  )
  const statuses = useRuntimeStatusByEnvironmentId()
  const ownInstallationId = useOwnInstallation()
  const routes = useMemo(
    () => (environments ? botOfferRoutes(environments, statuses, ownInstallationId) : []),
    [environments, statuses, ownInstallationId]
  )
  const destinationRoute = useMemo(() => {
    const installationId = proposal.destination?.installationId
    if (!installationId) {
      return undefined
    }
    const matches = routes.filter((route) => route.installationId === installationId)
    return matches.length === 1 ? matches[0] : undefined
  }, [proposal.destination?.installationId, routes])

  const status = state?.status ?? 'open'
  const targetHostId = proposal.destination
    ? (destinationRoute?.hostId ?? LOCAL_EXECUTION_HOST_ID)
    : LOCAL_EXECUTION_HOST_ID
  const createdBot =
    status === 'created' && state?.targetId
      ? bots.find((bot) => bot.id === state.targetId && bot.hostId === targetHostId)
      : undefined
  const hostBots = proposal.destination
    ? bots.filter((bot) => bot.hostId === destinationRoute?.hostId)
    : localBots
  const nameTaken =
    status === 'open' &&
    hostBots.some((bot) => bot.name.trim().toLowerCase() === proposal.name.trim().toLowerCase())
  const destinationBlocked =
    status === 'open' &&
    Boolean(proposal.destination) &&
    (!destinationRoute || Boolean(destinationRoute.blocked))
  const agent = proposal.agent ?? BOT_AGENTS[0]
  const shownTitle = state?.targetName ?? createdBot?.name ?? proposal.name

  const submitCreate = (
    target: BotOfferRoute | undefined,
    params: BotCreateParams
  ): Promise<Bot | null> => {
    if (inFlight.current) {
      return Promise.resolve(null)
    }
    inFlight.current = true
    setBusy(true)
    return executeWorkspaceBotOfferCreate({
      offer,
      target,
      destinationRoute,
      params,
      applyState
    }).finally(() => {
      inFlight.current = false
      setBusy(false)
    })
  }

  const handleDirectCreate = (): void => {
    if (busy || nameTaken || destinationBlocked) {
      return
    }
    const params = proposalCreateParams(proposal, agent, {
      templatePackages: botHostHas(targetHostId, BOTS_TEMPLATES_RUNTIME_CAPABILITY)
    })
    void submitCreate(destinationRoute, params).catch((error: unknown) => {
      toast.error(botErrorMessage(error))
    })
  }

  const handleDismiss = (): void => {
    if (busy || inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    void callRuntimeRpc<LlwChatOfferDismissResult>(
      botHostTarget(LOCAL_EXECUTION_HOST_ID),
      'bots.llwOfferDismiss',
      { offerId: offer.offerId }
    )
      .then((result) => applyState(result.state))
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => {
        inFlight.current = false
        setBusy(false)
      })
  }

  const handleOpenCreated = (): void => {
    if (state?.targetId) {
      void openBotHomeTabById({ hostId: targetHostId, id: state.targetId })
    }
  }

  const dialogAcceptance: BotOfferDialogAcceptance = {
    sourceHostId: LOCAL_EXECUTION_HOST_ID,
    explicit: Boolean(proposal.destination),
    initial: proposal.destination
      ? (destinationRoute ?? {
          hostId: UNRESOLVED_OWNER_HOST_ID,
          label: proposal.destination.label
        })
      : {
          hostId: LOCAL_EXECUTION_HOST_ID,
          label: t('auto.components.sidebar.hostSection.thisComputer', 'This computer')
        },
    routes,
    busy,
    submit: submitCreate
  }

  return {
    agent,
    busy,
    createdBot,
    destinationBlocked,
    dialogAcceptance,
    editing,
    handleDirectCreate,
    handleDismiss,
    handleOpenCreated,
    nameTaken,
    setEditing,
    shownTitle,
    status
  }
}

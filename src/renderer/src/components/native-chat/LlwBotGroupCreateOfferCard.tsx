import { useMemo, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { refreshBotGroups, useBotGroups } from '@/lib/bot-group-list'
import { botHostTarget } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  formatLlwBotGroupReplyModeLabel,
  type LlwBotGroupCreateOffer
} from '../../../../shared/bots/llw-chat-offers'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type {
  LlwBotGroupAcceptOfferResult,
  LlwChatOfferDismissResult
} from '../../../../shared/rpc-contract/llw-chat-offer-params'
import { BotGroupFaceCluster } from '../bots/BotGroupFaceCluster'
import { botErrorMessage } from '../bots/bot-presentation'
import {
  NativeChatCardActions,
  NativeChatCardFrame,
  NativeChatCardStatus
} from './NativeChatCardFrame'
import { useLlwChatOfferState } from './llw-bot-cards'

export function LlwBotGroupCreateOfferCard({
  offer
}: {
  offer: LlwBotGroupCreateOffer
  messageId: string
}): React.JSX.Element {
  const t = useTranslate()
  const localBots = useHostBots(LOCAL_EXECUTION_HOST_ID)
  const groups = useBotGroups()
  const { state, applyState } = useLlwChatOfferState(offer.offerId, LOCAL_EXECUTION_HOST_ID)
  const [busy, setBusy] = useState(false)
  const [createdFallback, setCreatedFallback] = useState<BotGroup | null>(null)
  const inFlight = useRef(false)

  const resolvedMembers = useMemo(
    () =>
      offer.members.map((member) => ({
        ...member,
        bot: localBots.find((entry) => entry.id === member.botId) ?? null
      })),
    [localBots, offer.members]
  )
  const liveBots = useMemo(
    () => resolvedMembers.flatMap((member) => (member.bot ? [member.bot] : [])),
    [resolvedMembers]
  )
  const missingMembers = useMemo(
    () => resolvedMembers.filter((member) => member.bot === null),
    [resolvedMembers]
  )

  const status = state?.status ?? 'open'
  const createdGroup =
    status === 'created' && state?.targetId
      ? (groups.find((group) => group.id === state.targetId) ??
        (createdFallback?.id === state.targetId ? createdFallback : null))
      : null
  const duplicateNameNow =
    status === 'open' &&
    groups.some(
      (group) =>
        group.hostId === LOCAL_EXECUTION_HOST_ID &&
        group.name.trim().toLowerCase() === offer.name.trim().toLowerCase()
    )
  const replyModeText = formatLlwBotGroupReplyModeLabel(offer.replyMode, offer.members)
  const shownTitle = state?.targetName ?? createdGroup?.name ?? offer.name

  const handleCreateGroup = (): void => {
    if (busy || inFlight.current || missingMembers.length > 0) {
      return
    }
    inFlight.current = true
    setBusy(true)
    void callRuntimeRpc<LlwBotGroupAcceptOfferResult>(
      botHostTarget(LOCAL_EXECUTION_HOST_ID),
      'bots.groups.llwAcceptOffer',
      { offerId: offer.offerId }
    )
      .then((result) => {
        setCreatedFallback(result.group)
        applyState(result.state)
        void refreshBotGroups()
      })
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => {
        inFlight.current = false
        setBusy(false)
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

  const handleOpenGroup = (): void => {
    if (!createdGroup) {
      return
    }
    void openBotGroup(createdGroup).catch((error: unknown) => toast.error(botErrorMessage(error)))
  }

  const statusBadge =
    status === 'created' ? (
      <NativeChatCardStatus tone={createdGroup ? 'success' : 'muted'}>
        {createdGroup
          ? t('components.native-chat.llwOffer.created', 'Created')
          : t('components.native-chat.llwOffer.createdDeleted', 'Created · Deleted')}
      </NativeChatCardStatus>
    ) : status === 'dismissed' ? (
      <NativeChatCardStatus tone="muted">
        {t('components.native-chat.llwOffer.dismissed', 'Dismissed')}
      </NativeChatCardStatus>
    ) : null

  return (
    <div className="group/card [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-ring">
      <NativeChatCardFrame
        avatar={
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
            <BotGroupFaceCluster members={liveBots} compact />
          </div>
        }
        heading={t('components.native-chat.llwOffer.newBotGroupHeading', 'New bot group')}
        status={statusBadge}
        label={shownTitle}
        title={
          createdGroup ? (
            <button
              type="button"
              className="min-w-0 rounded-sm text-left [overflow-wrap:anywhere] hover:underline focus-visible:outline-none"
              onClick={handleOpenGroup}
            >
              {shownTitle}
            </button>
          ) : (
            shownTitle
          )
        }
        footer={
          status === 'dismissed' || (status === 'created' && !createdGroup) ? undefined : (
            <NativeChatCardActions stretchOnNarrow={false}>
              {status === 'created' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t(
                    'components.native-chat.llwOffer.openGroupAria',
                    'Open group {{name}}',
                    { name: shownTitle }
                  )}
                  onClick={handleOpenGroup}
                >
                  <ArrowUpRight aria-hidden />
                  {t('components.native-chat.llwOffer.openGroup', 'Open group')}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={handleDismiss}
                  >
                    {t('components.native-chat.llwOffer.notNow', 'Not now')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || missingMembers.length > 0}
                    onClick={handleCreateGroup}
                  >
                    {t('components.native-chat.llwOffer.createGroup', 'Create group')}
                  </Button>
                </>
              )}
            </NativeChatCardActions>
          )
        }
      >
        <p className="mb-1.5 text-xs text-muted-foreground">{replyModeText}</p>
        <div className="flex flex-wrap gap-1.5">
          {resolvedMembers.map((member) => (
            <span
              key={member.botId}
              className={cn(
                'inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs',
                member.bot
                  ? 'border-border bg-muted text-foreground'
                  : 'border-destructive/40 bg-destructive/10 text-destructive line-through'
              )}
            >
              {member.bot?.name ?? member.name}
            </span>
          ))}
        </div>
        {status === 'open' && missingMembers.length > 0 ? (
          <p className="mt-1.5 text-xs text-status-warning-text">
            {t(
              'components.native-chat.llwOffer.missingGroupMembers',
              'Missing bot(s): {{names}}. Group cannot be created because one or more proposed members were deleted.',
              { names: missingMembers.map((m) => m.name).join(', ') }
            )}
          </p>
        ) : null}
        {duplicateNameNow ? (
          <p className="mt-1 text-xs text-status-warning-text">
            {t(
              'components.native-chat.llwOffer.groupNameExists',
              'A bot group named {{name}} already exists.',
              { name: offer.name }
            )}
          </p>
        ) : null}
      </NativeChatCardFrame>
    </div>
  )
}

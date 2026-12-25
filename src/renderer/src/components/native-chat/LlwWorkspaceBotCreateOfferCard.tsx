import { Suspense } from 'react'
import { ArrowUpRight, ChevronRight, Pencil } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { botProposalDetails } from '../../../../shared/bots/create/bot-create-offer-view'
import { botCreateOfferLaunchText } from '../../../../shared/bots/create/bot-proposal'
import { botTemplateText } from '../../../../shared/bots/create/bot-template-text'
import type { LlwWorkspaceBotCreateOffer } from '../../../../shared/bots/llw-chat-offers'
import { AgentIcon } from '../agent/icons/AgentIcon'
import { BotAvatar } from '../bots/avatars/BotAvatar'
import { NativeChatCardFact } from './NativeChatAutomationCardDetails'
import { ProposalAvatar } from './NativeChatBotCreateOfferCard'
import {
  NativeChatCardActions,
  NativeChatCardFrame,
  NativeChatCardStatus
} from './NativeChatCardFrame'
import { botCreateOfferSay } from './bot-create-offer-copy'
import { NativeChatExpandable } from './messages/disclosure/NativeChatExpandable'
import { useNativeChatDisclosure } from './messages/disclosure/native-chat-disclosure-store'
import { useLlwWorkspaceBotOffer } from './use-llw-workspace-bot-offer'

const LazyNewBotDialog = lazy(() =>
  import('../bots/create/NewBotDialog').then((module) => ({ default: module.NewBotDialog }))
)

const DISCLOSURE_PREFIX = 'llw-workspace-bot-offer:'

export function LlwWorkspaceBotCreateOfferCard({
  offer,
  messageId
}: {
  offer: LlwWorkspaceBotCreateOffer
  messageId: string
}): React.JSX.Element {
  const t = useTranslate()
  const say = botCreateOfferSay(t)
  const { proposal } = offer
  const card = useLlwWorkspaceBotOffer(offer)
  const { open, setOpen } = useNativeChatDisclosure(
    messageId ? `${DISCLOSURE_PREFIX}${messageId}` : undefined,
    false,
    DISCLOSURE_PREFIX
  )

  const details = botProposalDetails(proposal, (text) => botTemplateText(text, t))
  const hasDetails = details.length > 0
  const launchText = botCreateOfferLaunchText(proposal.launch)
  const agentLabel = [getAgentLabel(card.agent), launchText].filter(Boolean).join(' · ')

  const statusBadge =
    card.status === 'created' ? (
      <NativeChatCardStatus tone={card.createdBot ? 'success' : 'muted'}>
        {card.createdBot
          ? say('created')
          : t('components.native-chat.llwOffer.createdDeleted', 'Created · Deleted')}
      </NativeChatCardStatus>
    ) : card.status === 'dismissed' ? (
      <NativeChatCardStatus tone="muted">
        {t('components.native-chat.llwOffer.dismissed', 'Dismissed')}
      </NativeChatCardStatus>
    ) : null

  return (
    <div className="group/card [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-ring">
      <NativeChatCardFrame
        avatar={
          card.createdBot ? (
            <BotAvatar bot={card.createdBot} className="mt-0.5 size-8 rounded-lg" />
          ) : (
            <ProposalAvatar proposal={proposal} />
          )
        }
        heading={t('components.native-chat.botCreateOffer.heading', 'New bot')}
        status={statusBadge}
        trailing={
          card.status === 'open' && !card.nameTaken ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={say('edit')}
              disabled={card.busy}
              onClick={() => card.setEditing(true)}
            >
              <Pencil aria-hidden />
            </Button>
          ) : null
        }
        label={card.shownTitle}
        title={
          card.createdBot ? (
            <button
              type="button"
              className="min-w-0 rounded-sm text-left [overflow-wrap:anywhere] hover:underline focus-visible:outline-none"
              onClick={card.handleOpenCreated}
            >
              {card.shownTitle}
            </button>
          ) : (
            card.shownTitle
          )
        }
        footer={
          card.status === 'dismissed' ||
          (card.status === 'created' && !card.createdBot) ? undefined : (
            <NativeChatCardActions stretchOnNarrow={false}>
              {card.status === 'created' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={say('openBot', { name: card.shownTitle })}
                  onClick={card.handleOpenCreated}
                >
                  <ArrowUpRight aria-hidden />
                  {say('open')}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={card.busy}
                    onClick={card.handleDismiss}
                  >
                    {t('components.native-chat.llwOffer.notNow', 'Not now')}
                  </Button>
                  {card.nameTaken ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={card.busy}
                      onClick={() => card.setEditing(true)}
                    >
                      {say('rename')}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      disabled={card.busy || card.destinationBlocked}
                      onClick={card.handleDirectCreate}
                    >
                      {say('create')}
                    </Button>
                  )}
                </>
              )}
            </NativeChatCardActions>
          )
        }
      >
        <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {proposal.destination ? <span>{proposal.destination.label}</span> : null}
          <span className="inline-flex min-w-0 items-center gap-1">
            <AgentIcon agent={card.agent} size={12} />
            <span className="[overflow-wrap:anywhere]">{agentLabel}</span>
          </span>
        </div>
        <p className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {proposal.purpose}
        </p>
        {card.nameTaken ? (
          <p className="mt-1 text-xs text-status-warning-text">
            {t(
              'components.native-chat.llwOffer.botNameTaken',
              'A bot named {{name}} already exists. Rename it before creating.',
              { name: proposal.name }
            )}
          </p>
        ) : null}
        {card.destinationBlocked && proposal.destination ? (
          <p className="mt-1 text-xs text-status-warning-text">
            {t('components.native-chat.llwOffer.cannotReachHost', 'Cannot reach {{host}}.', {
              host: proposal.destination.label
            })}
          </p>
        ) : null}
        {hasDetails ? (
          <>
            <Button
              type="button"
              variant="link-muted"
              size="inlineText"
              className="mt-1"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {t('components.native-chat.notices.details', 'Details')}
              <ChevronRight
                className={cn(
                  'size-3 transition-transform motion-reduce:transition-none',
                  open && 'rotate-90'
                )}
                aria-hidden
              />
            </Button>
            <NativeChatExpandable open={open}>
              {open ? (
                <dl className="mt-2 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 border-t border-border pt-2">
                  {details.map((detail) => (
                    <NativeChatCardFact key={detail.label} label={say(detail.label)}>
                      {detail.text}
                    </NativeChatCardFact>
                  ))}
                </dl>
              ) : null}
            </NativeChatExpandable>
          </>
        ) : null}
      </NativeChatCardFrame>
      {card.editing ? (
        <Suspense fallback={null}>
          <LazyNewBotDialog
            open
            onOpenChange={(next) => card.setEditing(next)}
            proposal={proposal}
            offerAcceptance={card.dialogAcceptance}
            initialSetup={
              proposal.agent ? { agent: proposal.agent, launch: proposal.launch } : undefined
            }
            origin={t(
              'components.native-chat.llwOffer.proposedFromWorkspaceChat',
              'Proposed from Workspace Chat'
            )}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

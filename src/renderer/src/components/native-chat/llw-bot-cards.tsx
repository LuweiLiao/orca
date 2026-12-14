import { Suspense, useCallback, useEffect, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { botHostTarget } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  readLlwChatOfferFrame,
  type LlwChatOfferState
} from '../../../../shared/bots/llw-chat-offers'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import type { LlwChatOfferGetStatesResult } from '../../../../shared/rpc-contract/llw-chat-offer-params'

const LLW_OFFER_STATE_EVENT = 'orca:llw-chat-offer-state'
const cachedOfferStates = new Map<string, LlwChatOfferState>()

type OfferStateEventDetail = {
  offerId: string
  state: LlwChatOfferState
}

const LazyLlwWorkspaceBotCreateOfferCard = lazy(() =>
  import('./LlwWorkspaceBotCreateOfferCard').then((module) => ({
    default: module.LlwWorkspaceBotCreateOfferCard
  }))
)

const LazyLlwBotGroupCreateOfferCard = lazy(() =>
  import('./LlwBotGroupCreateOfferCard').then((module) => ({
    default: module.LlwBotGroupCreateOfferCard
  }))
)

export function emitLlwOfferStateChanged(offerId: string, state: LlwChatOfferState): void {
  cachedOfferStates.set(offerId, state)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<OfferStateEventDetail>(LLW_OFFER_STATE_EVENT, {
        detail: { offerId, state }
      })
    )
  }
}

export function clearLlwOfferStateCacheForTests(): void {
  cachedOfferStates.clear()
}

export function useLlwChatOfferState(
  offerId: string,
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): {
  state: LlwChatOfferState | null
  loading: boolean
  refresh: () => void
  applyState: (next: LlwChatOfferState) => void
} {
  const [state, setState] = useState<LlwChatOfferState | null>(
    () => cachedOfferStates.get(offerId) ?? null
  )
  const [loading, setLoading] = useState(() => !cachedOfferStates.has(offerId))
  const [revision, setRevision] = useState(0)

  const refresh = useCallback(() => {
    setRevision((current) => current + 1)
  }, [])

  const applyState = useCallback(
    (next: LlwChatOfferState) => {
      emitLlwOfferStateChanged(offerId, next)
      setState(next)
      setLoading(false)
    },
    [offerId]
  )

  useEffect(() => {
    let active = true
    void callRuntimeRpc<LlwChatOfferGetStatesResult>(
      botHostTarget(hostId),
      'bots.llwOfferGetStates',
      { offerIds: [offerId] },
      { background: true }
    )
      .then((result) => {
        if (!active) {
          return
        }
        const fetched = result.states[offerId] ?? null
        if (fetched) {
          cachedOfferStates.set(offerId, fetched)
        }
        setState(fetched)
        setLoading(false)
      })
      .catch(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [hostId, offerId, revision])

  useEffect(() => {
    const onLocal = (event: Event): void => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined
      if (
        detail &&
        typeof detail === 'object' &&
        'offerId' in detail &&
        'state' in detail &&
        detail.offerId === offerId
      ) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: CustomEvent detail matches OfferStateEventDetail emitted above
        const next = (detail as OfferStateEventDetail).state
        setState(next)
        setLoading(false)
      }
    }
    window.addEventListener(LLW_OFFER_STATE_EVENT, onLocal)
    const stopBotsChanged = onBotsChanged(refresh, hostId, { kinds: ['bot', 'groups'] })
    return () => {
      window.removeEventListener(LLW_OFFER_STATE_EVENT, onLocal)
      stopBotsChanged()
    }
  }, [hostId, offerId, refresh])

  return { state, loading, refresh, applyState }
}

/** Renders LLW desktop approval cards carried in a status row's providerFrame, or null. */
export function llwNativeChatBotCard(
  block: NativeChatTextBlock,
  messageId: string
): React.JSX.Element | null {
  const card = readLlwChatOfferFrame(block)
  if (!card) {
    return null
  }
  if (card.kind === 'workspace-bot-create') {
    return (
      <Suspense fallback={null}>
        <LazyLlwWorkspaceBotCreateOfferCard offer={card.offer} messageId={messageId} />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={null}>
      <LazyLlwBotGroupCreateOfferCard offer={card.offer} messageId={messageId} />
    </Suspense>
  )
}

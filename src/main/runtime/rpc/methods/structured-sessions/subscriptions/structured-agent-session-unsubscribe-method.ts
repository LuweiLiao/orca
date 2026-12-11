import { SHARE_BY_SESSION } from '../../../../../../shared/bots/sharing/bot-share-rpc-methods'
import { UnsubscribeParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { MEMBER_SCOPED } from '../../../callers/rpc-method-callers'
import { defineMethod } from '../../../core'
import { requireStructuredCleanupHost } from '../creation/structured-agent-session-gate'
import { structuredAgentSessionSubscriptionBase as subscriptionBaseFor } from './structured-agent-session-subscription-id'

export const STRUCTURED_AGENT_SESSION_UNSUBSCRIBE_METHOD = defineMethod({
  name: 'agentSession.unsubscribe',
  permission: 'workspace',
  share: SHARE_BY_SESSION,
  callers: { phone: 'execution-host', teammate: MEMBER_SCOPED },
  params: UnsubscribeParams,
  handler: async (params, ctx) => {
    requireStructuredCleanupHost(ctx)
    const base = subscriptionBaseFor(ctx, params.sessionId)
    if (params.subscriptionId) {
      ctx.runtime.parts.events.subscriptions.cleanup(`${base}:${params.subscriptionId}`)
      return { unsubscribed: true }
    }
    ctx.runtime.parts.events.subscriptions.cleanup(base)
    ctx.runtime.parts.events.subscriptions.cleanupByPrefix(`${base}:`)
    return { unsubscribed: true }
  }
})

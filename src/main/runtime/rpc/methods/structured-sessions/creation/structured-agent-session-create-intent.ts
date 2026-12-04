import { computeAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import type { AgentSessionMutationEnvelope } from '../../../../../../shared/agent-session/agent-session-wire'
import type {
  StructuredAgentSessionResumeSource,
  StructuredAgentSessionFirstMessage
} from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { claudeLauncherFromOptions } from '../../../../../../shared/agent-launch/catalog/claude-cli-launch-agents'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { StructuredAgentSessionCaller } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { StructuredAgentCliSourceEvidence } from '../../../../../native-chat/conversation-adoption/structured-agent-cli-source'
import type { StructuredAgentId } from '../../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'

/** New creates keep the immutable client intent in the ledger; legacy creates keep attach identity. */
export function structuredAgentSessionCreateIntentFingerprint(params: {
  envelope: AgentSessionMutationEnvelope
  worktree: string
  agent: string
  forkFrom?: { sessionId: string; throughItemId: string }
  resumeFrom?: StructuredAgentSessionResumeSource
  tabId?: string
  firstMessage?: StructuredAgentSessionFirstMessage
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  userConversationName?: string
}): string {
  return computeAgentSessionPayloadFingerprint({
    method: 'agentSession.create',
    sessionId: params.envelope.sessionId,
    fields: {
      worktree: params.worktree,
      agent: params.agent,
      resumeFrom: params.resumeFrom,
      forkFrom: params.forkFrom,
      tabId: params.tabId,
      firstMessage: params.firstMessage,
      optionsMode: params.optionsMode,
      options: params.options,
      userConversationName: params.userConversationName
    }
  })
}

/** The runtime's create intent; a new launcher chat keeps its own model and effort defaults, never Claude's. */
export async function resolveStructuredCreateIntent(
  args: {
    runtime: OrcaRuntimeService
    seedSource?: 'chat' | 'configured'
    envelope: AgentSessionMutationEnvelope
    worktree: string
    agent: StructuredAgentId
    caller: StructuredAgentSessionCaller
    forkFrom?: { sessionId: string; throughItemId: string }
    resumeFrom?: StructuredAgentSessionResumeSource
    options?: Readonly<Record<string, string>>
  },
  structuredAgentCliSourceEvidence: StructuredAgentCliSourceEvidence | undefined
) {
  const intent = await args.runtime.parts.chatHost.resolveStructuredAgentSessionCreateIntent({
    seedSource: args.seedSource,
    envelope: args.envelope,
    worktree: args.worktree,
    agent: args.agent,
    callerKey: args.caller.callerKey,
    structuredAgentCliSourceEvidence,
    ...(args.resumeFrom ? { resumeFrom: args.resumeFrom } : {}),
    ...(args.forkFrom ? { forkFrom: args.forkFrom } : {})
  })
  const launcher =
    args.agent === 'claude' && !args.resumeFrom && !args.forkFrom
      ? claudeLauncherFromOptions(args.options)
      : null
  const launcherSeed =
    launcher && args.runtime.parts.chatHost.structuredAgentSessionLaunchSeedOptions(launcher)
  return launcherSeed ? { ...intent, options: launcherSeed } : intent
}

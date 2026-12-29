import type { AgentSessionWorkspaceKind } from '#shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '#shared/bot-types'
import { isBotGroupMemberSession } from '#shared/bots/groups/bot-group'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  sessionCallerOf,
  type OrchestrationSessionCaller
} from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import { structuredWorkerHostScope } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { RpcContext } from '../runtime/rpc/core'
import { creatorSession } from '../runtime/rpc/methods/orchestration/messaging/bot-recipient'
import { isBotSessionThreadLinked } from './chats/bot-chat-replacement'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { botOfSession } from './chats/bot-session-tabs'

export type VerifiedOwnerWorkspaceChatCaller = {
  sessionId: string
  workspaceId: string
  workspaceKind: AgentSessionWorkspaceKind
  provider?: string
  caller: OrchestrationSessionCaller
}

export type VerifiedLocalOfferCaller =
  | {
      sourceKind: 'workspace'
      sessionId: string
      workspaceId: string
      workspaceKind: AgentSessionWorkspaceKind
      provider?: string
      sourceLabel: string
      caller: OrchestrationSessionCaller
    }
  | {
      sourceKind: 'bot'
      sessionId: string
      bot: Bot
      sourceLabel: string
      caller: OrchestrationSessionCaller
    }

function forbidden(message: string): OrchestrationError {
  return new OrchestrationError('forbidden', message, { effectsApplied: false })
}

/** Local owner calls arrive unstamped (`undefined`) or stamped with `OWNER_RPC_CALLER_SCOPE`. */
export function isOwnerLocalCallerScope(scope: RpcContext['callerScope']): boolean {
  return scope === undefined || scope.kind === 'owner'
}

function isTeammateShareScope(scope: RpcContext['callerScope']): boolean {
  return scope?.kind === 'bot-share'
}

/** Verifies the caller is a local, human-owned Workspace Chat (not a worker, bot, remote, external, or bare shell). */
export async function assertOwnerWorkspaceChatCaller(
  runtime: OrcaRuntimeService,
  context: Pick<
    RpcContext,
    | 'caller'
    | 'pairedDeviceId'
    | 'callerScope'
    | 'plugin'
    | 'orchestrationCaller'
    | 'orchestrationCompatibilityEvidence'
  >
): Promise<VerifiedOwnerWorkspaceChatCaller> {
  if (
    context.caller?.kind !== 'local-cli' ||
    context.pairedDeviceId !== undefined ||
    !isOwnerLocalCallerScope(context.callerScope) ||
    context.plugin !== undefined
  ) {
    throw forbidden(
      'Bot group workspace commands are allowed only from a local owner Workspace Chat on this computer.'
    )
  }

  const caller = sessionCallerOf(context.orchestrationCaller)
  if (!caller) {
    throw forbidden(
      'Run this command from a local Orca Workspace Chat. Plain terminals, remote shells, and paired clients are not allowed.'
    )
  }

  await runtime.parts.chatHost.ensureStructuredAgentSessionHost().catch(() => undefined)
  const record = getStructuredAgentSessionHost()?.deps.store.getConversation(caller.sessionId)
  if (!record || !structuredWorkerHostScope(record.location)) {
    throw forbidden(
      'Could not verify a local Workspace Chat session on this computer for this command.'
    )
  }

  const { workspaceId, workspaceKind } = record.location
  if (workspaceKind !== 'git-worktree' && workspaceKind !== 'folder') {
    throw forbidden('Only git-worktree and folder Workspace Chats can access bot groups.')
  }

  const db = runtime.parts.orchestration.getOrchestrationDb()
  if (
    creatorSession(db, caller).dispatchId !== null ||
    db.dispatchLookup.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined) !==
      undefined
  ) {
    throw forbidden(
      'Dispatched workers cannot post to or read bot groups directly. Report back to your coordinator instead.'
    )
  }

  if (
    isBotGroupMemberSession(caller.sessionId) ||
    botOfSession(runtime.parts.bots.records, caller.sessionId) !== null
  ) {
    throw forbidden(
      'Bot chats and group member sessions cannot use workspace bot group commands. Use group peer requests instead.'
    )
  }

  const groupHomes = runtimeBotGroups(runtime)
    .store.list()
    .map((group) => folderWorkspaceKey(group.folderWorkspaceId))
  if (groupHomes.some((home) => home === workspaceId)) {
    throw forbidden('Bot group home workspaces cannot use workspace bot group commands.')
  }

  if (isBotSessionThreadLinked(runtime, caller.sessionId)) {
    throw forbidden('Externally linked conversations cannot post to or read bot groups directly.')
  }

  if (runtime.parts.bots.lookAround.botOfLook(caller.sessionId)) {
    throw forbidden('Automated look-around runs cannot access bot groups via workspace commands.')
  }

  return {
    sessionId: caller.sessionId,
    workspaceId,
    workspaceKind,
    provider: record.provider,
    caller
  }
}

/** Verifies the caller is a local owner Workspace Chat or a local Bot Home/task chat (never a group room, worker, remote, or bare shell). */
export async function assertLocalBotOrWorkspaceOfferCaller(
  runtime: OrcaRuntimeService,
  context: Pick<
    RpcContext,
    | 'caller'
    | 'pairedDeviceId'
    | 'callerScope'
    | 'plugin'
    | 'orchestrationCaller'
    | 'orchestrationCompatibilityEvidence'
  >
): Promise<VerifiedLocalOfferCaller> {
  if (
    context.caller?.kind !== 'local-cli' ||
    context.pairedDeviceId !== undefined ||
    !isOwnerLocalCallerScope(context.callerScope) ||
    context.plugin !== undefined
  ) {
    throw forbidden(
      'Bot group creation offers are allowed only from a local Workspace Chat or Bot chat on this computer.'
    )
  }

  const caller = sessionCallerOf(context.orchestrationCaller)
  if (!caller) {
    throw forbidden(
      'Run this command from a local Orca Workspace Chat or Bot chat. Plain terminals, remote shells, and paired clients are not allowed.'
    )
  }

  await runtime.parts.chatHost.ensureStructuredAgentSessionHost().catch(() => undefined)
  const record = getStructuredAgentSessionHost()?.deps.store.getConversation(caller.sessionId)
  if (!record || !structuredWorkerHostScope(record.location)) {
    throw forbidden(
      'Could not verify a local Workspace Chat or Bot chat session on this computer for this command.'
    )
  }

  const db = runtime.parts.orchestration.getOrchestrationDb()
  if (
    creatorSession(db, caller).dispatchId !== null ||
    db.dispatchLookup.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined) !==
      undefined
  ) {
    throw forbidden(
      'Dispatched workers cannot propose creating a bot group. Report back to your coordinator instead.'
    )
  }

  if (isBotGroupMemberSession(caller.sessionId)) {
    throw forbidden('Group room sessions cannot propose creating a new bot group.')
  }

  if (isBotSessionThreadLinked(runtime, caller.sessionId)) {
    throw forbidden('Externally linked conversations cannot propose creating a bot group.')
  }

  if (runtime.parts.bots.lookAround.botOfLook(caller.sessionId)) {
    throw forbidden('Automated look-around runs cannot propose creating a bot group.')
  }

  const bot = botOfSession(runtime.parts.bots.records, caller.sessionId)
  if (bot) {
    return {
      sourceKind: 'bot',
      sessionId: caller.sessionId,
      bot,
      sourceLabel: bot.name,
      caller
    }
  }

  const verifiedWorkspace = await assertOwnerWorkspaceChatCaller(runtime, context)
  return {
    sourceKind: 'workspace',
    sessionId: verifiedWorkspace.sessionId,
    workspaceId: verifiedWorkspace.workspaceId,
    workspaceKind: verifiedWorkspace.workspaceKind,
    provider: verifiedWorkspace.provider,
    sourceLabel: verifiedWorkspace.workspaceId,
    caller: verifiedWorkspace.caller
  }
}

/** Strict owner-only UI guard: ONLY desktop or non-agent paired-device may accept or dismiss offer cards (never CLI/agent). */
export function assertStrictUiOwnerCaller(
  context: Pick<RpcContext, 'caller' | 'callerScope' | 'plugin'>,
  message = 'Only the human owner in Orca can approve or dismiss this card.'
): void {
  if (isTeammateShareScope(context.callerScope) || context.plugin !== undefined) {
    throw forbidden(message)
  }
  if (context.caller?.kind === 'desktop' && isOwnerLocalCallerScope(context.callerScope)) {
    return
  }
  if (context.caller?.kind === 'paired-device' && context.caller.agent !== true) {
    return
  }
  throw forbidden(message)
}

/** Only the human owner (desktop UI, non-agent paired device, or a non-agent local terminal) may change group policies. */
export function assertHumanOwnerPolicyCaller(
  runtime: {
    parts: {
      orchestration: Pick<OrcaRuntimeService['parts']['orchestration'], 'getOrchestrationDb'>
    }
  },
  context: Pick<
    RpcContext,
    | 'caller'
    | 'pairedDeviceId'
    | 'callerScope'
    | 'plugin'
    | 'orchestrationCaller'
    | 'orchestrationCompatibilityEvidence'
  >
): void {
  if (isTeammateShareScope(context.callerScope) || context.plugin !== undefined) {
    throw forbidden(
      'Only the human owner on this computer can change bot group workspace policies.'
    )
  }

  if (context.caller?.kind === 'desktop' && isOwnerLocalCallerScope(context.callerScope)) {
    return
  }

  if (context.caller?.kind === 'paired-device' && context.caller.agent !== true) {
    return
  }

  if (
    context.caller?.kind !== 'local-cli' ||
    context.pairedDeviceId !== undefined ||
    !isOwnerLocalCallerScope(context.callerScope)
  ) {
    throw forbidden(
      'Only the human owner on this computer can change bot group workspace policies.'
    )
  }

  const evidence = context.orchestrationCompatibilityEvidence
  if (
    context.orchestrationCaller !== undefined ||
    evidence?.agentSessionId !== undefined ||
    evidence?.launchToken !== undefined ||
    evidence?.host !== undefined
  ) {
    throw forbidden(
      'Agents inside chats or dispatched sessions cannot change bot group workspace policies. Run this command from your own local terminal.'
    )
  }

  if (evidence?.terminalHandle || evidence?.paneKey) {
    const activeDispatch = runtime.parts.orchestration
      .getOrchestrationDb()
      .dispatchLookup.getActiveDispatchForIdentity(evidence.terminalHandle ?? '', evidence.paneKey)
    if (activeDispatch) {
      throw forbidden(
        'Dispatched terminal workers cannot change bot group workspace policies. Run this command from your own local terminal.'
      )
    }
  }
}

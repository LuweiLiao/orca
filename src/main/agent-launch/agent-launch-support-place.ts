import { STRUCTURED_AGENT_RUNTIME_METADATA } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import type { StructuredChatHost } from '../runtime/session-tabs/chat/structured-chat-host-contract'
import { structuredLaunchProviderFor } from '../../shared/agent-launch/catalog/claude-cli-launch-agents'

export type StructuredCreateSupport = Awaited<
  ReturnType<StructuredChatHost['getStructuredAgentSessionCreateSupport']>
>

export const REGISTERED_STRUCTURED_AGENTS: readonly string[] =
  STRUCTURED_AGENT_RUNTIME_METADATA.map(({ definition }) => definition.agent)

/** Where a launch's chat support is read: its workspace, or the repo a workspace is about to be
 *  created in, which runs where the repo does. */
export type AgentLaunchSupportPlace = { worktreeId: string } | { repoSelector: string }

export type CreateSupportRuntime = {
  parts: { chatHost: Pick<StructuredChatHost, 'getStructuredAgentSessionCreateSupport'> }
}

/** Unknown host support must fall back to a terminal. */
export async function readStructuredCreateSupport(
  runtime: CreateSupportRuntime,
  place: AgentLaunchSupportPlace,
  agent: TuiAgent | undefined,
  requireChatToolIdentity: boolean
): Promise<StructuredCreateSupport | null> {
  // A launcher such as ccb opens its Claude chat, so support is read for the provider it runs.
  const provider = agent && structuredLaunchProviderFor(agent).agent
  if (!provider || !REGISTERED_STRUCTURED_AGENTS.includes(provider)) {
    return { supported: false, reason: 'agent' }
  }
  // These launches have no chat tab to offer the install, so they keep the agent's own CLI.
  const options = { requireInstalledChatProgram: true, requireChatToolIdentity }
  try {
    return await runtime.parts.chatHost.getStructuredAgentSessionCreateSupport(
      'worktreeId' in place ? `id:${place.worktreeId}` : { repo: place.repoSelector },
      provider,
      options
    )
  } catch {
    return null
  }
}

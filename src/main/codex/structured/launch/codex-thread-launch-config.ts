import { waitForPromiseWithSignal } from '../../../../shared/concurrency/abort-signal-reason'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { prepareCodexThreadLaunch } from './codex-background-compaction'
import { withCodexReadOnlyMcpOff } from '../prompts/codex-structured-read-only'
import { codexChatCapabilityLaunch } from '../catalog/codex-chat-capabilities'
import type { CodexStructuredLaunch } from '../session-lifecycle/codex-structured-session-state'

/** The thread open's config: read-only MCP off, bot tools & linked skill roots, then the chat's
 *  Skill/MCP selection, each after initialize and before the thread opens. */
export async function codexThreadLaunchConfig(
  connection: CodexAppServerConnection,
  launch: CodexStructuredLaunch,
  options: Readonly<Record<string, string>> | undefined,
  context: {
    init: unknown
    sessionId: string
    signal: AbortSignal
    current: () => void
    timeoutMs: number | undefined
    logger?: StructuredAgentSessionLogger
  }
) {
  const { signal, current } = context
  const log = {
    sessionId: context.sessionId,
    ...(context.logger ? { logger: context.logger } : {})
  }
  // A read-only thread opens only with every MCP server its config has turned off.
  const opening = await waitForPromiseWithSignal(
    withCodexReadOnlyMcpOff(connection, launch, context.timeoutMs),
    signal
  )
  current()
  const prepared = await waitForPromiseWithSignal(
    prepareCodexThreadLaunch(connection, opening, { init: context.init, log }),
    signal
  )
  current()
  const capabilities = await waitForPromiseWithSignal(
    codexChatCapabilityLaunch(connection, launch.cwd, options, context.timeoutMs),
    signal
  )
  current()
  return {
    threadLaunch: capabilities.withThreadConfig(prepared.launch),
    backgroundCompactionApplied: prepared.backgroundCompactionApplied,
    capabilities: capabilities.state
  }
}

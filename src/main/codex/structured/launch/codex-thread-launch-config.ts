import { waitForPromiseWithSignal } from '../../../../shared/concurrency/abort-signal-reason'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { NATIVE_CHAT_SCRATCH_DIR_ENV } from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { prepareCodexThreadLaunch } from './codex-background-compaction'
import * as codexBotTools from './codex-bot-tools-fit'
import { withCodexReadOnlyMcpOff } from '../prompts/codex-structured-read-only'
import {
  codexChatCapabilityLaunch,
  seedCodexConfiguredMcp
} from '../catalog/codex-chat-capabilities'
import type { CodexStructuredLaunch } from '../session-lifecycle/codex-structured-session-state'

/** Prepares thread config (read-only MCP off, bot tools/skills, chat Skill/MCP selection) and opens the thread. */
export async function openCodexStructuredThread(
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
  const threadLaunch = capabilities.withThreadConfig(prepared.launch)
  const commandEnv = {
    ...launch.commandEnv,
    ...(launch.visuals ? { [NATIVE_CHAT_SCRATCH_DIR_ENV]: launch.visuals.folder } : {})
  }
  const opened = await waitForPromiseWithSignal(
    codexBotTools.openCodexThreadFitted(
      connection,
      { ...threadLaunch, commandEnv },
      {
        timeoutMs: context.timeoutMs ?? null,
        signal,
        onConfigRead: (response) => seedCodexConfiguredMcp(capabilities.state, response)
      },
      log
    ),
    signal
  )
  return {
    opened,
    backgroundCompactionApplied: prepared.backgroundCompactionApplied,
    capabilities: capabilities.state
  }
}

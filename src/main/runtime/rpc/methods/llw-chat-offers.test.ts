import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalPlainStatusItem } from '#shared/agent-session/journal/agent-session-journal-types'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '#shared/bot-types'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import {
  LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND,
  readLlwChatOfferFrame
} from '#shared/bots/llw-chat-offers'
import { LlwChatOfferStore } from '../../../bots/llw-chat-offer-store'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrchestrationSessionCaller } from '../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { OrcaRuntimeService } from '../../orca-runtime'
import { eraseRpcMethods, type RpcContext, type RpcMethod } from '../core'
import { needsOrchestrationCallerResolution } from '../orchestration/callers/orchestration-session-caller'
import { BOT_CREATE_OFFER_METHOD } from './bots/requests/create-offer'
import { LLW_CHAT_OFFER_RPC_METHODS } from './llw-workspace-bot-create-offer'

const hoisted = vi.hoisted(() => ({
  conversations: new Map<string, { location: AgentSessionRecord['location']; provider?: string }>(),
  appendAgentStart: vi.fn<StructuredAgentSessionHost['appendAgentStart']>(async () => true),
  sendToChat: vi.fn(async () => undefined)
}))

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        getConversation: (id: string) => hoisted.conversations.get(id) ?? null,
        listConversations: () => []
      }
    },
    captureAgentStartDestination: async (sessionId: string) => ({ sessionId }),
    appendAgentStart: hoisted.appendAgentStart
  })
}))

vi.mock('../../../bots/chats/bot-chat-session', () => ({
  runtimeBotChats: () => ({ sendToChat: hoisted.sendToChat })
}))

const ALL_METHODS = eraseRpcMethods([BOT_CREATE_OFFER_METHOD, ...LLW_CHAT_OFFER_RPC_METHODS])

function methodByName(name: string): RpcMethod {
  const found = ALL_METHODS.find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`Missing RPC method ${name}`)
  }
  return found
}

function toSessionId(raw: string): OrcaSessionId {
  if (!isOrcaSessionId(raw)) {
    throw new Error(`Invalid test session id: ${raw}`)
  }
  return raw
}

function makeSessionCaller(
  sessionId: string,
  workspaceId = 'wt-owner-1'
): OrchestrationSessionCaller {
  const id = toSessionId(sessionId)
  return {
    address: `orca_session_id:${id}`,
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: id,
    sessionId: id,
    workspaceId
  }
}

function appendedPlainStatus(index = 0): AgentJournalPlainStatusItem {
  const item = hoisted.appendAgentStart.mock.calls[index]?.[1]
  if (!item || !('body' in item) || item.body.kind !== 'status') {
    throw new Error('Expected appended status line')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified status line above
  return item.body as AgentJournalPlainStatusItem
}

describe('LLW workspace bot create offer RPCs', () => {
  let tempDir: string
  let db: OrchestrationDb
  let runtime: OrcaRuntimeService
  let bots: Bot[]
  let nextBotSeq: number

  beforeEach(() => {
    hoisted.conversations.clear()
    hoisted.appendAgentStart.mockClear()
    hoisted.sendToChat.mockClear()
    tempDir = mkdtempSync(join(tmpdir(), 'llw-ws-bot-offer-'))
    db = new OrchestrationDb(join(tempDir, 'orchestration.db'))
    nextBotSeq = 1
    bots = [makeTestBot({ id: 'bot-alpha', name: 'Alpha', agent: 'claude', hostId: 'local' })]
    runtime = new OrcaRuntimeService(null)
    vi.spyOn(runtime.parts.orchestration, 'getOrchestrationDb').mockReturnValue(db)
    vi.spyOn(runtime.parts.chatHost, 'ensureStructuredAgentSessionHost').mockResolvedValue(
      undefined
    )
    vi.spyOn(runtime.parts.bots, 'notifyBotsChanged').mockImplementation(() => undefined)
    vi.spyOn(runtime.parts.bots.records, 'enabled').mockReturnValue(true)
    vi.spyOn(runtime.parts.bots.records, 'assertEnabled').mockImplementation(() => undefined)
    vi.spyOn(runtime.parts.bots.records, 'list').mockImplementation(() => bots)
    vi.spyOn(runtime.parts.bots.records, 'create').mockImplementation(async (params) => {
      const created = makeTestBot({
        id: `bot-created-${nextBotSeq++}`,
        name: params.name,
        agent: params.agent ?? 'claude',
        hostId: 'local'
      })
      bots = [...bots, created]
      return created
    })
  })

  afterEach(() => {
    db.close()
    rmSync(tempDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  function invoke(name: string, params: unknown, ctx: Partial<RpcContext> = {}) {
    const method = methodByName(name)
    const parsed = method.params ? method.params.parse(params) : params
    return Promise.resolve(method.handler(parsed, { runtime, ...ctx }))
  }

  function registerWorkspaceChat(sessionId: string, provider = 'codex') {
    hoisted.conversations.set(sessionId, {
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: 'wt-owner-1',
        workspaceKind: 'git-worktree'
      },
      provider
    })
  }

  it('registers bots.createOffer for session verification, blocks CLI/agent self-approval, and is idempotent', async () => {
    expect(
      needsOrchestrationCallerResolution(
        {
          id: 'check',
          authToken: '',
          method: 'bots.createOffer',
          orchestrationCompatibilityEvidence: { agentSessionId: 'ws-chat-0001' }
        },
        undefined
      )
    ).toBe(true)

    const sid = 'ws-chat-0001'
    registerWorkspaceChat(sid, 'codex')

    const offerRes = await invoke(
      'bots.createOffer',
      { callerSessionId: sid, name: 'Release Helper', purpose: 'Tracks release items.' },
      { caller: { kind: 'local-cli' }, orchestrationCaller: makeSessionCaller(sid) }
    )
    expect(offerRes).toMatchObject({ offered: true })

    const plain = appendedPlainStatus(0)
    expect(plain.providerFrame?.kind).toBe(LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND)
    expect(plain.text).toContain('Release Helper')
    const decoded = readLlwChatOfferFrame(plain)
    if (!decoded || decoded.kind !== 'workspace-bot-create') {
      throw new Error('Expected workspace bot offer frame')
    }
    expect(decoded.offer.proposal.agent).toBe('codex')
    const { offerId } = decoded.offer

    const forbiddenCallers: Partial<RpcContext>[] = [
      { caller: { kind: 'local-cli' } },
      { caller: { kind: 'paired-device', deviceId: 'dev-1', agent: true } },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: negative callerScope matrix
      { caller: { kind: 'desktop' }, callerScope: { kind: 'teammate' } as never },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: negative plugin matrix
      { caller: { kind: 'desktop' }, plugin: { pluginId: 'plug-1' } as never }
    ]
    for (const ctx of forbiddenCallers) {
      await expect(invoke('bots.llwOfferAcceptBot', { offerId }, ctx)).rejects.toThrow()
      await expect(invoke('bots.llwOfferDismiss', { offerId }, ctx)).rejects.toThrow()
    }

    const [first, second] = await Promise.all([
      invoke('bots.llwOfferAcceptBot', { offerId }, { caller: { kind: 'desktop' } }),
      invoke('bots.llwOfferAcceptBot', { offerId }, { caller: { kind: 'desktop' } })
    ])
    expect(runtime.parts.bots.records.create).toHaveBeenCalledTimes(1)
    expect(hoisted.sendToChat).toHaveBeenCalledTimes(1)
    expect(first).toMatchObject({ alreadyCreated: false })
    expect(second).toMatchObject({ alreadyCreated: true })
    expect(new LlwChatOfferStore(db).get(offerId)?.status).toBe('created')
  })

  it('rejects workers, reports duplicate names, and persists dismissal', async () => {
    const workerSid = 'ws-worker-01'
    registerWorkspaceChat(workerSid)
    const run = db.runs.createRun({
      objective: 'offer-test',
      coordinatorHandle: 'coord',
      coordinatorPaneKey: null
    })
    const task = db.tasks.createTask({ runId: run.id, spec: workerSid })
    db.dispatches.createDispatchContext({
      taskId: task.id,
      assigneeHandle: `orca_session_id:${toSessionId(workerSid)}`,
      creator: { kind: 'system' },
      maxDepth: 8
    })
    await expect(
      invoke(
        'bots.createOffer',
        { callerSessionId: workerSid, name: 'NoBot', purpose: 'Blocked.' },
        { caller: { kind: 'local-cli' }, orchestrationCaller: makeSessionCaller(workerSid) }
      )
    ).rejects.toThrow(/Dispatched workers/i)

    const ownerSid = 'ws-owner-02'
    registerWorkspaceChat(ownerSid)
    const dup = await invoke(
      'bots.createOffer',
      { callerSessionId: ownerSid, name: 'alpha', purpose: 'Duplicate name.' },
      { caller: { kind: 'local-cli' }, orchestrationCaller: makeSessionCaller(ownerSid) }
    )
    expect(dup).toMatchObject({ offered: false })

    const offered = await invoke(
      'bots.createOffer',
      { callerSessionId: ownerSid, name: 'DismissMe', purpose: 'Testing dismiss.' },
      { caller: { kind: 'local-cli' }, orchestrationCaller: makeSessionCaller(ownerSid) }
    )
    if (!offered || typeof offered !== 'object' || !('offerId' in offered)) {
      throw new Error('Expected offerId')
    }
    const offerId = String(offered.offerId)
    await expect(
      invoke('bots.llwOfferDismiss', { offerId }, { caller: { kind: 'desktop' } })
    ).resolves.toMatchObject({ state: { status: 'dismissed' } })
    await expect(
      invoke('bots.llwOfferAcceptBot', { offerId }, { caller: { kind: 'desktop' } })
    ).rejects.toThrow(/dismissed/i)
  })
})

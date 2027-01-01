import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_SESSION_RECORD_SCHEMA_VERSION,
  type AgentSessionRecord
} from '#shared/agent-session/lifecycle/agent-session-record'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import type { Bot } from '#shared/bot-types'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import type { BotGroup, BotGroupMessage } from '#shared/bots/groups/bot-group'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { runtimeBotGroups } from '../../../bots/groups/bot-group-runtime'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { RpcAnyMethodDeclaration, RpcRequest, RpcResponse } from '../core'
import { RpcDispatcher } from '../dispatcher'
import { noClientBrowserPages } from '../testing/no-client-browser-pages.test-fixtures'
import { errorResponse } from '../responses/rpc-response'
import { ClientAdmission } from '../server/client-admission'
import { LocalRpcRequests } from '../server/local-rpc-requests'
import { LongPollAdmission } from '../server/long-poll-admission'
import { BOT_CREATE_OFFER_METHOD } from './bots/requests/create-offer'
import { LLW_BOT_GROUP_OFFER_RPC_METHODS } from './llw-bot-group-offers'
import { LLW_BOT_GROUP_RPC_METHODS } from './llw-bot-groups'
import { LLW_CHAT_OFFER_RPC_METHODS } from './llw-workspace-bot-create-offer'

class LocalSocketAdmissionHarness {
  private readonly authToken = 'test-local-token'
  private readonly dispatcher: RpcDispatcher
  private readonly localRequests: LocalRpcRequests

  constructor(options: {
    runtime: OrcaRuntimeService
    methods: readonly RpcAnyMethodDeclaration[]
  }) {
    this.dispatcher = new RpcDispatcher({ runtime: options.runtime, methods: options.methods })
    this.localRequests = new LocalRpcRequests({
      authToken: this.authToken,
      admission: new ClientAdmission(false, {
        runtimeId: () => options.runtime.parts.host.getRuntimeId(),
        isStreamingMethod: () => false
      }),
      longPolls: new LongPollAdmission(),
      dispatcher: this.dispatcher,
      buildError: (id, code, message) =>
        errorResponse(id, { runtimeId: options.runtime.parts.host.getRuntimeId() }, code, message),
      ownerPairingAdmin: () => {
        throw new Error('Unexpected pairing admin call in test harness')
      }
    })
  }

  readonly token = () => this.authToken

  async sendLocal(request: Omit<RpcRequest, 'authToken'>): Promise<RpcResponse> {
    return await new Promise<RpcResponse>((resolve) => {
      void this.localRequests.receive(
        JSON.stringify({ ...request, authToken: this.authToken }),
        (raw) =>
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: LocalRpcRequests.receive always serializes an RpcResponse.
          resolve(JSON.parse(raw) as RpcResponse)
      )
    })
  }

  async dispatchScoped(
    request: Omit<RpcRequest, 'authToken'>,
    callerScope: { kind: 'bot-share'; botId: string; accountId: string }
  ): Promise<RpcResponse> {
    return this.dispatcher.dispatch(
      { ...request, authToken: this.authToken },
      {
        caller: { kind: 'local-cli' },
        callerScope
      }
    )
  }
}

const openDbs: OrchestrationDb[] = []
const tempDirs: string[] = []

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function makeSessionRecord(
  sessionId: string,
  workspaceId: string,
  workspaceKind: 'git-worktree' | 'folder' = 'folder'
): AgentSessionRecord {
  const now = 1_700_000_000_000
  return {
    schemaVersion: AGENT_SESSION_RECORD_SCHEMA_VERSION,
    sessionId,
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId,
      workspaceKind
    },
    provider: 'antigravity',
    providerHandleChain: [],
    accountHome: { variable: 'GEMINI_HOME', path: '/tmp/home' },
    lease: {
      sessionId,
      runtimeKind: 'native',
      runtimeFence: 1,
      handoffStage: null,
      provenHandleLinkId: null,
      ownerProcess: { hostId: 'local', pid: process.pid, processStartTimeMs: 0, spawnToken: 'tok' },
      reservedSpawnToken: 'tok',
      leaseDeadlineAt: now + 60_000,
      lastRenewedAt: now,
      handoffOperationId: null,
      claimKeyId: 'k1',
      claimStatus: 'live',
      unreconciled: false,
      deathEvidence: null
    },
    createdAt: now,
    updatedAt: now
  }
}

function makeBot(id: string, name: string, folderWorkspaceId: string): Bot {
  return makeTestBot({
    id,
    name,
    hostId: 'local',
    agent: 'antigravity',
    folder: name.toLowerCase(),
    folderWorkspaceId
  })
}

function toSessionId(raw: string): OrcaSessionId {
  if (!isOrcaSessionId(raw)) {
    throw new Error(`Invalid OrcaSessionId: ${raw}`)
  }
  return raw
}

function createAdmissionFixture() {
  const db = new OrchestrationDb(':memory:')
  openDbs.push(db)
  const userDataPath = mkdtempSync(join(tmpdir(), 'orca-llw-admission-'))
  tempDirs.push(userDataPath)

  const folderWsId = folderWorkspaceKey('a9e58c81-0574-4b96-8e6e-a778bfbaf312')
  const botHomeFolderId = 'bot_home_arch'
  const botHomeWsId = folderWorkspaceKey(botHomeFolderId)
  const wsSessionId = 'bca09295-7c6d-494d-8895-507134b82253'
  const botSessionId = '6a525359-f7d4-4d59-9774-51c3a3593c01'
  const workerSessionId = '3ee110d7-39ab-4e11-ad78-cbf9c04003aa'

  const records = new Map<string, AgentSessionRecord>([
    [wsSessionId, makeSessionRecord(wsSessionId, folderWsId, 'folder')],
    [botSessionId, makeSessionRecord(botSessionId, botHomeWsId, 'folder')],
    [workerSessionId, makeSessionRecord(workerSessionId, folderWsId, 'folder')]
  ])

  const run = db.runs.createRun({
    objective: 'admission-test',
    coordinatorHandle: `orca_session_id:${wsSessionId}`,
    coordinatorPaneKey: null
  })
  const task = db.tasks.createTask({ runId: run.id, spec: 'worker task' })
  db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: `orca_session_id:${workerSessionId}`,
    creator: { kind: 'session', orcaSessionId: toSessionId(wsSessionId) },
    maxDepth: 8
  })

  const host = {
    deps: {
      store: {
        getConversation: (id: string) => records.get(id) ?? null,
        requireWritableRecord: (id: string) => {
          const rec = records.get(id)
          if (!rec) {
            throw new Error(`Missing record ${id}`)
          }
          return rec
        },
        listConversations: () => [...records.values()]
      }
    },
    captureAgentStartDestination: async (id: string) =>
      records.has(id) ? { sessionId: id, epoch: 'e1' } : null,
    appendAgentStart: async () => true
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture supplies store + offer card hooks touched by admission and handlers.
  setStructuredAgentSessionHost(host as unknown as StructuredAgentSessionHost)

  const bots: Bot[] = [
    makeBot('bot_arch', 'Architect', botHomeFolderId),
    makeBot('bot_rev', 'Reviewer', 'bot_home_rev')
  ]

  const runtime = {
    parts: {
      browser: noClientBrowserPages,
      chatHost: { ensureStructuredAgentSessionHost: async () => undefined },
      host: {
        getRuntimeId: () => 'rt_test',
        requireStore: () => {
          throw new Error('No store in test harness')
        }
      },
      orchestration: { getOrchestrationDb: () => db },
      events: {
        subscriptions: {
          cleanupForConnection: () => undefined,
          getRegistrationVersion: () => 1
        }
      },
      bots: {
        records: {
          assertEnabled: () => undefined,
          enabled: () => true,
          list: () => bots,
          shareRoles: { teamOf: () => undefined, readable: () => true }
        },
        lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
        getConnectorCloud: () => null,
        getExternalConversationSeam: () => ({ linkForSession: () => null }),
        notifyBotsChanged: () => undefined,
        notifyBotGroupsChanged: () => undefined
      }
    },
    configureNotificationDismissalStore: () => undefined
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test runtime implements all members invoked by admission, dispatcher, and LLW bot group/offer methods.
  const typedRuntime = runtime as unknown as OrcaRuntimeService

  const group: BotGroup = {
    id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a',
    name: 'Paper Crew',
    hostId: 'local',
    revision: 1,
    folder: 'paper-crew',
    folderWorkspaceId: 'bee053ba-1fb7-4dd4-ae3d-3bd70db42427',
    createdAt: 1000,
    members: [
      { botId: 'bot_arch', sessionId: 'bot-group-member-arch' },
      { botId: 'bot_rev', sessionId: 'bot-group-member-rev' }
    ],
    replyMode: { kind: 'bot', botId: 'bot_arch' }
  }
  const botGroups = runtimeBotGroups(typedRuntime)
  botGroups.store.put(group)

  const sentMessage: BotGroupMessage = {
    id: 'msg_sent_1',
    groupId: group.id,
    sequence: 1,
    author: { kind: 'owner' },
    text: '@Architect review Sec I',
    createdAt: 2000,
    turns: [
      {
        operationId: 'op_1',
        botId: 'bot_arch',
        botName: 'Architect',
        avatar: null,
        agent: 'antigravity',
        sessionId: 'bot-group-member-arch'
      }
    ]
  }
  vi.spyOn(botGroups, 'send').mockResolvedValue(sentMessage)
  vi.spyOn(botGroups, 'read').mockReturnValue({ group, messages: [sentMessage], hasEarlier: false })

  const admission = new LocalSocketAdmissionHarness({
    runtime: typedRuntime,
    methods: [
      ...LLW_BOT_GROUP_RPC_METHODS,
      ...LLW_BOT_GROUP_OFFER_RPC_METHODS,
      ...LLW_CHAT_OFFER_RPC_METHODS,
      BOT_CREATE_OFFER_METHOD
    ]
  })

  return { admission, group, wsSessionId, botSessionId, workerSessionId }
}

describe('RuntimeRpcRequestAdmission local-cli OWNER_RPC_CALLER_SCOPE integration', () => {
  it('admits local CLI workspace chat and human terminal calls stamped with OWNER_RPC_CALLER_SCOPE', async () => {
    const { admission, group, wsSessionId, botSessionId } = createAdmissionFixture()
    const wsEvidence = { agentSessionId: wsSessionId }
    const botEvidence = { agentSessionId: botSessionId }

    const policyRes = await admission.sendLocal({
      id: 'req_policy_get',
      method: 'bots.groups.llwGetWorkspacePolicy',
      params: { group: group.name }
    })
    expect(policyRes.ok).toBe(true)

    const readRes = await admission.sendLocal({
      id: 'req_read',
      method: 'bots.groups.workspaceRead',
      params: { group: group.name, limit: 10 },
      orchestrationCompatibilityEvidence: wsEvidence
    })
    expect(readRes.ok).toBe(true)

    const sendRes = await admission.sendLocal({
      id: 'req_send',
      method: 'bots.groups.workspaceSend',
      params: { group: group.name, text: '@Architect review Sec I' },
      orchestrationCompatibilityEvidence: wsEvidence
    })
    expect(sendRes.ok).toBe(true)

    const setPolicyRes = await admission.sendLocal({
      id: 'req_policy_set',
      method: 'bots.groups.llwSetWorkspacePolicy',
      params: { group: group.id, allowWorkspacePosts: true }
    })
    expect(setPolicyRes.ok).toBe(true)

    const groupOfferWs = await admission.sendLocal({
      id: 'req_group_offer_ws',
      method: 'bots.groups.llwCreateOffer',
      params: { name: 'New Squad', members: ['Architect', 'Reviewer'] },
      orchestrationCompatibilityEvidence: wsEvidence
    })
    expect(groupOfferWs.ok).toBe(true)

    const groupOfferBot = await admission.sendLocal({
      id: 'req_group_offer_bot',
      method: 'bots.groups.llwCreateOffer',
      params: { name: 'Bot Squad', members: ['Architect', 'Reviewer'] },
      orchestrationCompatibilityEvidence: botEvidence
    })
    expect(groupOfferBot.ok).toBe(true)

    const botOfferWs = await admission.sendLocal({
      id: 'req_bot_offer_ws',
      method: 'bots.createOffer',
      params: {
        callerSessionId: wsSessionId,
        name: 'Proofreader',
        purpose: 'Checks proofs'
      },
      orchestrationCompatibilityEvidence: wsEvidence
    })
    expect(botOfferWs.ok).toBe(true)
  })

  it('preserves security boundaries across bare terminal, worker, bot home, agent policy write, card approval, and teammate scope', async () => {
    const { admission, group, wsSessionId, botSessionId, workerSessionId } =
      createAdmissionFixture()

    const bareSend = await admission.sendLocal({
      id: 'neg_bare_send',
      method: 'bots.groups.workspaceSend',
      params: { group: group.id, text: 'hi' }
    })
    expect(bareSend.ok).toBe(false)
    if (!bareSend.ok) {
      expect(bareSend.error.message).toMatch(/Plain terminals/i)
    }

    const workerSend = await admission.sendLocal({
      id: 'neg_worker_send',
      method: 'bots.groups.workspaceSend',
      params: { group: group.id, text: 'hi' },
      orchestrationCompatibilityEvidence: { agentSessionId: workerSessionId }
    })
    expect(workerSend.ok).toBe(false)
    if (!workerSend.ok) {
      expect(workerSend.error.message).toMatch(/Dispatched workers/i)
    }

    const botHomeSend = await admission.sendLocal({
      id: 'neg_bot_send',
      method: 'bots.groups.workspaceSend',
      params: { group: group.id, text: 'hi' },
      orchestrationCompatibilityEvidence: { agentSessionId: botSessionId }
    })
    expect(botHomeSend.ok).toBe(false)
    if (!botHomeSend.ok) {
      expect(botHomeSend.error.message).toMatch(/Bot chats/i)
    }

    const agentPolicyWrite = await admission.sendLocal({
      id: 'neg_agent_policy',
      method: 'bots.groups.llwSetWorkspacePolicy',
      params: { group: group.id, allowWorkspacePosts: true },
      orchestrationCompatibilityEvidence: { agentSessionId: wsSessionId }
    })
    expect(agentPolicyWrite.ok).toBe(false)
    if (!agentPolicyWrite.ok) {
      expect(agentPolicyWrite.error.message).toMatch(/Agents inside chats/i)
    }

    const agentAcceptCard = await admission.sendLocal({
      id: 'neg_agent_accept',
      method: 'bots.llwOfferAcceptBot',
      params: { offerId: 'offer_1' },
      orchestrationCompatibilityEvidence: { agentSessionId: wsSessionId }
    })
    expect(agentAcceptCard.ok).toBe(false)
    if (!agentAcceptCard.ok) {
      expect(agentAcceptCard.error.message).toMatch(/human owner/i)
    }

    const teammateRead = await admission.dispatchScoped(
      {
        id: 'neg_teammate',
        method: 'bots.groups.workspaceRead',
        params: { group: group.id },
        orchestrationCompatibilityEvidence: { agentSessionId: wsSessionId }
      },
      { kind: 'bot-share', botId: 'bot_arch', accountId: 'acc_teammate' }
    )
    expect(teammateRead.ok).toBe(false)
  })
})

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
  LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND,
  readLlwChatOfferFrame
} from '#shared/bots/llw-chat-offers'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrchestrationSessionCaller } from '../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { OrcaRuntimeService } from '../../orca-runtime'
import { eraseRpcMethods, type RpcContext, type RpcMethod } from '../core'
import { LLW_BOT_GROUP_OFFER_RPC_METHODS } from './llw-bot-group-offers'

const hoisted = vi.hoisted(() => ({
  conversations: new Map<string, { location: AgentSessionRecord['location']; provider?: string }>(),
  appendAgentStart: vi.fn<StructuredAgentSessionHost['appendAgentStart']>(async () => true)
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
  startBotSession: vi.fn(async () => 'bot-group-member-test-session'),
  requireStructuredHost: vi.fn(async () => ({}))
}))

const ALL_METHODS = eraseRpcMethods(LLW_BOT_GROUP_OFFER_RPC_METHODS)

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

function lastAppendedPlainStatus(): AgentJournalPlainStatusItem {
  const item = hoisted.appendAgentStart.mock.calls.at(-1)?.[1]
  if (!item || !('body' in item) || item.body.kind !== 'status') {
    throw new Error('Expected appended status line')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified status line above
  return item.body as AgentJournalPlainStatusItem
}

describe('LLW bot group create offer RPCs', () => {
  let tempDir: string
  let db: OrchestrationDb
  let runtime: OrcaRuntimeService
  let bots: Bot[]
  let nextGroupSeq: number

  beforeEach(() => {
    hoisted.conversations.clear()
    hoisted.appendAgentStart.mockClear()
    tempDir = mkdtempSync(join(tmpdir(), 'llw-grp-offer-'))
    db = new OrchestrationDb(join(tempDir, 'orchestration.db'))
    nextGroupSeq = 1
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: synthetic remote hostId for negative test
    const remoteBot = {
      ...makeTestBot({ id: 'bot-remote', name: 'RemoteBot', agent: 'claude' }),
      hostId: 'runtime:r1'
    } as unknown as Bot
    bots = [
      makeTestBot({ id: 'bot-alpha', name: 'Alpha', agent: 'claude', hostId: 'local' }),
      makeTestBot({ id: 'bot-beta', name: 'Beta', agent: 'codex', hostId: 'local' }),
      remoteBot
    ]
    runtime = new OrcaRuntimeService(null)
    vi.spyOn(runtime.parts.orchestration, 'getOrchestrationDb').mockReturnValue(db)
    vi.spyOn(runtime.parts.chatHost, 'ensureStructuredAgentSessionHost').mockResolvedValue(
      undefined
    )
    vi.spyOn(runtime.parts.bots, 'notifyBotGroupsChanged').mockImplementation(() => undefined)
    vi.spyOn(runtime.parts.bots.records, 'enabled').mockReturnValue(true)
    vi.spyOn(runtime.parts.bots.records, 'assertEnabled').mockImplementation(() => undefined)
    vi.spyOn(runtime.parts.bots.records, 'list').mockImplementation(() => bots)
    vi.spyOn(runtime.parts.bots.records, 'createGroupHome').mockImplementation(async () => ({
      folderWorkspaceId: `folder-group-${nextGroupSeq}`,
      folder: join(tempDir, `group-${nextGroupSeq++}`)
    }))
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

  it('validates caller roles, members, and replyMode before proposing a group card', async () => {
    const wsSid = 'ws-group-001'
    hoisted.conversations.set(wsSid, {
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: 'wt-owner-1',
        workspaceKind: 'git-worktree'
      },
      provider: 'codex'
    })
    const wsCtx: Partial<RpcContext> = {
      caller: { kind: 'local-cli' },
      orchestrationCaller: makeSessionCaller(wsSid)
    }

    await expect(
      invoke('bots.groups.llwCreateOffer', { name: 'Solo', members: ['Alpha', 'alpha'] }, wsCtx)
    ).rejects.toThrow(/at least 2/i)

    await expect(
      invoke(
        'bots.groups.llwCreateOffer',
        { name: 'Mixed', members: ['Alpha', 'RemoteBot'] },
        wsCtx
      )
    ).rejects.toThrow(/local bots/i)

    await expect(
      invoke(
        'bots.groups.llwCreateOffer',
        { name: 'Team', members: ['Alpha', 'Beta'], replyMode: 'bot:Unknown' },
        wsCtx
      )
    ).rejects.toThrow(/must be one of the proposed group members/i)

    const roomSid = 'bot-group-member-room1'
    hoisted.conversations.set(roomSid, {
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: 'folder:grp-1',
        workspaceKind: 'folder'
      }
    })
    await expect(
      invoke(
        'bots.groups.llwCreateOffer',
        { name: 'Nested', members: ['Alpha', 'Beta'] },
        { caller: { kind: 'local-cli' }, orchestrationCaller: makeSessionCaller(roomSid) }
      )
    ).rejects.toThrow(/Group room sessions/i)

    await expect(
      invoke(
        'bots.groups.llwCreateOffer',
        { name: 'Bare', members: ['Alpha', 'Beta'] },
        { caller: { kind: 'local-cli' } }
      )
    ).rejects.toThrow(/Plain terminals/i)
  })

  it('proposes from Bot Home chat, blocks CLI self-approve, creates once, and rejects deleted members', async () => {
    const botHomeSid = 'bot-home-001'
    const botHomeKey = folderWorkspaceKey(bots[0].folderWorkspaceId)
    hoisted.conversations.set(botHomeSid, {
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: botHomeKey,
        workspaceKind: 'folder'
      },
      provider: 'claude'
    })
    const botCtx: Partial<RpcContext> = {
      caller: { kind: 'local-cli' },
      orchestrationCaller: makeSessionCaller(botHomeSid, botHomeKey)
    }

    const createdOffer = await invoke(
      'bots.groups.llwCreateOffer',
      { name: 'Release Squad', members: ['bot-alpha', 'beta', 'Alpha'], replyMode: 'mentions' },
      botCtx
    )
    if (!createdOffer || typeof createdOffer !== 'object' || !('offerId' in createdOffer)) {
      throw new Error('Expected offerId')
    }
    const offerId = String(createdOffer.offerId)
    const plain = lastAppendedPlainStatus()
    expect(plain.providerFrame?.kind).toBe(LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND)
    expect(readLlwChatOfferFrame(plain)?.kind).toBe('bot-group-create')

    await expect(invoke('bots.groups.llwAcceptOffer', { offerId }, botCtx)).rejects.toThrow(
      /Only the human owner/i
    )

    const [accept1, accept2] = await Promise.all([
      invoke('bots.groups.llwAcceptOffer', { offerId }, { caller: { kind: 'desktop' } }),
      invoke('bots.groups.llwAcceptOffer', { offerId }, { caller: { kind: 'desktop' } })
    ])
    expect(runtime.parts.bots.records.createGroupHome).toHaveBeenCalledTimes(1)
    expect(accept1).toMatchObject({
      alreadyCreated: false,
      group: { name: 'Release Squad', replyMode: { kind: 'mentions' } }
    })
    expect(accept2).toMatchObject({ alreadyCreated: true })

    const dupOffer = await invoke(
      'bots.groups.llwCreateOffer',
      { name: 'Release Squad', members: ['Alpha', 'Beta'] },
      botCtx
    )
    if (!dupOffer || typeof dupOffer !== 'object' || !('offerId' in dupOffer)) {
      throw new Error('Expected dup offer')
    }
    expect(dupOffer).toMatchObject({ existingNameConflict: true })
    bots = [bots[0]]
    await expect(
      invoke(
        'bots.groups.llwAcceptOffer',
        { offerId: String(dupOffer.offerId) },
        { caller: { kind: 'desktop' } }
      )
    ).rejects.toThrow(/were deleted/i)
  })
})

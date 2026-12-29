import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import { BotFailureError } from '#shared/bots/core/bot-failure-copy'
import type { BotGroup, BotGroupMessage } from '#shared/bots/groups/bot-group'
import { runtimeBotGroups } from '../../../bots/groups/bot-group-runtime'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { OrchestrationSessionCaller } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext, RpcMethod } from '../core'
import { eraseRpcMethods } from '../core'
import { OWNER_RPC_CALLER_SCOPE } from '../callers/rpc-caller-scope'
import { LLW_BOT_GROUP_RPC_METHODS } from './llw-bot-groups'

const openDbs: OrchestrationDb[] = []

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
})

function methodByName(name: string): RpcMethod {
  const found = eraseRpcMethods(LLW_BOT_GROUP_RPC_METHODS).find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`Missing method ${name}`)
  }
  return found
}

function toSessionId(raw: string): OrcaSessionId {
  if (!isOrcaSessionId(raw)) {
    throw new Error(`Invalid OrcaSessionId in test: ${raw}`)
  }
  return raw
}

function makeSessionCaller(sessionId: string, workspaceId: string): OrchestrationSessionCaller {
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

function makeGroup(overrides: Partial<BotGroup> = {}): BotGroup {
  return {
    id: 'grp_release',
    name: 'Release Team',
    hostId: 'local',
    revision: 3,
    folder: 'release-team',
    folderWorkspaceId: 'folder_grp_release',
    createdAt: 1000,
    members: [{ botId: 'bot_rev', sessionId: 'bot-group-member-rev' }],
    replyMode: { kind: 'bot', botId: 'bot_rev' },
    ...overrides
  }
}

function createFixture(groups: BotGroup[] = [makeGroup()]) {
  const db = new OrchestrationDb(':memory:')
  openDbs.push(db)

  const host = {
    deps: {
      store: {
        getConversation: (id: string) =>
          id === 'chat_owner_a'
            ? {
                sessionId: id,
                location: {
                  executionHostId: 'local',
                  wslDistro: null,
                  workspaceId: 'wt_alpha',
                  workspaceKind: 'git-worktree'
                }
              }
            : id === 'chat_owner_b'
              ? {
                  sessionId: id,
                  location: {
                    executionHostId: 'local',
                    wslDistro: null,
                    workspaceId: 'wt_beta',
                    workspaceKind: 'git-worktree'
                  }
                }
              : null
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture only exposes deps.store.getConversation read by the caller guard.
  setStructuredAgentSessionHost(host as unknown as StructuredAgentSessionHost)

  const runtime = {
    parts: {
      chatHost: { ensureStructuredAgentSessionHost: async () => undefined },
      host: {
        requireStore: () => {
          throw new Error('No store in test fixture')
        }
      },
      orchestration: { getOrchestrationDb: () => db },
      bots: {
        records: {
          assertEnabled: () => undefined,
          enabled: () => true,
          list: () => []
        },
        getExternalConversationSeam: () => ({ linkForSession: () => null }),
        lookAround: { botOfLook: () => null }
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture provides all runtime members used by llw-bot-groups RPC handlers.
  const typedRuntime = runtime as unknown as OrcaRuntimeService
  const botGroups = runtimeBotGroups(typedRuntime)
  for (const group of groups) {
    botGroups.store.put(group)
  }

  const workspaceCtx = (sessionId = 'chat_owner_a', workspaceId = 'wt_alpha'): RpcContext => {
    const ctx = {
      runtime: typedRuntime,
      caller: { kind: 'local-cli' as const },
      callerScope: OWNER_RPC_CALLER_SCOPE,
      orchestrationCaller: makeSessionCaller(sessionId, workspaceId)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handlers only inspect runtime, caller, scope, plugin, and orchestrationCaller.
    return ctx as unknown as RpcContext
  }

  const humanTerminalCtx = (): RpcContext => {
    const ctx = {
      runtime: typedRuntime,
      caller: { kind: 'local-cli' as const },
      callerScope: OWNER_RPC_CALLER_SCOPE
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: human local terminal context has no agent session evidence.
    return ctx as unknown as RpcContext
  }

  return { db, runtime: typedRuntime, botGroups, workspaceCtx, humanTerminalCtx }
}

describe('LLW_BOT_GROUP_RPC_METHODS', () => {
  it('allows workspace send by case-insensitive group name, uses latest revision, and returns woken bots', async () => {
    const { botGroups, workspaceCtx } = createFixture()
    const sentMessage: BotGroupMessage = {
      id: 'msg_uuid',
      groupId: 'grp_release',
      sequence: 7,
      author: { kind: 'owner' },
      text: '@Reviewer check PR #12',
      createdAt: 2000,
      turns: [
        {
          operationId: 'op_1',
          botId: 'bot_rev',
          botName: 'Reviewer',
          avatar: null,
          agent: 'codex',
          sessionId: 'bot-group-member-rev'
        }
      ]
    }
    const sendSpy = vi.spyOn(botGroups, 'send').mockResolvedValue(sentMessage)

    const send = methodByName('bots.groups.workspaceSend')
    const result = await send.handler(
      { group: 'release team', text: '@Reviewer check PR #12' },
      workspaceCtx()
    )

    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp_release',
        revision: 3,
        text: '@Reviewer check PR #12'
      }),
      { local: true }
    )
    expect(result).toEqual({
      groupId: 'grp_release',
      groupName: 'Release Team',
      messageId: 'msg_uuid',
      sequence: 7,
      wokenBots: [{ botId: 'bot_rev', botName: 'Reviewer', operationId: 'op_1' }],
      remoteAsks: []
    })
  })

  it('rejects ambiguous duplicate group names and lists candidate IDs', async () => {
    const { workspaceCtx } = createFixture([
      makeGroup({ id: 'grp_1', name: 'Ops', folderWorkspaceId: 'folder_1' }),
      makeGroup({ id: 'grp_2', name: 'Ops', folderWorkspaceId: 'folder_2' })
    ])
    const send = methodByName('bots.groups.workspaceSend')
    await expect(send.handler({ group: 'Ops', text: 'hi' }, workspaceCtx())).rejects.toThrow(
      /grp_1.*grp_2/
    )
  })

  it('enforces per-group deny, workspace whitelist, and blocks agents from self-unlocking policy', async () => {
    const { workspaceCtx, humanTerminalCtx } = createFixture()
    const setPolicy = methodByName('bots.groups.llwSetWorkspacePolicy')
    const getPolicy = methodByName('bots.groups.llwGetWorkspacePolicy')
    const send = methodByName('bots.groups.workspaceSend')
    const read = methodByName('bots.groups.workspaceRead')

    expect(await getPolicy.handler({ group: 'Release Team' }, workspaceCtx())).toMatchObject({
      groupId: 'grp_release',
      allowWorkspacePosts: true,
      allowedWorkspaceIds: null
    })

    await setPolicy.handler(
      { group: 'Release Team', allowWorkspacePosts: false },
      humanTerminalCtx()
    )
    await expect(
      send.handler({ group: 'Release Team', text: 'hi' }, workspaceCtx())
    ).rejects.toThrow(/disabled/i)
    await expect(read.handler({ group: 'Release Team' }, workspaceCtx())).rejects.toThrow(
      /disabled/i
    )
    await expect(
      Promise.resolve().then(() =>
        setPolicy.handler({ group: 'Release Team', allowWorkspacePosts: true }, workspaceCtx())
      )
    ).rejects.toThrow(/Agents inside chats/i)

    await setPolicy.handler(
      { group: 'Release Team', allowWorkspacePosts: true, allowedWorkspaceIds: ['wt_alpha'] },
      humanTerminalCtx()
    )
    await expect(
      read.handler({ group: 'Release Team' }, workspaceCtx('chat_owner_b', 'wt_beta'))
    ).rejects.toThrow(/not in the allowed workspace list/i)
  })

  it('reads paginated messages and slices to requested limit with hasEarlier preserved', async () => {
    const { botGroups, workspaceCtx } = createFixture()
    const messages: BotGroupMessage[] = [1, 2, 3].map((seq) => ({
      id: `m_${seq}`,
      groupId: 'grp_release',
      sequence: seq,
      author: { kind: 'owner' },
      text: `msg ${seq}`,
      createdAt: seq * 100,
      turns: [
        {
          operationId: `op_${seq}`,
          botId: 'bot_rev',
          botName: 'Reviewer',
          avatar: null,
          agent: 'codex',
          sessionId: 'bot-group-member-rev',
          reply: `reply ${seq}`,
          outcome: 'success'
        }
      ]
    }))
    vi.spyOn(botGroups, 'read').mockReturnValue({
      group: makeGroup(),
      messages,
      hasEarlier: false
    })

    const read = methodByName('bots.groups.workspaceRead')
    const result = await read.handler({ group: 'grp_release', limit: 2 }, workspaceCtx())
    expect(result).toEqual({
      groupId: 'grp_release',
      groupName: 'Release Team',
      hasEarlier: true,
      messages: [
        expect.objectContaining({
          id: 'm_2',
          sequence: 2,
          text: 'msg 2',
          turns: [expect.objectContaining({ botName: 'Reviewer', reply: 'reply 2' })]
        }),
        expect.objectContaining({ id: 'm_3', sequence: 3, text: 'msg 3' })
      ]
    })
  })

  it('retries workspaceSend once with refreshed revision on groupChangedBeforeSend conflict', async () => {
    const { botGroups, workspaceCtx } = createFixture()
    const sentMessage: BotGroupMessage = {
      id: 'msg_retry',
      groupId: 'grp_release',
      sequence: 8,
      author: { kind: 'owner' },
      text: 'retry check',
      createdAt: 3000,
      turns: []
    }
    const sendSpy = vi
      .spyOn(botGroups, 'send')
      .mockImplementationOnce(async () => {
        botGroups.store.put(makeGroup({ revision: 4 }))
        throw new BotFailureError('groupChangedBeforeSend')
      })
      .mockResolvedValueOnce(sentMessage)

    const send = methodByName('bots.groups.workspaceSend')
    const result = await send.handler({ group: 'grp_release', text: 'retry check' }, workspaceCtx())

    expect(sendSpy).toHaveBeenCalledTimes(2)
    expect(sendSpy.mock.calls[0]?.[0]).toMatchObject({ revision: 3 })
    expect(sendSpy.mock.calls[1]?.[0]).toMatchObject({ revision: 4 })
    expect(result).toMatchObject({ sequence: 8, messageId: 'msg_retry' })
  })

  it('rejects llwGetWorkspacePolicy for non-owner scopes while allowing OWNER_RPC_CALLER_SCOPE', async () => {
    const { runtime, workspaceCtx } = createFixture()
    const getPolicy = methodByName('bots.groups.llwGetWorkspacePolicy')

    expect(await getPolicy.handler({ group: 'Release Team' }, workspaceCtx())).toMatchObject({
      groupId: 'grp_release',
      allowWorkspacePosts: true
    })

    const nonOwner: unknown = {
      runtime,
      caller: { kind: 'local-cli' as const },
      callerScope: { kind: 'bot-share' as const, botId: 'b1', accountId: 'acc_1' }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads runtime, callerScope, and plugin.
    const nonOwnerCtx = nonOwner as RpcContext
    expect(() => getPolicy.handler({ group: 'Release Team' }, nonOwnerCtx)).toThrow(
      /only be queried on this host/i
    )
  })
})

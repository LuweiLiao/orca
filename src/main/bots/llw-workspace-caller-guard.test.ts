import { afterEach, describe, expect, it } from 'vitest'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '#shared/bot-types'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { OWNER_RPC_CALLER_SCOPE } from '../runtime/rpc/callers/rpc-caller-scope'
import {
  assertHumanOwnerPolicyCaller,
  assertLocalBotOrWorkspaceOfferCaller,
  assertOwnerWorkspaceChatCaller,
  assertStrictUiOwnerCaller
} from './llw-workspace-caller-guard'

type SessionLocation = AgentSessionRecord['location']

const openDbs: OrchestrationDb[] = []

afterEach(() => {
  setStructuredAgentSessionHost(null)
  openDbs.splice(0).forEach((db) => db.close())
})

const localLoc = (
  workspaceId: string,
  workspaceKind: SessionLocation['workspaceKind'] = 'git-worktree',
  wslDistro: string | null = null
): SessionLocation => ({ executionHostId: 'local', wslDistro, workspaceId, workspaceKind })

const toSessionId = (raw: string): OrcaSessionId => {
  if (!isOrcaSessionId(raw)) {
    throw new Error(`Invalid OrcaSessionId: ${raw}`)
  }
  return raw
}

const makeCaller = (sessionId: string, workspaceId: string): OrchestrationSessionCaller => {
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

function createHarness(options: {
  sessions: Record<string, SessionLocation>
  bots?: Pick<Bot, 'id' | 'name' | 'folderWorkspaceId'>[]
  linkedSessions?: readonly string[]
  lookAroundSessions?: readonly string[]
}) {
  const db = new OrchestrationDb(':memory:')
  openDbs.push(db)
  const host = {
    deps: {
      store: {
        getConversation: (id: string) =>
          options.sessions[id] ? { sessionId: id, location: options.sessions[id] } : null,
        listConversations: () => []
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: guard tests only read deps.store.getConversation from the registered host.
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
        records: { list: () => options.bots ?? [] },
        getExternalConversationSeam: () => ({
          linkForSession: (id: string) => (options.linkedSessions?.includes(id) ? { id } : null)
        }),
        lookAround: {
          botOfLook: (id: string) => (options.lookAroundSessions?.includes(id) ? 'bot_look' : null)
        }
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture supplies every runtime member exercised by the guard.
  return { db, runtime: runtime as unknown as OrcaRuntimeService }
}

function insertDispatch(
  db: OrchestrationDb,
  args: {
    assigneeHandle: string
    creatorOrcaSessionId?: string
  }
): string {
  const run = db.runs.createRun({
    objective: 'guard-test',
    coordinatorHandle: 'coord',
    coordinatorPaneKey: null
  })
  const task = db.tasks.createTask({ runId: run.id, spec: args.assigneeHandle })
  const dispatch = db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: args.assigneeHandle,
    creator: args.creatorOrcaSessionId
      ? { kind: 'session', orcaSessionId: toSessionId(args.creatorOrcaSessionId) }
      : { kind: 'system' },
    maxDepth: 8
  })
  return dispatch.id
}

describe('assertOwnerWorkspaceChatCaller', () => {
  it('allows verified local git-worktree and folder Workspace Chats (both unstamped and OWNER_RPC_CALLER_SCOPE)', async () => {
    const folderKey = folderWorkspaceKey('folder_1')
    const { runtime } = createHarness({
      sessions: {
        chat_worktree_1: localLoc('wt_main'),
        chat_folder_1: localLoc(folderKey, 'folder')
      }
    })

    const wt = await assertOwnerWorkspaceChatCaller(runtime, {
      caller: { kind: 'local-cli' },
      callerScope: OWNER_RPC_CALLER_SCOPE,
      orchestrationCaller: makeCaller('chat_worktree_1', 'wt_main')
    })
    expect(wt).toMatchObject({ workspaceId: 'wt_main', workspaceKind: 'git-worktree' })

    const dir = await assertOwnerWorkspaceChatCaller(runtime, {
      caller: { kind: 'local-cli' },
      callerScope: OWNER_RPC_CALLER_SCOPE,
      orchestrationCaller: makeCaller('chat_folder_1', folderKey)
    })
    expect(dir).toMatchObject({ workspaceId: folderKey, workspaceKind: 'folder' })

    const unstamped = await assertOwnerWorkspaceChatCaller(runtime, {
      caller: { kind: 'local-cli' },
      orchestrationCaller: makeCaller('chat_folder_1', folderKey)
    })
    expect(unstamped).toMatchObject({ workspaceId: folderKey, workspaceKind: 'folder' })
  })

  it('rejects bare local terminal, paired device, teammate scope, plugin, and WSL host', async () => {
    const { runtime } = createHarness({
      sessions: {
        chat_local: localLoc('wt_main'),
        chat_wsl: localLoc('wt_wsl', 'git-worktree', 'Ubuntu')
      }
    })
    const caller = makeCaller('chat_local', 'wt_main')

    const denied = [
      [{ caller: { kind: 'local-cli' as const } }, /Plain terminals/i],
      [
        {
          caller: { kind: 'paired-device' as const, deviceId: 'dev_1', agent: true as const },
          pairedDeviceId: 'dev_1',
          orchestrationCaller: caller
        },
        /local owner Workspace Chat/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: { kind: 'bot-share' as const, botId: 'b1', accountId: 'acc_1' },
          orchestrationCaller: caller
        },
        /local owner Workspace Chat/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: { kind: 'runtime-paired' as const, grants: [] },
          orchestrationCaller: caller
        },
        /local owner Workspace Chat/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: { kind: 'mobile' as const },
          orchestrationCaller: caller
        },
        /local owner Workspace Chat/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          plugin: { key: 'p1', name: 'Plugin' },
          orchestrationCaller: caller
        },
        /local owner Workspace Chat/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          orchestrationCaller: makeCaller('chat_wsl', 'wt_wsl')
        },
        /local Workspace Chat session/i
      ]
    ] as const

    for (const [ctx, pattern] of denied) {
      await expect(assertOwnerWorkspaceChatCaller(runtime, ctx)).rejects.toThrow(pattern)
    }
  })

  it('rejects dispatched/nested workers, bots, group members, group homes, external threads, and look-around', async () => {
    const botHomeId = 'bot_home_folder'
    const groupHomeId = 'group_home_folder'
    const { db, runtime } = createHarness({
      sessions: {
        worker_direct: localLoc('wt_1'),
        worker_nested: localLoc('wt_1'),
        bot_chat: localLoc(folderWorkspaceKey(botHomeId), 'folder'),
        'bot-group-member-123': localLoc('wt_1'),
        group_home_chat: localLoc(folderWorkspaceKey(groupHomeId), 'folder'),
        slack_chat: localLoc('wt_1'),
        look_chat: localLoc('wt_1')
      },
      bots: [{ id: 'bot_1', name: 'Helper', folderWorkspaceId: botHomeId }],
      linkedSessions: ['slack_chat'],
      lookAroundSessions: ['look_chat']
    })

    insertDispatch(db, {
      assigneeHandle: 'orca_session_id:worker_direct',
      creatorOrcaSessionId: 'owner_chat'
    })
    insertDispatch(db, {
      assigneeHandle: 'orca_session_id:worker_nested',
      creatorOrcaSessionId: 'worker_direct'
    })
    runtimeBotGroups(runtime).store.put({
      id: 'grp_1',
      name: 'Ops',
      hostId: 'local',
      revision: 1,
      folder: 'ops',
      folderWorkspaceId: groupHomeId,
      createdAt: 1,
      members: [{ botId: 'bot_1', sessionId: 'bot-group-member-123' }],
      replyMode: { kind: 'all' }
    })

    for (const [sessionId, workspaceId, pattern] of [
      ['worker_direct', 'wt_1', /Dispatched workers/i],
      ['worker_nested', 'wt_1', /Dispatched workers/i],
      ['bot_chat', folderWorkspaceKey(botHomeId), /Bot chats/i],
      ['bot-group-member-123', 'wt_1', /Bot chats/i],
      ['group_home_chat', folderWorkspaceKey(groupHomeId), /group home/i],
      ['slack_chat', 'wt_1', /Externally linked/i],
      ['look_chat', 'wt_1', /look-around/i]
    ] as const) {
      await expect(
        assertOwnerWorkspaceChatCaller(runtime, {
          caller: { kind: 'local-cli' },
          orchestrationCaller: makeCaller(sessionId, workspaceId)
        })
      ).rejects.toThrow(pattern)
    }
  })
})

describe('assertLocalBotOrWorkspaceOfferCaller', () => {
  it('allows local workspace and bot chats with OWNER_RPC_CALLER_SCOPE while rejecting non-owner scopes', async () => {
    const botHomeId = 'bot_home_offer'
    const { runtime } = createHarness({
      sessions: {
        chat_ws_offer: localLoc('wt_offer'),
        bot_chat_offer: localLoc(folderWorkspaceKey(botHomeId), 'folder')
      },
      bots: [{ id: 'bot_1', name: 'Architect', folderWorkspaceId: botHomeId }]
    })

    const fromWs = await assertLocalBotOrWorkspaceOfferCaller(runtime, {
      caller: { kind: 'local-cli' },
      callerScope: OWNER_RPC_CALLER_SCOPE,
      orchestrationCaller: makeCaller('chat_ws_offer', 'wt_offer')
    })
    expect(fromWs).toMatchObject({ sourceKind: 'workspace', workspaceId: 'wt_offer' })

    const fromBot = await assertLocalBotOrWorkspaceOfferCaller(runtime, {
      caller: { kind: 'local-cli' },
      callerScope: OWNER_RPC_CALLER_SCOPE,
      orchestrationCaller: makeCaller('bot_chat_offer', folderWorkspaceKey(botHomeId))
    })
    expect(fromBot).toMatchObject({ sourceKind: 'bot', sourceLabel: 'Architect' })

    await expect(
      assertLocalBotOrWorkspaceOfferCaller(runtime, {
        caller: { kind: 'local-cli' },
        callerScope: { kind: 'bot-share', botId: 'bot_1', accountId: 'acc_1' },
        orchestrationCaller: makeCaller('chat_ws_offer', 'wt_offer')
      })
    ).rejects.toThrow(/local Workspace Chat or Bot chat/i)
  })
})

describe('assertStrictUiOwnerCaller', () => {
  it('allows desktop (unstamped/owner) and non-agent paired devices while rejecting CLI, agent, teammate, and plugins', () => {
    for (const allowed of [
      { caller: { kind: 'desktop' as const } },
      { caller: { kind: 'desktop' as const }, callerScope: OWNER_RPC_CALLER_SCOPE },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'phone_1' },
        callerScope: { kind: 'mobile' as const }
      },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'remote_1' },
        callerScope: { kind: 'runtime-paired' as const, grants: [] }
      }
    ]) {
      expect(() => assertStrictUiOwnerCaller(allowed)).not.toThrow()
    }

    for (const denied of [
      { caller: { kind: 'local-cli' as const }, callerScope: OWNER_RPC_CALLER_SCOPE },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'dev_1', agent: true as const },
        callerScope: { kind: 'runtime-paired' as const, grants: [] }
      },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'mate_1' },
        callerScope: { kind: 'bot-share' as const, botId: 'b1', accountId: 'acc_1' }
      },
      { caller: { kind: 'desktop' as const }, plugin: { key: 'p1', name: 'Plugin' } }
    ]) {
      expect(() => assertStrictUiOwnerCaller(denied)).toThrow(/human owner/i)
    }
  })
})

describe('assertHumanOwnerPolicyCaller', () => {
  it('allows desktop, non-agent paired device, and plain local terminal (including OWNER_RPC_CALLER_SCOPE), while rejecting all agents and teammates', () => {
    const { db, runtime } = createHarness({ sessions: {} })
    insertDispatch(db, { assigneeHandle: 'term_worker_1' })

    for (const allowed of [
      { caller: { kind: 'desktop' as const } },
      { caller: { kind: 'desktop' as const }, callerScope: OWNER_RPC_CALLER_SCOPE },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'phone_1' },
        callerScope: { kind: 'mobile' as const }
      },
      {
        caller: { kind: 'paired-device' as const, deviceId: 'remote_1' },
        callerScope: { kind: 'runtime-paired' as const, grants: [] }
      },
      { caller: { kind: 'local-cli' as const } },
      { caller: { kind: 'local-cli' as const }, callerScope: OWNER_RPC_CALLER_SCOPE },
      {
        caller: { kind: 'local-cli' as const },
        callerScope: OWNER_RPC_CALLER_SCOPE,
        orchestrationCompatibilityEvidence: { terminalHandle: 'term_human_shell' }
      }
    ]) {
      expect(() => assertHumanOwnerPolicyCaller(runtime, allowed)).not.toThrow()
    }

    for (const [denied, pattern] of [
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: OWNER_RPC_CALLER_SCOPE,
          orchestrationCaller: makeCaller('chat_agent_1', 'wt_1')
        },
        /Agents inside chats/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: OWNER_RPC_CALLER_SCOPE,
          orchestrationCompatibilityEvidence: { agentSessionId: 'chat_agent_1' }
        },
        /Agents inside chats/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: OWNER_RPC_CALLER_SCOPE,
          orchestrationCompatibilityEvidence: { launchToken: 'tok_1' }
        },
        /Agents inside chats/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: OWNER_RPC_CALLER_SCOPE,
          orchestrationCompatibilityEvidence: { terminalHandle: 'term_worker_1' }
        },
        /Dispatched terminal workers/i
      ],
      [
        {
          caller: { kind: 'paired-device' as const, deviceId: 'dev_1', agent: true as const },
          callerScope: { kind: 'runtime-paired' as const, grants: [] }
        },
        /human owner/i
      ],
      [
        {
          caller: { kind: 'paired-device' as const, deviceId: 'mate_1' },
          callerScope: { kind: 'bot-share' as const, botId: 'b1', accountId: 'acc_1' }
        },
        /human owner/i
      ],
      [
        {
          caller: { kind: 'local-cli' as const },
          callerScope: { kind: 'runtime-paired' as const, grants: [] }
        },
        /human owner/i
      ]
    ] as const) {
      expect(() => assertHumanOwnerPolicyCaller(runtime, denied)).toThrow(pattern)
    }
  })
})

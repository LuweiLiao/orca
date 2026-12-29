import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '#shared/agent-session/journal/agent-session-journal-types'
import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import type { AgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '#shared/bot-types'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import type { BotGroup } from '#shared/bots/groups/bot-group'
import { botMentionToken } from '#shared/bots/turns/bot-mention-context'
import { botGroupMentionToken } from '#shared/bots/llw-bot-group-mention-context'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { createBotSessionMentions } from './turns/bot-session-mentions'
import { LlwBotGroupPolicyStore } from './llw-bot-group-policy-store'
import { createLlwBotGroupSessionMentions } from './llw-bot-group-session-mentions'

const openDbs: OrchestrationDb[] = []

afterEach(() => {
  setStructuredAgentSessionHost(null)
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
})

function userMessage(text: string): AgentJournalMessageItem {
  return {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text }]
  }
}

function toSessionId(raw: string): OrcaSessionId {
  if (!isOrcaSessionId(raw)) {
    throw new Error(`Invalid OrcaSessionId: ${raw}`)
  }
  return raw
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

function createMentionFixture() {
  const db = new OrchestrationDb(':memory:')
  openDbs.push(db)

  const folderWs = folderWorkspaceKey('ws_folder_1')
  const botHomeId = 'bot_home_arch'
  const groupHomeId = 'group_home_paper'

  const sessions: Record<string, AgentSessionRecord['location']> = {
    ws_local_folder: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: folderWs,
      workspaceKind: 'folder'
    },
    ws_local_wt: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'wt_repo_1',
      workspaceKind: 'git-worktree'
    },
    ws_remote_ssh: {
      executionHostId: 'ssh:box',
      wslDistro: null,
      workspaceId: 'wt_remote',
      workspaceKind: 'git-worktree'
    },
    ws_wsl: {
      executionHostId: 'local',
      wslDistro: 'Ubuntu',
      workspaceId: 'wt_wsl',
      workspaceKind: 'git-worktree'
    },
    bot_home_chat: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: folderWorkspaceKey(botHomeId),
      workspaceKind: 'folder'
    },
    'bot-group-member-1': {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: folderWorkspaceKey(groupHomeId),
      workspaceKind: 'folder'
    },
    group_home_chat: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: folderWorkspaceKey(groupHomeId),
      workspaceKind: 'folder'
    },
    worker_chat_1: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'wt_repo_1',
      workspaceKind: 'git-worktree'
    },
    external_chat_1: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'wt_repo_1',
      workspaceKind: 'git-worktree'
    }
  }

  const run = db.runs.createRun({
    objective: 'mention-test',
    coordinatorHandle: 'orca_session_id:ws_local_wt',
    coordinatorPaneKey: null
  })
  const task = db.tasks.createTask({ runId: run.id, spec: 'worker' })
  db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: 'orca_session_id:worker_chat_1',
    creator: { kind: 'session', orcaSessionId: toSessionId('ws_local_wt') },
    maxDepth: 8
  })

  const host = {
    deps: {
      store: {
        getConversation: (id: string) =>
          sessions[id] ? { sessionId: id, location: sessions[id] } : null,
        listConversations: () => []
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture exposes deps.store.getConversation read by session mention checks.
  setStructuredAgentSessionHost(host as unknown as StructuredAgentSessionHost)

  const bots: Bot[] = [
    makeBot('bot_arch', '论文结构架构师', botHomeId),
    makeBot('bot_human', '论文人话去防官', 'bot_home_human')
  ]
  const runtime = {
    parts: {
      host: {
        requireStore: () => {
          throw new Error('No store in test fixture')
        }
      },
      orchestration: { getOrchestrationDb: () => db },
      bots: {
        records: {
          enabled: () => true,
          list: () => bots
        },
        getExternalConversationSeam: () => ({
          linkForSession: (id: string) => (id === 'external_chat_1' ? { id } : null)
        }),
        lookAround: { botOfLook: () => null }
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test runtime supplies every member consumed by createLlwBotGroupSessionMentions.
  const typedRuntime = runtime as unknown as OrcaRuntimeService

  const group: BotGroup = {
    id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a',
    name: '论文协作群',
    hostId: 'local',
    revision: 1,
    folder: 'group-bot',
    folderWorkspaceId: groupHomeId,
    createdAt: 1000,
    members: [
      { botId: 'bot_arch', sessionId: 'bot-group-member-1' },
      { botId: 'bot_human', sessionId: 'bot-group-member-2' }
    ],
    replyMode: { kind: 'bot', botId: 'bot_arch' }
  }
  runtimeBotGroups(typedRuntime).store.put(group)

  const mentions = createBotSessionMentions({
    botById: (id) => bots.find((bot) => bot.id === id),
    botGroupMentionLines: createLlwBotGroupSessionMentions(typedRuntime)
  })

  return { db, group, bots, mentions, folderWs }
}

describe('createLlwBotGroupSessionMentions + createBotSessionMentions', () => {
  it('injects group command guidance for local folder/worktree workspace chats, deduplicates repeats, and merges with single-bot mentions', async () => {
    const { group, bots, mentions } = createMentionFixture()
    const groupToken = botGroupMentionToken({ id: group.id, name: '旧群名' })
    const botToken = botMentionToken(bots[0])

    const context = await mentions(
      'ws_local_folder',
      userMessage(`请到 ${groupToken} 组织讨论（再次提及 ${groupToken}），顺便问 ${botToken}`)
    )

    expect(context).not.toBeNull()
    expect(context).toContain('<orca_context>')
    // Uses live renamed group name, member names, replyMode, and exact CLI commands.
    expect(context).toContain('论文协作群 is a local Orca bot group')
    expect(context).toContain('论文结构架构师, 论文人话去防官')
    expect(context).toContain(`orca bot group send --group ${group.id} --text`)
    expect(context).toContain(`orca bot group read --group ${group.id}`)
    // Merged with single bot mention in one `<orca_context>` block and deduplicated.
    expect(context).toContain('orca orchestration send --to')
    expect(context?.match(new RegExp(`--group ${group.id} --text`, 'g'))).toHaveLength(1)
  })

  it('reports policy-disabled and deleted groups clearly without suggesting send commands', async () => {
    const { db, group, mentions, folderWs } = createMentionFixture()
    const policyStore = new LlwBotGroupPolicyStore(db)
    policyStore.set(group.id, { allowWorkspacePosts: false })

    const disabledContext = await mentions(
      'ws_local_folder',
      userMessage(`去 ${botGroupMentionToken(group)} 问一下`)
    )
    expect(disabledContext).toContain('disabled')
    expect(disabledContext).not.toContain('orca bot group send')

    policyStore.set(group.id, { allowWorkspacePosts: true, allowedWorkspaceIds: [folderWs] })
    const notWhitelisted = await mentions(
      'ws_local_wt',
      userMessage(`去 ${botGroupMentionToken(group)} 问一下`)
    )
    expect(notWhitelisted).toContain('not in its allowed workspace list')
    expect(notWhitelisted).not.toContain('orca bot group send')

    const deletedContext = await mentions(
      'ws_local_folder',
      userMessage(`去 ${botGroupMentionToken({ id: 'grp_missing', name: 'Gone' })} 问一下`)
    )
    expect(deletedContext).toContain('no longer exists')
    expect(deletedContext).not.toContain('orca bot group send')
  })

  it('injects nothing for bot chats, group rooms, workers, remote/WSL hosts, or external chats', async () => {
    const { group, mentions } = createMentionFixture()
    const msg = userMessage(`去 ${botGroupMentionToken(group)} 发消息`)

    for (const ineligible of [
      'bot_home_chat',
      'bot-group-member-1',
      'group_home_chat',
      'worker_chat_1',
      'ws_remote_ssh',
      'ws_wsl',
      'external_chat_1'
    ]) {
      expect(await mentions(ineligible, msg)).toBeNull()
    }
  })
})

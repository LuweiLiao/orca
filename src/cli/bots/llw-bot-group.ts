import type { BotGroup } from '../../shared/bots/bot-group'
import type {
  LlwBotGroupWorkspacePolicy,
  LlwBotGroupWorkspaceReadResult,
  LlwBotGroupWorkspaceSendResult
} from '../../shared/rpc-contract/llw-bot-group-params'
import type { LlwBotGroupCreateOfferResult } from '../../shared/rpc-contract/llw-chat-offer-params'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getPresentNonBlankRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, type BotsListResult } from './bot'

function formatReplyMode(group: BotGroup, botNames: ReadonlyMap<string, string>): string {
  if (group.replyMode.kind === 'all') {
    return 'all'
  }
  if (group.replyMode.kind === 'mentions') {
    return 'mentions'
  }
  return `bot:${botNames.get(group.replyMode.botId) ?? group.replyMode.botId}`
}

function formatGroupList(
  groups: readonly BotGroup[],
  botNames: ReadonlyMap<string, string>
): string {
  if (groups.length === 0) {
    return 'No bot groups.'
  }
  return groups
    .map((group) => {
      const members = [
        ...group.members.map((member) => botNames.get(member.botId) ?? member.botId),
        ...(group.remoteMembers ?? []).map((remote) => `${remote.name}@${remote.computer}`)
      ]
      const threadSummary =
        group.threads && group.threads.length > 0
          ? `\n  threads: ${group.threads.map((thread) => `${thread.id}${thread.title ? ` (${thread.title})` : ''}`).join(', ')}`
          : ''
      return `${group.name}  id: ${group.id}\n  members: ${members.join(', ') || '(none)'}  reply-mode: ${formatReplyMode(group, botNames)}${threadSummary}`
    })
    .join('\n\n')
}

function formatSendResult(value: LlwBotGroupWorkspaceSendResult): string {
  const woken = [
    ...value.wokenBots.map((bot) => bot.botName),
    ...value.remoteAsks.map((ask) => `${ask.name}@${ask.computer}`)
  ]
  const wokenText = woken.length > 0 ? `woken: ${woken.join(', ')}` : 'no bots woken'
  const threadText = value.threadId ? ` thread: ${value.threadId}` : ''
  return `Posted to ${value.groupName} (seq #${value.sequence}, id: ${value.messageId}${threadText}); ${wokenText}.`
}

function formatReadResult(value: LlwBotGroupWorkspaceReadResult): string {
  if (value.messages.length === 0) {
    return `No messages in ${value.groupName}.`
  }
  const lines = value.messages.map((message) => {
    const who = message.author.kind === 'owner' ? 'Owner' : message.author.name
    const header = `#${message.sequence} [${who}] ${message.text}`
    const turnLines = message.turns.map((turn) => {
      if (turn.error) {
        return `  -> ${turn.botName} (error): ${turn.error}`
      }
      if (turn.reply) {
        return `  -> ${turn.botName}: ${turn.reply}`
      }
      return `  -> ${turn.botName}: (${turn.outcome ?? 'running'})`
    })
    const remoteLines = message.remoteAsks.map((ask) =>
      ask.replyText
        ? `  -> ${ask.name}@${ask.computer}: ${ask.replyText}`
        : `  -> ${ask.name}@${ask.computer}: (${ask.error ?? ask.state})`
    )
    return [header, ...turnLines, ...remoteLines].join('\n')
  })
  if (value.hasEarlier && value.messages[0]) {
    lines.unshift(
      `(earlier messages available; pass --before-sequence ${value.messages[0].sequence})`
    )
  }
  return lines.join('\n\n')
}

function formatPolicy(policy: LlwBotGroupWorkspacePolicy): string {
  const status = policy.allowWorkspacePosts ? 'allowed' : 'denied'
  const scope =
    policy.allowedWorkspaceIds && policy.allowedWorkspaceIds.length > 0
      ? `allowed workspaces: ${policy.allowedWorkspaceIds.join(', ')}`
      : 'allowed workspaces: all local owner workspaces'
  return `${policy.groupName} (${policy.groupId}): workspace access ${status}; ${scope}.`
}

async function readSendText(flags: Map<string, string | boolean>, cwd: string): Promise<string> {
  const hasText = flags.has('text')
  const hasBodyFile = flags.has('body-file')
  if (hasText && hasBodyFile) {
    throw new RuntimeClientError('invalid_argument', 'Use either --text or --body-file, not both')
  }
  if (!hasText && !hasBodyFile) {
    throw new RuntimeClientError('invalid_argument', 'Missing --text or --body-file')
  }
  if (hasText) {
    const text = getRequiredStringFlag(flags, 'text')
    if (!text.trim()) {
      throw new RuntimeClientError('invalid_argument', '--text requires non-whitespace text')
    }
    return text
  }
  const fileValue = flags.get('body-file')
  const fileFlags = new Map<string, string | boolean>(
    fileValue === undefined ? [] : [['body-file', fileValue]]
  )
  const text = await readTextOrFileFlag(fileFlags, cwd, 'body', true)
  if (!text?.trim()) {
    throw new RuntimeClientError('invalid_argument', 'Missing --text or --body-file')
  }
  return text
}

export const LLW_BOT_GROUP_HANDLERS: Record<string, CommandHandler> = {
  'bot group list': async ({ client, json }) => {
    const [groupsResult, botsResult] = await Promise.all([
      callBots<{ groups: BotGroup[] }>(client, 'bots.groups.list'),
      callBots<BotsListResult>(client, 'bots.list').catch(() => null)
    ])
    const botNames = new Map(
      (botsResult?.result.bots ?? []).map((bot) => [bot.id, bot.name] as const)
    )
    printResult(groupsResult, json, (value) => formatGroupList(value.groups, botNames))
  },

  'bot group send': async ({ flags, cwd, client, json }) => {
    const group = getRequiredStringFlag(flags, 'group').trim()
    if (!group) {
      throw new RuntimeClientError('invalid_argument', 'Missing required --group')
    }
    const threadId = getOptionalStringFlag(flags, 'thread')?.trim() || undefined
    const text = await readSendText(flags, cwd)
    const result = await callBots<LlwBotGroupWorkspaceSendResult>(
      client,
      'bots.groups.workspaceSend',
      {
        group,
        ...(threadId ? { threadId } : {}),
        text
      }
    )
    printResult(result, json, formatSendResult)
  },

  'bot group read': async ({ flags, client, json }) => {
    const group = getRequiredStringFlag(flags, 'group').trim()
    if (!group) {
      throw new RuntimeClientError('invalid_argument', 'Missing required --group')
    }
    const threadId = getOptionalStringFlag(flags, 'thread')?.trim() || undefined
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    if (limit !== undefined && limit > 100) {
      throw new RuntimeClientError('invalid_argument', '--limit must be between 1 and 100')
    }
    const beforeSequence = getOptionalPositiveIntegerFlag(flags, 'before-sequence')
    const result = await callBots<LlwBotGroupWorkspaceReadResult>(
      client,
      'bots.groups.workspaceRead',
      {
        group,
        ...(threadId ? { threadId } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(beforeSequence !== undefined ? { beforeSequence } : {})
      }
    )
    printResult(result, json, formatReadResult)
  },

  'bot group policy': async ({ flags, client, json }) => {
    const group = getRequiredStringFlag(flags, 'group').trim()
    if (!group) {
      throw new RuntimeClientError('invalid_argument', 'Missing required --group')
    }
    const allow = flags.get('allow') === true
    const deny = flags.get('deny') === true
    if (allow && deny) {
      throw new RuntimeClientError('invalid_argument', 'Use either --allow or --deny, not both')
    }
    const clearWorkspaces = flags.get('clear-workspaces') === true
    const allowedWorkspaceIds = getPresentNonBlankRepeatedStringFlag(flags, 'allow-workspace')
    if (clearWorkspaces && allowedWorkspaceIds.length > 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Use either --allow-workspace or --clear-workspaces, not both'
      )
    }

    const isWrite = allow || deny || clearWorkspaces || allowedWorkspaceIds.length > 0
    if (!isWrite) {
      const result = await callBots<LlwBotGroupWorkspacePolicy>(
        client,
        'bots.groups.llwGetWorkspacePolicy',
        { group }
      )
      printResult(result, json, formatPolicy)
      return
    }

    const result = await callBots<LlwBotGroupWorkspacePolicy>(
      client,
      'bots.groups.llwSetWorkspacePolicy',
      {
        group,
        ...(allow ? { allowWorkspacePosts: true } : {}),
        ...(deny ? { allowWorkspacePosts: false } : {}),
        ...(clearWorkspaces ? { allowedWorkspaceIds: null } : {}),
        ...(allowedWorkspaceIds.length > 0 ? { allowedWorkspaceIds } : {})
      }
    )
    printResult(result, json, formatPolicy)
  },

  'bot group create': async ({ flags, client, json }) => {
    if (flags.get('offer') !== true) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass --offer to propose creating a bot group via an approval card for the owner.'
      )
    }
    const name = getRequiredStringFlag(flags, 'name').trim()
    if (!name) {
      throw new RuntimeClientError('invalid_argument', 'Missing required --name')
    }
    const rawCsv = getOptionalStringFlag(flags, 'members')
    const csvMembers = rawCsv
      ? rawCsv
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0)
      : []
    const repeatedMembers = getPresentNonBlankRepeatedStringFlag(flags, 'member')
    const members = [...csvMembers, ...repeatedMembers]
    if (members.length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Missing required --members <bot1,bot2,...> or repeatable --member <bot>'
      )
    }
    const replyMode = getOptionalStringFlag(flags, 'reply-mode')?.trim() || undefined
    const result = await callBots<LlwBotGroupCreateOfferResult>(
      client,
      'bots.groups.llwCreateOffer',
      {
        name,
        members,
        ...(replyMode ? { replyMode } : {})
      }
    )
    printResult(result, json, (value) => value.message)
  }
}

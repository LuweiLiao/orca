import { createContext, useCallback, useMemo, useSyncExternalStore } from 'react'
import { Users } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { readBotGroupsOnHost, subscribeToBotGroupChanges } from '@/lib/bot-group-catalog-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import { botGroupMentionToken } from '../../../../shared/bots/llw-bot-group-mention-context'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { NativeChatRoomMention } from '../native-chat/composer/native-chat-composer-types'

export const LLW_BOT_GROUP_MENTION_KEY_PREFIX = 'llw-bot-group:'

export type LlwBotGroupMentionTarget = {
  name: string
  memberCount: number
}

/** Looks up a picked local bot group by id: null once local groups were listed without it, undefined before listing. */
export const LlwBotGroupMentionTargetContext = createContext<
  (id: string) => LlwBotGroupMentionTarget | null | undefined
>(() => undefined)

const readLocalGroupsListed = (): boolean =>
  readBotGroupsOnHost(LOCAL_EXECUTION_HOST_ID) !== undefined

/** Bot groups listed under `@` in a local non-bot Workspace Chat; empty for remote hosts, bot chats, and group homes. */
export function useLlwBotGroupComposerMentions({
  workspaceId,
  hostId,
  selfBot,
  bots
}: {
  workspaceId: string | undefined
  hostId: ExecutionHostId | null
  selfBot: Bot | null
  bots: readonly Bot[]
}): {
  mentions: readonly NativeChatRoomMention[]
  token: (value: string) => string | undefined
} {
  const t = useTranslate()
  const enabled =
    useBotsEnabled() &&
    hostId === LOCAL_EXECUTION_HOST_ID &&
    workspaceId !== undefined &&
    selfBot === null
  const groups = useBotGroups(enabled)

  const localGroups = useMemo(() => {
    if (!enabled || !workspaceId) {
      return []
    }
    const local = groups.filter((group) => group.hostId === LOCAL_EXECUTION_HOST_ID)
    if (local.some((group) => folderWorkspaceKey(group.folderWorkspaceId) === workspaceId)) {
      return []
    }
    return local
  }, [enabled, groups, workspaceId])

  const botNames = useMemo(
    () =>
      new Map(
        bots
          .filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID)
          .map((bot) => [bot.id, bot.name] as const)
      ),
    [bots]
  )

  const mentions = useMemo<readonly NativeChatRoomMention[]>(
    () =>
      localGroups.map((group) => {
        const memberNames = [
          ...group.members.map((member) => botNames.get(member.botId) ?? member.botId),
          ...(group.remoteMembers ?? []).map((remote) => `${remote.name}@${remote.computer}`)
        ]
        const memberCount = memberNames.length
        const key = `${LLW_BOT_GROUP_MENTION_KEY_PREFIX}${group.id}`
        return {
          name: group.name,
          key,
          recentKey: key,
          icon: <Users className="size-5 shrink-0 p-0.5 text-muted-foreground" />,
          ...(memberNames.length > 0 ? { detail: memberNames.join(', ') } : {}),
          note: t('bots.groups.mentionMemberCount', '{{count}} bots', { count: memberCount })
        }
      }),
    [localGroups, botNames, t]
  )

  const token = useCallback(
    (value: string): string | undefined => {
      if (!value.startsWith(LLW_BOT_GROUP_MENTION_KEY_PREFIX)) {
        return undefined
      }
      const id = value.slice(LLW_BOT_GROUP_MENTION_KEY_PREFIX.length)
      const group = localGroups.find((entry) => entry.id === id)
      return group ? botGroupMentionToken(group) : undefined
    },
    [localGroups]
  )

  return useMemo(() => ({ mentions, token }), [mentions, token])
}

/** Resolves a bot group pill's live name and deletion state on the local host. */
export function useLlwBotGroupMentionTargets(
  hostId: ExecutionHostId | null
): (id: string) => LlwBotGroupMentionTarget | null | undefined {
  const enabled = useBotsEnabled() && hostId === LOCAL_EXECUTION_HOST_ID
  const groups = useBotGroups(enabled)
  const listed = useSyncExternalStore(
    subscribeToBotGroupChanges,
    readLocalGroupsListed,
    readLocalGroupsListed
  )

  return useCallback(
    (id: string): LlwBotGroupMentionTarget | null | undefined => {
      if (!enabled) {
        return undefined
      }
      const group = groups.find(
        (entry) => entry.id === id && entry.hostId === LOCAL_EXECUTION_HOST_ID
      )
      if (!group) {
        return listed ? null : undefined
      }
      return {
        name: group.name,
        memberCount: group.members.length + (group.remoteMembers?.length ?? 0)
      }
    },
    [enabled, groups, listed]
  )
}

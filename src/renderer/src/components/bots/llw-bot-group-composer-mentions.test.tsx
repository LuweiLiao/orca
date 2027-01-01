// @vitest-environment happy-dom
import { render, renderHook, screen } from '@testing-library/react'
import { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import ReactMarkdown from 'react-markdown'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '#shared/bot-types'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import type { BotGroup } from '#shared/bots/groups/bot-group'
import { botGroupMentionToken } from '#shared/bots/llw-bot-group-mention-context'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import { applyNativeChatMention } from '../native-chat/composer/editor/native-chat-composer-input'
import {
  nativeChatPromptPills,
  promptText
} from '../native-chat/composer/editor/native-chat-prompt-document'
import {
  BOT_GROUP_MENTION_NODE,
  BOT_MENTION_NODE,
  openingPromptContent,
  promptTextContent
} from '@/store/native-chat/drafts/native-chat-prompt-document-text'
import { createNativeChatPromptInput } from '../native-chat/composer/editor/native-chat-prompt-input-adapter'
import { nativeChatPromptPillKey } from '../native-chat/composer/editor/native-chat-prompt-pill-keys'
import { createPromptTextPositionTracking } from '../native-chat/composer/editor/native-chat-prompt-text-position'
import { LlwBotGroupMentionPill } from '../native-chat/composer/editor/LlwBotGroupMentionPill'
import {
  createNativeChatMentionExtension,
  withBoundBotMentions
} from '../native-chat/native-chat-markdown-mentions'
import {
  LlwBotGroupMentionTargetContext,
  useLlwBotGroupComposerMentions
} from './llw-bot-group-composer-mentions'

const mockState: { botsEnabled: boolean; groups: BotGroup[] } = {
  botsEnabled: true,
  groups: []
}

const liveGroupTarget = () => ({ name: '论文协作群', memberCount: 4 })
const missingGroupTarget = () => null

vi.mock('@/lib/bot-catalog', () => ({
  useBotsEnabled: () => mockState.botsEnabled
}))

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: (enabled = true) => (enabled ? mockState.groups : [])
}))

const BOT_A: Bot = makeTestBot({
  id: 'bot_arch',
  name: '论文结构架构师',
  hostId: LOCAL_EXECUTION_HOST_ID,
  agent: 'antigravity',
  folder: 'arch',
  folderWorkspaceId: 'folder_arch'
})

const BOT_B: Bot = makeTestBot({
  id: 'bot_human',
  name: '论文人话去防官',
  hostId: LOCAL_EXECUTION_HOST_ID,
  agent: 'antigravity',
  folder: 'human',
  folderWorkspaceId: 'folder_human'
})

const PAPER_GROUP: BotGroup = {
  id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a',
  name: '论文协作群',
  hostId: LOCAL_EXECUTION_HOST_ID,
  revision: 1,
  folder: 'group-bot',
  folderWorkspaceId: 'bee053ba-1fb7-4dd4-ae3d-3bd70db42427',
  createdAt: 1000,
  members: [
    { botId: BOT_A.id, sessionId: 'bot-group-member-1' },
    { botId: BOT_B.id, sessionId: 'bot-group-member-2' }
  ],
  replyMode: { kind: 'bot', botId: BOT_A.id }
}

let editor: Editor | undefined

afterEach(() => {
  editor?.destroy()
  editor = undefined
  mockState.botsEnabled = true
  mockState.groups = []
})

describe('useLlwBotGroupComposerMentions', () => {
  it('lists local bot groups with member summary and emits bot-group tokens for local non-bot workspace chats', () => {
    mockState.groups = [PAPER_GROUP]
    const { result } = renderHook(() =>
      useLlwBotGroupComposerMentions({
        workspaceId: folderWorkspaceKey('a9e58c81-0574-4b96-8e6e-a778bfbaf312'),
        hostId: LOCAL_EXECUTION_HOST_ID,
        selfBot: null,
        bots: [BOT_A, BOT_B]
      })
    )

    expect(result.current.mentions).toHaveLength(1)
    expect(result.current.mentions[0]).toMatchObject({
      name: '论文协作群',
      detail: '论文结构架构师, 论文人话去防官',
      note: '2 bots'
    })
    expect(result.current.mentions[0].id).toBeUndefined()
    const key = result.current.mentions[0].key ?? ''
    expect(result.current.token(key)).toBe(botGroupMentionToken(PAPER_GROUP))
  })

  it('hides bot group mentions in remote workspaces, bot home chats, and bot group home workspaces', () => {
    mockState.groups = [PAPER_GROUP]

    const remote = renderHook(() =>
      useLlwBotGroupComposerMentions({
        workspaceId: 'wt_remote',
        hostId: 'ssh:remote-box',
        selfBot: null,
        bots: [BOT_A, BOT_B]
      })
    )
    expect(remote.result.current.mentions).toEqual([])

    const botChat = renderHook(() =>
      useLlwBotGroupComposerMentions({
        workspaceId: folderWorkspaceKey(BOT_A.folderWorkspaceId),
        hostId: LOCAL_EXECUTION_HOST_ID,
        selfBot: BOT_A,
        bots: [BOT_A, BOT_B]
      })
    )
    expect(botChat.result.current.mentions).toEqual([])

    const groupHome = renderHook(() =>
      useLlwBotGroupComposerMentions({
        workspaceId: folderWorkspaceKey(PAPER_GROUP.folderWorkspaceId),
        hostId: LOCAL_EXECUTION_HOST_ID,
        selfBot: null,
        bots: [BOT_A, BOT_B]
      })
    )
    expect(groupHome.result.current.mentions).toEqual([])
  })
})

describe('bot group mention pill in composer editor and sent markdown', () => {
  it('round-trips alongside single-bot pills, restores from saved text, and inserts/deletes as one atom', () => {
    const groupToken = botGroupMentionToken(PAPER_GROUP)
    const raw = `请到 ${groupToken} 协调，并问 [Bot: 论文结构架构师](bot:${BOT_A.id})`

    editor = new Editor({
      extensions: [StarterKit, ...nativeChatPromptPills],
      content: promptTextContent(raw)
    })

    const found: { type: string; attrs: Record<string, unknown> }[] = []
    editor.state.doc.descendants((node) => {
      if (node.type.name === BOT_GROUP_MENTION_NODE || node.type.name === BOT_MENTION_NODE) {
        found.push({ type: node.type.name, attrs: node.attrs })
      }
    })
    expect(found).toEqual([
      { type: BOT_GROUP_MENTION_NODE, attrs: { id: PAPER_GROUP.id, name: '论文协作群' } },
      {
        type: BOT_MENTION_NODE,
        attrs: {
          id: BOT_A.id,
          name: '论文结构架构师',
          chatId: '',
          server: '',
          client: '',
          pickedOnHost: null
        }
      }
    ])
    expect(promptText(editor.state.doc)).toBe(raw)

    const restored = openingPromptContent(
      {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: raw }] }]
      },
      raw
    )
    const restoredNodes = restored.content?.[0]?.content ?? []
    expect(restoredNodes.some((node) => node.type === BOT_GROUP_MENTION_NODE)).toBe(true)
    expect(restoredNodes.some((node) => node.type === BOT_MENTION_NODE)).toBe(true)

    editor.destroy()
    const typed = '请@论文'
    editor = new Editor({ extensions: [StarterKit, ...nativeChatPromptPills] })
    editor.commands.insertContent(typed)
    const input = createNativeChatPromptInput({
      editor,
      scopeKey: undefined,
      adopted: { current: undefined },
      applyPosition: () => {},
      readMentionHost: () => null,
      textPositions: createPromptTextPositionTracking()
    })
    const picked = applyNativeChatMention(input, typed, typed.length, '', groupToken)
    input.value = picked.draft
    expect(promptText(editor.state.doc)).toBe(`请 ${groupToken} `)

    editor.commands.setTextSelection(4)
    expect(nativeChatPromptPillKey(editor.view, 'Backspace')).toBe(true)
    expect(promptText(editor.state.doc)).toBe('请  ')
  })

  it('renders LlwBotGroupMentionPill with live renamed name and muted deleted state', () => {
    const rawProps: unknown = {
      node: { attrs: { id: PAPER_GROUP.id, name: '旧群名' } },
      selected: false
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pill component only reads node.attrs and selected.
    const fakeProps = rawProps as Parameters<typeof LlwBotGroupMentionPill>[0]

    const { rerender } = render(
      <LlwBotGroupMentionTargetContext.Provider value={liveGroupTarget}>
        <LlwBotGroupMentionPill {...fakeProps} />
      </LlwBotGroupMentionTargetContext.Provider>
    )
    expect(screen.getByText('论文协作群')).toBeTruthy()

    rerender(
      <LlwBotGroupMentionTargetContext.Provider value={missingGroupTarget}>
        <LlwBotGroupMentionPill {...fakeProps} />
      </LlwBotGroupMentionTargetContext.Provider>
    )
    const wrapper = document.querySelector('[data-native-chat-bot-group-mention]')
    expect(wrapper?.getAttribute('data-bot-group-state')).toBe('missing')
  })

  it('renders sent bot-group tokens as clean mention chips in message markdown without raw link syntax', () => {
    const token = botGroupMentionToken(PAPER_GROUP)
    const content = `请到 ${token} 组织讨论`
    const names = withBoundBotMentions(null, content)
    expect(names).not.toBeNull()
    const ext = createNativeChatMentionExtension(names ?? [], false)

    const { container } = render(
      <ReactMarkdown remarkPlugins={ext.remarkPlugins} components={ext.components}>
        {content}
      </ReactMarkdown>
    )
    const chip = container.querySelector('[data-orca-bot-group]')
    expect(chip).not.toBeNull()
    expect(chip?.getAttribute('data-orca-bot-group')).toBe(PAPER_GROUP.id)
    expect(chip?.textContent).toContain('@论文协作群')
    expect(container.textContent).not.toContain('bot-group:')
    expect(container.textContent).not.toContain('[Bot Group:')
  })
})

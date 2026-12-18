import type { JSONContent, NodeConfig } from '@tiptap/core'
import {
  botGroupMentionToken,
  splitBotGroupMentions
} from '../../../../bots/llw-bot-group-mention-context'

export const BOT_GROUP_MENTION_NODE = 'llwBotGroupMention'

export function botGroupMentionNodeText(
  attrs: Readonly<Record<string, unknown>> | undefined
): string {
  return botGroupMentionToken({ id: String(attrs?.id ?? ''), name: String(attrs?.name ?? '') })
}

export const botGroupMentionSpec = {
  name: BOT_GROUP_MENTION_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    id: { default: '' },
    name: { default: '' }
  }),
  renderText: ({ node }) => botGroupMentionNodeText(node.attrs),
  renderHTML: ({ node }) => [
    'span',
    { 'data-native-chat-bot-group-mention': node.attrs.id },
    botGroupMentionNodeText(node.attrs)
  ]
} satisfies NodeConfig

export function botGroupMentionContent(text: string): JSONContent[] {
  return splitBotGroupMentions(text).map((part) =>
    typeof part === 'string'
      ? { type: 'text', text: part }
      : {
          type: BOT_GROUP_MENTION_NODE,
          attrs: { id: part.id, name: part.name }
        }
  )
}

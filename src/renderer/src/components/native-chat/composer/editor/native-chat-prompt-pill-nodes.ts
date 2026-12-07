import { ReactNodeViewRenderer, Node } from '@tiptap/react'
import { NativeChatFileReferencePill } from './NativeChatFileReferencePill'
import { NativeChatConversationReferencePill } from '../../NativeChatConversationReferencePill'
import { NativeChatOrchestrationPill } from '../../orchestration-cards/NativeChatOrchestrationPill'
import { ORCHESTRATION_REFERENCE_NODE } from '../../../../../../shared/native-chat-orchestration-reference'
import { CONVERSATION_REFERENCE_NODE } from '../../../../../../shared/conversation-reference'
import { NativeChatSkillPill, skillLabel } from './NativeChatSkillPill'
import { NativeChatImageReferencePill } from './NativeChatImageReferencePill'
import { NativeChatBotMentionPill } from './NativeChatBotMentionPill'
import { NativeChatPromptPillKeys } from './native-chat-prompt-pill-keys'
import { NativeChatReviewNotesNodeView } from '../../review-notes/NativeChatReviewNotesNodeView'
import { syncReviewNoteDraftRefsOnEdit } from '../../review-notes/native-chat-review-notes-delivery'
import { REVIEW_NOTES_NODE } from './native-chat-prompt-review-notes'
import { imageReferenceToken } from '../../../../../../shared/native-chat/attachments/native-chat-image-reference'
import {
  BOT_MENTION_NODE,
  FILE_REFERENCE_NODE,
  IMAGE_REFERENCE_NODE,
  promptLeafString
} from './native-chat-prompt-document-text'

export const NativeChatSkill = Node.create({
  name: 'nativeChatSkill',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatSkillPill),
  // `path`: the file the agent selects the skill by, when it reported one; the text stays the token.
  addAttributes: () => ({ token: { default: '' }, path: { default: '' } }),
  renderText: ({ node }) => node.attrs.token,
  renderHTML: ({ node }) => [
    'span',
    {
      'data-native-chat-skill': node.attrs.token,
      contenteditable: 'false',
      class:
        'inline-flex items-center gap-1 rounded-full border border-border bg-muted px-1.5 text-xs font-medium text-muted-foreground align-baseline select-none'
    },
    ['span', { 'aria-hidden': 'true' }, 'ϟ'],
    ['span', {}, skillLabel(String(node.attrs.token))]
  ]
})

/** A file attached by path. `token` is the reference the agent reads; the pill shows the filename. */
export const NativeChatFileReference = Node.create({
  name: FILE_REFERENCE_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatFileReferencePill),
  addAttributes: () => ({ token: { default: '' }, path: { default: '' } }),
  renderText: ({ node }) => node.attrs.token,
  renderHTML: ({ node }) => ['span', { 'data-native-chat-file-reference': node.attrs.path }]
})

/** An orchestration assignment card: which agents, how many, on which model, for what task. */
export const NativeChatOrchestration = Node.create({
  name: ORCHESTRATION_REFERENCE_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatOrchestrationPill),
  addAttributes: () => ({
    agent: { default: '' },
    label: { default: '' },
    count: { default: 1 },
    modelId: { default: '' },
    modelLabel: { default: '' },
    task: { default: '' },
    effort: { default: '' },
    token: { default: '' }
  }),
  renderText: ({ node }) => node.attrs.token,
  renderHTML: ({ node }) => ['span', { 'data-native-chat-orchestration': node.attrs.agent }]
})

/** A referenced conversation. `token` is its markdown link, which the agent reads with the CLI. */
export const NativeChatConversationReference = Node.create({
  name: CONVERSATION_REFERENCE_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatConversationReferencePill),
  addAttributes: () => ({ token: { default: '' }, uri: { default: '' }, title: { default: '' } }),
  renderText: ({ node }) => node.attrs.token,
  renderHTML: ({ node }) => ['span', { 'data-native-chat-conversation-reference': node.attrs.uri }]
})

export const NativeChatImageReference = Node.create({
  name: IMAGE_REFERENCE_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatImageReferencePill),
  addAttributes: () => ({ attachmentId: { default: '' } }),
  renderText: ({ node }) => imageReferenceToken(node.attrs.attachmentId),
  renderHTML: ({ node }) => [
    'span',
    { 'data-native-chat-image-reference': node.attrs.attachmentId }
  ]
})

/** A bot picked under `@`: the pill shows it; the text stays its `[Bot: <name>](bot:<id>)` token. */
export const NativeChatBotMention = Node.create({
  name: BOT_MENTION_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatBotMentionPill),
  // `chatId`: one of the bot's chats, picked in its list; empty for the bot alone (its Home Chat).
  // `server`: the paired server a bot on another computer runs on; empty for the chat's own host.
  // `client`: the installation id of a computer paired to the chat's server that the bot runs on.
  addAttributes: () => ({
    id: { default: '' },
    name: { default: '' },
    chatId: { default: '' },
    server: { default: '' },
    client: { default: '' }
  }),
  renderText: ({ node }) => promptLeafString(BOT_MENTION_NODE, node.attrs),
  renderHTML: ({ node }) => [
    'span',
    { 'data-native-chat-bot-mention': node.attrs.id },
    promptLeafString(BOT_MENTION_NODE, node.attrs)
  ]
})

/** Review notes from documents as one pill; its text is the whole tagged block the agent reads. */
export const NativeChatReviewNotes = Node.create({
  name: REVIEW_NOTES_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatReviewNotesNodeView),
  addAttributes: () => ({ count: { default: 1 }, body: { default: '' }, refs: { default: [] } }),
  renderText: ({ node }) => promptLeafString(REVIEW_NOTES_NODE, node.attrs),
  renderHTML: ({ node }) => ['span', { 'data-native-chat-review-notes': node.attrs.count }],
  onUpdate({ transaction }) {
    syncReviewNoteDraftRefsOnEdit(transaction.before, transaction.doc)
  }
})

/** The composer's pill nodes, with the keys that delete and step over them in one press. */
export const nativeChatPromptPills = [
  NativeChatSkill,
  NativeChatFileReference,
  NativeChatConversationReference,
  NativeChatOrchestration,
  NativeChatImageReference,
  NativeChatBotMention,
  NativeChatReviewNotes,
  NativeChatPromptPillKeys
]

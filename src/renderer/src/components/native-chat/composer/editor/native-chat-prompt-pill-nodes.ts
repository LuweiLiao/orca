import { ReactNodeViewRenderer, Node } from '@tiptap/react'
import { NativeChatFileReferencePill } from './NativeChatFileReferencePill'
import { NativeChatConversationReferencePill } from '../../NativeChatConversationReferencePill'
import { NativeChatOrchestrationPill } from '../../orchestration-cards/NativeChatOrchestrationPill'
import { ORCHESTRATION_REFERENCE_NODE } from '../../../../../../shared/native-chat-orchestration-reference'
import { CONVERSATION_REFERENCE_NODE } from '../../../../../../shared/conversation-reference'
import { NativeChatSkillPill, skillLabel } from './NativeChatSkillPill'
import { NativeChatImageReferencePill } from './NativeChatImageReferencePill'
import { attachmentGaps } from './native-chat-attachment-removal'
import { NativeChatBotMentionPill } from './NativeChatBotMentionPill'
import { LlwBotGroupMentionPill } from './LlwBotGroupMentionPill'
import { NativeChatPromptPillKeys } from './native-chat-prompt-pill-keys'
import { NativeChatReviewNotesNodeView } from '../../review-notes/NativeChatReviewNotesNodeView'
import { syncReviewNoteDraftRefsOnEdit } from '../../review-notes/native-chat-review-notes-delivery'
import { REVIEW_NOTES_NODE } from './native-chat-prompt-review-notes'
import { imageReferenceToken } from '../../../../../../shared/native-chat/attachments/native-chat-image-reference'
import { botMentionSpec } from '../../../../../../shared/native-chat/input/composer/dom/bot-mention'
import { botGroupMentionSpec } from '../../../../../../shared/native-chat/input/composer/dom/llw-bot-group-mention'
import {
  FILE_REFERENCE_NODE,
  IMAGE_REFERENCE_NODE,
  SKILL_NODE,
  promptLeafString
} from '@/store/native-chat/drafts/native-chat-prompt-document-text'

export const NativeChatSkill = Node.create({
  name: SKILL_NODE,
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
  addProseMirrorPlugins: () => [attachmentGaps],
  addAttributes: () => ({ attachmentId: { default: '' } }),
  renderText: ({ node }) => imageReferenceToken(node.attrs.attachmentId),
  renderHTML: ({ node }) => [
    'span',
    { 'data-native-chat-image-reference': node.attrs.attachmentId }
  ]
})

export const NativeChatBotMention = Node.create({
  ...botMentionSpec,
  addAttributes: () => ({
    ...botMentionSpec.addAttributes(),
    pickedOnHost: { default: null, rendered: false }
  }),
  addNodeView: () => ReactNodeViewRenderer(NativeChatBotMentionPill)
})

export const LlwBotGroupMention = Node.create({
  ...botGroupMentionSpec,
  addNodeView: () => ReactNodeViewRenderer(LlwBotGroupMentionPill)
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
  LlwBotGroupMention,
  NativeChatReviewNotes,
  NativeChatPromptPillKeys
]

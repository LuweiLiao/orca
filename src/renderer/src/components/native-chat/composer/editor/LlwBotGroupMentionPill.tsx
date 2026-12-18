import { useContext } from 'react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { Users } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { LlwBotGroupMentionTargetContext } from '../../../bots/llw-bot-group-composer-mentions'
import { NativeChatPromptPill } from './NativeChatPromptPill'

/** A local bot group picked under `@`: displays its live name with a group icon, or muted when deleted. */
export function LlwBotGroupMentionPill({ node, selected }: NodeViewProps): React.JSX.Element {
  const t = useTranslate()
  const id = String(node.attrs.id ?? '')
  const target = useContext(LlwBotGroupMentionTargetContext)(id)
  const name = target?.name ?? String(node.attrs.name ?? '')
  const missing = target === null
  const why = missing
    ? t(
        'bots.groups.mentionMissing',
        "This bot group no longer exists; this message won't reach it"
      )
    : undefined
  const title = why ? t('bots.chat.mentionStateTitle', '{{name}}: {{why}}', { name, why }) : name
  const spokenLabel = missing
    ? t('bots.groups.mentionLabelMissing', 'Mentioned bot group: {{name}}, no longer exists', {
        name
      })
    : t('bots.groups.mentionLabel', 'Mentioned bot group: {{name}}', { name })

  return (
    <NodeViewWrapper
      as="span"
      className="inline"
      contentEditable={false}
      data-native-chat-bot-group-mention={id}
      data-bot-group-state={missing ? 'missing' : undefined}
    >
      <NativeChatPromptPill
        icon={Users}
        label={name}
        spokenLabel={spokenLabel}
        muted={missing}
        title={title}
        selected={selected}
      />
    </NodeViewWrapper>
  )
}

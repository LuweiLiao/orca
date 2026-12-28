import { Children, type ReactNode } from 'react'
import { parseConversationReferenceUri } from '#shared/conversation-reference'
import { parseOrchestrationReferenceUri } from '#shared/native-chat-orchestration-reference'
import { NativeChatConversationReference } from '../NativeChatConversationReference'
import { NativeChatOrchestrationProposal } from '../orchestration-cards/NativeChatOrchestrationProposal'

export function renderLlwReferenceAnchor(
  props: { href?: string; children?: ReactNode },
  orchestrationProposals: boolean
): React.JSX.Element | null {
  const { href, children } = props
  if (!href) {
    return null
  }
  const orchestration = parseOrchestrationReferenceUri(href)
  if (orchestration) {
    return (
      <NativeChatOrchestrationProposal
        selection={orchestration}
        actionable={orchestrationProposals}
      />
    )
  }
  if (parseConversationReferenceUri(href)) {
    const citation = new URL(href).searchParams.get('cite')
    if (citation) {
      return (
        <NativeChatConversationReference
          uri={href.slice(0, href.lastIndexOf('&cite='))}
          citation={citation}
          title={Children.toArray(children).join('')}
        />
      )
    }
    return (
      <NativeChatConversationReference uri={href} title={Children.toArray(children).join('')} />
    )
  }
  return null
}

import type { JSONContent } from '@tiptap/core'
import { withConversationReferenceInstructions } from '#shared/conversation-reference'
import { promptOrchestrationCards } from '../../orchestration-cards/native-chat-prompt-orchestration-cards'
import { withNativeChatTextDelegation } from '../../orchestration-cards/native-chat-text-delegation-store'
import {
  nativeChatAnnotationSendHooks,
  prepareNativeChatAnnotatedMessage
} from '@/lib/agent-session/annotations/native-chat-annotation-delivery'
import { structuredSendOnSettled } from '../../review-notes/native-chat-review-notes-delivery'
import type { StructuredAgentSessionSendRequest } from '@/lib/agent-session/messaging/structured-delivery/structured-agent-session-send-slot'

export function enrichNativeChatStructuredSend({
  hostCommand,
  draftScopeKey,
  annotationScopeKey,
  submittedText,
  text,
  document,
  worktreeId,
  stagedRelease
}: {
  hostCommand: boolean
  draftScopeKey: string
  annotationScopeKey: string | undefined
  submittedText: string
  text: string
  document: JSONContent | undefined
  worktreeId: string | undefined
  stagedRelease: (() => void) | undefined
}): {
  dispatchText: string
  hooks: Partial<Pick<StructuredAgentSessionSendRequest, 'onCreated' | 'onSettled'>>
} {
  // Cards the composer showed for exactly the words they typed, unless it already holds some.
  const messageText = hostCommand
    ? text
    : withNativeChatTextDelegation(draftScopeKey, submittedText, {
        text,
        holdsCards: promptOrchestrationCards(document).length > 0
      })
  // Annotations travel under the message; a returned message hands them back to the review.
  const annotated = hostCommand
    ? null
    : prepareNativeChatAnnotatedMessage(annotationScopeKey, messageText)
  const annotationHooks = nativeChatAnnotationSendHooks(annotated)
  const onSettled = structuredSendOnSettled({
    hostCommand,
    document,
    text: messageText,
    worktreeId,
    stagedRelease,
    annotationOnSettled: annotationHooks.onCreated ? annotationHooks.onSettled : undefined
  })
  return {
    dispatchText: withConversationReferenceInstructions(annotated?.text ?? messageText),
    hooks: {
      ...(annotationHooks.onCreated ? { onCreated: annotationHooks.onCreated } : {}),
      ...(onSettled ? { onSettled } : {})
    }
  }
}

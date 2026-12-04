import type { ComponentProps } from 'react'
import { NativeChatAwaitingInputRow } from './prompts/NativeChatAwaitingInputRow'
import { NativeChatTurnActivityLine } from './messages/reasoning/NativeChatTurnActivityLine'
import type { transcriptTailRow } from './conversation/slots/native-chat-transcript-tail-row'

type ActivityLineProps = ComponentProps<typeof NativeChatTurnActivityLine>

/** What ends a transcript while a turn runs: its live activity, or a pending question. */
export function NativeChatTranscriptTail({
  liveLine,
  tailRow,
  context
}: {
  liveLine: ActivityLineProps['line'] | null | undefined
  tailRow: ReturnType<typeof transcriptTailRow>['tailRow']
  context?: ActivityLineProps['context']
}): React.JSX.Element | null {
  if (liveLine) {
    return <NativeChatTurnActivityLine line={liveLine} context={context} />
  }
  return tailRow === 'awaiting-input' ? <NativeChatAwaitingInputRow subject={null} pending /> : null
}

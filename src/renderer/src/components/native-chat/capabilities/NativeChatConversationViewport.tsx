import type { ComponentProps, ReactNode } from 'react'
import { nativeChatTranscriptOuterClass } from '../appearance/native-chat-appearance-style'
import { NativeChatTranscriptViewport } from '../NativeChatTranscriptViewport'
import { NativeChatMessageRail } from '../viewport/rail/NativeChatMessageRail'
import { NativeChatNewRowsAnnouncement } from '../viewport/new-rows/NativeChatNewRowsMarker'
import { NativeChatConversationFrame } from './NativeChatConversationFrame'

type FrameProps = Omit<ComponentProps<typeof NativeChatConversationFrame>, 'children'>
type RailProps = ComponentProps<typeof NativeChatMessageRail>

/** The conversation's scroller with its rail, or with the Skill/MCP and timeline sidebar in its place. */
export function NativeChatConversationViewport({
  frame,
  viewport,
  railKey,
  railListEnabled,
  newRowsMarked,
  inSheet,
  outerClassName,
  extraOverlays,
  olderHistory,
  children
}: {
  frame: FrameProps
  viewport: Omit<ComponentProps<typeof NativeChatTranscriptViewport>, 'overlays' | 'children'>
  /** Remounts the rail when the transcript it outlines changes. */
  railKey: string | null
  railListEnabled: RailProps['listEnabled']
  newRowsMarked: boolean
  inSheet?: boolean
  outerClassName?: string
  extraOverlays?: ReactNode
  /** Drawn above the transcript column, inside the scroller. */
  olderHistory: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const { rail } = frame
  return (
    <NativeChatConversationFrame {...frame}>
      {(sidebarOpen) => (
        <NativeChatTranscriptViewport
          {...viewport}
          overlays={
            <>
              {sidebarOpen ? null : (
                <NativeChatMessageRail
                  key={railKey}
                  rail={rail}
                  onSelect={frame.onSelect}
                  pendingId={frame.pendingId}
                  listEnabled={railListEnabled}
                />
              )}
              {extraOverlays}
              <NativeChatNewRowsAnnouncement marked={newRowsMarked} />
            </>
          }
        >
          {olderHistory}
          <div className={outerClassName ?? nativeChatTranscriptOuterClass(inSheet)}>
            {children}
          </div>
        </NativeChatTranscriptViewport>
      )}
    </NativeChatConversationFrame>
  )
}

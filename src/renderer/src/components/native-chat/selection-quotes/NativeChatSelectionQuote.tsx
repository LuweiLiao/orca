import type { RefObject } from 'react'
import { copySelectedTextFromUserInput } from '@/lib/clipboard/copy-selected-text-from-user-input'
import { useAppStore } from '../../../store/index'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import {
  formatNativeChatQuote,
  readNativeChatQuotableSelection
} from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { readNativeChatTranscriptSelection } from './native-chat-transcript-selection'
import { SelectionAddToChatPopover } from './SelectionAddToChatPopover'
import {
  readNativeChatAnnotationAnchor,
  type NativeChatAnnotationAnchor
} from '@/lib/agent-session/annotations/native-chat-annotation-anchor'
import { nativeChatAnnotationCopy } from '../annotations/native-chat-annotation-copy'

function copyTranscriptSelectionOnSelect(root: HTMLElement): void {
  if (!useAppStore.getState().settings?.terminalClipboardOnSelect) {
    return
  }
  // Swallowed like the terminal's copy on select: a failed copy leaves the selection to retry.
  void copySelectedTextFromUserInput({
    text: readNativeChatTranscriptSelection(root),
    writeClipboardText: window.api.ui.writeClipboardText
  }).catch(() => {})
}

/** A box a selection is quoted into: chat's composer, or an item's comment box. */
export type NativeChatQuoteTarget = Pick<NativeChatComposerHandle, 'acceptsText' | 'appendText'>

/** The quote target of a box built on chat's composer. */
export function composerQuoteTarget(
  composer: RefObject<NativeChatComposerHandle | null>
): NativeChatQuoteTarget {
  return {
    acceptsText: () => composer.current?.acceptsText() === true,
    appendText: (text, options) => composer.current?.appendText(text, options)
  }
}

export function NativeChatSelectionQuote({
  rootRef,
  composerRef,
  enabled,
  onAnnotate
}: {
  rootRef: RefObject<HTMLElement | null>
  composerRef: RefObject<NativeChatQuoteTarget | null>
  enabled: boolean
  /** Present where this chat keeps annotations; a selection can then be noted without the composer. */
  onAnnotate?: (anchor: NativeChatAnnotationAnchor) => void
}): React.JSX.Element {
  return (
    <SelectionAddToChatPopover
      rootRef={rootRef}
      enabled={enabled}
      readQuotable={(root) =>
        onAnnotate || composerRef.current?.acceptsText()
          ? readNativeChatQuotableSelection(root)
          : null
      }
      addDisabled={() => !composerRef.current?.acceptsText()}
      annotate={
        onAnnotate
          ? {
              label: nativeChatAnnotationCopy().add,
              onAnnotate: (range) => {
                const root = rootRef.current
                const anchor = root ? readNativeChatAnnotationAnchor(root, range) : null
                if (anchor) {
                  onAnnotate(anchor)
                }
              }
            }
          : undefined
      }
      onSelectionSettled={copyTranscriptSelectionOnSelect}
      onAdd={(text) => composerRef.current?.appendText(formatNativeChatQuote(text))}
    />
  )
}

import { useLayoutEffect, useRef, type CompositionEvent } from 'react'
import { flushSync } from 'react-dom'
import type { useMacHangulSendChord } from '@/lib/text-input/ime/mac-hangul-send-chord'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { NativeChatComposerFieldProps } from '../../native-chat-composer-field-props'
import { notifyNativeChatComposerState } from '@/store/native-chat/mounted-composers/native-chat-composer-mount'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { useDeferredImeClear } from './use-deferred-ime-clear'

export function useNativeChatComposerIme({
  draft,
  draftScopeKey,
  composingSubmissionRef,
  imeEnterGesture,
  onDraftChange,
  onImeSettled,
  textareaRef,
  hangulChord,
  replayHangulChord = false
}: Pick<
  NativeChatComposerFieldProps,
  | 'draft'
  | 'draftScopeKey'
  | 'composingSubmissionRef'
  | 'imeEnterGesture'
  | 'onDraftChange'
  | 'onImeSettled'
  | 'textareaRef'
> & {
  hangulChord?: ReturnType<typeof useMacHangulSendChord>
  replayHangulChord?: boolean
}) {
  const deferredImeClear = useDeferredImeClear(composingSubmissionRef)
  // Remember the editor’s last draft because chip node views can flushSync a render before its onChange publishes.
  const editorDraftRef = useRef<string | null>(null)

  const settleImeValue = (element: NativeChatComposerInput): void => {
    if (deferredImeClear.settle(element, draftScopeKey)) {
      editorDraftRef.current = element.value
    }
    onImeSettled(element)
  }

  // Why: stable identities let the memoized editor and actions skip the per-keystroke render (#35836).
  const editorChange = useLatestHandler((input: NativeChatComposerInput) => {
    const value = input.value
    editorDraftRef.current = value
    onDraftChange(value, input)
  })
  const editorBlur = useLatestHandler(() => {
    const compositionWasActive = imeEnterGesture.isComposing()
    imeEnterGesture.reset()
    if (compositionWasActive) {
      settleImeValue(textareaRef.current!)
    }
    notifyNativeChatComposerState()
  })
  const editorCompositionStart = useLatestHandler(() => {
    if (imeEnterGesture.isComposing()) {
      imeEnterGesture.setComposing(false)
      // Settle the interrupted composition before the new one takes browser ownership.
      flushSync(() => settleImeValue(textareaRef.current!))
    }
    deferredImeClear.begin(textareaRef.current!)
    imeEnterGesture.setComposing(true)
  })
  const editorCompositionEnd = useLatestHandler((event: CompositionEvent<HTMLDivElement>) => {
    const compositionWasActive = imeEnterGesture.isComposing()
    imeEnterGesture.setComposing(false)
    if (compositionWasActive) {
      settleImeValue(textareaRef.current!)
    }
    notifyNativeChatComposerState()
    // A launch card takes the chord before this field, so a press delivered again would launch twice.
    if (replayHangulChord && hangulChord) {
      hangulChord.replayAfterCommit(event.nativeEvent, () => {
        if (textareaRef.current) {
          flushSync(() => settleImeValue(textareaRef.current!))
        }
      })
    }
  })

  // Browser owns the provisional value; React synchronizes drafts only between IME sessions.
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) {
      return
    }
    if (imeEnterGesture.isComposing()) {
      // Remember async send clears during composition so sent text cannot leak into the next message; other drafts still yield to IME.
      if (draft === '' && textarea.value !== '') {
        deferredImeClear.defer()
      }
      return
    }
    deferredImeClear.forget()
    if (draft !== editorDraftRef.current && textarea.value !== draft) {
      textarea.value = draft
    }
    editorDraftRef.current = draft
  }, [deferredImeClear, draft, imeEnterGesture, textareaRef])

  return { editorChange, editorBlur, editorCompositionStart, editorCompositionEnd }
}

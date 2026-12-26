import { useCallback, useImperativeHandle, type ForwardedRef } from 'react'
import type { ClipboardEventLike } from '../../paste/native-chat-clipboard-payload'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import { useNativeChatComposerPaste } from '../../paste/use-native-chat-composer-paste'
import { useNativeChatGeneratedImageAttach } from '../../paste/use-native-chat-generated-image-attach'
import type { UseNativeChatComposerPasteArgs } from '../../paste/native-chat-composer-paste-options'
import { useNativeChatTypedInsertion } from './use-native-chat-typed-insertion'
import { useNativeChatPastedTextFile } from '../../paste/use-native-chat-pasted-text-file'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { glowNativeChatComposer } from '../../native-chat-composer-glow'
import { stripNativeChatAddedText } from '../controls/native-chat-hidden-characters'
import { readNativeChatDraftCache } from '@/store/native-chat/drafts/native-chat-draft-views'
import { requestNativeChatComposerSend } from '../../orchestration-cards/native-chat-composer-send-request'

type UseNativeChatComposerHandleArgs = Parameters<typeof useNativeChatTypedInsertion>[0] &
  Omit<UseNativeChatComposerPasteArgs, 'insertTypedText'> & {
    /** Intake only: captured with the paste action, never consulted during settlement. */
    resend?: NativeChatComposerHandle['resend']
    /** A structured chat's editor while it shows this scope, where a long paste saved as a file lands. */
    pastedTextEditor: (() => NativeChatComposerInput | null) | null
    /** Text this long pastes as a "Pasted text" file; defaults to chat's. */
    longPasteThreshold?: number
  }

/** Expose typed/pasted insertion to pane routing and return the paste handler. */
export function useNativeChatComposerHandle(
  ref: ForwardedRef<NativeChatComposerHandle>,
  args: UseNativeChatComposerHandleArgs
): (event: ClipboardEventLike) => void {
  const { textareaRef, isComposing, setDraft, setActiveSuggestion, ...pasteArgs } = args
  const {
    insertTypedText,
    replaceText,
    appendText: appendPlainText,
    acceptsText,
    insertPastedText,
    focus: focusInput,
    contains
  } = useNativeChatTypedInsertion({
    textareaRef,
    isComposing,
    setDraft,
    setCaret: args.setCaret,
    setActiveSuggestion
  })

  const { attachmentScopeKey, setCaret } = args
  const appendText = useCallback(
    (text: string, options?: { glow?: boolean }): void => {
      appendPlainText(stripNativeChatAddedText(attachmentScopeKey, text))
      if (options?.glow && attachmentScopeKey) {
        glowNativeChatComposer(attachmentScopeKey)
      }
    },
    [appendPlainText, attachmentScopeKey]
  )

  // Adding proposed cards to an empty message box sends them; with a draft there it only adds them.
  const appendTextAndSend = useCallback(
    (text: string): void => {
      const wasEmpty = textareaRef.current?.value.trim() === ''
      appendText(text)
      if (attachmentScopeKey && wasEmpty) {
        requestNativeChatComposerSend(
          attachmentScopeKey,
          readNativeChatDraftCache(attachmentScopeKey)
        )
      }
    },
    [appendText, attachmentScopeKey, textareaRef]
  )

  const focus = useCallback(
    (options?: { caretAtEnd?: boolean; glow?: boolean }): boolean => {
      const focused = focusInput(options)
      if (focused && options?.glow && attachmentScopeKey) {
        glowNativeChatComposer(attachmentScopeKey)
      }
      return focused
    },
    [focusInput, attachmentScopeKey]
  )

  const insertPastedTextOrFile = useNativeChatPastedTextFile({
    scopeKey: args.attachmentScopeKey ?? '',
    // Without a draft scope there is no draft for a pending paste to settle in.
    scopeEditor: args.attachmentScopeKey ? args.pastedTextEditor : null,
    resolveAttachmentOwner: args.resolveAttachmentOwner,
    insertTypedText: insertPastedText,
    setNotice: args.setNotice,
    longPasteThreshold: args.longPasteThreshold
  })
  const {
    handlePaste: handlePasteEvent,
    pasteFromClipboard,
    ...pasteParts
  } = useNativeChatComposerPaste({
    ...pasteArgs,
    insertTypedText: insertPastedTextOrFile
  })
  const attachGeneratedImage = useNativeChatGeneratedImageAttach(
    pasteParts,
    args.resolveAttachmentOwner
  )

  useImperativeHandle(
    ref,
    () => ({
      insertAgentReferences: (references) => {
        const input = textareaRef.current
        if (!input || input.disabled || !input.insertAgentReferences || isComposing()) {
          return false
        }
        input.insertAgentReferences(references)
        input.focus()
        return true
      },
      insertSkill: (token, path) => {
        const input = textareaRef.current
        if (!input || input.disabled || !input.insertSkill || isComposing()) {
          return false
        }
        const at = input.selectionStart ?? input.value.length
        input.insertSkill(at, input.selectionEnd ?? at, token, path)
        setDraft(input.value)
        setCaret(input.selectionStart ?? input.value.length)
        input.focus()
        return true
      },
      isComposing,
      focus,
      resend: args.resend,
      insertTypedText,
      replaceText,
      insertPastedText: insertPastedTextOrFile,
      acceptsText,
      appendText,
      appendTextAndSend,
      handlePasteEvent,
      pasteFromClipboard,
      attachGeneratedImage,
      contains
    }),
    [
      textareaRef,
      isComposing,
      setDraft,
      setCaret,
      focus,
      args.resend,
      insertTypedText,
      replaceText,
      insertPastedTextOrFile,
      acceptsText,
      appendText,
      appendTextAndSend,
      handlePasteEvent,
      pasteFromClipboard,
      attachGeneratedImage,
      contains
    ]
  )
  return handlePasteEvent
}

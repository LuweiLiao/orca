import type { ReactNode } from 'react'
import {
  reviewNotesBlockEntries,
  splitReviewNotesBlocks
} from '../../../../../shared/file-review/review-notes-block'
import { NativeChatReviewNotesPill } from './NativeChatReviewNotesPill'
import { contentKeys } from './review-note-content-keys'

/** A sent message with its review-notes block shown as the folded pill, the rest as usual. */
export function NativeChatReviewNotesText({
  text,
  renderText
}: {
  text: string
  renderText: (text: string) => ReactNode
}): React.JSX.Element {
  const parts = splitReviewNotesBlocks(text)
  if (!parts.some((part) => typeof part !== 'string')) {
    return <>{renderText(text)}</>
  }
  const keys = contentKeys(
    parts.map((part) =>
      typeof part === 'string'
        ? `text:${part}`
        : `notes:${reviewNotesBlockEntries(part).join('\n')}`
    )
  )
  return (
    <>
      {parts.map((part, index) =>
        typeof part === 'string' ? (
          part.trim() ? (
            <div key={keys[index]}>{renderText(part.trim())}</div>
          ) : null
        ) : (
          <div key={keys[index]} className="py-0.5">
            <NativeChatReviewNotesPill entries={reviewNotesBlockEntries(part)} />
          </div>
        )
      )}
    </>
  )
}

import { describe, expect, it } from 'vitest'
import { matchesDeliveredDiffComment } from '../../../../../shared/file-review/diff-comment-mutation'
import type { DiffComment } from '../../../../../shared/file-review/diff-comment-types'
import type { DiffCommentOwner } from '@/store/slices/diff-comments/diff-comment-owner'
import { promptTextContent } from '../composer/editor/native-chat-prompt-document-text'
import {
  extractReviewNotesFromDocument,
  normalizeReviewNoteRefs,
  promptDocumentText,
  toDiffCommentDeliverySnapshot,
  withReviewNoteInDocument,
  type ReviewNoteDraftRef
} from './review-notes-document'

const OWNER: DiffCommentOwner = {
  kind: 'worktree',
  worktreeId: 'repo-1::/work/paper',
  authority: { endpoint: { kind: 'self' }, at: 'local' }
}

function sampleRef(id: string, body: string): ReviewNoteDraftRef {
  return {
    owner: OWNER,
    snapshot: { id, body, filePath: 'paper/main.pdf', lineNumber: 2, source: 'pdf' }
  }
}

const PDF_NOTE = [
  'File: paper/main.pdf',
  'Source: pdf',
  'Page: 2',
  'Excerpt:',
  '> 统一模',
  'User comment: "统一模型感觉写的过了"'
].join('\n')
const TEX_NOTE = [
  'File: paper/method.tex',
  'Source: text',
  'Line: 12',
  'User comment: "Cite this"'
].join('\n')

describe('review notes in a chat draft', () => {
  it('folds every note into one pill that sends them all in full', () => {
    const typed = promptTextContent('Please fix these')
    const once = withReviewNoteInDocument(typed, 'Please fix these', PDF_NOTE)
    const twice = withReviewNoteInDocument(once, promptDocumentText(once), TEX_NOTE)

    expect(twice.content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Please fix these' }] },
      {
        type: 'paragraph',
        content: [
          {
            type: 'nativeChatReviewNotes',
            attrs: { count: 2, body: `${PDF_NOTE}\n\n${TEX_NOTE}` }
          }
        ]
      }
    ])
    const sent = promptDocumentText(twice)
    expect(sent).toBe(
      `Please fix these\n<orca-review-notes count="2">\n${PDF_NOTE}\n\n${TEX_NOTE}\n</orca-review-notes>`
    )
    // A draft restored from its text comes back as the same pill.
    expect(promptTextContent(sent)).toEqual(twice)
  })

  it('puts the pill in place of an empty draft', () => {
    const empty = promptTextContent('')
    expect(withReviewNoteInDocument(empty, '', TEX_NOTE).content).toEqual([
      {
        type: 'paragraph',
        content: [{ type: 'nativeChatReviewNotes', attrs: { count: 1, body: TEX_NOTE } }]
      }
    ])
  })

  it('tracks source refs without leaking them into the serialized review-notes block', () => {
    const refA = sampleRef('note-a', '统一模型感觉写的过了')
    const refB = sampleRef('note-b', 'Cite this')
    const once = withReviewNoteInDocument(promptTextContent('Fix'), 'Fix', PDF_NOTE, refA)
    const twice = withReviewNoteInDocument(once, promptDocumentText(once), TEX_NOTE, refB)

    const serialized = promptDocumentText(twice)
    expect(serialized).toBe(
      `Fix\n<orca-review-notes count="2">\n${PDF_NOTE}\n\n${TEX_NOTE}\n</orca-review-notes>`
    )
    expect(serialized).not.toContain('note-a')
    expect(serialized).not.toContain('worktreeId')
    expect(extractReviewNotesFromDocument(twice)).toEqual({
      refs: [refA, refB],
      untrackedEntries: []
    })
  })

  it('aligns refs when appending a tracked note to an untracked pill restored from text', () => {
    const restored = promptTextContent(
      `<orca-review-notes count="1">\n${PDF_NOTE}\n</orca-review-notes>`
    )
    const refB = sampleRef('note-b', 'Cite this')
    const updated = withReviewNoteInDocument(restored, promptDocumentText(restored), TEX_NOTE, refB)

    expect(extractReviewNotesFromDocument(updated)).toEqual({
      refs: [refB],
      untrackedEntries: [PDF_NOTE]
    })
    const pill = updated.content?.[0]?.content?.[0]
    expect(normalizeReviewNoteRefs(pill?.attrs?.refs, 2)).toEqual([null, refB])
  })

  it('builds a delivery snapshot that still matches after markDiffCommentsSent stamps sentAt', () => {
    const saved: DiffComment = {
      id: 'pdf-1',
      worktreeId: OWNER.worktreeId,
      filePath: 'paper/main.pdf',
      source: 'pdf',
      lineNumber: 2,
      selectedText: '统一模',
      body: '统一模型感觉写的过了',
      createdAt: 100,
      side: 'modified'
    }
    const snapshot = toDiffCommentDeliverySnapshot(saved)
    const markedSent: DiffComment = { ...saved, sentAt: 999 }
    const roundTripped = JSON.parse(JSON.stringify(snapshot))
    expect(matchesDeliveredDiffComment(markedSent, roundTripped)).toBe(true)
    expect(roundTripped).not.toHaveProperty('sentAt')
  })
})

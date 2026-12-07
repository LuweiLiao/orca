import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import type { DiffCommentDeliverySnapshot } from '../../../../../shared/file-review/diff-comment-mutation'
import type { DiffComment } from '../../../../../shared/file-review/diff-comment-types'
import { reviewNotesBlockEntries } from '../../../../../shared/file-review/review-notes-block'
import {
  diffCommentOwnerKey,
  type DiffCommentOwner
} from '@/store/slices/diff-comments/diff-comment-owner'
import {
  promptLeafString,
  promptTextContent
} from '../composer/editor/native-chat-prompt-document-text'
import { REVIEW_NOTES_NODE } from '../composer/editor/native-chat-prompt-review-notes'

/** Tracks a single review note's owning workspace and revision while it waits in a chat draft. */
export type ReviewNoteDraftRef = {
  owner: DiffCommentOwner
  snapshot: DiffCommentDeliverySnapshot
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDiffCommentOwner(value: unknown): value is DiffCommentOwner {
  if (!isRecord(value) || typeof value.worktreeId !== 'string' || !value.worktreeId) {
    return false
  }
  if (value.kind === 'folder') {
    return (
      typeof value.executionHostId === 'string' &&
      (value.runtimeEnvironmentId === null || typeof value.runtimeEnvironmentId === 'string')
    )
  }
  if (value.kind === 'worktree') {
    return isRecord(value.authority) && isRecord(value.authority.endpoint)
  }
  return false
}

function isDiffCommentDeliverySnapshot(value: unknown): value is DiffCommentDeliverySnapshot {
  if (!isRecord(value)) {
    return false
  }
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.body === 'string' &&
    typeof value.filePath === 'string' &&
    typeof value.lineNumber === 'number' &&
    Number.isFinite(value.lineNumber)
  )
}

export function isReviewNoteDraftRef(value: unknown): value is ReviewNoteDraftRef {
  return (
    isRecord(value) &&
    isDiffCommentOwner(value.owner) &&
    isDiffCommentDeliverySnapshot(value.snapshot)
  )
}

/** Captures the exact host-side deletion snapshot (excluding sentAt) for a saved review note. */
export function toDiffCommentDeliverySnapshot(note: DiffComment): DiffCommentDeliverySnapshot {
  return {
    id: note.id,
    body: note.body,
    filePath: note.filePath,
    lineNumber: note.lineNumber,
    ...(note.startLine !== undefined ? { startLine: note.startLine } : {}),
    ...(note.selectedText !== undefined ? { selectedText: note.selectedText } : {}),
    ...(note.source !== undefined ? { source: note.source } : {}),
    ...(note.updatedAt !== undefined ? { updatedAt: note.updatedAt } : {})
  }
}

export function reviewNoteRefKey(ref: ReviewNoteDraftRef): string {
  return JSON.stringify([diffCommentOwnerKey(ref.owner), ref.snapshot.id])
}

/** Keeps refs aligned 1-to-1 with the entries in a review-notes pill; unknown slots become null. */
export function normalizeReviewNoteRefs(
  raw: unknown,
  entryCount: number
): (ReviewNoteDraftRef | null)[] {
  const list = Array.isArray(raw) ? raw : []
  return Array.from({ length: entryCount }, (_, index) => {
    const item = list[index]
    return isReviewNoteDraftRef(item) ? item : null
  })
}

/** The draft document with `note` added to its review-notes pill, or a new pill on its own line. */
export function withReviewNoteInDocument(
  document: JSONContent | undefined,
  text: string,
  note: string,
  ref?: ReviewNoteDraftRef
): JSONContent {
  const base = document ?? promptTextContent(text)
  let added = false
  const visit = (node: JSONContent): JSONContent => {
    if (added) {
      return node
    }
    if (node.type === REVIEW_NOTES_NODE) {
      added = true
      const body = String(node.attrs?.body ?? '')
      const existingEntries = reviewNotesBlockEntries({
        count: Number(node.attrs?.count ?? 0),
        body
      })
      const hasExistingRefs = Array.isArray(node.attrs?.refs) && node.attrs.refs.length > 0
      const nextRefs =
        ref || hasExistingRefs
          ? [...normalizeReviewNoteRefs(node.attrs?.refs, existingEntries.length), ref ?? null]
          : undefined
      return {
        ...node,
        attrs: {
          ...node.attrs,
          count: Number(node.attrs?.count ?? 0) + 1,
          body: body ? `${body}\n\n${note.trim()}` : note.trim(),
          ...(nextRefs ? { refs: nextRefs } : {})
        }
      }
    }
    return node.content ? { ...node, content: node.content.map(visit) } : node
  }
  const updated = visit(base)
  if (added) {
    return updated
  }
  const pill: JSONContent = {
    type: 'paragraph',
    content: [
      {
        type: REVIEW_NOTES_NODE,
        attrs: {
          count: 1,
          body: note.trim(),
          ...(ref ? { refs: [ref] } : {})
        }
      }
    ]
  }
  // An empty draft holds only an empty paragraph; the pill takes its place.
  const blocks = (base.content ?? []).filter(
    (block, _, all) =>
      !(all.length === 1 && block.type === 'paragraph' && !(block.content?.length ?? 0))
  )
  return { ...base, type: 'doc', content: [...blocks, pill] }
}

/** Extracts tracked source refs and any untracked entry texts from review-notes pills in a draft. */
export function extractReviewNotesFromDocument(document: JSONContent | undefined): {
  refs: ReviewNoteDraftRef[]
  untrackedEntries: string[]
} {
  const refs: ReviewNoteDraftRef[] = []
  const untrackedEntries: string[] = []
  if (!document) {
    return { refs, untrackedEntries }
  }
  const visit = (node: JSONContent): void => {
    if (node.type === REVIEW_NOTES_NODE) {
      const entries = reviewNotesBlockEntries({
        count: Number(node.attrs?.count ?? 0),
        body: String(node.attrs?.body ?? '')
      })
      const aligned = normalizeReviewNoteRefs(node.attrs?.refs, entries.length)
      for (let index = 0; index < entries.length; index += 1) {
        const ref = aligned[index]
        if (ref) {
          refs.push(ref)
        } else {
          untrackedEntries.push(entries[index]!)
        }
      }
      return
    }
    for (const child of node.content ?? []) {
      visit(child)
    }
  }
  visit(document)
  return { refs, untrackedEntries }
}

/** Collects every tracked ReviewNoteDraftRef present in a live ProseMirror document. */
export function extractReviewNoteRefsFromProseMirrorDoc(
  doc: ProseMirrorNode
): ReviewNoteDraftRef[] {
  const refs: ReviewNoteDraftRef[] = []
  doc.descendants((node) => {
    if (node.type.name !== REVIEW_NOTES_NODE) {
      return
    }
    const entries = reviewNotesBlockEntries({
      count: Number(node.attrs.count ?? 0),
      body: String(node.attrs.body ?? '')
    })
    for (const ref of normalizeReviewNoteRefs(node.attrs.refs, entries.length)) {
      if (ref) {
        refs.push(ref)
      }
    }
  })
  return refs
}

/** The text a document serializes to: pills read as their tokens, blocks join with newlines. */
export function promptDocumentText(document: JSONContent): string {
  return (document.content ?? [])
    .map((block) =>
      (block.content ?? [])
        .map((node) => promptLeafString(node.type, node.attrs, node.text))
        .join('')
    )
    .join('\n')
}

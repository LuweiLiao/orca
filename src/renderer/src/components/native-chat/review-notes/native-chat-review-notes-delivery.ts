import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import { useAppStore } from '@/store'
import { ownWorkspaceEntries } from '@/lib/workspace/ownership/own-workspace-entries'
import {
  diffCommentOwnerKey,
  readOwnedDiffComments,
  selectDiffCommentView,
  type DiffCommentOwner
} from '@/store/slices/diff-comments/diff-comment-owner'
import {
  matchesDeliveredDiffComment,
  type DiffCommentDeliverySnapshot
} from '../../../../../shared/file-review/diff-comment-mutation'
import { formatDiffComment } from '../../../../../shared/file-review/diff-comments-format'
import {
  reviewNotesBlockEntries,
  splitReviewNotesBlocks
} from '../../../../../shared/file-review/review-notes-block'
import { readNativeChatComposerDraft } from '../drafts/native-chat-composer-draft-store'
import {
  extractReviewNoteRefsFromProseMirrorDoc,
  extractReviewNotesFromDocument,
  reviewNoteRefKey,
  toDiffCommentDeliverySnapshot,
  type ReviewNoteDraftRef
} from './review-notes-document'

type OwnerSnapshotGroup = {
  owner: DiffCommentOwner
  snapshots: DiffCommentDeliverySnapshot[]
}

function groupRefsByOwner(refs: readonly ReviewNoteDraftRef[]): OwnerSnapshotGroup[] {
  const byOwner = new Map<
    string,
    { owner: DiffCommentOwner; byId: Map<string, DiffCommentDeliverySnapshot> }
  >()
  for (const ref of refs) {
    const ownerKey = diffCommentOwnerKey(ref.owner)
    let group = byOwner.get(ownerKey)
    if (!group) {
      group = { owner: ref.owner, byId: new Map() }
      byOwner.set(ownerKey, group)
    }
    if (!group.byId.has(ref.snapshot.id)) {
      group.byId.set(ref.snapshot.id, ref.snapshot)
    }
  }
  return Array.from(byOwner.values(), ({ owner, byId }) => ({
    owner,
    snapshots: Array.from(byId.values())
  }))
}

function extractEntriesFromText(text: string): string[] {
  return splitReviewNotesBlocks(text).flatMap((part) =>
    typeof part === 'string' ? [] : reviewNotesBlockEntries(part)
  )
}

/**
 * Fallback for plain-text-reconstructed drafts (returned sends or PTY retries): match only
 * sentAt-marked workspace notes whose formatted text uniquely matches an entry in the block.
 */
function resolveFallbackReviewNoteRefs(
  entries: readonly string[],
  worktreeId: string | undefined,
  excludedKeys: ReadonlySet<string>
): ReviewNoteDraftRef[] {
  if (entries.length === 0 || !worktreeId) {
    return []
  }
  const { owner, comments } = selectDiffCommentView(useAppStore.getState(), worktreeId, 'selection')
  if (!owner || !comments || comments.length === 0) {
    return []
  }
  const ownerKey = diffCommentOwnerKey(owner)
  const sentCandidates = comments.filter(
    (note) => note.sentAt !== undefined && !excludedKeys.has(JSON.stringify([ownerKey, note.id]))
  )
  if (sentCandidates.length === 0) {
    return []
  }
  const formatted = sentCandidates.map((note) => ({
    note,
    text: formatDiffComment(note).trim()
  }))
  const usedIds = new Set<string>()
  const resolved: ReviewNoteDraftRef[] = []
  for (const entry of entries) {
    const target = entry.trim()
    if (!target) {
      continue
    }
    const matches = formatted.filter(
      (candidate) => !usedIds.has(candidate.note.id) && candidate.text === target
    )
    if (matches.length !== 1) {
      continue
    }
    const match = matches[0]!.note
    usedIds.add(match.id)
    resolved.push({ owner, snapshot: toDiffCommentDeliverySnapshot(match) })
  }
  return resolved
}

/** Resolves the workspace id for a PTY chat composer, including retries after the draft clears. */
export function resolvePtyChatWorktreeId(
  draftScopeKey: string,
  terminalTabId: string
): string | undefined {
  const draftOwner = readNativeChatComposerDraft(draftScopeKey).owner?.workspaceId
  if (draftOwner) {
    return draftOwner
  }
  const state = useAppStore.getState()
  for (const [worktreeId, tabs] of ownWorkspaceEntries(state.unifiedTabsByWorktree ?? {})) {
    if (tabs?.some((tab) => tab.entityId === terminalTabId || tab.id === terminalTabId)) {
      return worktreeId
    }
  }
  for (const [worktreeId, tabs] of ownWorkspaceEntries(state.tabsByWorktree ?? {})) {
    if (tabs?.some((tab) => tab.id === terminalTabId)) {
      return worktreeId
    }
  }
  return undefined
}

export type NativeChatReviewNotesDelivery = {
  hasNotes: boolean
  onSettled: (outcome: string) => void
  onAcknowledged: () => void
}

/**
 * Captures the review notes riding a chat send and clears them on the host only once delivery
 * is confirmed (`recorded` for structured sessions, `acknowledged` for PTY chats).
 */
export function prepareNativeChatReviewNotesDelivery(args: {
  document?: JSONContent
  text: string
  worktreeId?: string
}): NativeChatReviewNotesDelivery {
  const emptyRefs: ReviewNoteDraftRef[] = []
  const extracted = args.document
    ? extractReviewNotesFromDocument(args.document)
    : { refs: emptyRefs, untrackedEntries: extractEntriesFromText(args.text) }
  const explicitKeys = new Set(extracted.refs.map(reviewNoteRefKey))
  const fallbackRefs = resolveFallbackReviewNoteRefs(
    extracted.untrackedEntries,
    args.worktreeId,
    explicitKeys
  )
  const groups = groupRefsByOwner([...extracted.refs, ...fallbackRefs])
  let cleared = false
  const clear = (): void => {
    if (cleared || groups.length === 0) {
      return
    }
    cleared = true
    const clearDelivered = useAppStore.getState().clearDeliveredDiffComments
    for (const group of groups) {
      void clearDelivered(group.owner, group.snapshots)
    }
  }
  return {
    hasNotes: groups.length > 0,
    onSettled: (outcome) => {
      if (outcome === 'recorded') {
        clear()
      }
    },
    onAcknowledged: clear
  }
}

/** Returns an `onSettled` callback for structured sends carrying review notes, or undefined. */
export function structuredReviewNotesOnSettled(
  hostCommand: boolean,
  document: JSONContent | undefined,
  text: string,
  worktreeId: string | undefined
): ((outcome: string) => void) | undefined {
  if (hostCommand) {
    return undefined
  }
  const delivery = prepareNativeChatReviewNotesDelivery({ document, text, worktreeId })
  return delivery.hasNotes ? delivery.onSettled : undefined
}

export function structuredSendOnSettled(args: {
  hostCommand: boolean
  document: JSONContent | undefined
  text: string
  worktreeId: string | undefined
  stagedRelease?: () => void
  annotationOnSettled?: (outcome: string) => void
}): ((outcome: string) => void) | undefined {
  const reviewNotes = structuredReviewNotesOnSettled(
    args.hostCommand,
    args.document,
    args.text,
    args.worktreeId
  )
  if (!args.stagedRelease && !args.annotationOnSettled && !reviewNotes) {
    return undefined
  }
  return (outcome) => {
    args.stagedRelease?.()
    args.annotationOnSettled?.(outcome)
    reviewNotes?.(outcome)
  }
}

/**
 * Keeps source notes in sync with user edits in the composer: deleting a pill entry or the whole
 * pill clears `sentAt` so the note can be sent again; undoing restores `sentAt` if still unchanged.
 */
export function syncReviewNoteDraftRefsOnEdit(
  before: ProseMirrorNode,
  after: ProseMirrorNode
): void {
  const beforeRefs = extractReviewNoteRefsFromProseMirrorDoc(before)
  const afterRefs = extractReviewNoteRefsFromProseMirrorDoc(after)
  if (beforeRefs.length === 0 && afterRefs.length === 0) {
    return
  }
  const beforeKeys = new Set(beforeRefs.map(reviewNoteRefKey))
  const afterKeys = new Set(afterRefs.map(reviewNoteRefKey))
  const removed = beforeRefs.filter((ref) => !afterKeys.has(reviewNoteRefKey(ref)))
  const added = afterRefs.filter((ref) => !beforeKeys.has(reviewNoteRefKey(ref)))
  const state = useAppStore.getState()
  for (const group of groupRefsByOwner(removed)) {
    void state.unmarkDiffCommentsSent(
      group.owner,
      group.snapshots.map((snapshot) => snapshot.id)
    )
  }
  for (const group of groupRefsByOwner(added)) {
    const existing = readOwnedDiffComments(state, group.owner) ?? []
    const ids = group.snapshots
      .filter((snapshot) => {
        const current = existing.find((note) => note.id === snapshot.id)
        return (
          current !== undefined &&
          current.sentAt === undefined &&
          matchesDeliveredDiffComment(current, snapshot)
        )
      })
      .map((snapshot) => snapshot.id)
    if (ids.length > 0) {
      void state.markDiffCommentsSent(group.owner, ids)
    }
  }
}

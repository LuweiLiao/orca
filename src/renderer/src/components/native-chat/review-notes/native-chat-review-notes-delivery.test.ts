// @vitest-environment happy-dom
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { DiffCommentOwner } from '@/store/slices/diff-comments/diff-comment-owner'
import {
  applyDiffCommentWrite,
  type DiffCommentBaseMutation
} from '../../../../../shared/file-review/diff-comment-mutation'
import type { DiffComment } from '../../../../../shared/file-review/diff-comment-types'
import { formatDiffComment } from '../../../../../shared/file-review/diff-comments-format'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { promptTextContent } from '../composer/editor/native-chat-prompt-document-text'
import { NativeChatReviewNotes } from '../composer/editor/native-chat-prompt-pill-nodes'
import { NativeChatPromptPillKeys } from '../composer/editor/native-chat-prompt-pill-keys'
import { prepareNativeChatReviewNotesDelivery } from './native-chat-review-notes-delivery'
import {
  promptDocumentText,
  toDiffCommentDeliverySnapshot,
  withReviewNoteInDocument
} from './review-notes-document'

const REPO = 'repo-review'
const WT = `${REPO}::/work/paper`
const OWNER: DiffCommentOwner = {
  kind: 'worktree',
  worktreeId: WT,
  authority: { endpoint: { kind: 'self' }, at: 'local' }
}

type HostUpdates = { diffComments?: DiffComment[] } & DiffCommentBaseMutation
let hostNotes: DiffComment[] = []
const updateMeta = vi.fn(async ({ updates }: { updates: HostUpdates }) => {
  hostNotes = applyDiffCommentWrite(hostNotes, updates) ?? hostNotes
  return { diffComments: hostNotes }
})

function seedStore(initialNotes: DiffComment[] = []): void {
  hostNotes = [...initialNotes]
  const repo: Repo = {
    id: REPO,
    path: '/work/paper',
    displayName: 'paper',
    badgeColor: '#000',
    addedAt: 0,
    executionHostId: 'local'
  }
  const worktree: Worktree = {
    id: WT,
    repoId: REPO,
    path: '/work/paper',
    head: 'abc',
    branch: 'refs/heads/main',
    isBare: false,
    isMainWorktree: true,
    displayName: 'paper',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    hostId: 'local',
    diffComments: initialNotes
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [repo],
    worktreesByRepo: { [REPO]: [worktree] },
    activeWorktreeId: WT
  })
}

async function addAndStageNote(
  input: Omit<DiffComment, 'id' | 'createdAt' | 'worktreeId' | 'side'>,
  draft: { text: string; document?: ReturnType<typeof promptTextContent> }
) {
  const saved = await useAppStore.getState().addDiffComment(OWNER, {
    worktreeId: WT,
    side: 'modified',
    ...input
  })
  if (!saved) {
    throw new Error('Expected addDiffComment to persist note')
  }
  const ref = { owner: OWNER, snapshot: toDiffCommentDeliverySnapshot(saved) }
  const document = withReviewNoteInDocument(
    draft.document,
    draft.text,
    formatDiffComment(saved),
    ref
  )
  await useAppStore.getState().markDiffCommentsSent(OWNER, [saved.id])
  return { saved, ref, draft: { text: promptDocumentText(document), document } }
}

function createReviewNotesEditor(content: ReturnType<typeof promptTextContent>): Editor {
  return new Editor({
    extensions: [StarterKit, NativeChatReviewNotes, NativeChatPromptPillKeys],
    content
  })
}

describe('native chat review-notes delivery lifecycle', () => {
  const originalApi: unknown = Reflect.get(window, 'api')

  beforeEach(() => {
    vi.clearAllMocks()
    Reflect.set(window, 'api', { worktrees: { updateMeta }, ui: { set: vi.fn() } })
    seedStore()
  })

  afterEach(() => {
    Reflect.set(window, 'api', originalApi)
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('deletes PDF and text review notes only after structured send is recorded', async () => {
    const first = await addAndStageNote(
      {
        filePath: 'paper/main.pdf',
        source: 'pdf',
        lineNumber: 2,
        pdfRegion: { page: 2, left: 10, top: 20, width: 80, height: 14 },
        selectedText: 'needle 1',
        body: 'Clarify this equation'
      },
      { text: '' }
    )
    const second = await addAndStageNote(
      {
        filePath: 'paper/method.tex',
        source: 'markdown',
        lineNumber: 15,
        selectedText: 'Theorem 1',
        body: 'Add citation'
      },
      first.draft
    )

    // Non-recorded outcomes keep both notes intact.
    for (const outcome of ['returned', 'dropped', 'unconfirmed'] as const) {
      const delivery = prepareNativeChatReviewNotesDelivery({
        document: second.draft.document,
        text: second.draft.text,
        worktreeId: WT
      })
      expect(delivery.hasNotes).toBe(true)
      delivery.onSettled(outcome)
      await Promise.resolve()
      expect(
        useAppStore
          .getState()
          .getDiffComments(WT)
          .map((n) => n.id)
      ).toEqual([first.saved.id, second.saved.id])
    }

    // Confirmed delivery removes both PDF and text notes from store and host.
    const confirmed = prepareNativeChatReviewNotesDelivery({
      document: second.draft.document,
      text: second.draft.text,
      worktreeId: WT
    })
    confirmed.onSettled('recorded')
    await vi.waitFor(() => expect(useAppStore.getState().getDiffComments(WT)).toEqual([]))
    expect(hostNotes).toEqual([])
  })

  it('deletes notes on PTY acknowledgement and preserves edits made before send settles', async () => {
    const first = await addAndStageNote(
      {
        filePath: 'paper/main.pdf',
        source: 'pdf',
        lineNumber: 1,
        body: 'Initial comment'
      },
      { text: '' }
    )
    const second = await addAndStageNote(
      {
        filePath: 'notes.md',
        source: 'markdown',
        lineNumber: 4,
        body: 'Keep untouched'
      },
      first.draft
    )

    // Edit the first note before the PTY write settles: snapshot mismatch protects the new edit.
    expect(
      await useAppStore.getState().updateDiffComment(OWNER, first.saved.id, 'Updated text')
    ).toBe(true)
    const delivery = prepareNativeChatReviewNotesDelivery({
      document: second.draft.document,
      text: second.draft.text,
      worktreeId: WT
    })
    delivery.onAcknowledged()

    await vi.waitFor(() =>
      expect(
        useAppStore
          .getState()
          .getDiffComments(WT)
          .map((n) => [n.id, n.body, n.sentAt])
      ).toEqual([[first.saved.id, 'Updated text', undefined]])
    )
    expect(hostNotes.map((n) => n.body)).toEqual(['Updated text'])
  })

  it('unmarks removed draft notes on user edit, keeps sent state on send clear/destroy, and sends only remaining notes', async () => {
    const first = await addAndStageNote(
      { filePath: 'paper/main.pdf', source: 'pdf', lineNumber: 1, body: 'Remove from draft' },
      { text: '' }
    )
    const second = await addAndStageNote(
      { filePath: 'paper/main.pdf', source: 'pdf', lineNumber: 3, body: 'Keep and send' },
      first.draft
    )

    const editor = createReviewNotesEditor(second.draft.document)
    try {
      // Simulate deleting the first entry in the pill (same transaction as NativeChatReviewNotesNodeView).
      editor.commands.command(({ tr, state }) => {
        state.doc.descendants((node, pos) => {
          if (node.type.name === NativeChatReviewNotes.name) {
            tr.setNodeMarkup(pos, undefined, {
              count: 1,
              body: formatDiffComment(second.saved),
              refs: [second.ref]
            })
          }
        })
        return true
      })

      await vi.waitFor(() => {
        const byId = new Map(
          useAppStore
            .getState()
            .getDiffComments(WT)
            .map((n) => [n.id, n])
        )
        expect(byId.get(first.saved.id)?.sentAt).toBeUndefined()
        expect(byId.get(second.saved.id)?.sentAt).toBeGreaterThan(0)
      })
      expect(hostNotes.find((n) => n.id === first.saved.id)?.sentAt).toBeUndefined()

      // Programmatic clear (send) and destroy must NOT unmark the remaining note.
      const submittedDoc = editor.getJSON()
      const submittedText = promptDocumentText(submittedDoc)
      editor.commands.setContent(promptTextContent(''), { emitUpdate: false })
      editor.destroy()
      await Promise.resolve()
      expect(
        useAppStore
          .getState()
          .getDiffComments(WT)
          .find((n) => n.id === second.saved.id)?.sentAt
      ).toBeGreaterThan(0)

      // Confirming delivery removes only the remaining note, never the one removed from draft.
      const delivery = prepareNativeChatReviewNotesDelivery({
        document: submittedDoc,
        text: submittedText,
        worktreeId: WT
      })
      delivery.onSettled('recorded')
      await vi.waitFor(() =>
        expect(
          useAppStore
            .getState()
            .getDiffComments(WT)
            .map((n) => n.id)
        ).toEqual([first.saved.id])
      )
      expect(hostNotes.map((n) => n.id)).toEqual([first.saved.id])
    } finally {
      if (!editor.isDestroyed) {
        editor.destroy()
      }
    }
  })

  it('unmarks all notes when the user deletes the whole pill and re-marks on undo', async () => {
    const staged = await addAndStageNote(
      { filePath: 'paper/main.pdf', source: 'pdf', lineNumber: 2, body: 'Whole pill delete' },
      { text: '' }
    )
    const editor = createReviewNotesEditor(staged.draft.document)
    try {
      editor.commands.selectAll()
      editor.commands.deleteSelection()
      await vi.waitFor(() =>
        expect(useAppStore.getState().getDiffComments(WT)[0]?.sentAt).toBeUndefined()
      )

      editor.commands.undo()
      await vi.waitFor(() =>
        expect(useAppStore.getState().getDiffComments(WT)[0]?.sentAt).toBeGreaterThan(0)
      )
    } finally {
      editor.destroy()
    }
  })

  it('falls back to unique sentAt text matching on plain-text resend and skips ambiguous duplicates', async () => {
    const unique = await addAndStageNote(
      { filePath: 'paper/main.pdf', source: 'pdf', lineNumber: 5, body: 'Unique returned note' },
      { text: '' }
    )
    // Simulate a returned message reconstructed from plain text (no refs on the pill).
    const reconstructedDoc = promptTextContent(unique.draft.text)
    const retryDelivery = prepareNativeChatReviewNotesDelivery({
      document: reconstructedDoc,
      text: unique.draft.text,
      worktreeId: WT
    })
    expect(retryDelivery.hasNotes).toBe(true)
    retryDelivery.onSettled('recorded')
    await vi.waitFor(() => expect(useAppStore.getState().getDiffComments(WT)).toEqual([]))

    // Ambiguous duplicate sentAt notes with identical formatted text must NOT be guessed-deleted.
    const dupA = await addAndStageNote(
      { filePath: 'paper/main.pdf', source: 'pdf', lineNumber: 6, body: 'Same text' },
      { text: '' }
    )
    const dupB = await addAndStageNote(
      { filePath: 'paper/main.pdf', source: 'pdf', lineNumber: 6, body: 'Same text' },
      { text: '' }
    )
    const ambiguous = prepareNativeChatReviewNotesDelivery({
      document: undefined,
      text: dupA.draft.text,
      worktreeId: WT
    })
    expect(ambiguous.hasNotes).toBe(false)
    ambiguous.onAcknowledged()
    await Promise.resolve()
    expect(
      useAppStore
        .getState()
        .getDiffComments(WT)
        .map((n) => n.id)
    ).toEqual([dupA.saved.id, dupB.saved.id])
  })
})

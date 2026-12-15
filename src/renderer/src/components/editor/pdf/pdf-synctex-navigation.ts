import { toast } from 'sonner'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { translate } from '@/i18n/i18n'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import { scheduleEditorLineReveal } from '@/store/slices/editor/focus/editor-focus-reveal'
import {
  normalizeRuntimePathForComparison,
  relativePathInsideRoot
} from '../../../../../shared/file-access/cross-platform-path'
import type { SynctexRect } from './pdf-synctex-parser'
import type { PdfNoteTexSource } from '../../../../../shared/file-review/diff-comment-types'
import { synctexForward, synctexRegionSource, synctexReverse } from './pdf-synctex-lookup'
import { loadPdfSynctex } from './pdf-synctex-source'
import { requestPdfReveal } from './pdf-reveal-request'

function editorTabOf(state: AppState, file: OpenFile) {
  return state.unifiedTabsByWorktree[file.worktreeId]?.find(
    (tab) => tab.entityId === file.id && tab.contentType === 'editor'
  )
}

/** Another split group than `groupId`, so the jump target opens beside its source. */
function groupBeside(state: AppState, worktreeId: string, groupId: string | undefined) {
  return state.groupsByWorktree[worktreeId]?.find((group) => group.id !== groupId)?.id
}

function openFileById(state: AppState, fileId: string): OpenFile | undefined {
  return state.openFiles.find((file) => file.id === fileId)
}

/** PDF → source: opens the line behind a spot on a page of PDF tab `pdfFileId`. */
export async function openPdfSynctexSource(
  pdfFileId: string,
  point: { page: number; x: number; y: number }
): Promise<void> {
  const pdf = openFileById(useAppStore.getState(), pdfFileId)
  if (!pdf) {
    return
  }
  const data = await loadPdfSynctex(pdf)
  const source = data ? synctexReverse(data, point.page, point.x, point.y) : null
  if (!source) {
    toast.info(
      translate(
        'auto.components.editor.PdfViewer.synctexMissing',
        'No SyncTeX data for this PDF. Build it with -synctex=1.'
      )
    )
    return
  }
  const state = useAppStore.getState()
  const root = state.getKnownWorktreeById(pdf.worktreeId)?.path
  const relativePath = root ? relativePathInsideRoot(root, source.file) : null
  if (!relativePath) {
    toast.info(
      translate(
        'auto.components.editor.PdfViewer.synctexOutsideWorkspace',
        'The source is outside this workspace: {{path}}',
        { path: source.file }
      )
    )
    return
  }
  const wanted = normalizeRuntimePathForComparison(source.file)
  const existing = state.openFiles.find(
    (file) =>
      file.worktreeId === pdf.worktreeId &&
      normalizeRuntimePathForComparison(file.filePath) === wanted
  )
  const existingTab = existing ? editorTabOf(state, existing) : undefined
  const targetGroupId =
    existingTab?.groupId ?? groupBeside(state, pdf.worktreeId, editorTabOf(state, pdf)?.groupId)
  const filePath = existing?.filePath ?? source.file
  const fileId = await state.openFile(
    {
      filePath,
      relativePath,
      worktreeId: pdf.worktreeId,
      language: detectLanguage(relativePath),
      mode: 'edit',
      // The source shares the PDF's host, so it opens under the same owner.
      runtimeEnvironmentId: pdf.runtimeEnvironmentId,
      externalSshTargetId: pdf.externalSshTargetId
    },
    { targetGroupId, focusEditor: true }
  )
  if (fileId) {
    scheduleEditorLineReveal(useAppStore.getState, filePath, source.line, 1, fileId)
  }
}

/**
 * Source → PDF: shows where `line` of tex tab `texFileId` landed, in the open PDF built from it,
 * else in the same-named PDF beside it.
 */
export async function revealSourceLineInPdf(texFileId: string, line: number): Promise<void> {
  const state = useAppStore.getState()
  const tex = openFileById(state, texFileId)
  if (!tex) {
    return
  }
  const siblingPath = tex.filePath.replace(/\.tex$/i, '.pdf')
  const candidates = state.openFiles.filter(
    (file) => file.worktreeId === tex.worktreeId && /\.pdf$/i.test(file.filePath)
  )
  const sibling: OpenFile | null =
    siblingPath !== tex.filePath && !candidates.some((file) => file.filePath === siblingPath)
      ? {
          ...tex,
          id: siblingPath,
          filePath: siblingPath,
          relativePath: tex.relativePath.replace(/\.tex$/i, '.pdf'),
          isDirty: false
        }
      : null
  for (const pdf of sibling ? [...candidates, sibling] : candidates) {
    const data = await loadPdfSynctex(pdf)
    const rect = data ? synctexForward(data, tex.filePath, line) : null
    if (rect) {
      showPdfAt(pdf, rect, pdf === sibling, tex)
      return
    }
  }
  toast.info(
    translate(
      'auto.components.editor.MonacoEditor.synctexNoPdf',
      'No PDF with SyncTeX data was built from this file. Open the PDF, or build it with -synctex=1.'
    )
  )
}

function showPdfAt(pdf: OpenFile, rect: SynctexRect, notOpenYet: boolean, tex: OpenFile): void {
  const state = useAppStore.getState()
  const texGroupId = editorTabOf(state, tex)?.groupId
  const pdfTab = notOpenYet ? undefined : editorTabOf(state, pdf)
  const fileId = state.openFile(
    {
      filePath: pdf.filePath,
      relativePath: pdf.relativePath,
      worktreeId: pdf.worktreeId,
      language: notOpenYet ? 'plaintext' : pdf.language,
      mode: 'edit',
      runtimeEnvironmentId: pdf.runtimeEnvironmentId,
      externalSshTargetId: pdf.externalSshTargetId
    },
    { targetGroupId: pdfTab?.groupId ?? groupBeside(state, pdf.worktreeId, texGroupId) }
  )
  if (typeof fileId === 'string') {
    requestPdfReveal(fileId, rect)
  } else {
    void fileId.then((targetFileId) => {
      if (targetFileId) {
        requestPdfReveal(targetFileId, rect)
      }
    })
  }
}

/** The TeX lines behind a region of PDF tab `pdfFileId`, as a workspace path when inside it. */
export async function pdfRegionTexSource(
  pdfFileId: string,
  rect: SynctexRect
): Promise<PdfNoteTexSource | null> {
  const pdf = openFileById(useAppStore.getState(), pdfFileId)
  if (!pdf) {
    return null
  }
  const data = await loadPdfSynctex(pdf).catch(() => null)
  const source = data ? synctexRegionSource(data, rect) : null
  if (!source) {
    return null
  }
  const root = useAppStore.getState().getKnownWorktreeById(pdf.worktreeId)?.path
  const relativePath = root ? relativePathInsideRoot(root, source.file) : null
  return {
    filePath: relativePath ?? source.file,
    startLine: source.startLine,
    endLine: source.endLine
  }
}

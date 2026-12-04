import type { MutableRefObject } from 'react'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import {
  isSameEditorFileOperationIdentity,
  type acquireEditorFileOperation
} from '@/lib/editor/file-operations/editor-file-operation-owner'

/** One editor file load: whether its tab still asks for this file, and whether it is still the newest read. */
export function editorFileReadRequest(
  fileReadGenerationRef: MutableRefObject<Record<string, number>>,
  id: string,
  generation: number,
  asked: { filePath: string; worktreeId?: string; relativePath?: string }
) {
  const request: {
    requestedFile: OpenFile | undefined
    requiredLive: boolean
    acquisition: ReturnType<typeof acquireEditorFileOperation> | null
    matchesRequest: (file: OpenFile) => boolean
    requestCurrent: () => boolean
  } = {
    requestedFile: undefined,
    requiredLive: false,
    acquisition: null,
    matchesRequest: (file: OpenFile): boolean =>
      file.filePath === asked.filePath &&
      (asked.worktreeId === undefined || file.worktreeId === asked.worktreeId) &&
      (asked.relativePath === undefined || file.relativePath === asked.relativePath),
    requestCurrent: (): boolean => {
      if (fileReadGenerationRef.current[id] !== generation) {
        return false
      }
      const live = useAppStore.getState().openFiles.find((file) => file.id === id)
      if ((live && !request.matchesRequest(live)) || (request.requiredLive && !live)) {
        return false
      }
      const requested = request.requestedFile
      if (requested && live && !isSameEditorFileOperationIdentity(requested, live)) {
        return false
      }
      try {
        request.acquisition?.assertCurrent()
        return true
      } catch {
        return false
      }
    }
  }
  return request
}

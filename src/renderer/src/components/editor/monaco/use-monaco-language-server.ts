import { useEffect } from 'react'
import type { editor } from 'monaco-editor'
import { applyModelLanguage } from '@/lib/monaco-languages/plugin-syntax-editor-options'
import { useLanguageServerDocument } from '../language-server/use-language-server-document'
import { ensureLanguageServerProviders } from '../language-server/language-server-provider-registration'

export function useMonacoLanguageServer(params: {
  mountedEditor: editor.IStandaloneCodeEditor | null
  fileId: string
  modelUri: string
  language: string
  filePath: string
  enabled: boolean
}): string {
  const { mountedEditor, fileId, modelUri, language, filePath, enabled } = params
  ensureLanguageServerProviders()
  const editorLanguage = useLanguageServerDocument(
    mountedEditor,
    fileId,
    modelUri,
    language,
    enabled
  )
  useEffect(
    () => applyModelLanguage([mountedEditor?.getModel()], editorLanguage, filePath),
    [mountedEditor, editorLanguage, filePath]
  )
  return editorLanguage
}

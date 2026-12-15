import { useEffect, useState } from 'react'
import type { editor } from 'monaco-editor'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { onLanguageServerStatusChange } from '@/lib/language-server/language-server-registry'
import { attachLanguageServerDocument } from './language-server-documents'
import { languageServerProjectRoot } from './language-server-project-root'
import {
  LANGUAGE_SERVER_OWNED_LANGUAGES,
  LANGUAGE_SERVER_ROUTE_OWNER_KEYS,
  languageServerRouteFor
} from './language-server-routing'

/**
 * Keeps `fileId`'s model open in its language server while this editor shows it. Returns the
 * Monaco language id the editor should use: a server-owned id once that server is ready.
 */
export function useLanguageServerDocument(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  fileId: string,
  modelUri: string,
  language: string,
  enabled: boolean
): string {
  const file = useAppStoreKey('openFiles', (files) =>
    enabled ? files.find((entry) => entry.id === fileId) : undefined
  )
  // Why three selectors: a fresh route object on every store change would re-run the effect.
  const serverId = useAppStoreFields(LANGUAGE_SERVER_ROUTE_OWNER_KEYS, (state) =>
    file ? languageServerRouteFor(state, file, language)?.serverId : undefined
  )
  const lspLanguageId = useAppStoreFields(LANGUAGE_SERVER_ROUTE_OWNER_KEYS, (state) =>
    file ? languageServerRouteFor(state, file, language)?.lspLanguageId : undefined
  )
  const rootPath = useAppStoreFields(LANGUAGE_SERVER_ROUTE_OWNER_KEYS, (state) =>
    file ? languageServerRouteFor(state, file, language)?.rootPath : undefined
  )
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const model = mountedEditor?.getModel()
    if (!serverId || !lspLanguageId || !rootPath || !model) {
      return
    }
    // Why `file:` only: owned (remote) model URIs are not paths this computer's server can read.
    if (model.uri.toString() !== modelUri || model.uri.scheme !== 'file') {
      return
    }
    let cancelled = false
    let attached: ReturnType<typeof attachLanguageServerDocument> = null
    let unsubscribe: (() => void) | null = null
    void languageServerProjectRoot(serverId, rootPath, model.uri.fsPath).then((projectRoot) => {
      if (cancelled || model.isDisposed()) {
        return
      }
      attached = attachLanguageServerDocument({
        model,
        fileId,
        serverId,
        languageId: lspLanguageId,
        rootPath: projectRoot
      })
      const entry = attached?.entry
      if (entry) {
        const sync = (): void => setReady(entry.client !== null)
        unsubscribe = onLanguageServerStatusChange(sync)
        sync()
      }
    })
    return () => {
      cancelled = true
      unsubscribe?.()
      attached?.release()
      setReady(false)
    }
  }, [mountedEditor, fileId, modelUri, serverId, lspLanguageId, rootPath])
  return (ready && LANGUAGE_SERVER_OWNED_LANGUAGES[language]) || language
}

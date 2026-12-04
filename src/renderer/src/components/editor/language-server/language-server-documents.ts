import { editor as monacoEditor, Uri, type editor, type IDisposable } from 'monaco-editor'
import { ORCA_EDITOR_FILE_SAVED_EVENT } from '@/components/editor/autosave/editor-autosave'
import type { LanguageServerId } from '../../../../../shared/language-server-types'
import type { LanguageServerClient } from '@/lib/language-server/language-server-client'
import type { LspDiagnostic } from '@/lib/language-server/language-server-protocol'
import { toLspRange, toMonacoMarker } from '@/lib/language-server/language-server-monaco-convert'
import {
  acquireLanguageServer,
  releaseLanguageServer,
  setLanguageServerLifecycle,
  type LanguageServerEntry
} from '@/lib/language-server/language-server-registry'

/** A Monaco model the server knows about; shared by every editor showing that model. */
export type LanguageServerDocument = {
  uri: string
  model: editor.ITextModel
  entry: LanguageServerEntry
  languageId: string
  refs: number
  opened: boolean
  fileIds: Set<string>
  disposables: IDisposable[]
}

const documents = new Map<string, LanguageServerDocument>()

// Why: GCC-only flags in a cross-compile database (-mno-thumb-interwork) are unknown to clang,
// which reports each as an error at line 1 while parsing the code normally.
const BUILD_FLAG_DIAGNOSTIC_CODES = new Set([
  'drv_unknown_argument',
  'drv_unknown_argument_with_suggestion'
])

function isBuildFlagNoise(diagnostic: LspDiagnostic): boolean {
  return diagnostic.source === 'clang' && BUILD_FLAG_DIAGNOSTIC_CODES.has(String(diagnostic.code))
}

export function markerOwner(serverId: LanguageServerId): string {
  return `orca-lsp:${serverId}`
}

export function languageServerDocumentFor(
  model: editor.ITextModel
): LanguageServerDocument | undefined {
  return documents.get(model.uri.toString())
}

/** The client once the server has this model open, so a request sees the current text. */
export async function readyDocumentClient(
  model: editor.ITextModel
): Promise<{ document: LanguageServerDocument; client: LanguageServerClient } | null> {
  const document = languageServerDocumentFor(model)
  const client = document ? await document.entry.ready : null
  return document && client && document.opened && !model.isDisposed() ? { document, client } : null
}

function sendOpen(document: LanguageServerDocument, client: LanguageServerClient): void {
  if (document.opened || document.model.isDisposed()) {
    return
  }
  document.opened = true
  client.connection.notify('textDocument/didOpen', {
    textDocument: {
      uri: document.uri,
      languageId: document.languageId,
      version: document.model.getVersionId(),
      text: document.model.getValue()
    }
  })
}

function sendChange(
  document: LanguageServerDocument,
  event: editor.IModelContentChangedEvent
): void {
  const client = document.entry.client
  if (!client || !document.opened) {
    return
  }
  client.connection.notify('textDocument/didChange', {
    textDocument: { uri: document.uri, version: event.versionId },
    contentChanges:
      client.syncKind === 2
        ? event.changes.map((change) => ({ range: toLspRange(change.range), text: change.text }))
        : [{ text: document.model.getValue() }]
  })
}

function close(document: LanguageServerDocument): void {
  documents.delete(document.uri)
  for (const disposable of document.disposables) {
    disposable.dispose()
  }
  if (document.opened) {
    document.entry.client?.connection.notify('textDocument/didClose', {
      textDocument: { uri: document.uri }
    })
  }
  if (!document.model.isDisposed()) {
    monacoEditor.setModelMarkers(document.model, markerOwner(document.entry.serverId), [])
  }
  releaseLanguageServer(document.entry)
}

setLanguageServerLifecycle({
  ready: (entry, client) => {
    for (const document of documents.values()) {
      if (document.entry === entry) {
        sendOpen(document, client)
      }
    }
  },
  lost: (entry) => {
    for (const document of documents.values()) {
      if (document.entry === entry) {
        document.opened = false
        if (!document.model.isDisposed()) {
          monacoEditor.setModelMarkers(document.model, markerOwner(entry.serverId), [])
        }
      }
    }
  },
  notifications: (entry, connection) => {
    connection.onNotification('textDocument/publishDiagnostics', (params) => {
      if (typeof params !== 'object' || params === null) {
        return
      }
      const uri = 'uri' in params ? params.uri : undefined
      const list = 'diagnostics' in params ? params.diagnostics : undefined
      if (typeof uri !== 'string' || !Array.isArray(list)) {
        return
      }
      // Why re-key: servers may encode a path differently from Monaco's own URI string.
      const model = monacoEditor.getModel(Uri.parse(uri))
      if (model && languageServerDocumentFor(model)?.entry === entry) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: publishDiagnostics carries LSP Diagnostic objects; the converter reads only their typed fields.
        const diagnostics = list as LspDiagnostic[]
        monacoEditor.setModelMarkers(
          model,
          markerOwner(entry.serverId),
          diagnostics.filter((diagnostic) => !isBuildFlagNoise(diagnostic)).map(toMonacoMarker)
        )
      }
    })
  }
})

/**
 * Tells `serverId` (started for `rootPath`) that `model` is open; `release` drops this editor's
 * hold. Several editors of one model share one open document. Null while the server is missing.
 */
export function attachLanguageServerDocument(args: {
  model: editor.ITextModel
  fileId: string
  serverId: LanguageServerId
  languageId: string
  rootPath: string
}): { entry: LanguageServerEntry; release: () => void } | null {
  const uri = args.model.uri.toString()
  let document = documents.get(uri)
  if (!document) {
    const entry = acquireLanguageServer(
      args.serverId,
      args.rootPath,
      Uri.file(args.rootPath).toString()
    )
    if (!entry) {
      return null
    }
    const created: LanguageServerDocument = {
      uri,
      model: args.model,
      entry,
      languageId: args.languageId,
      refs: 0,
      opened: false,
      fileIds: new Set(),
      disposables: []
    }
    created.disposables.push(
      args.model.onDidChangeContent((event) => sendChange(created, event)),
      args.model.onWillDispose(() => close(created))
    )
    documents.set(uri, created)
    document = created
    if (entry.client) {
      sendOpen(created, entry.client)
    }
  }
  const held = document
  held.refs += 1
  held.fileIds.add(args.fileId)
  let released = false
  return {
    entry: held.entry,
    release: () => {
      if (released) {
        return
      }
      released = true
      held.refs -= 1
      if (held.refs <= 0 && documents.get(uri) === held) {
        close(held)
      }
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener(ORCA_EDITOR_FILE_SAVED_EVENT, (event) => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : undefined
    const fileId =
      typeof detail === 'object' && detail !== null && 'fileId' in detail
        ? detail.fileId
        : undefined
    if (typeof fileId !== 'string') {
      return
    }
    for (const document of documents.values()) {
      if (document.fileIds.has(fileId) && document.entry.client?.sendsSave) {
        document.entry.client.connection.notify('textDocument/didSave', {
          textDocument: { uri: document.uri }
        })
      }
    }
  })
}

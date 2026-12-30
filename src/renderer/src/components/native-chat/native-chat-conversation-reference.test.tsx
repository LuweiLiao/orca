// @vitest-environment happy-dom

import { act, cleanup, createEvent, fireEvent, render, waitFor } from '@testing-library/react'
import { useRef, useState, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import DashboardAgentRow from '@/components/dashboard/DashboardAgentRow'
import { CardThreadRows } from '@/components/sidebar/threads/unified/CardThreadRows'
import { UnifiedThreadRow } from '@/components/sidebar/threads/unified/UnifiedThreadRow'
import {
  NO_UNIFIED_THREADS,
  useUnifiedThreads,
  type UnifiedThreadActions
} from '@/components/sidebar/threads/unified/unified-threads-store'
import type { SidebarThread } from '@/components/sidebar/threads/thread-record'
import {
  AgentRowMenuTargetContext,
  type AgentRowMenuTarget
} from '@/components/sidebar/workspace-actions/context-menu/agent-row-menu-target'
import {
  ThreadAgentRow,
  type ThreadRowLook
} from '@/components/sidebar/workspace-card/activity/worktree-card-thread-row'
import { unifiedSidebarView } from '#shared/settings/unified-sidebar-view'
import type { AgentStatusEntry } from '#shared/agent-status/contracts/agent-status-types'
import type { Tab } from '#shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '#shared/worktree/types'
import type { WorktreeCardController } from '@/components/sidebar/workspace-card/controller/use-worktree-card-controller'
import type { DashboardAgentRow as DashboardAgentRowData } from '@/lib/agent-status/presentation/dashboard-agent-row'
import { useAppStore } from '@/store'
import { NativeChatPromptEditor } from './composer/editor/NativeChatPromptEditor'
import type { NativeChatComposerInput } from './composer/editor/native-chat-composer-input'
import {
  focusedConversationReferenceComposer,
  registerConversationReferenceComposer
} from './conversation-reference-insertion'
import { useNativeChatRootInputRouting } from './composer/focus/use-native-chat-root-input-routing'
import { useConversationReferenceDrop } from './use-conversation-reference-drop'
import {
  CONVERSATION_REFERENCE_DRAG_TYPE,
  conversationReferenceToken,
  conversationReferenceUri
} from '#shared/conversation-reference'

const reference = {
  uri: conversationReferenceUri('12345678-1234-4234-8234-123456789abc'),
  title: 'Earlier conversation',
  agent: 'claude'
}
const source = {
  source: { kind: 'transcript', agent: 'claude', sessionId: 'source-session' },
  title: reference.title,
  executionHostId: 'local'
}

function renderEditor(node: ReactNode) {
  return render(<TooltipProvider>{node}</TooltipProvider>)
}

function Fixture() {
  const input = useRef<NativeChatComposerInput | null>(null)
  const [value, setValue] = useState('')
  const drop = useConversationReferenceDrop({
    scope: 'conversation-drop-test',
    input,
    disabled: false,
    composing: () => false
  })
  return (
    <div ref={drop.ref} data-testid="drop" onDrop={drop.onDrop} onDragOver={drop.onDragOver}>
      <NativeChatPromptEditor
        inputRef={input}
        initialValue=""
        disabled={false}
        placeholder="Message"
        onChange={(field) => setValue(field.value)}
        onSelect={() => {}}
      />
      <output data-testid="draft">{value}</output>
      <button
        type="button"
        onClick={() => {
          input.current!.value = value
          setValue(input.current!.value)
        }}
      >
        Restore draft
      </button>
      {drop.pending ? <span>Saving reference</span> : null}
    </div>
  )
}

const initialUnifiedTabs = useAppStore.getState().unifiedTabsByWorktree

afterEach(() => {
  cleanup()
  useUnifiedThreads.setState(NO_UNIFIED_THREADS)
  useAppStore.setState({
    unifiedTabsByWorktree: initialUnifiedTabs
  })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('conversation references in the editor', () => {
  it('drops a conversation into an atomic pill and preserves its text token', async () => {
    const create = vi.fn(async () => reference)
    vi.stubGlobal('api', { aiVault: { createConversationReference: create } })
    const screen = renderEditor(<Fixture />)
    const transfer = {
      types: [CONVERSATION_REFERENCE_DRAG_TYPE],
      getData: () => JSON.stringify(source),
      dropEffect: 'none'
    }
    await act(async () => {
      fireEvent.drop(screen.getByTestId('drop'), { dataTransfer: transfer })
    })
    await waitFor(() =>
      expect(screen.getByTestId('draft').textContent).toBe(
        `${conversationReferenceToken(reference)} `
      )
    )
    expect(
      screen.container.querySelector('[data-native-chat-conversation-reference] .truncate')
        ?.textContent
    ).toBe(reference.title)
    expect(create).toHaveBeenCalledWith(source)
  })

  it('reconstructs a reference pill from a plain text draft', async () => {
    const field: { current: NativeChatComposerInput | null } = { current: null }
    const screen = renderEditor(
      <NativeChatPromptEditor
        inputRef={field}
        initialValue={`Compare ${conversationReferenceToken(reference)}`}
        disabled={false}
        placeholder="Message"
        onChange={() => {}}
        onSelect={() => {}}
      />
    )
    await waitFor(() => expect(field.current).not.toBeNull())
    expect(
      screen.container.querySelector('[data-native-chat-conversation-reference] .truncate')
        ?.textContent
    ).toBe(reference.title)
    expect(field.current!.value).toBe(`Compare ${conversationReferenceToken(reference)}`)
  })

  it('removes a quoted conversation without opening its preview', async () => {
    const field: { current: NativeChatComposerInput | null } = { current: null }
    const screen = renderEditor(
      <NativeChatPromptEditor
        inputRef={field}
        initialValue={`Compare ${conversationReferenceToken(reference)}`}
        disabled={false}
        placeholder="Message"
        onChange={() => {}}
        onSelect={() => {}}
      />
    )
    await waitFor(() => expect(field.current).not.toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Remove conversation reference' }))

    expect(field.current!.value).toBe('Compare ')
    expect(screen.container.querySelector('[data-native-chat-conversation-reference]')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

function makeWorktree(id: string): Worktree {
  return {
    id,
    repoId: 'repo-1',
    path: '/repo/wt-1',
    head: 'abc123',
    branch: 'main',
    displayName: 'wt-1',
    isMainWorktree: false,
    isBare: false,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1000,
    hostId: 'local'
  }
}

function makeStructuredTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: 'tab-agent-1',
    entityId: 'sess-agent-1',
    worktreeId: 'wt-1',
    groupId: 'g-1',
    contentType: 'agent-session',
    agentSessionAgent: 'claude',
    executionHostId: 'local',
    label: 'Agent tab',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1000,
    ...overrides
  }
}

function makeSidebarThread(overrides: Partial<SidebarThread> = {}): SidebarThread {
  const worktreeId = overrides.worktree?.id ?? 'wt-1'
  return {
    paneKey: 'chat:sess-1',
    paneTitle: 'Unified thread title',
    worktree: makeWorktree(worktreeId),
    repo: null,
    tab: {
      id: 'tab-1',
      worktreeId,
      createdAt: 1000,
      ptyId: null,
      title: 'Unified thread title',
      customTitle: null,
      color: null,
      sortOrder: 0
    },
    agentType: 'claude',
    currentAgentState: null,
    currentAgentEntry: null,
    responsePreview: '',
    latestTimestamp: 1000,
    latestEvent: null,
    events: [],
    unread: false,
    ...overrides
  }
}

function makeDashboardRow(): DashboardAgentRowData {
  const entry: AgentStatusEntry = {
    state: 'done',
    prompt: 'Raw prompt text',
    updatedAt: 1000,
    stateStartedAt: 1000,
    paneKey: 'chat:sess-agent-1',
    stateHistory: [],
    providerSession: { key: 'session_id', id: 'prov-1', cwd: '/repo/wt-1' }
  }
  return {
    paneKey: 'chat:sess-agent-1',
    agentType: 'claude',
    state: 'done',
    startedAt: 1000,
    tab: {
      id: 'tab-agent-1',
      worktreeId: 'wt-1',
      createdAt: 1000,
      ptyId: null,
      title: 'Agent tab',
      customTitle: null,
      color: null,
      sortOrder: 0
    },
    entry
  }
}

function makeDataTransfer() {
  const data = new Map<string, string>()
  return {
    data,
    transfer: {
      effectAllowed: 'uninitialized',
      setData: (type: string, value: string) => {
        data.set(type, value)
      },
      getData: (type: string) => data.get(type) ?? ''
    }
  }
}

function fireDragStart(
  target: Element,
  transfer: ReturnType<typeof makeDataTransfer>['transfer']
): void {
  const event = createEvent.dragStart(target)
  Object.defineProperty(event, 'dataTransfer', { value: transfer })
  fireEvent(target, event)
}

const noopThreadActions: UnifiedThreadActions = {
  open: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  remove: vi.fn(),
  snooze: vi.fn(async () => true),
  wake: vi.fn()
}

describe('sidebar conversation reference drag and menu regressions', () => {
  it('supports drag and right-click Reference conversation on UnifiedThreadRow including closed threads', async () => {
    const view = unifiedSidebarView({
      experimentalUnifiedSidebar: true,
      unifiedSidebarView: { workspaces: false, threadGroupBy: 'none' }
    })!
    const savedThread = makeSidebarThread({
      paneKey: 'history:saved-1',
      paneTitle: 'Closed unified chat',
      saved: {
        key: 'saved-1',
        host: 'local',
        workspace: 'wt-1',
        agent: 'claude',
        title: 'Closed unified chat',
        at: 2000,
        chat: 'sess-closed-9',
        provider: null,
        pane: 'chat:sess-closed-9'
      }
    })
    useUnifiedThreads.setState({
      ...NO_UNIFIED_THREADS,
      actions: noopThreadActions
    })
    const parentDrag = vi.fn()
    const screen = renderEditor(
      <div onDragStart={parentDrag}>
        <UnifiedThreadRow
          thread={savedThread}
          archived={false}
          snoozed={false}
          namesHomeHosts={false}
          actions={noopThreadActions}
          selected={false}
          revealed={false}
          view={view}
        />
      </div>
    )
    const row = screen.container.querySelector('[data-worktree-card-surface="true"]')!
    expect(row.getAttribute('draggable')).toBe('true')
    const { data, transfer } = makeDataTransfer()
    fireDragStart(row, transfer)
    expect(parentDrag).not.toHaveBeenCalled()
    expect(transfer.effectAllowed).toBe('copy')
    expect(JSON.parse(data.get(CONVERSATION_REFERENCE_DRAG_TYPE) ?? 'null')).toEqual({
      source: { kind: 'structured', sessionId: 'sess-closed-9', workspaceId: 'wt-1' },
      title: 'Closed unified chat',
      executionHostId: 'local'
    })

    fireEvent.contextMenu(row)
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Reference conversation' })).toBeTruthy()
    )
  })

  it('supports drag and right-click Reference conversation on CardThreadRows earlier threads', async () => {
    const earlierThread = makeSidebarThread({
      paneKey: 'history:earlier-1',
      paneTitle: 'Earlier closed chat',
      saved: {
        key: 'earlier-1',
        host: 'local',
        workspace: 'wt-1',
        agent: 'claude',
        title: 'Earlier closed chat',
        at: 1500,
        chat: 'sess-earlier-1',
        provider: null,
        pane: 'chat:sess-earlier-1'
      }
    })
    useUnifiedThreads.setState({
      ...NO_UNIFIED_THREADS,
      actions: noopThreadActions
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: CardThreadRows only reads worktree, isActive, isDeleting, agentActivityDisplayMode, and compactCards from WorktreeCardController
    const cardController = {
      worktree: earlierThread.worktree,
      isActive: true,
      isDeleting: false,
      agentActivityDisplayMode: 'compact',
      compactCards: false
    } as unknown as WorktreeCardController
    const parentDrag = vi.fn()
    const screen = renderEditor(
      <div onDragStart={parentDrag}>
        <CardThreadRows
          card={cardController}
          rows={{
            terminals: [],
            tabs: [],
            replacesTitle: false,
            earlier: [earlierThread],
            agents: 'none'
          }}
          tight={false}
        />
      </div>
    )
    fireEvent.click(screen.getByRole('button', { name: '1 earlier' }))
    const row = screen.container.querySelector('[draggable="true"]')!
    expect(row).toBeTruthy()
    const { data, transfer } = makeDataTransfer()
    fireDragStart(row, transfer)
    expect(parentDrag).not.toHaveBeenCalled()
    expect(transfer.effectAllowed).toBe('copy')
    expect(JSON.parse(data.get(CONVERSATION_REFERENCE_DRAG_TYPE) ?? 'null')).toEqual({
      source: { kind: 'structured', sessionId: 'sess-earlier-1', workspaceId: 'wt-1' },
      title: 'Earlier closed chat',
      executionHostId: 'local'
    })

    fireEvent.contextMenu(row)
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Reference conversation' })).toBeTruthy()
    )
  })

  it('supports drag with custom title and passes custom title to menu target on ThreadAgentRow', () => {
    const agent = makeDashboardRow()
    useAppStore.setState({
      unifiedTabsByWorktree: {
        'wt-1': [makeStructuredTab({ id: agent.tab.id, customLabel: 'Renamed shared thread' })]
      }
    })
    const reported = vi.fn<(target: AgentRowMenuTarget) => void>()
    const parentDrag = vi.fn()
    const look: ThreadRowLook = {
      card: {
        worktree: makeSidebarThread().worktree,
        contentIndent: 0,
        flushSurface: false,
        hostContextLabel: undefined,
        newCardStyle: true,
        newCardStyleV2: true,
        showStatus: true,
        isMultiSelected: false,
        isActiveSurface: false
      },
      offline: false,
      sleeping: false,
      full: false,
      lastKey: null,
      takesPress: false,
      marksLast: false,
      unreadRoots: new Set(),
      folder: { unread: false, attention: null, browserPrompt: false }
    }
    const screen = renderEditor(
      <div onDragStart={parentDrag}>
        <AgentRowMenuTargetContext.Provider value={reported}>
          <ThreadAgentRow
            look={look}
            agent={agent}
            showModel={false}
            isUnvisited={false}
            isFocusedPane={false}
            onActivate={vi.fn()}
            childAgentsExpanded={false}
            archiveRunning={false}
          />
        </AgentRowMenuTargetContext.Provider>
      </div>
    )
    const row = screen.container.querySelector('[data-workspace-agent-row]')!
    expect(row.getAttribute('draggable')).toBe('true')
    const { data, transfer } = makeDataTransfer()
    fireDragStart(row, transfer)
    expect(parentDrag).not.toHaveBeenCalled()
    expect(transfer.effectAllowed).toBe('copy')
    expect(JSON.parse(data.get(CONVERSATION_REFERENCE_DRAG_TYPE) ?? 'null')).toEqual({
      source: { kind: 'structured', sessionId: 'sess-agent-1', workspaceId: 'wt-1' },
      title: 'Renamed shared thread',
      executionHostId: 'local'
    })

    fireEvent.contextMenu(row)
    expect(reported).toHaveBeenCalledTimes(1)
    expect(reported.mock.calls[0]?.[0].title).toBe('Renamed shared thread')
  })

  it('stops dragStart propagation on full-mode DashboardAgentRow so worktree card drag cannot override effectAllowed', () => {
    const agent = makeDashboardRow()
    useAppStore.setState({
      unifiedTabsByWorktree: {
        'wt-1': [makeStructuredTab({ id: agent.tab.id })]
      }
    })
    const parentCardDrag = vi.fn((event: React.DragEvent<HTMLDivElement>) => {
      event.dataTransfer.effectAllowed = 'move'
    })
    const screen = renderEditor(
      <div draggable onDragStart={parentCardDrag}>
        <DashboardAgentRow agent={agent} now={2000} onDismiss={vi.fn()} onActivate={vi.fn()} />
      </div>
    )
    const row = screen.container.querySelector('[data-workspace-agent-row]')!
    expect(row.getAttribute('draggable')).toBe('true')
    const { data, transfer } = makeDataTransfer()
    fireDragStart(row, transfer)
    expect(parentCardDrag).not.toHaveBeenCalled()
    expect(transfer.effectAllowed).toBe('copy')
    expect(JSON.parse(data.get(CONVERSATION_REFERENCE_DRAG_TYPE) ?? 'null')).toEqual({
      source: { kind: 'structured', sessionId: 'sess-agent-1', workspaceId: 'wt-1' },
      title: 'Agent tab',
      executionHostId: 'local'
    })
  })

  it('routes focusedConversationReferenceComposer to a visible Start Page over a revealed background chat', () => {
    function BackgroundAndStartPage({ startVisible }: { startVisible: boolean }) {
      const chatRootRef = useRef<HTMLDivElement | null>(null)
      const questionRef = useRef<HTMLTextAreaElement | null>(null)
      const composerHandleRef = useRef(null)
      const chatComposerRef = useRef<HTMLDivElement | null>(null)
      const startComposerRef = useRef<HTMLDivElement | null>(null)
      useNativeChatRootInputRouting({
        tabId: 'bg-tab',
        isVisible: true,
        isFocusedGroup: true,
        composerReady: true,
        rootRef: chatRootRef,
        composerRef: composerHandleRef,
        questionAnswerInputRef: questionRef
      })
      return (
        <>
          <div ref={chatRootRef} data-native-chat-root="true">
            <div ref={chatComposerRef} data-testid="bg-composer" />
          </div>
          <div data-start-page="" hidden={!startVisible}>
            <div ref={startComposerRef} data-testid="start-composer" />
          </div>
        </>
      )
    }

    const screen = renderEditor(<BackgroundAndStartPage startVisible />)
    const bgEl = screen.getByTestId('bg-composer')
    const startEl = screen.getByTestId('start-composer')
    const input = { current: null }
    const unregBg = registerConversationReferenceComposer({
      scope: () => 'bg-chat',
      input,
      element: () => bgEl,
      environmentId: () => undefined,
      disabled: () => false,
      composing: () => false
    })
    const unregStart = registerConversationReferenceComposer({
      scope: () => 'start-page',
      input,
      element: () => startEl,
      environmentId: () => undefined,
      disabled: () => false,
      composing: () => false
    })
    try {
      const whileOpen = focusedConversationReferenceComposer()
      expect('composer' in whileOpen && whileOpen.composer.scope()).toBe('start-page')

      screen.rerender(
        <TooltipProvider>
          <BackgroundAndStartPage startVisible={false} />
        </TooltipProvider>
      )
      const afterClose = focusedConversationReferenceComposer()
      expect('composer' in afterClose && afterClose.composer.scope()).toBe('bg-chat')
    } finally {
      unregBg()
      unregStart()
    }
  })
})

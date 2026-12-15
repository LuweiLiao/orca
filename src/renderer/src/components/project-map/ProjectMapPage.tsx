import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import {
  projectMapClosedChats,
  subscribeToProjectMapClosedChats
} from '@/lib/project-map-closed-by-map'
import { projectMapHiddenKeys, subscribeToProjectMapHidden } from '@/lib/project-map-hidden'
import { GitBranch, Minus, Network, Plus, Scan, Search } from 'lucide-react'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import {
  buildProjectMapGraph,
  listProjectMapProjects,
  type ProjectMapAgent,
  type ProjectMapWorkspace
} from './project-map-graph'
import { layoutProjectMap } from './project-map-layout'
import { projectMapChatRows, subscribeToProjectMapChatRows } from './project-map-chat-rows'
import { collapseProjectMapGraph } from './project-map-collapse'
import { reopenProjectMapChat } from './project-map-reopen'
import { projectMapAgentTitle } from './project-map-labels'
import { projectMapChatSessions, projectMapChatsByPaneKey } from './project-map-lineage'
import { projectMapAgentHasTab } from './project-map-node-actions'
import { useProjectMapLineage } from './use-project-map-lineage'
import { useProjectMapReferences } from './use-project-map-references'
import { useProjectMapUndoKey } from './use-project-map-undo'
import { useProjectMapViewport } from './use-project-map-viewport'
import { ProjectMapCanvas } from './ProjectMapCanvas'
import { appFlowSignalBus } from './project-flow-app'
import { useProjectFlowDispatchSignals } from './use-project-flow-dispatch-signals'
import { ProjectFlowOverlay } from './ProjectFlowOverlay'
import { resolveFlowRoute } from './project-flow-wire-route'
import { GrowthTreePanel } from './GrowthTreePanel'
import { GrowthTreeJumpNotice } from './GrowthTreeJumpNotice'
import { useGrowthTreeJump } from './use-growth-tree-jump'
import './project-map.css'

const ALL_PROJECTS = '__all__'

export default function ProjectMapPage(): React.JSX.Element {
  const t = useTranslate()
  const snapshot = useLiveDashboardSnapshot()
  const activeRepoId = useAppStoreKey('activeRepoId')
  const activeWorktreeId = useAppStoreKey('activeWorktreeId')
  // oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- the map draws every chat in the fleet, so it needs every entry.
  const orchestration = useAppStoreKey('runtimeAgentOrchestrationByPaneKey')
  useProjectFlowDispatchSignals(orchestration, appFlowSignalBus)
  const sessions = useMemo(() => projectMapChatSessions(orchestration), [orchestration])
  // oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- the map draws every chat in the fleet, so it needs every entry.
  const tabsByWorktree = useAppStoreKey('unifiedTabsByWorktree')
  const chats = useMemo(
    () => projectMapChatsByPaneKey(snapshot.cards, tabsByWorktree, sessions),
    [sessions, snapshot.cards, tabsByWorktree]
  )
  const { lineage, history: forkHistory } = useProjectMapLineage(chats)
  // A sent message records its references; every send moves some chat's state.
  const lastStateChange = useMemo(
    () => snapshot.cards.reduce((latest, card) => Math.max(latest, card.stateChangedAt), 0),
    [snapshot.cards]
  )
  const references = useProjectMapReferences(chats, lastStateChange)
  const history = useMemo(
    () =>
      references.history.size > 0 ? new Map([...references.history, ...forkHistory]) : forkHistory,
    [forkHistory, references.history]
  )
  const [searchOpen, setSearchOpen] = useState(false)
  const closedByMap = useSyncExternalStore(subscribeToProjectMapClosedChats, projectMapClosedChats)
  const hidden = useSyncExternalStore(subscribeToProjectMapHidden, projectMapHiddenKeys)
  useProjectMapUndoKey()
  const projects = useMemo(() => listProjectMapProjects(snapshot), [snapshot])
  const [chosenProjectId, setChosenProjectId] = useState<string | null>(null)
  const [mapView, setMapView] = useState<'blueprint' | 'growth'>('blueprint')
  const growing = mapView === 'growth'
  const [sharedSelectedId, setSharedSelectedId] = useState<string | null>(null)
  const projectId =
    projects.find((project) => project.id === chosenProjectId)?.id ??
    projects.find((project) => project.id === activeRepoId)?.id ??
    projects.find((project) => project.agentCount > 0)?.id ??
    projects[0]?.id ??
    null
  const project = projects.find((candidate) => candidate.id === projectId) ?? null
  const forks = useMemo(
    () => ({
      chatsByPaneKey: chats,
      lineage,
      history,
      references: references.links,
      closedByMap,
      hidden,
      titleOf: projectMapAgentTitle
    }),
    [chats, closedByMap, hidden, history, lineage, references.links]
  )
  const graph = useMemo(
    () => (projectId ? buildProjectMapGraph(snapshot, projectId, sessions, forks) : null),
    [forks, projectId, sessions, snapshot]
  )
  const growthScope =
    chosenProjectId !== null && projects.some((candidate) => candidate.id === chosenProjectId)
      ? chosenProjectId
      : null
  const openBlueprintProject = useCallback((id: string) => {
    setChosenProjectId(id)
    setMapView('blueprint')
  }, [])
  const hasProject = useCallback(
    (id: string) => projects.some((candidate) => candidate.id === id),
    [projects]
  )
  const growthJump = useGrowthTreeJump({ graph, hasProject, openProject: openBlueprintProject })
  // Parents the person opened onto the canvas; the rest keep their delegated chats stacked.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const collapsed = useMemo(
    () => (graph ? collapseProjectMapGraph(graph, expanded) : null),
    [expanded, graph]
  )
  const chatRows = useSyncExternalStore(subscribeToProjectMapChatRows, projectMapChatRows)
  const layout = useMemo(
    () => (collapsed ? layoutProjectMap(collapsed.graph, chatRows) : null),
    [chatRows, collapsed]
  )
  const toggleCollapse = useCallback((parentPaneKey: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(parentPaneKey)) {
        next.add(parentPaneKey)
      }
      return next
    })
  }, [])
  const contentWidth = layout?.width ?? 0
  const contentHeight = layout?.height ?? 0
  // Keyed by size so a status refresh with the same layout keeps a stable fit target.
  const contentSize = useMemo(
    () => (contentWidth > 0 ? { width: contentWidth, height: contentHeight } : null),
    [contentHeight, contentWidth]
  )
  const viewport = useProjectMapViewport(contentSize)
  const { fit, attachViewport } = viewport
  const viewportReady = viewport.size.width > 0
  // Fit once per project; later status refreshes keep the user's pan and zoom.
  const fittedProject = useRef<string | null>(null)
  const fitUnlessJumping = useEffectEvent(() => {
    if (!growthJump.pending && !growthJump.locate) {
      fit()
    }
  })
  useEffect(() => {
    if (viewportReady && projectId && !growing && fittedProject.current !== projectId) {
      fittedProject.current = projectId
      fitUnlessJumping()
    }
  }, [growing, projectId, viewportReady])

  const openAgent = useCallback((agent: ProjectMapAgent) => {
    // A closed chat, or a worker that never had a tab, has none to reveal; the host republishes
    // one from the chat's record.
    const tabless =
      agent.history ||
      (agent.chat &&
        !projectMapAgentHasTab(useAppStore.getState().unifiedTabsByWorktree, agent.card))
    if (tabless && agent.chat) {
      void reopenProjectMapChat(agent)
      return
    }
    revealDashboardAgent({
      repoId: agent.card.repoId,
      worktreeId: agent.card.worktreeId,
      executionHostId: agent.card.executionHostId,
      tabId: agent.card.tabId,
      leafId: agent.card.leafId
    })
  }, [])
  const openWorkspace = useCallback((workspace: ProjectMapWorkspace) => {
    activateAndRevealWorkspace(workspace.worktreeId, { executionHostId: workspace.executionHostId })
  }, [])

  // The map's own find; typing in a chat window or a field keeps the key for itself.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target
      if (
        growing ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 'f' ||
        event.defaultPrevented ||
        (target instanceof Element &&
          (target.closest('[data-project-map-window]') ||
            target.closest('input, textarea, select, [contenteditable]')))
      ) {
        return
      }
      event.preventDefault()
      setSearchOpen(true)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [growing])

  return (
    <main className="project-map relative flex h-full min-h-0 flex-1 flex-col bg-background text-foreground">
      <header
        className="flex shrink-0 items-center gap-2.5 border-b border-border px-5 pt-5 pb-3"
        // Why: this page owns its header; keep it clear of Windows/Linux window controls.
        style={{ paddingRight: 'max(1.25rem, var(--window-controls-width, 0px))' }}
      >
        <h1 className="truncate text-base leading-8 font-semibold">
          {t('projectMap.title', 'Project Map')}
        </h1>
        <ToggleGroup
          type="single"
          value={mapView}
          onValueChange={(value) => {
            if (value === 'blueprint' || value === 'growth') {
              growthJump.clearLocate()
              setMapView(value)
            }
          }}
          variant="segmented"
          size="xs"
          aria-label={t('growthTree.view.label', 'Map view')}
        >
          <ToggleGroupItem value="blueprint">
            <Network />
            {t('growthTree.view.blueprint', 'Blueprint')}
          </ToggleGroupItem>
          <ToggleGroupItem value="growth">
            <GitBranch />
            {t('growthTree.view.growth', 'Growth tree')}
          </ToggleGroupItem>
        </ToggleGroup>
        {projects.length > 0 ? (
          <Select
            value={growing ? (growthScope ?? ALL_PROJECTS) : (projectId ?? undefined)}
            onValueChange={(value) => setChosenProjectId(value === ALL_PROJECTS ? null : value)}
          >
            <SelectTrigger
              size="sm"
              className="min-w-36"
              aria-label={t('projectMap.project', 'Project')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {growing ? (
                <SelectItem value={ALL_PROJECTS}>
                  {t('growthTree.allProjects', 'All projects')}
                </SelectItem>
              ) : null}
              {projects.map((candidate) => (
                <SelectItem key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {project && !growing ? (
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {t('projectMap.stats', '{{workspaces}} workspaces · {{agents}} conversations', {
              workspaces: project.workspaceCount,
              agents: project.agentCount
            })}
          </span>
        ) : null}
        <span className="flex-1" />
        <div className="flex items-center gap-0.5" hidden={growing}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('projectMap.search.open', 'Search the map')}
            aria-pressed={searchOpen}
            onClick={() => setSearchOpen((open) => !open)}
          >
            <Search className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('projectMap.zoomOut', 'Zoom out')}
            onClick={() => viewport.zoomBy(1 / 1.2)}
          >
            <Minus className="size-3.5" />
          </Button>
          <span className="w-11 text-center text-xs text-muted-foreground tabular-nums">
            {Math.round(viewport.view.zoom * 100)}%
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('projectMap.zoomIn', 'Zoom in')}
            onClick={() => viewport.zoomBy(1.2)}
          >
            <Plus className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('projectMap.fit', 'Fit to view')}
            onClick={fit}
          >
            <Scan className="size-3.5" />
          </Button>
        </div>
      </header>
      {growthJump.notice ? (
        <GrowthTreeJumpNotice
          notice={growthJump.notice}
          onUnhide={growthJump.unhide}
          onDismiss={growthJump.dismissNotice}
        />
      ) : null}
      <GrowthTreePanel
        active={growing}
        snapshot={snapshot}
        projects={projects}
        sessions={sessions}
        forks={forks}
        scopeProjectId={growthScope}
        selectedId={sharedSelectedId}
        onSelect={setSharedSelectedId}
        onJump={growthJump.jump}
        onOpenAgent={openAgent}
        onOpenWorkspace={openWorkspace}
        onRevealProject={() => setChosenProjectId(null)}
        bus={appFlowSignalBus}
        renderOverlay={(paths, bus) => (
          <ProjectFlowOverlay
            bus={bus}
            resolve={(signal) =>
              resolveFlowRoute(paths.wires, signal.from, signal.to, {
                handoff: signal.tone === 'handoff'
              })
            }
          />
        )}
      />
      {growing ? null : graph && collapsed && layout ? (
        <ProjectMapCanvas
          graph={graph}
          collapsed={collapsed}
          layout={layout}
          flowBus={appFlowSignalBus}
          viewport={viewport}
          activeWorktreeId={activeWorktreeId}
          onOpenAgent={openAgent}
          onOpenWorkspace={openWorkspace}
          onToggleCollapse={toggleCollapse}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          initialSelectedId={sharedSelectedId}
          onSelectionChange={setSharedSelectedId}
          locateRequest={growthJump.locate}
        />
      ) : (
        <div
          ref={attachViewport}
          className="project-map-viewport flex min-h-0 flex-1 items-center justify-center"
        >
          <div className="flex max-w-80 flex-col items-center gap-2 text-center text-sm text-muted-foreground">
            <Network aria-hidden className="size-6" />
            {t('projectMap.empty', 'Add a project to see its workspaces and conversations here.')}
          </div>
        </div>
      )}
    </main>
  )
}

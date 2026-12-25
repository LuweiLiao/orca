import { useEffect, useMemo, useState } from 'react'
import { runWithFinally } from '@/lib/run-with-finally'
import { GitFork, XIcon } from 'lucide-react'
import { NativeChatConversationReference } from '@/components/native-chat/NativeChatConversationReference'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { dashboardCardDisplayState } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import { errorMessage } from '../../../../shared/errors/error-message'
import type { ProjectMapAgent } from './project-map-graph'
import { projectMapAgentTitle } from './project-map-labels'
import { forkProjectMapChat } from './project-map-native-fork'
import { projectMapForkSources, projectMapReachableChat } from './project-map-fork-sources'
import { useProjectMapForkReferences } from './use-project-map-fork-references'
import { placeProjectMapWindow, type ProjectMapRect } from './project-map-window-placement'

const SIZE = { width: 400, height: 560 }

type Props = {
  origin: ProjectMapAgent
  agents: ReadonlyMap<string, ProjectMapAgent>
  anchor: ProjectMapRect
  viewport: { width: number; height: number }
  avoid: ProjectMapRect[]
  onClose: () => void
  onCreated: (child: { sessionId: string; tabId?: string }) => void
}

function relationLabel(depth: number, t: Translate = translate): string {
  return depth === 0
    ? t('projectMap.fork.relation.self', 'This chat')
    : depth === 1
      ? t('projectMap.fork.relation.parent', 'Parent')
      : depth === 2
        ? t('projectMap.fork.relation.grandparent', 'Grandparent')
        : t('projectMap.fork.relation.ancestor', '{{count}} levels up', { count: depth })
}

export function ProjectMapForkPanel({
  origin,
  agents,
  anchor,
  viewport,
  avoid,
  onClose,
  onCreated
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [position] = useState(() => placeProjectMapWindow(anchor, SIZE, viewport, avoid))
  const sources = useMemo(() => projectMapForkSources(origin, agents), [agents, origin])
  const [sourceIndex, setSourceIndex] = useState(0)
  const source = sources[sourceIndex] ?? sources[0]
  const [instruction, setInstruction] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dropped = useProjectMapForkReferences(
    projectMapReachableChat(source?.agent)?.executionHostId,
    setError
  )
  const sourceWorking = source ? dashboardCardDisplayState(source.agent.card) === 'working' : false
  const busyNeighbours = useMemo(
    () =>
      [...agents.values()].filter(
        (agent) =>
          agent !== origin &&
          agent.card.worktreeId === origin.card.worktreeId &&
          dashboardCardDisplayState(agent.card) === 'working'
      ),
    [agents, origin]
  )
  useEffect(() => {
    setError(null)
  }, [sourceIndex])

  const create = async (): Promise<void> => {
    if (!source) {
      return
    }
    setPending(true)
    setError(null)
    await runWithFinally(
      async () => {
        try {
          const result = await forkProjectMapChat({
            source: source.agent,
            origin,
            instruction: dropped.firstInstruction(instruction)
          })
          if (result.kind === 'started') {
            // A failed launch already said why in a toast; the panel stays for another try.
            if (result.outcome.chat) {
              onCreated({ sessionId: result.outcome.chat.sessionId })
            }
          } else if (result.kind === 'no-response') {
            setError(
              t(
                'projectMap.fork.noResponse',
                'That chat has no finished response to continue from yet.'
              )
            )
          } else {
            setError(t('projectMap.fork.unavailable', 'This chat cannot be continued here.'))
          }
        } catch (failure) {
          setError(errorMessage(failure))
        }
      },
      () => setPending(false)
    )
  }

  return (
    <section
      role="dialog"
      aria-label={t('projectMap.fork.title', 'New child chat')}
      data-project-map-window=""
      data-project-map-fork-panel=""
      {...dropped.panelProps}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !pending) {
          event.preventDefault()
          void create()
        }
      }}
      className="project-map-window project-map-fork-window absolute z-30 flex flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground"
      style={{
        left: position.x,
        top: position.y,
        width: SIZE.width,
        // Below its own top, so the footer with Create stays on screen.
        maxHeight: Math.max(0, viewport.height - position.y - 8)
      }}
    >
      <header className="project-map-window-header flex h-12 shrink-0 items-center gap-2 border-b border-border pr-1.5 pl-3">
        <GitFork aria-hidden className="project-map-fork-glyph size-4 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] leading-[18px] font-semibold">
            {t('projectMap.fork.title', 'New child chat')}
          </span>
          <span className="truncate text-[11px] leading-4 text-muted-foreground">
            {t('projectMap.fork.subtitle', 'From {{name}}', {
              name: projectMapAgentTitle(origin.card)
            })}
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('projectMap.window.close', 'Close')}
          onClick={onClose}
        >
          <XIcon className="size-3.5" />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3.5 py-3 scrollbar-sleek">
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
            {t('projectMap.fork.inheritFrom', 'Inherit from')}
          </legend>
          {sources.map((candidate, index) => {
            const chosen = index === sourceIndex
            return (
              <label
                key={candidate.agent.card.paneKey}
                className={cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-1.5',
                  chosen ? 'border-ring bg-accent/60' : 'border-transparent hover:bg-accent/40'
                )}
              >
                <input
                  type="radio"
                  name="project-map-fork-source"
                  className="accent-current"
                  checked={chosen}
                  onChange={() => setSourceIndex(index)}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[12.5px] font-medium">
                    {projectMapAgentTitle(candidate.agent.card)}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {t('projectMap.fork.cutLatest', 'Through its last finished response')}
                  </span>
                </span>
                <span className="shrink-0 rounded bg-muted px-1.5 text-[10.5px] leading-[18px] text-muted-foreground">
                  {relationLabel(candidate.depth, t)}
                </span>
              </label>
            )
          })}
        </fieldset>
        <p className="-mt-2 text-[11px] leading-relaxed text-muted-foreground">
          {t(
            'projectMap.fork.nativeHint',
            'Copies the conversation into a new chat of the same agent, tool calls included.'
          )}
        </p>
        {busyNeighbours.length > 0 ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t(
              'projectMap.fork.sharedWorkspace',
              '{{name}} is also working in this workspace; both may edit the same files.',
              { name: projectMapAgentTitle(busyNeighbours[0]!.card) }
            )}
          </p>
        ) : null}
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold text-muted-foreground">
            {t('projectMap.fork.instruction', 'First instruction (optional)')}
          </span>
          {dropped.references.length > 0 ? (
            <span className="flex flex-wrap gap-1">
              {dropped.references.map((reference) => (
                <NativeChatConversationReference
                  key={reference.uri}
                  uri={reference.uri}
                  title={reference.title}
                  onRemove={() => dropped.remove(reference.uri)}
                />
              ))}
            </span>
          ) : null}
          <Textarea
            rows={3}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder={t(
              'projectMap.fork.instructionPlaceholder',
              'Empty: the chat opens and waits for you.'
            )}
          />
          <span className="text-[11px] text-muted-foreground">
            {t(
              'projectMap.fork.referenceHint',
              'Drag other chats from the map here to have this one read them too.'
            )}
          </span>
        </label>
        {sourceWorking ? (
          <p className="text-[11px] text-muted-foreground">
            {t(
              'projectMap.fork.sourceWorking',
              'That chat is still working; continue from it once its turn ends.'
            )}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-[11px] text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-border px-3.5 py-2.5">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          {t('projectMap.fork.cancel', 'Cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={pending || !source || sourceWorking}
          onClick={() => void create()}
        >
          {pending
            ? t('projectMap.fork.creating', 'Creating…')
            : t('projectMap.fork.create', 'Create child chat')}
        </Button>
      </footer>
    </section>
  )
}

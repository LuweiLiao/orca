import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { ProjectMapAgent } from './project-map-graph'

export function forkChildCount(
  agent: ProjectMapAgent,
  agents: ReadonlyMap<string, ProjectMapAgent>
): number {
  return agent.childPaneKeys.filter((paneKey) => agents.get(paneKey)?.fork).length
}

export function forkSourceLabel(
  fork: NonNullable<ProjectMapAgent['fork']>,
  t: Translate = translate
): string {
  return t('projectMap.node.forkedFrom', 'Forked from {{source}}', {
    source: fork.sourceTitle ?? t('projectMap.node.closedSource', 'a closed chat')
  })
}

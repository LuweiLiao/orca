import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type {
  DashboardCard,
  DashboardCardDisplayState
} from '../../../../shared/agent-status/presentation/dashboard-snapshot'

export function projectMapStateLabel(
  state: DashboardCardDisplayState,
  t: Translate = translate
): string {
  switch (state) {
    case 'working':
      return t('projectMap.state.working', 'Working')
    case 'monitoring':
      return t('projectMap.state.monitoring', 'Monitoring')
    case 'blocked':
      return t('projectMap.state.blocked', 'Blocked')
    case 'waiting':
      return t('projectMap.state.waiting', 'Waiting for input')
    case 'done':
      return t('projectMap.state.done', 'Done')
    case 'idle':
      return t('projectMap.state.idle', 'Idle')
    case 'failed':
      return t('projectMap.state.failed', 'Failed')
    case 'interrupted':
      return t('projectMap.state.interrupted', 'Interrupted')
    case 'unconfirmed':
      return t('projectMap.state.unconfirmed', 'Unconfirmed')
  }
}

export function projectMapAgentTitle(
  card: Pick<DashboardCard, 'conversationName' | 'task' | 'agentType'>
): string {
  return card.conversationName || card.task || formatAgentTypeLabel(card.agentType)
}

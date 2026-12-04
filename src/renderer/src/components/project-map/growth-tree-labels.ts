import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { DashboardBucket } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { GrowthTimeWindow } from './growth-tree-focus'
import type { GrowthTreeLineKind } from './growth-tree-types'

export function growthBucketLabel(bucket: DashboardBucket, t: Translate = translate): string {
  switch (bucket) {
    case 'working':
      return t('growthTree.bucket.working', 'Working')
    case 'attention':
      return t('growthTree.bucket.attention', 'Needs attention')
    case 'done':
      return t('growthTree.bucket.done', 'Done')
    case 'idle':
      return t('growthTree.bucket.idle', 'Idle')
  }
}

export function growthKindLabel(kind: GrowthTreeLineKind, t: Translate = translate): string {
  switch (kind) {
    case 'derive':
      return t('growthTree.kind.derive', 'Derived')
    case 'delegate':
      return t('growthTree.kind.delegate', 'Delegated')
    case 'handoff':
      return t('growthTree.kind.handoff', 'Forked')
    case 'merge':
      return t('growthTree.kind.merge', 'Merged')
    case 'reference':
      return t('growthTree.kind.reference', 'Referenced')
  }
}

export function growthWindowLabel(window: GrowthTimeWindow, t: Translate = translate): string {
  switch (window) {
    case 'all':
      return t('growthTree.window.all', 'All time')
    case 'today':
      return t('growthTree.window.today', 'Today')
    case '7d':
      return t('growthTree.window.7d', 'Last 7 days')
    case '30d':
      return t('growthTree.window.30d', 'Last 30 days')
  }
}

export function growthDateTime(time: number): string {
  return uiDateTimeFormat({
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(time)
}

/** With seconds, for a playhead that moves within a minute. */
export function growthDateTimeSeconds(time: number): string {
  return uiDateTimeFormat({
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(time)
}

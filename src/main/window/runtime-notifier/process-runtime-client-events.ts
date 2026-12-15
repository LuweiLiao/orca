import { ORCA_SIDEBAR_INPUTS_IS_MAIN } from '../../../shared/sidebar-list/feed/sidebar-inputs-switch'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { createRuntimeNotifierTargets } from './runtime-notifier-targets'

export function attachProcessRuntimeClientEvents(
  runtime: OrcaRuntimeService,
  targets: ReturnType<typeof createRuntimeNotifierTargets>
): () => void {
  return runtime.parts.events.clientEvents.on(
    (event) => {
      if (event.type === 'linearLinkedIssueUpdated') {
        targets.sendToAllFull('linear:linkedIssueUpdated', event)
      } else if (ORCA_SIDEBAR_INPUTS_IS_MAIN && event.type === 'sidebarInputsChanged') {
        targets.sendToAllFull('runtime:sidebarInputsChanged', event)
      } else if (event.type === 'projectFlow') {
        // This host's own flights reach its windows by IPC; other hosts arrive over client events.
        targets.sendToAllFull('runtime:projectFlow', event)
      }
    },
    { consumesTerminalSideEffects: false }
  )
}

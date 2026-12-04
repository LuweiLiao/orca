import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { ActivePluginCommand } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { dispatchAppCommand, type AppCommandSource } from '../../app-commands/app-command-dispatch'

/** Resolves with whatever a worker handler returned; built-in actions return nothing. */
export async function executePluginCommand(
  command: ActivePluginCommand,
  source: AppCommandSource
): Promise<unknown> {
  if (command.handler.type === 'built-in') {
    if (!dispatchAppCommand(command.handler.action, source)) {
      throw new Error('built-in action is unavailable in the current context')
    }
    return undefined
  }
  return window.api.plugins.invokeCommand({
    pluginKey: command.pluginKey,
    commandId: command.id
  })
}

/** A plugin chord runs its command in the background and reports only a failure. */
export function runPluginCommandFromKeybinding(command: ActivePluginCommand): void {
  void executePluginCommand(command, 'plugin-keybinding').catch(() => {
    toast.error(translate('auto.App.pluginCommandFailed', 'Could not run the plugin command.'))
  })
}

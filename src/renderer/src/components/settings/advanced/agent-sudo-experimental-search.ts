import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const getAgentSudoExperimentalSearchEntry = createLocalizedCatalog(
  (): SettingsSearchEntry => ({
    title: translate('auto.components.settings.agentSudo.search.title', 'sudo password'),
    description: translate(
      'auto.components.settings.agentSudo.search.description',
      'Save your sudo password so agents in local terminals stop hanging on sudo, with optional automatic entry.'
    ),
    keywords: searchKeywords([
      ['auto.components.settings.experimental.search.0d24759f14', 'experimental'],
      ['auto.components.settings.agentSudo.search.sudo', 'sudo'],
      ['auto.components.settings.agentSudo.search.password', 'password'],
      ['auto.components.settings.agentSudo.search.root', 'root'],
      ['auto.components.settings.agentSudo.search.agent', 'agent'],
      ['auto.components.settings.agentSudo.search.terminal', 'terminal']
    ]),
    targetSectionId: 'experimental-agent-sudo'
  })
)

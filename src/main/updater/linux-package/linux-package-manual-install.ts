import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import type { getLinuxPackageType } from './linux-update-package-type'
import type { UpdateInstallMode } from '../lifecycle/updater-state'

/** RPM always installs by hand; LLW installs a downloaded .deb itself only from an interactive app. */
export function linuxPackageNeedsManualInstall(
  packageType: ReturnType<typeof getLinuxPackageType>,
  installMode: UpdateInstallMode,
  status: UpdateStatus
): boolean {
  return (
    packageType === 'rpm' ||
    (packageType === 'deb' && (installMode !== 'interactive' || status.state !== 'downloaded'))
  )
}

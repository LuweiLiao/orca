import { BROWSER_SITE_PERMISSION_LOCAL_FILES_ORIGIN } from '../../../../shared/browser/site-settings/browser-site-permission'

/** The origin a page prompt names; null for opaque sites. */
export function browserPagePromptOrigin(rawUrl: string | null): string | null {
  if (!rawUrl) {
    return null
  }
  try {
    const { origin } = new URL(rawUrl)
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

/** Returns null for opaque sites; local files share one permission origin. */
export function browserSitePermissionOrigin(rawUrl: string | null): string | null {
  return rawUrl?.startsWith('file:')
    ? BROWSER_SITE_PERMISSION_LOCAL_FILES_ORIGIN
    : browserPagePromptOrigin(rawUrl)
}

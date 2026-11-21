import type { BrowserWindow } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import {
  scheduleWorktreeBaseDirectoryWatcherSync,
  setWorktreeBaseDirectoryWatcherSyncContext
} from './creation/worktree-base-directory-watcher'
import { startLazyFolderRepoGitUpgradeWatch } from './listing/lazy-folder-repo-git-upgrade'
import { desktopWindowId } from '../../window/native-windows/desktop-renderer-registry'
import { preferredNativeDesktopWindow } from '../../window/native-windows/native-desktop-windows'

export function attachMainWindowWorktreeWatchers(store: Store, window: BrowserWindow): void {
  const bind = (target: BrowserWindow): void => {
    // Repo/settings mutations resync watchers through this window context.
    setWorktreeBaseDirectoryWatcherSyncContext(store, target, (paths) => {
      void import('../filesystem/watchers/filesystem-watcher-local-subscription').then(
        ({ rewatchLocalRootAfterRemount }) =>
          Promise.all([...paths].map(rewatchLocalRootAfterRemount))
      )
    })
    scheduleWorktreeBaseDirectoryWatcherSync(store, target)
    // Folder projects have no watcher target; poll for external git init so they upgrade without restart (#11477).
    startLazyFolderRepoGitUpgradeWatch(store, target)
  }
  bind(window)
  if (!desktopWindowId(window.webContents)) {
    return
  }
  window.on('focus', () => bind(window))
  window.once('closed', () => {
    const surviving = preferredNativeDesktopWindow()
    if (surviving) {
      bind(surviving)
    }
  })
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityWindow } from './main-window-activity'

const handlers = new Map<string, (event?: unknown) => unknown>()
const fromWebContents = vi.fn()

vi.mock('electron', () => ({
  BrowserWindow: {
    fromWebContents: (...args: unknown[]) => fromWebContents(...args)
  },
  ipcMain: {
    handle: (channel: string, handler: (event?: unknown) => unknown) => {
      if (handlers.has(channel)) {
        throw new Error(`Attempted to register a second handler for '${channel}'`)
      }
      handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel)
    }
  }
}))

function createFakeActivityWindow(opts: { id: number; visible: boolean; focused: boolean }): ActivityWindow {
  const listeners = new Map<string, (() => void)[]>()
  return {
    isDestroyed: () => false,
    isFocused: () => opts.focused,
    isVisible: () => opts.visible,
    isMinimized: () => false,
    on: (event, listener) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
    },
    once: (event, listener) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
    },
    removeListener: (event, listener) => {
      const list = listeners.get(event)
      if (!list) {
        return
      }
      listeners.set(
        event,
        list.filter((fn) => fn !== listener)
      )
    },
    webContents: { id: opts.id, isDestroyed: () => false, send: () => undefined }
  }
}

describe('main-window-activity multi-window registration', () => {
  beforeEach(() => {
    handlers.clear()
    fromWebContents.mockReset()
  })

  afterEach(() => {
    handlers.clear()
  })

  it('answers each native window about itself and keeps the channel until the last closes', async () => {
    const { installMainWindowActivityRelay } = await import('./main-window-activity')
    const first = installMainWindowActivityRelay(
      createFakeActivityWindow({ id: 1, visible: true, focused: false })
    )
    const second = installMainWindowActivityRelay(
      createFakeActivityWindow({ id: 2, visible: true, focused: true })
    )
    const isActive = (id: number) => handlers.get('window:isActive')?.({ sender: { id } })

    expect(isActive(1)).toBe(false)
    expect(isActive(2)).toBe(true)

    first.dispose()
    expect(isActive(1)).toBe(false)
    expect(isActive(2)).toBe(true)

    second.dispose()
    expect(handlers.has('window:isActive')).toBe(false)
  })
})

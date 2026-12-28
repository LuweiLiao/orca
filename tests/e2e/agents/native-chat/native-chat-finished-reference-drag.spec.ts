import { test } from '../../desktop/electron-fixtures/orca-app'
import { expect } from '@stablyai/playwright-test'
import { createChatOnHost } from '../session-fixtures/structured-claude-stub'
import { waitForActiveWorktree, waitForSessionReady } from '../../desktop/renderer-probes/store'
import { startHiddenRendererFrameCapture } from '../../desktop/electron-fixtures/hidden-renderer-frame-capture'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  renameSync,
  mkdirSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  chmodSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { claudeTranscriptLines } from '../session-fixtures/native-chat-transcript-fixture'
import { runProcess, runProcessSync } from '@orca/process-host'
import { resolvePinnedBunExecutable } from '../../../../config/scripts/tool-invocation/pinned-bun-executable.mjs'

const roots = path.join(tmpdir(), ['orca-reference-roots', randomUUID()].join('-'))
const providerLog = path.join(tmpdir(), `orca-reference-drag-${randomUUID()}.jsonl`)
test.use({
  orcaAppExtraEnv: {
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_QUEUE_LOG: providerLog,
    APPDATA: roots,
    LOCALAPPDATA: roots
  }
})

test('drags a finished chat without live metadata from the sidebar into a different chat', async ({
  orcaPage: page,
  electronApp,
  registerPostElectronShutdownCleanup
}, testInfo) => {
  // Starts two fixture chats, invokes the built CLI, disconnects history and reloads the renderer.
  test.setTimeout(210000)
  mkdirSync(roots, { recursive: true })
  await waitForSessionReady(page)
  const userDataDir = await electronApp.evaluate(({ app, BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) {
      w.setSize(1280, 850)
    }
    return app.getPath('userData')
  })
  const worktreeId = await waitForActiveWorktree(page)
  const stopCapture = await startHiddenRendererFrameCapture(page)
  const scratch = mkdtempSync(path.join(tmpdir(), 'orca-reference-drag-'))
  const script = path.resolve('tests/e2e/fixtures/structured-claude-queue-stub.cjs')
  const command = path.join(
    scratch,
    process.platform === 'win32' ? 'claude-fixture.exe' : 'claude-fixture'
  )
  if (process.platform === 'win32') {
    const bunExecutable = resolvePinnedBunExecutable(process.cwd(), runProcessSync)
    if (!bunExecutable) {
      throw new Error('Pinned bun executable not found')
    }
    const compiled = runProcessSync({
      program: bunExecutable,
      args: ['build', '--compile', '--target=bun-windows-x64', script, '--outfile', command],
      timeoutMs: 60000
    })
    expect(compiled.code, compiled.stderr).toBe(0)
  } else {
    writeFileSync(command, `#!/usr/bin/env node\nrequire(${JSON.stringify(script)});\n`)
    chmodSync(command, 0o755)
  }
  registerPostElectronShutdownCleanup(async () => {
    rmSync(roots, { recursive: true, force: true })
    rmSync(scratch, { recursive: true, force: true })
    rmSync(`${providerLog}.reply`, { force: true })
    rmSync(providerLog, { force: true })
  })
  try {
    await page.evaluate(async (command) => {
      await window.__store!.getState().updateSettingsOrThrow({
        uiLanguage: 'en',
        compactWorktreeCards: false,
        tabAutoGenerateTitle: false,
        agentCmdOverrides: { claude: command }
      })
      window.__store!.setState((state) => ({
        sidebarOpen: true,
        agentActivityDisplayMode: 'compact',
        worktreeCardProperties: [
          ...new Set([...state.worktreeCardProperties, 'inline-agents' as const])
        ]
      }))
    }, command)
    for (const name of ['Not now', 'Got it']) {
      const dismiss = page.getByRole('button', { name, exact: true }).first()
      if (await dismiss.isVisible()) {
        await dismiss.click()
      }
    }
    const revealChat = async (targetId: string) => {
      const reveal = await page.evaluate(
        (sessionId) =>
          window.api.runtime.call({ method: 'agentSession.reveal', params: { sessionId } }),
        targetId
      )
      expect(reveal, JSON.stringify(reveal)).toMatchObject({ ok: true, result: { ok: true } })
    }
    const sourceId = await createChatOnHost(page, worktreeId)
    await revealChat(sourceId)
    const readSourceTabId = (): Promise<string | undefined> =>
      page.evaluate(
        ({ sourceId, worktreeId }) =>
          window
            .__store!.getState()
            .unifiedTabsByWorktree[worktreeId]?.find((tab) => tab.entityId === sourceId)?.id,
        { sourceId, worktreeId }
      )
    await expect.poll(readSourceTabId, { timeout: 30_000 }).toBeTruthy()
    const sourceTabId = await readSourceTabId()
    await page.locator(`[data-tab-id="${sourceTabId}"]`).first().click()
    const sourceInput = page
      .locator('[data-native-chat-root="true"]:visible')
      .getByRole('textbox')
      .last()
    const title = 'Finished chat reference source'
    await sourceInput.fill(title)
    await sourceInput.press('Enter')
    await expect(
      page
        .locator('[data-native-chat-root="true"]:visible')
        .getByText('Stub reply.', { exact: true })
    ).toBeVisible({ timeout: 30000 })
    const targetId = await createChatOnHost(page, worktreeId)
    await revealChat(targetId)
    const readTabs = () =>
      page.evaluate(
        ({ worktreeId, sourceId, targetId }) => {
          const rows = window.__store!.getState().unifiedTabsByWorktree[worktreeId] ?? []
          return {
            source: rows.find((row) => row.entityId === sourceId),
            target: rows.find((row) => row.entityId === targetId)
          }
        },
        { worktreeId, sourceId, targetId }
      )
    await expect
      .poll(
        async () => {
          const found = await readTabs()
          return Boolean(found.source && found.target)
        },
        { timeout: 30_000 }
      )
      .toBe(true)
    const tabs = await readTabs()
    if (!tabs.source || !tabs.target) {
      throw new Error('Chat tabs missing')
    }
    await page.locator(`[data-tab-id="${tabs.target.id}"]`).first().click()
    const paneKey = chatPaneKey(sourceId)
    await page.evaluate(
      ({ worktreeId, sourceTabId, paneKey, title }) => {
        const store = window.__store!
        const state = store.getState()
        store.setState({
          unifiedTabsByWorktree: {
            ...state.unifiedTabsByWorktree,
            [worktreeId]: state.unifiedTabsByWorktree[worktreeId]!.map((tab) =>
              tab.id === sourceTabId ? { ...tab, customLabel: title } : tab
            )
          }
        })
        const latest = store.getState()
        const entry = latest.agentStatusByPaneKey.get(paneKey)
        if (entry) {
          store.setState({
            agentStatusByPaneKey: latest.agentStatusByPaneKey.replace([
              [paneKey, { ...entry, structuredHostOwned: undefined, providerSession: undefined }]
            ])
          })
        }
      },
      { worktreeId, sourceTabId: tabs.source.id, paneKey, title }
    )
    const input = page.locator('[data-native-chat-root="true"]:visible').getByRole('textbox').last()
    await input.fill('Keep this existing draft. ')
    const row = page.locator('.compact-agent-row').filter({ hasText: title }).first()
    const expand = page
      .locator(
        '[data-worktree-card-active] .compact-agent-summary-button[aria-expanded="false"],[data-worktree-card-active] [data-worktree-agent-mark-stack][aria-expanded="false"]'
      )
      .first()
    await expect(row.or(expand).first()).toBeVisible()
    if (!(await row.isVisible())) {
      await expand.click()
    }
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('draggable', 'true')
    await row.dragTo(input, { sourcePosition: { x: 45, y: 10 } })
    const reference = page.locator(
      '[data-conversation-reference-drop]:visible [data-native-chat-conversation-reference]'
    )
    await expect(reference).toHaveCount(1)
    await expect(reference).toContainText(title)
    await expect(input).toContainText('Keep this existing draft.')
    const uri = await reference.getAttribute('data-native-chat-conversation-reference')
    if (!uri) {
      throw new Error('Reference URI missing')
    }
    const read = await page.evaluate(
      (reference) => window.api.aiVault.readConversationReference({ reference, limit: 10 }),
      uri
    )
    expect(read.reference.title).toBe(title)
    expect(read.reference.agent).toBe('claude')
    expect(read.messages.some((message) => message.text.includes('Stub reply.'))).toBe(true)
    const cdp = await page.context().newCDPSession(page)
    const capture = async (name: string) => {
      const modal = page.getByRole('dialog')
      if (await modal.count()) {
        await expect(modal).toHaveCSS('opacity', '1')
      }
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      const clip = await page.evaluate(() => {
        if (innerWidth < 800) {
          return { x: 0, y: 0, width: innerWidth, height: innerHeight, scale: 1 }
        }
        if (document.querySelector('[role=dialog]')) {
          return { x: innerWidth / 2 - 350, y: 70, width: 700, height: innerHeight - 148, scale: 1 }
        }
        return { x: 282, y: 45, width: 620, height: innerHeight - 117, scale: 1 }
      })
      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        clip
      })
      writeFileSync(testInfo.outputPath(`${name}.png`), Buffer.from(shot.data, 'base64'))
    }
    await capture('finished-chat-drag-reference')
    await reference.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Stub reply.')
    await dialog.getByRole('combobox', { name: 'Reference scope' }).click()
    await page.getByRole('option', { name: 'Selected text' }).click()
    const answer = dialog.getByText('Stub reply.', { exact: true })
    await answer.evaluate((el) => {
      const text = el.firstChild!
      const range = document.createRange()
      range.setStart(text, 5)
      range.setEnd(text, 10)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    await expect(dialog).toContainText('5 characters')
    await capture('02-excerpt')
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const clipped = await reference.getAttribute('data-native-chat-conversation-reference')
    if (!clipped || clipped === uri) {
      throw new Error('Missing excerpt')
    }
    const cli = async (args: string[], caller?: string) => {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !k.startsWith('ORCA_'))
      )
      const result = await runProcess({
        program: process.execPath,
        args: [path.resolve('out/cli/index.js'), 'conversation', ...args, '--json'],
        env: {
          ...env,
          ORCA_USER_DATA_PATH: userDataDir,
          ORCA_BACKGROUND_LAUNCH: '1',
          ...(caller ? { ORCA_AGENT_SESSION_ID: caller } : {})
        },
        timeoutMs: 30000
      })
      expect(result.code, result.stderr + result.stdout).toBe(0)
      return JSON.parse(result.stdout).result
    }
    expect(
      (await cli(['read', clipped, '--from', '0'])).messages.map((m: { text: string }) => m.text)
    ).toEqual(['reply'])
    expect((await cli(['search', clipped, '--query', 'Stub'])).messages).toEqual([])
    await input.press('End')
    await page.keyboard.insertText(' Check attached source')
    await input.press('Enter')
    await expect.poll(() => readFileSync(providerLog, 'utf8')).toContain('Check attached source')
    const sent = page.locator(
      '[data-native-chat-message-author="user"] [data-native-chat-conversation-reference]:visible'
    )
    await expect(sent).toContainText('Added')
    const result = await cli(['read', clipped], targetId)
    const citation = result.messages[0].citation
    expect(citation).toContain('&cite=')
    expect((await cli(['search', clipped, '--query', 'reply'], targetId)).messages[0].text).toBe(
      'reply'
    )
    writeFileSync(`${providerLog}.reply`, `Verified excerpt. ${citation}`)
    await expect(sent).toContainText('1 read', { timeout: 15000 })
    const link = page
      .locator('button[data-native-chat-conversation-reference]:visible')
      .filter({ hasText: 'Source #' })
    await expect(link).toBeVisible({ timeout: 30000 })
    await capture('03-read')
    await link.click()
    await expect(dialog.getByText('reply', { exact: true })).toBeVisible()
    await expect(dialog).not.toContainText('Stub reply.')
    await capture('04-citation')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    const directory = path.join(userDataDir, 'home', '.claude', 'projects', '-fixture')
    mkdirSync(directory, { recursive: true })
    for (let i = 0; i < 2; i++) {
      const id = randomUUID()
      writeFileSync(
        path.join(directory, `${id}.jsonl`),
        claudeTranscriptLines({
          sessionId: id,
          userText: 'RefFixture history',
          assistantText: `Saved reply ${i}`
        })
      )
    }
    await page.evaluate(() =>
      window.api.aiVault.listSessions({
        unlimited: true,
        force: true,
        executionHostScope: 'local',
        includeArchived: true,
        includeAntigravityIdeSessions: true
      })
    )
    await input.fill('@RefFixture')
    const choices = page.getByRole('option').filter({ hasText: 'RefFixture' })
    await expect(choices).toHaveCount(2, { timeout: 30000 })
    await capture('05-history')
    await input.press('Enter')
    await expect(reference).toHaveCount(1)
    await input.press('End')
    await page.keyboard.insertText(' @RefFixture')
    await choices.last().click()
    await expect(reference).toHaveCount(2)
    await capture('06-multiple')
    await reference.first().click()
    await expect(dialog).toContainText('Saved reply')
    await dialog.getByRole('combobox', { name: 'Reference scope' }).click()
    await page.getByRole('option', { name: 'Message range' }).click()
    await dialog.getByRole('spinbutton', { name: 'First message' }).fill('2')
    await dialog.getByRole('combobox', { name: 'Version' }).click()
    await page.getByRole('option', { name: 'Fixed version' }).click()
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await reference.first().click()
    await expect(dialog).toContainText('Saved reply')
    await expect(dialog.locator('[data-source-message="0"]')).toHaveCount(0)
    const absent = path.join(userDataDir, 'temporarily-disconnected')
    renameSync(directory, absent)
    try {
      await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 20000 })
      await expect(dialog).not.toContainText('Saved reply')
      await capture('07-unavailable')
    } finally {
      renameSync(absent, directory)
    }
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(dialog).toContainText('Saved reply')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await reference.last().click()
    await expect(dialog).toContainText('Saved reply')
    await dialog.getByRole('combobox', { name: 'Reference scope' }).click()
    await page.getByRole('option', { name: 'Latest turns' }).click()
    await dialog.getByRole('spinbutton', { name: 'Turns' }).fill('1')
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(readFileSync(providerLog, 'utf8').split('Check attached source')).toHaveLength(2)
    await page
      .locator('[data-conversation-reference-drop]:visible')
      .getByRole('button', { name: 'Remove conversation reference' })
      .last()
      .click()
    await expect(reference).toHaveCount(1)
    await page.reload()
    await waitForSessionReady(page)
    await revealChat(targetId)
    await page.locator(`[data-tab-id="${tabs.target.id}"]`).first().click()
    await expect(sent).toContainText('1 read', { timeout: 30000 })
    await link.click()
    await expect(dialog.getByText('reply', { exact: true })).toBeVisible()
    await capture('08-restored')
    await page.evaluate(async () => {
      await window.__store!.getState().updateSettingsOrThrow({ uiLanguage: 'zh', theme: 'dark' })
    })
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 420,
      height: 740,
      deviceScaleFactor: 1,
      mobile: false
    })
    await expect(dialog).toContainText('固定版本')
    await expect(dialog.getByText('reply', { exact: true })).toBeVisible()
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await capture('09-narrow-zh')
    const windows = await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((window) => ({
        visible: window.isVisible(),
        focused: window.isFocused()
      }))
    )
    expect(windows.every((window) => !window.visible && !window.focused)).toBe(true)
  } finally {
    await stopCapture()
  }
})

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import type { RuntimeClient } from '../runtime/client'
import { COMMAND_SPECS } from '../specs'
import { LLW_BOT_GROUP_HANDLERS } from './llw-bot-group'

const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function runCli(argv: string[], client: RuntimeClient, cwd = process.cwd()) {
  const paths = COMMAND_SPECS.flatMap(specPaths)
  const parsed = normalizeCommandPositionals(COMMAND_SPECS, parseArgs(argv, paths, COMMAND_SPECS))
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  return LLW_BOT_GROUP_HANDLERS[parsed.commandPath.join(' ')]({
    flags: parsed.flags,
    client,
    cwd,
    json: parsed.flags.get('json') === true
  })
}

function fakeClient(impl: (method: string, params?: unknown) => Promise<unknown>): RuntimeClient {
  const client = { isRemote: false, call: vi.fn(impl) }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handlers invoke only client.call.
  return client as unknown as RuntimeClient
}

describe('bot group CLI commands', () => {
  it('lists groups with resolved bot names and threads', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const client = fakeClient(async (method) =>
      method === 'bots.groups.list'
        ? {
            ok: true,
            result: {
              groups: [
                {
                  id: 'grp_1',
                  name: 'Release Team',
                  members: [{ botId: 'b1', sessionId: 'bot-group-member-1' }],
                  replyMode: { kind: 'bot', botId: 'b1' },
                  threads: [{ id: 'bot-group-thread-1', title: 'v2.0', members: [], createdAt: 1 }]
                }
              ]
            }
          }
        : { ok: true, result: { bots: [{ id: 'b1', name: 'Reviewer' }], threadReplies: true } }
    )

    await runCli(['bot', 'group', 'list'], client)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Release Team  id: grp_1'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('members: Reviewer'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('bot-group-thread-1 (v2.0)'))
  })

  it('sends messages using --text or --body-file and rejects both together', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(async (method, params) => {
      calls.push({ method, params })
      return {
        ok: true,
        result: {
          groupId: 'grp_1',
          groupName: 'Release Team',
          messageId: 'm_1',
          sequence: 4,
          wokenBots: [{ botId: 'b1', botName: 'Reviewer', operationId: 'op_1' }],
          remoteAsks: []
        }
      }
    })

    await runCli(
      ['bot', 'group', 'send', '--group', 'Release Team', '--text', '@Reviewer check', '--json'],
      client
    )
    expect(calls[0]).toEqual({
      method: 'bots.groups.workspaceSend',
      params: { group: 'Release Team', text: '@Reviewer check' }
    })

    const outRoot = join(process.cwd(), 'out')
    mkdirSync(outRoot, { recursive: true })
    const dir = mkdtempSync(join(outRoot, 'orca-bot-group-cli-'))
    tempDirs.push(dir)
    const bodyPath = join(dir, 'prompt.md')
    writeFileSync(bodyPath, 'Line 1\n@Reviewer Line 2\n', 'utf8')
    await runCli(
      [
        'bot',
        'group',
        'send',
        '--group',
        'grp_1',
        '--thread',
        'bot-group-thread-1',
        '--body-file',
        bodyPath
      ],
      client,
      dir
    )
    expect(calls[1]).toEqual({
      method: 'bots.groups.workspaceSend',
      params: {
        group: 'grp_1',
        threadId: 'bot-group-thread-1',
        text: 'Line 1\n@Reviewer Line 2\n'
      }
    })

    await expect(
      runCli(
        ['bot', 'group', 'send', '--group', 'grp_1', '--text', 'hi', '--body-file', bodyPath],
        client,
        dir
      )
    ).rejects.toThrow(/not both/i)
  })

  it('reads room messages with --limit and --before-sequence and formats replies', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(async (method, params) => {
      calls.push({ method, params })
      return {
        ok: true,
        result: {
          groupId: 'grp_1',
          groupName: 'Release Team',
          hasEarlier: true,
          messages: [
            {
              id: 'm_5',
              sequence: 5,
              author: { kind: 'owner' },
              text: '@Reviewer status?',
              createdAt: 100,
              turns: [
                {
                  botId: 'b1',
                  botName: 'Reviewer',
                  operationId: 'op_5',
                  reply: 'All green',
                  outcome: 'success'
                }
              ],
              remoteAsks: []
            }
          ]
        }
      }
    })

    await runCli(
      [
        'bot',
        'group',
        'read',
        '--group',
        'Release Team',
        '--limit',
        '10',
        '--before-sequence',
        '9'
      ],
      client
    )
    expect(calls[0]).toEqual({
      method: 'bots.groups.workspaceRead',
      params: { group: 'Release Team', limit: 10, beforeSequence: 9 }
    })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('-> Reviewer: All green'))
  })

  it('queries and updates policy flags and rejects conflicting policy options', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(async (method, params) => {
      calls.push({ method, params })
      return {
        ok: true,
        result: {
          groupId: 'grp_1',
          groupName: 'Release Team',
          allowWorkspacePosts: true,
          allowedWorkspaceIds: ['wt_a', 'wt_b'],
          updatedAt: 100
        }
      }
    })

    await runCli(['bot', 'group', 'policy', '--group', 'Release Team'], client)
    expect(calls[0]).toEqual({
      method: 'bots.groups.llwGetWorkspacePolicy',
      params: { group: 'Release Team' }
    })

    await runCli(
      [
        'bot',
        'group',
        'policy',
        '--group',
        'Release Team',
        '--allow',
        '--allow-workspace',
        'wt_a',
        '--allow-workspace',
        'wt_b'
      ],
      client
    )
    expect(calls[1]).toEqual({
      method: 'bots.groups.llwSetWorkspacePolicy',
      params: {
        group: 'Release Team',
        allowWorkspacePosts: true,
        allowedWorkspaceIds: ['wt_a', 'wt_b']
      }
    })

    await expect(
      runCli(['bot', 'group', 'policy', '--group', 'Release Team', '--allow', '--deny'], client)
    ).rejects.toThrow(/not both/i)
  })

  it('proposes creating a bot group via --offer and rejects missing --offer or members', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const calls: { method: string; params: unknown }[] = []
    const client = fakeClient(async (method, params) => {
      calls.push({ method, params })
      return {
        ok: true,
        result: {
          offered: true,
          offerId: 'offer_1',
          groupName: 'Release Squad',
          memberNames: ['Reviewer', 'Deployer', 'QA'],
          existingNameConflict: false,
          message: 'Your owner now sees a card proposing bot group "Release Squad".'
        }
      }
    })

    await runCli(
      [
        'bot',
        'group',
        'create',
        '--offer',
        '--name',
        'Release Squad',
        '--members',
        'Reviewer, Deployer',
        '--member',
        'QA',
        '--reply-mode',
        'mentions'
      ],
      client
    )
    expect(calls[0]).toEqual({
      method: 'bots.groups.llwCreateOffer',
      params: {
        name: 'Release Squad',
        members: ['Reviewer', 'Deployer', 'QA'],
        replyMode: 'mentions'
      }
    })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Release Squad'))

    await expect(
      runCli(['bot', 'group', 'create', '--name', 'Release Squad', '--members', 'A,B'], client)
    ).rejects.toThrow(/--offer/i)

    await expect(
      runCli(['bot', 'group', 'create', '--offer', '--name', 'Release Squad'], client)
    ).rejects.toThrow(/--members/i)
  })
})

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND,
  LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND,
  type LlwBotGroupCreateOffer,
  type LlwChatOfferState,
  type LlwWorkspaceBotCreateOffer
} from '../../../../shared/bots/llw-chat-offers'
import type { NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import { clearLlwOfferStateCacheForTests, llwNativeChatBotCard } from './llw-bot-cards'
import { LlwBotGroupCreateOfferCard } from './LlwBotGroupCreateOfferCard'
import { LlwWorkspaceBotCreateOfferCard } from './LlwWorkspaceBotCreateOfferCard'

const mocks = vi.hoisted(() => {
  const state: {
    rpc: ReturnType<typeof vi.fn>
    bots: Bot[]
    groups: BotGroup[]
    openBotHomeTabById: ReturnType<typeof vi.fn>
    refreshBotHost: ReturnType<typeof vi.fn>
    refreshBotGroups: ReturnType<typeof vi.fn>
    openBotGroup: ReturnType<typeof vi.fn>
  } = {
    rpc: vi.fn(),
    bots: [],
    groups: [],
    openBotHomeTabById: vi.fn(async () => true),
    refreshBotHost: vi.fn(async () => undefined),
    refreshBotGroups: vi.fn(async () => undefined),
    openBotGroup: vi.fn(async () => undefined)
  }
  return state
})

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: mocks.rpc
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots,
  useHostBots: () => mocks.bots.filter((bot) => bot.hostId === 'local'),
  openBotHomeTabById: mocks.openBotHomeTabById,
  refreshBotHost: mocks.refreshBotHost,
  createBot: vi.fn()
}))

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => mocks.groups,
  refreshBotGroups: mocks.refreshBotGroups
}))

vi.mock('@/lib/bot-group-catalog', () => ({
  openBotGroup: mocks.openBotGroup
}))

vi.mock('@/lib/bot-host-status', () => ({
  botHostHas: () => true
}))

vi.mock('../bots/use-paired-server-client-mentions', () => ({
  useOwnInstallation: () => null
}))

vi.mock('../bots/NewBotDialog', () => ({
  NewBotDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="new-bot-dialog">Edit dialog</div> : null
}))

const sampleBotOffer: LlwWorkspaceBotCreateOffer = {
  offerId: 'offer-bot-1',
  workspaceId: 'wt-1',
  proposal: {
    name: 'Release Buddy',
    purpose: 'Coordinates release verification.',
    agent: 'codex',
    watches: 'Release branches'
  },
  offeredAt: 100
}

const sampleGroupOffer: LlwBotGroupCreateOffer = {
  offerId: 'offer-group-1',
  sourceKind: 'workspace',
  name: 'Release Squad',
  members: [
    { botId: 'bot-a', name: 'Alpha', agent: 'claude' },
    { botId: 'bot-b', name: 'Beta', agent: 'codex' }
  ],
  replyMode: { kind: 'mentions' },
  offeredAt: 200
}

describe('LLW desktop approval cards', () => {
  beforeEach(() => {
    clearLlwOfferStateCacheForTests()
    mocks.rpc.mockReset()
    mocks.openBotHomeTabById.mockClear()
    mocks.refreshBotHost.mockClear()
    mocks.refreshBotGroups.mockClear()
    mocks.openBotGroup.mockClear()
    mocks.bots = [
      makeTestBot({ id: 'bot-a', name: 'Alpha', agent: 'claude', hostId: 'local' }),
      makeTestBot({ id: 'bot-b', name: 'Beta', agent: 'codex', hostId: 'local' })
    ]
    mocks.groups = []
  })

  afterEach(() => {
    cleanup()
  })

  it('ignores non-LLW status blocks and matches LLW providerFrame blocks', () => {
    const plain: NativeChatTextBlock = { type: 'text', text: 'Ordinary notice' }
    expect(llwNativeChatBotCard(plain, 'm1')).toBeNull()

    const botFrame: NativeChatTextBlock = {
      type: 'text',
      text: 'fallback',
      providerFrame: {
        provider: 'orca',
        kind: LLW_WORKSPACE_BOT_CREATE_OFFER_FRAME_KIND,
        payload: {
          head: JSON.stringify(sampleBotOffer),
          truncated: false,
          byteLength: 100,
          digest: 'sha256:test-bot'
        }
      }
    }
    expect(llwNativeChatBotCard(botFrame, 'm2')).not.toBeNull()

    const groupFrame: NativeChatTextBlock = {
      type: 'text',
      text: 'fallback',
      providerFrame: {
        provider: 'orca',
        kind: LLW_BOT_GROUP_CREATE_OFFER_FRAME_KIND,
        payload: {
          head: JSON.stringify(sampleGroupOffer),
          truncated: false,
          byteLength: 100,
          digest: 'sha256:test-group'
        }
      }
    }
    expect(llwNativeChatBotCard(groupFrame, 'm3')).not.toBeNull()
  })

  it('renders workspace bot offer card, creates bot, opens it, and handles name collision & dismiss', async () => {
    const createdBot = makeTestBot({
      id: 'bot-created-1',
      name: 'Release Buddy',
      agent: 'codex',
      hostId: 'local'
    })
    const createdState: LlwChatOfferState = {
      offerId: sampleBotOffer.offerId,
      kind: 'workspace-bot-create',
      status: 'created',
      targetId: createdBot.id,
      targetName: createdBot.name,
      updatedAt: 300
    }
    mocks.rpc.mockImplementation(async (_target, method) => {
      if (method === 'bots.llwOfferGetStates') {
        return { states: {} }
      }
      if (method === 'bots.llwOfferAcceptBot') {
        mocks.bots = [...mocks.bots, createdBot]
        return { bot: createdBot, state: createdState, alreadyCreated: false }
      }
      throw new Error(`Unexpected RPC ${String(method)}`)
    })

    render(<LlwWorkspaceBotCreateOfferCard offer={sampleBotOffer} messageId="msg-1" />)
    expect(screen.getByText('Release Buddy')).toBeTruthy()
    expect(screen.getByText('Coordinates release verification.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Create bot' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Open/i })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: /Open/i }))
    expect(mocks.openBotHomeTabById).toHaveBeenCalledWith({
      hostId: 'local',
      id: createdBot.id
    })

    cleanup()
    clearLlwOfferStateCacheForTests()
    // Name collision shows Rename button instead of Create bot.
    mocks.bots = [
      makeTestBot({ id: 'existing', name: 'Release Buddy', agent: 'claude', hostId: 'local' })
    ]
    mocks.rpc.mockResolvedValue({ states: {} })
    render(<LlwWorkspaceBotCreateOfferCard offer={sampleBotOffer} messageId="msg-2" />)
    expect(screen.getByText(/already exists/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy()
  })

  it('renders bot group offer card, creates group, handles missing member warning and dismiss', async () => {
    const createdGroup: BotGroup = {
      id: 'grp-new-1',
      name: 'Release Squad',
      hostId: 'local',
      revision: 1,
      folderWorkspaceId: 'folder-grp-1',
      folder: '/tmp/grp-1',
      members: [
        { botId: 'bot-a', sessionId: 'bot-group-member-1' },
        { botId: 'bot-b', sessionId: 'bot-group-member-2' }
      ],
      replyMode: { kind: 'mentions' },
      createdAt: 500
    }
    const createdState: LlwChatOfferState = {
      offerId: sampleGroupOffer.offerId,
      kind: 'bot-group-create',
      status: 'created',
      targetId: createdGroup.id,
      targetName: createdGroup.name,
      updatedAt: 500
    }
    mocks.rpc.mockImplementation(async (_target, method) => {
      if (method === 'bots.llwOfferGetStates') {
        return { states: {} }
      }
      if (method === 'bots.groups.llwAcceptOffer') {
        mocks.groups = [createdGroup]
        return { group: createdGroup, state: createdState, alreadyCreated: false }
      }
      if (method === 'bots.llwOfferDismiss') {
        return {
          state: {
            offerId: sampleGroupOffer.offerId,
            kind: 'bot-group-create',
            status: 'dismissed',
            updatedAt: 600
          }
        }
      }
      throw new Error(`Unexpected RPC ${String(method)}`)
    })

    render(<LlwBotGroupCreateOfferCard offer={sampleGroupOffer} messageId="gmsg-1" />)
    expect(screen.getByText('Release Squad')).toBeTruthy()
    expect(screen.getByText('Mentions only')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Open group/i })).toBeTruthy()
    })
    expect(mocks.refreshBotGroups).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Open group/i }))
    expect(mocks.openBotGroup).toHaveBeenCalledWith(createdGroup)

    // Missing member disables Create group and allows Not now (dismiss).
    cleanup()
    clearLlwOfferStateCacheForTests()
    mocks.bots = [mocks.bots[0]]
    mocks.groups = []
    render(<LlwBotGroupCreateOfferCard offer={sampleGroupOffer} messageId="gmsg-2" />)
    expect(screen.getByText(/Missing bot\(s\): Beta/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create group' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    await waitFor(() => {
      expect(screen.getByText('Dismissed')).toBeTruthy()
    })
  })
})

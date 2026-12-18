import { describe, expect, it } from 'vitest'
import {
  botGroupMentionContextLines,
  botGroupMentionLabel,
  botGroupMentionsAt,
  botGroupMentionToken,
  botGroupMentionTokens,
  formatBotGroupReplyMode,
  mergeOrcaMentionContext,
  splitBotGroupMentions,
  uniqueBotGroupMentions
} from './llw-bot-group-mention-context'

describe('llw-bot-group-mention-context', () => {
  it('formats, escapes, parses, and splits bot group mention tokens linearly', () => {
    const cjk = botGroupMentionToken({
      id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a',
      name: '论文协作群'
    })
    const escaped = botGroupMentionToken({ id: 'grp_2', name: 'Ops [v1]\\Team' })
    expect(cjk).toBe('[Bot Group: 论文协作群](bot-group:5715048e-59c0-4e6c-9cad-b3316df1ae7a)')
    expect(escaped).toBe('[Bot Group: Ops \\[v1\\]\\\\Team](bot-group:grp_2)')

    const text = `请去 ${cjk} 协调，另外看 ${escaped} 和 ${cjk}`
    expect(botGroupMentionsAt(text)).toHaveLength(3)
    expect(botGroupMentionTokens(text)).toEqual([
      { id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a', name: '论文协作群' },
      { id: 'grp_2', name: 'Ops [v1]\\Team' },
      { id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a', name: '论文协作群' }
    ])
    expect(uniqueBotGroupMentions(text)).toEqual([
      { id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a', name: '论文协作群' },
      { id: 'grp_2', name: 'Ops [v1]\\Team' }
    ])
    expect(splitBotGroupMentions(text)).toEqual([
      '请去 ',
      { id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a', name: '论文协作群' },
      ' 协调，另外看 ',
      { id: 'grp_2', name: 'Ops [v1]\\Team' },
      ' 和 ',
      { id: '5715048e-59c0-4e6c-9cad-b3316df1ae7a', name: '论文协作群' }
    ])
    expect(botGroupMentionLabel({ name: '论文协作群' })).toBe('@论文协作群')
  })

  it('ignores malformed, newline-containing, empty-name, or non-group tokens without backtracking', () => {
    const malformed = [
      '[Bot Group: ](bot-group:g1)',
      '[Bot Group: Line1\nLine2](bot-group:g1)',
      '[Bot Group: Bad](bot-group:g1 with space)',
      '[Bot Group: Bad](bot:g1)',
      '[Bot: Single](bot:b1)',
      '[Bot Group: '.repeat(500)
    ].join(' ')
    expect(botGroupMentionTokens(malformed)).toEqual([])
  })

  it('builds allowed, disabled, and deleted context lines and merges cleanly with single-bot context', () => {
    const botNames = new Map([
      ['b1', 'Architect'],
      ['b2', 'Reviewer']
    ])
    expect(formatBotGroupReplyMode({ replyMode: { kind: 'all' } }, botNames)).toContain('all')
    expect(formatBotGroupReplyMode({ replyMode: { kind: 'mentions' } }, botNames)).toContain(
      '@mentioned'
    )
    expect(
      formatBotGroupReplyMode({ replyMode: { kind: 'bot', botId: 'b1' } }, botNames)
    ).toContain('Architect')

    const lines = botGroupMentionContextLines([
      {
        status: 'allowed',
        id: 'grp_1',
        name: '论文协作群',
        memberNames: ['Architect', 'Reviewer'],
        replyModeText: 'default responder Architect'
      },
      {
        status: 'disabled',
        id: 'grp_2',
        name: 'Locked',
        reason: 'workspace posts are disabled'
      },
      {
        status: 'deleted',
        id: 'grp_3',
        name: 'Old Group'
      }
    ])
    expect(lines[0]).toContain('orca bot group send --group grp_1 --text')
    expect(lines[0]).toContain('orca bot group read --group grp_1')
    expect(lines[0]).toContain('Architect, Reviewer')
    expect(lines[1]).toContain('disabled')
    expect(lines[1]).not.toContain('orca bot group send')
    expect(lines[2]).toContain('no longer exists')
    expect(lines[2]).not.toContain('orca bot group send')

    expect(mergeOrcaMentionContext(null, lines)).toBe(
      `<orca_context>${lines.join('\n')}</orca_context>`
    )
    expect(
      mergeOrcaMentionContext('<orca_context>Single bot line</orca_context>', [lines[0]])
    ).toBe(`<orca_context>Single bot line\n${lines[0]}</orca_context>`)
    expect(mergeOrcaMentionContext('<orca_context>Only bot</orca_context>', [])).toBe(
      '<orca_context>Only bot</orca_context>'
    )
  })
})

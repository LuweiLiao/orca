import { describe, expect, it } from 'vitest'
import { reconcileAgentChoiceArgs } from '../../../agent-launch/choices/agent-choice-reconciliation'
import { checkAgentLaunchModelPreferences } from '../../../agent-launch/choices/agent-launch-model-preferences'
import { resolveAgentSessionOptionLaunch } from '../launch/agent-session-option-launch'
import { ANTIGRAVITY_EFFORT_LEVELS } from './agent-session-option-catalog-antigravity'

describe('ANTIGRAVITY_SESSION_OPTION_CATALOG effort levels', () => {
  it('accepts every ANTIGRAVITY_EFFORT_LEVELS value in launch preferences and refuses unknown levels', () => {
    for (const effort of ANTIGRAVITY_EFFORT_LEVELS) {
      expect(
        checkAgentLaunchModelPreferences({
          agent: 'antigravity',
          model: 'gemini-4-neon',
          effort
        })
      ).toEqual({ preferences: { model: 'gemini-4-neon', effort } })
    }

    for (const invalid of ['extra', 'turbo']) {
      const rejected = checkAgentLaunchModelPreferences({
        agent: 'antigravity',
        model: 'gemini-4-neon',
        effort: invalid
      })
      expect(rejected).toEqual({
        refusal: {
          code: 'invalid_argument',
          message: `Agent antigravity model gemini-4-neon does not support effort ${invalid}.`
        }
      })
    }
  })

  it('compiles --effort xhigh for family and conflicting leveled models', () => {
    const family = resolveAgentSessionOptionLaunch(
      'antigravity',
      { model: 'gemini-4-neon', effort: 'xhigh' },
      [],
      false
    )
    expect(family.args).toEqual(['--model', 'gemini-4-neon', '--effort', 'xhigh'])
    expect(family.appliedValues).toEqual({ model: 'gemini-4-neon', effort: 'xhigh' })

    const leveled = resolveAgentSessionOptionLaunch(
      'antigravity',
      { model: 'gemini-4-neon-high', effort: 'xhigh' },
      [],
      false
    )
    expect(leveled.args).toEqual(['--model', 'gemini-4-neon', '--effort', 'xhigh'])
    expect(leveled.appliedValues).toEqual({ model: 'gemini-4-neon-high', effort: 'xhigh' })
  })

  it('lifts valid xhigh effort flags in reconcileAgentChoiceArgs without lifting unknown values', () => {
    for (const userArgs of ['-effort=xhigh', '--effort xhigh']) {
      expect(
        reconcileAgentChoiceArgs({
          agent: 'antigravity',
          userArgs,
          choices: {},
          mode: 'arguments-edit',
          keys: new Set(['effort'])
        })
      ).toEqual({
        userArgs: '',
        choices: { options: { effort: 'xhigh' } }
      })
    }

    expect(
      reconcileAgentChoiceArgs({
        agent: 'antigravity',
        userArgs: '--effort extra',
        choices: {},
        mode: 'arguments-edit',
        keys: new Set(['effort'])
      })
    ).toEqual({
      userArgs: '--effort extra',
      choices: {}
    })
  })
})

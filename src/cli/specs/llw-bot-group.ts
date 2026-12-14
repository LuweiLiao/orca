import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const LLW_BOT_GROUP_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'group', 'list'],
    summary: 'List bot groups on this computer, including members, reply mode, and threads',
    usage: 'orca bot group list [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Lists local bot groups with their IDs, member bots, reply mode, and thread IDs.',
      'Use a group name or ID with `orca bot group send --group <name|id>`.'
    ]
  },
  {
    path: ['bot', 'group', 'send'],
    summary: 'Post a message to a bot group room from a local owner Workspace Chat',
    usage:
      'orca bot group send --group <name|id> [--thread <threadId>] (--text <text> | --body-file <path|->) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'group', 'thread', 'text', 'body-file'],
    examples: [
      'orca bot group send --group "Release Team" --text "@Reviewer check PR #42"',
      'orca bot group send --group grp_123 --body-file -'
    ],
    notes: [
      'Allowed only from a verified local owner Workspace Chat (plain terminals, workers, bots, and remote clients are rejected).',
      'Posts directly into the group room and resolves @mentions, @everyone, and the group reply mode.',
      'For multiline text, pass --body-file <path> or --body-file - for stdin.'
    ]
  },
  {
    path: ['bot', 'group', 'read'],
    summary: 'Read recent messages and member replies from a bot group room',
    usage:
      'orca bot group read --group <name|id> [--thread <threadId>] [--limit <n>] [--before-sequence <seq>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'group', 'thread', 'limit', 'before-sequence'],
    examples: ['orca bot group read --group "Release Team" --limit 10 --json'],
    notes: [
      'Allowed only from a verified local owner Workspace Chat when the group allows workspace access.',
      'Pass --before-sequence <seq> to page older room messages.'
    ]
  },
  {
    path: ['bot', 'group', 'policy'],
    summary: 'View or update workspace chat access policy for a bot group',
    usage:
      'orca bot group policy --group <name|id> [--allow | --deny] [--allow-workspace <id>...] [--clear-workspaces] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'group',
      'allow',
      'deny',
      'allow-workspace',
      'clear-workspaces'
    ],
    booleanFlags: ['allow', 'deny', 'clear-workspaces'],
    repeatableFlags: ['allow-workspace'],
    examples: [
      'orca bot group policy --group "Release Team"',
      'orca bot group policy --group "Release Team" --deny',
      'orca bot group policy --group "Release Team" --allow --allow-workspace wt_123'
    ],
    notes: [
      'Run without write flags to inspect the current policy (workspace access is allowed by default).',
      'Modifying the policy requires running from your own local terminal (agents inside chats or workers are blocked).'
    ]
  },
  {
    path: ['bot', 'group', 'create'],
    summary: 'Propose creating a new bot group via an owner approval card in chat',
    usage:
      'orca bot group create --offer --name <name> (--members <bot1,bot2,...> | --member <bot>...) [--reply-mode <bot:<name>|all|mentions>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'offer', 'name', 'members', 'member', 'reply-mode'],
    booleanFlags: ['offer'],
    repeatableFlags: ['member'],
    examples: [
      'orca bot group create --offer --name "Release Team" --members "Reviewer,Deployer"',
      'orca bot group create --offer --name "Triage" --member Alice --member Bob --reply-mode mentions'
    ],
    notes: [
      'Requires --offer: shows an interactive approval card on desktop (readable summary on mobile); nothing is created until the owner approves.',
      'Allowed from a local owner Workspace Chat or a local Bot Home/task chat (group rooms, workers, and plain terminals are rejected).'
    ]
  }
]

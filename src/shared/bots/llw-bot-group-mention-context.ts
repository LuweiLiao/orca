// A bot group picked under `@` in a local owner workspace chat: serialized as
// `[Bot Group: <name>](bot-group:<groupId>)`, parsed linearly without regex backtracking,
// and expanded into `<orca_context>` guidance only for eligible local workspace chats.
import type { BotGroup } from './groups/bot-group'

export const BOT_GROUP_MENTION_PREFIX = 'bot-group:'

const TOKEN_HEAD = '[Bot Group: '
const TOKEN_MID = `](${BOT_GROUP_MENTION_PREFIX}`

export type BotGroupMention = {
  name: string
  id: string
}

export type BotGroupMentionSpan = BotGroupMention & {
  start: number
  end: number
}

export type BotGroupMentionContextEntry =
  | {
      status: 'allowed'
      id: string
      name: string
      memberNames: readonly string[]
      replyModeText: string
    }
  | {
      status: 'disabled'
      id: string
      name: string
      reason: string
    }
  | {
      status: 'deleted'
      id: string
      name: string
    }

const escapeName = (name: string): string => name.replace(/[\\[\]]/g, '\\$&')

function isGroupIdChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 45 || // -
    code === 95 // _
  )
}

/** What picking a bot group puts in a local workspace chat draft. */
export function botGroupMentionToken(group: Pick<BotGroup, 'id' | 'name'>): string {
  return `${TOKEN_HEAD}${escapeName(group.name)}${TOKEN_MID}${group.id})`
}

/** How a picked bot group mention reads as plain text. */
export function botGroupMentionLabel({ name }: Pick<BotGroupMention, 'name'>): string {
  return `@${name}`
}

/** Linear scan for `[Bot Group: <escaped-name>](bot-group:<id>)` tokens; never backtracks. */
export function botGroupMentionsAt(text: string): BotGroupMentionSpan[] {
  const found: BotGroupMentionSpan[] = []
  let cursor = 0
  while (cursor < text.length) {
    const start = text.indexOf(TOKEN_HEAD, cursor)
    if (start === -1) {
      break
    }
    let pos = start + TOKEN_HEAD.length
    let name = ''
    let closedName = false
    while (pos < text.length) {
      const ch = text[pos]
      if (ch === '\n' || ch === '\r') {
        break
      }
      if (ch === '\\') {
        if (pos + 1 >= text.length) {
          break
        }
        const next = text[pos + 1]
        if (next === '\\' || next === '[' || next === ']') {
          name += next
          pos += 2
          continue
        }
        break
      }
      if (ch === '[') {
        break
      }
      if (ch === ']') {
        closedName = true
        break
      }
      name += ch
      pos += 1
    }
    if (!closedName || name.length === 0 || !text.startsWith(TOKEN_MID, pos)) {
      cursor = start + TOKEN_HEAD.length
      continue
    }
    const idStart = pos + TOKEN_MID.length
    let idEnd = idStart
    while (idEnd < text.length && isGroupIdChar(text.charCodeAt(idEnd))) {
      idEnd += 1
    }
    if (idEnd === idStart || text[idEnd] !== ')') {
      cursor = start + TOKEN_HEAD.length
      continue
    }
    found.push({
      name,
      id: text.slice(idStart, idEnd),
      start,
      end: idEnd + 1
    })
    cursor = idEnd + 1
  }
  return found
}

/** Splits `text` at each bot group token into alternating strings and parsed mentions. */
export function splitBotGroupMentions(text: string): (string | BotGroupMention)[] {
  const parts: (string | BotGroupMention)[] = []
  let start = 0
  for (const { start: from, end, name, id } of botGroupMentionsAt(text)) {
    if (from > start) {
      parts.push(text.slice(start, from))
    }
    parts.push({ name, id })
    start = end
  }
  if (start < text.length) {
    parts.push(text.slice(start))
  }
  return parts
}

/** Each bot group token in `text`, in order of appearance. */
export function botGroupMentionTokens(text: string): BotGroupMention[] {
  return botGroupMentionsAt(text).map(({ name, id }) => ({ name, id }))
}

/** Deduplicated bot group mentions in first-appearance order. */
export function uniqueBotGroupMentions(text: string): BotGroupMention[] {
  const seen = new Set<string>()
  const unique: BotGroupMention[] = []
  for (const mention of botGroupMentionTokens(text)) {
    if (!seen.has(mention.id)) {
      seen.add(mention.id)
      unique.push(mention)
    }
  }
  return unique
}

// Keep user/group names to one inert prose line so they cannot close `<orca_context>`.
function inert(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function formatBotGroupReplyMode(
  group: Pick<BotGroup, 'replyMode'>,
  botNames: ReadonlyMap<string, string>
): string {
  if (group.replyMode.kind === 'all') {
    return 'all members reply'
  }
  if (group.replyMode.kind === 'mentions') {
    return 'only @mentioned members reply'
  }
  const responder = botNames.get(group.replyMode.botId) ?? group.replyMode.botId
  return `default responder ${responder} (unless specific members or @everyone are @mentioned)`
}

/** Builds per-group `<orca_context>` lines for an eligible local owner workspace chat. */
export function botGroupMentionContextLines(
  entries: readonly BotGroupMentionContextEntry[]
): string[] {
  return entries.map((entry) => {
    const shown = inert(entry.name)
    const id = /^[\w-]+$/.test(entry.id) ? entry.id : inert(entry.id)
    if (entry.status === 'deleted') {
      return `${shown} is a referenced Orca bot group (id: ${id}), but it no longer exists on this computer. Don't try to post to it; tell the user.`
    }
    if (entry.status === 'disabled') {
      return `${shown} is a local Orca bot group (id: ${id}), but workspace chat access is disabled for this workspace (${inert(entry.reason)}). Don't try to post to it; tell the user.`
    }
    const members =
      entry.memberNames.length > 0 ? entry.memberNames.map(inert).join(', ') : '(no members)'
    const replyMode = inert(entry.replyModeText)
    return `${shown} is a local Orca bot group (id: ${id}; members: ${members}; reply mode: ${replyMode}). To post to it, run \`orca bot group send --group ${id} --text '…'\` (include \`@<member name>\` or \`@everyone\` in \`--text\` when you want specific members or all members to wake up) and read replies with \`orca bot group read --group ${id}\`. Don't post unless asked.`
  })
}

const CONTEXT_OPEN = '<orca_context>'
const CONTEXT_CLOSE = '</orca_context>'

/** Merges bot group context lines into an existing `<orca_context>` block (or wraps them alone). */
export function mergeOrcaMentionContext(
  botContext: string | null,
  groupLines: readonly string[]
): string | null {
  if (groupLines.length === 0) {
    return botContext
  }
  const joined = groupLines.join('\n')
  if (!botContext) {
    return `${CONTEXT_OPEN}${joined}${CONTEXT_CLOSE}`
  }
  if (botContext.startsWith(CONTEXT_OPEN) && botContext.endsWith(CONTEXT_CLOSE)) {
    const inner = botContext.slice(CONTEXT_OPEN.length, -CONTEXT_CLOSE.length)
    return `${CONTEXT_OPEN}${inner}\n${joined}${CONTEXT_CLOSE}`
  }
  return `${botContext}\n${CONTEXT_OPEN}${joined}${CONTEXT_CLOSE}`
}

import Database from '../sqlite/sync-database'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'

export type LlwBotGroupPolicyRecord = {
  groupId: string
  allowWorkspacePosts: boolean
  allowedWorkspaceIds: string[] | null
  updatedAt: number | null
}

export type LlwBotGroupPolicyPatch = {
  allowWorkspacePosts?: boolean
  allowedWorkspaceIds?: readonly string[] | null
}

type PolicyDbRow = {
  group_id: unknown
  allow_workspace_posts: unknown
  allowed_workspace_ids: unknown
  updated_at: unknown
}

function isPolicyDbRow(value: unknown): value is PolicyDbRow {
  return (
    typeof value === 'object' &&
    value !== null &&
    'group_id' in value &&
    'allow_workspace_posts' in value &&
    'allowed_workspace_ids' in value &&
    'updated_at' in value
  )
}

function rawDatabase(source: OrchestrationDb | Database.Database): Database.Database {
  return source instanceof Database ? source : source.db
}

function normalizeWorkspaceIds(ids: readonly string[] | null | undefined): string[] | null {
  if (!ids) {
    return null
  }
  const unique = [...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0))]
  return unique.length > 0 ? unique : null
}

function parseStoredWorkspaceIds(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return null
    }
    const ids = parsed.filter((entry): entry is string => typeof entry === 'string')
    return normalizeWorkspaceIds(ids)
  } catch {
    return null
  }
}

/** Side-table policy store for LLW workspace access to bot groups; keeps upstream bot_groups schema untouched. */
export class LlwBotGroupPolicyStore {
  private readonly db: Database.Database

  constructor(source: OrchestrationDb | Database.Database) {
    this.db = rawDatabase(source)
    this.db.exec(`CREATE TABLE IF NOT EXISTS llw_bot_group_policy (
      group_id TEXT PRIMARY KEY,
      allow_workspace_posts INTEGER NOT NULL DEFAULT 1,
      allowed_workspace_ids TEXT,
      updated_at INTEGER NOT NULL
    );`)
  }

  get(groupId: string): LlwBotGroupPolicyRecord {
    const row = this.db
      .prepare(
        'SELECT group_id, allow_workspace_posts, allowed_workspace_ids, updated_at FROM llw_bot_group_policy WHERE group_id = ?'
      )
      .get(groupId)
    if (!isPolicyDbRow(row)) {
      return {
        groupId,
        allowWorkspacePosts: true,
        allowedWorkspaceIds: null,
        updatedAt: null
      }
    }
    return {
      groupId: String(row.group_id),
      allowWorkspacePosts: Number(row.allow_workspace_posts) !== 0,
      allowedWorkspaceIds: parseStoredWorkspaceIds(row.allowed_workspace_ids),
      updatedAt: typeof row.updated_at === 'number' ? row.updated_at : Number(row.updated_at)
    }
  }

  set(groupId: string, patch: LlwBotGroupPolicyPatch, now = Date.now()): LlwBotGroupPolicyRecord {
    const current = this.get(groupId)
    const allowWorkspacePosts = patch.allowWorkspacePosts ?? current.allowWorkspacePosts
    const allowedWorkspaceIds =
      patch.allowedWorkspaceIds === undefined
        ? current.allowedWorkspaceIds
        : normalizeWorkspaceIds(patch.allowedWorkspaceIds)
    this.db
      .prepare(
        `INSERT INTO llw_bot_group_policy (group_id, allow_workspace_posts, allowed_workspace_ids, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET
           allow_workspace_posts = excluded.allow_workspace_posts,
           allowed_workspace_ids = excluded.allowed_workspace_ids,
           updated_at = excluded.updated_at`
      )
      .run(
        groupId,
        allowWorkspacePosts ? 1 : 0,
        allowedWorkspaceIds ? JSON.stringify(allowedWorkspaceIds) : null,
        now
      )
    return {
      groupId,
      allowWorkspacePosts,
      allowedWorkspaceIds,
      updatedAt: now
    }
  }

  assertWorkspaceAllowed(group: { id: string; name: string }, workspaceId: string): void {
    const policy = this.get(group.id)
    if (!policy.allowWorkspacePosts) {
      throw new OrchestrationError(
        'forbidden',
        `Workspace chat access to bot group "${group.name}" is disabled. To re-enable it, run \`orca bot group policy --group ${JSON.stringify(group.id)} --allow\` from your local terminal.`,
        { effectsApplied: false }
      )
    }
    if (policy.allowedWorkspaceIds !== null && !policy.allowedWorkspaceIds.includes(workspaceId)) {
      throw new OrchestrationError(
        'forbidden',
        `Workspace "${workspaceId}" is not in the allowed workspace list for bot group "${group.name}".`,
        { effectsApplied: false }
      )
    }
  }
}

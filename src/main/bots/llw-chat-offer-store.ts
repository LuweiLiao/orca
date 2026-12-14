import type {
  LlwChatOfferKind,
  LlwChatOfferState,
  LlwChatOfferStatus
} from '../../shared/bots/llw-chat-offers'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

type LlwChatOfferRow = {
  offer_id: string
  kind: string
  status: string
  target_id: string | null
  target_name: string | null
  payload_json: string | null
  created_at: number
  updated_at: number
}

export type LlwChatOfferStoredRecord = LlwChatOfferState & {
  payloadJson: string | null
  createdAt: number
}

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS llw_chat_offer_states (
    offer_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    target_id TEXT,
    target_name TEXT,
    payload_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`

const offerQueues = new Map<string, Promise<void>>()

/** Serializes concurrent accept/dismiss calls on the same offerId to prevent double creation. */
export function runLlwOfferSerialized<T>(offerId: string, work: () => Promise<T>): Promise<T> {
  return runKeyedSerializedOperation(offerQueues, offerId, work)
}

function isOfferKind(value: string): value is LlwChatOfferKind {
  return value === 'workspace-bot-create' || value === 'bot-group-create'
}

function isOfferStatus(value: string): value is LlwChatOfferStatus {
  return value === 'open' || value === 'created' || value === 'dismissed'
}

function rowToRecord(row: LlwChatOfferRow): LlwChatOfferStoredRecord | null {
  if (!isOfferKind(row.kind) || !isOfferStatus(row.status)) {
    return null
  }
  return {
    offerId: row.offer_id,
    kind: row.kind,
    status: row.status,
    ...(row.target_id ? { targetId: row.target_id } : {}),
    ...(row.target_name ? { targetName: row.target_name } : {}),
    payloadJson: row.payload_json,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function toPublicOfferState(record: LlwChatOfferStoredRecord): LlwChatOfferState {
  return {
    offerId: record.offerId,
    kind: record.kind,
    status: record.status,
    ...(record.targetId ? { targetId: record.targetId } : {}),
    ...(record.targetName ? { targetName: record.targetName } : {}),
    updatedAt: record.updatedAt
  }
}

/** Independent side-table store for LLW approval card states (zero upstream schema edits). */
export class LlwChatOfferStore {
  constructor(private readonly db: OrchestrationDb) {
    this.db.db.exec(CREATE_TABLE_SQL)
  }

  createOpen(input: {
    offerId: string
    kind: LlwChatOfferKind
    payloadJson: string
    now?: number
  }): LlwChatOfferStoredRecord {
    const now = input.now ?? Date.now()
    this.db.db
      .prepare(
        `INSERT INTO llw_chat_offer_states
           (offer_id, kind, status, target_id, target_name, payload_json, created_at, updated_at)
         VALUES (?, ?, 'open', NULL, NULL, ?, ?, ?)`
      )
      .run(input.offerId, input.kind, input.payloadJson, now, now)
    return {
      offerId: input.offerId,
      kind: input.kind,
      status: 'open',
      payloadJson: input.payloadJson,
      createdAt: now,
      updatedAt: now
    }
  }

  get(offerId: string): LlwChatOfferStoredRecord | null {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: row shape matches llw_chat_offer_states columns
    const row = this.db.db
      .prepare(
        `SELECT offer_id, kind, status, target_id, target_name, payload_json, created_at, updated_at
         FROM llw_chat_offer_states
         WHERE offer_id = ?`
      )
      .get(offerId) as LlwChatOfferRow | undefined
    return row ? rowToRecord(row) : null
  }

  getStates(offerIds: readonly string[]): Record<string, LlwChatOfferState> {
    const unique = [...new Set(offerIds.filter((id) => id.length > 0))]
    if (unique.length === 0) {
      return {}
    }
    const placeholders = unique.map(() => '?').join(', ')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: row shape matches llw_chat_offer_states columns
    const rows = this.db.db
      .prepare(
        `SELECT offer_id, kind, status, target_id, target_name, payload_json, created_at, updated_at
         FROM llw_chat_offer_states
         WHERE offer_id IN (${placeholders})`
      )
      .all(...unique) as LlwChatOfferRow[]
    const states: Record<string, LlwChatOfferState> = {}
    for (const row of rows) {
      const record = rowToRecord(row)
      if (record) {
        states[record.offerId] = toPublicOfferState(record)
      }
    }
    return states
  }

  markCreated(
    offerId: string,
    targetId: string,
    targetName: string,
    now = Date.now()
  ): LlwChatOfferState {
    this.db.db
      .prepare(
        `UPDATE llw_chat_offer_states
         SET status = 'created', target_id = ?, target_name = ?, updated_at = ?
         WHERE offer_id = ?`
      )
      .run(targetId, targetName, now, offerId)
    const updated = this.get(offerId)
    if (!updated) {
      throw new Error(`Offer ${offerId} not found`)
    }
    return toPublicOfferState(updated)
  }

  markDismissed(offerId: string, now = Date.now()): LlwChatOfferState {
    this.db.db
      .prepare(
        `UPDATE llw_chat_offer_states
         SET status = 'dismissed', updated_at = ?
         WHERE offer_id = ?`
      )
      .run(now, offerId)
    const updated = this.get(offerId)
    if (!updated) {
      throw new Error(`Offer ${offerId} not found`)
    }
    return toPublicOfferState(updated)
  }
}

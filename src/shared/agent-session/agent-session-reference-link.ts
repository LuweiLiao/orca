import * as z from 'zod'
import { isAgentSessionId } from './lifecycle/agent-session-record'
import { SessionId } from '../rpc-contract/structured-agent-session/structured-agent-session-identifiers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Hosts that record which conversations a person's sent messages referenced. */
export const AGENT_SESSION_REFERENCES_RUNTIME_CAPABILITY = 'agent-session.references.v1' as const

/**
 * One conversation reference a person sent into a chat, recorded when the host accepted the
 * message: the message, not a drawn line, is what the agent actually read.
 */
export type AgentSessionReferenceLink = {
  targetSessionId: string
  /** The journal id of the message that carried the reference. */
  messageId: string
  /** Zero-based place of that message among the chat's messages when it was sent. */
  messageIndex: number
  referenceUri: string
  title: string
  /** Null when the source is on another host or its reference is not stored here. */
  source: { sessionId: string; workspaceId: string } | null
  /** How many source messages a snapshot reference reads; null when it reads live. */
  sourceMessageCount: number | null
  createdAt: number
}

/** A chat at either end of a reference link, as its host describes it. */
export type AgentSessionReferenceSession = {
  sessionId: string
  agent: string
  workspaceId: string
  title: string | null
}

export const ReferencesParams = lazyZodSchema(() =>
  z.object({ sessionIds: z.array(SessionId).max(2048).optional() }).strict()
)

const ReferenceLinkSchema = lazyZodSchema(() =>
  z.object({
    targetSessionId: z.string().refine(isAgentSessionId),
    messageId: z.string().min(1).max(512),
    messageIndex: z.number().int().nonnegative(),
    referenceUri: z.string().min(1).max(8192),
    title: z.string().min(1).max(1024),
    source: z
      .object({
        sessionId: z.string().refine(isAgentSessionId),
        workspaceId: z.string().min(1).max(4096)
      })
      .nullable(),
    sourceMessageCount: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative()
  })
)

const ReferenceSessionSchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().refine(isAgentSessionId),
    agent: z.string().min(1).max(128),
    workspaceId: z.string().min(1).max(4096),
    title: z.string().max(1024).nullable()
  })
)

export function isAgentSessionReferenceLink(value: unknown): value is AgentSessionReferenceLink {
  return ReferenceLinkSchema.safeParse(value).success
}

export function isAgentSessionReferenceSession(
  value: unknown
): value is AgentSessionReferenceSession {
  return ReferenceSessionSchema.safeParse(value).success
}

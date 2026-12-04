import { z } from 'zod'
import { SessionId } from './structured-agent-session-identifiers'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const DisplayId = lazyZodSchema(() => z.string().min(1).max(128))
export const ImageDisplayTarget = lazyZodSchema(() =>
  z.object({ sessionId: SessionId, id: DisplayId }).strict()
)
export const ShowImageParams = lazyZodSchema(() =>
  ImageDisplayTarget.extend({
    path: z.string().min(1).max(8192),
    alt: z.string().max(512).optional()
  }).strict()
)
export const ReportImageDisplayParams = lazyZodSchema(() =>
  ImageDisplayTarget.extend({
    state: z.enum(['loaded', 'failed'])
  }).strict()
)

import { z } from 'zod';
import { paginationSchema, uuidSchema } from './common';

/**
 * Audit trail query surface. The log itself is append-only at the database
 * level; this is the read-only projection the board and treasurers use to see
 * what changed and who did it.
 */

export const auditListQuerySchema = paginationSchema.extend({
  action: z.string().max(80).optional(),
  entityType: z.string().max(60).optional(),
  entityId: uuidSchema.optional(),
  actorId: uuidSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  sort: z.enum(['createdAt', 'actorLabel', 'action']).default('createdAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export interface AuditEntry {
  id: string;
  actorType: string;
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ipAddress: string | null;
  createdAt: string;
}

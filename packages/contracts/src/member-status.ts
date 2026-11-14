import { z } from 'zod';

export const memberStatusSchema = z.enum([
  'PROSPECT',
  'PENDING_APPROVAL',
  'ACTIVE',
  'INACTIVE',
  'ALUMNUS',
  'REJECTED',
  'BLOCKED',
]);
export type MemberStatusValue = z.infer<typeof memberStatusSchema>;

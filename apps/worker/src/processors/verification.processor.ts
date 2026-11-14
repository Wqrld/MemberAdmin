import { runVerification, type JobPayloads } from '@memberadmin/core';

export async function processVerification(payload: JobPayloads['verification']): Promise<void> {
  await runVerification(payload.tenantId, payload.memberId);
}

import { UpstreamError } from '../errors';
import type { StudentVerificationPort, VerificationRequest, VerificationResult } from '../ports';

/**
 * Student-status verification against an association-supplied HTTP endpoint.
 *
 * The requirements ask for "a custom script per association". Executing tenant
 * supplied code in our own runtime is not something we can make safe, so the
 * extension point is an HTTP call the association hosts (or an LDAP query we
 * run with their bind credentials). Same flexibility, no arbitrary code in the
 * cluster.
 */
export class HttpVerificationAdapter implements StudentVerificationPort {
  async verify(request: VerificationRequest): Promise<VerificationResult> {
    const url = request.config.url;
    if (typeof url !== 'string') {
      return { verified: false, failureReason: 'Verification endpoint is not configured' };
    }

    const timeoutMs = Number(request.config.timeoutMs ?? 5000);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(request.secrets.apiKey ? { Authorization: `Bearer ${request.secrets.apiKey}` } : {}),
        },
        body: JSON.stringify({
          studentNumber: request.studentNumber,
          email: request.email,
          firstName: request.firstName,
          lastName: request.lastName,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new UpstreamError('verification', 'Endpoint unreachable', error);
    }

    if (!response.ok) {
      throw new UpstreamError('verification', `Endpoint returned ${response.status}`);
    }

    const body = (await response.json()) as {
      verified?: unknown;
      evidence?: unknown;
      reason?: unknown;
    };
    return {
      verified: body.verified === true,
      evidence: isRecord(body.evidence) ? body.evidence : undefined,
      failureReason: typeof body.reason === 'string' ? body.reason : undefined,
    };
  }
}

/** Board members tick a box themselves; the audit log records who did. */
export class ManualVerificationAdapter implements StudentVerificationPort {
  async verify(): Promise<VerificationResult> {
    return { verified: false, failureReason: 'Manual verification required' };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

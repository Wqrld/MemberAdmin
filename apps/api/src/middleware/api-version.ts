import {
  API_VERSIONS,
  OLDEST_API_VERSION,
  isApiVersion,
  type ApiVersion,
} from '@memberadmin/contracts';
import { AppError } from '@memberadmin/core';
import type { RequestHandler } from 'express';

export const API_VERSION_HEADER = 'Api-Version';

/**
 * Resolves the date-based API version of a `/api/v1` request.
 *
 * Order: `Api-Version` request header, the version pinned on the API key, the
 * oldest version (what integrations built before pinning existed expect).
 * An unknown header value is a 400 listing the supported versions; the version
 * in effect is always echoed in the `Api-Version` response header. Code that
 * differs between versions reads `req.apiVersion` (see `apiVersionAtLeast`).
 */
export function apiVersion(): RequestHandler {
  return (req, res, next) => {
    const requested = req.header(API_VERSION_HEADER)?.trim();
    let version: ApiVersion;
    if (requested) {
      if (!isApiVersion(requested)) {
        next(
          new AppError(400, 'api_version_unsupported', `Unknown API version "${requested}"`, {
            details: [
              { path: API_VERSION_HEADER, message: `Supported: ${API_VERSIONS.join(', ')}` },
            ],
          }),
        );
        return;
      }
      version = requested;
    } else if (req.apiKeyPinnedVersion && isApiVersion(req.apiKeyPinnedVersion)) {
      version = req.apiKeyPinnedVersion;
    } else {
      version = OLDEST_API_VERSION;
    }
    req.apiVersion = version;
    res.setHeader(API_VERSION_HEADER, version);
    if (req.ctx?.actor.type === 'API_KEY') req.ctx.actor.apiVersion = version;
    next();
  };
}

import { hiddenByDefault, type Release } from '@memberadmin/contracts';
import { loadEnv } from '../config/env';
import { logger } from '../observability/logger';

/** The release rules for an association: this process's production mode plus its beta keys. */
export function releaseFor(betaKeys: readonly string[] | null | undefined): Release {
  return { productionMode: loadEnv().productionMode, betaKeys: betaKeys ?? [] };
}

/** One line at startup (API and worker), so a deploy log shows what is live. */
export function logReleaseMode(): void {
  const env = loadEnv();
  if (env.productionMode) {
    logger.info(
      `production mode: on; hidden by default: ${hiddenByDefault().join(', ') || 'none'}`,
    );
  } else if (env.isProduction) {
    logger.warn(
      'production mode: off (PRODUCTION_MODE=false with NODE_ENV=production); every module and feature is exposed',
    );
  } else {
    logger.info('production mode: off; every module and feature is available');
  }
}

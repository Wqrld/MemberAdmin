import { featureForPath, moduleForPath } from '@memberadmin/contracts';
import {
  FeatureDisabledError,
  ModuleDisabledError,
  featuresOf,
  modulesOf,
} from '@memberadmin/core';
import type { RequestHandler } from 'express';

/**
 * Refuses routes of a module the association switched off, mounted right after
 * tenant resolution. Which path belongs to which module lives in
 * `MODULE_ROUTES` (contracts), next to the module list. A disabled module
 * answers 404 `module_disabled`, as if the feature did not exist; its data is
 * untouched.
 *
 * The tenant context carries modules and features resolved under production
 * mode (docs/production-mode.md), so a module or feature the release hides is
 * refused here the same way, `/v1` included. Feature routes (`FEATURE_ROUTES`)
 * answer 404 `feature_disabled`.
 */
export function moduleGuard(): RequestHandler {
  return (req, _res, next) => {
    if (!req.tenant) return next();
    const tenant = req.tenant;
    const module = moduleForPath(req.path);
    const feature = featureForPath(req.path);
    if (!module && !feature) return next();
    (async () => {
      if (module && !(await modulesOf(tenant))[module]) return new ModuleDisabledError(module);
      if (feature && !(await featuresOf(tenant))[feature]) return new FeatureDisabledError(feature);
      return undefined;
    })()
      .then((error) => next(error))
      .catch(next);
  };
}

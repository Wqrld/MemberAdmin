import { moduleForPath } from '@memberadmin/contracts';
import { ModuleDisabledError, modulesOf } from '@memberadmin/core';
import type { RequestHandler } from 'express';

/**
 * Refuses routes of a module the association switched off, mounted right after
 * tenant resolution. Which path belongs to which module lives in
 * `MODULE_ROUTES` (contracts), next to the module list. A disabled module
 * answers 404 `module_disabled`, as if the feature did not exist; its data is
 * untouched.
 */
export function moduleGuard(): RequestHandler {
  return (req, _res, next) => {
    const module = moduleForPath(req.path);
    if (!module || !req.tenant) return next();
    modulesOf(req.tenant)
      .then((set) => next(set[module] ? undefined : new ModuleDisabledError(module)))
      .catch(next);
  };
}

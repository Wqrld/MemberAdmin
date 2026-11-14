import type { Permission } from '@memberadmin/contracts';
import { actorPermissions, type Actor, type ServiceContext } from './context';
import { ForbiddenError } from './errors';

/**
 * Authorization is enforced in the service layer, not only in middleware.
 *
 * Route middleware is a fast fail for the common case, but jobs, the public
 * API and the ICS feed all reach the same services by different roads. The
 * check that matters is the one next to the data.
 */
export function can(actor: Actor, permission: Permission): boolean {
  if (actor.type === 'ANONYMOUS') return false;
  if (actor.type === 'SYSTEM' || actor.type === 'PLATFORM_ADMIN') return true;
  return actorPermissions(actor).includes(permission);
}

export function canAny(actor: Actor, permissions: Permission[]): boolean {
  return permissions.some((permission) => can(actor, permission));
}

export function assertPermission(ctx: ServiceContext, permission: Permission): void {
  if (!can(ctx.actor, permission)) {
    throw new ForbiddenError(`Missing permission: ${permission}`, 'missing_permission');
  }
}

export function isSelf(actor: Actor, memberId: string): boolean {
  return actor.type === 'MEMBER' && actor.memberId === memberId;
}

/**
 * Members may always read and edit their own record; anything else needs the
 * permission. Used by every "member or board" endpoint.
 */
export function assertSelfOrPermission(
  ctx: ServiceContext,
  memberId: string,
  permission: Permission,
): void {
  if (isSelf(ctx.actor, memberId)) return;
  assertPermission(ctx, permission);
}

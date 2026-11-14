import {
  PERMISSIONS,
  fullExportParamsSchema,
  type Permission,
  type CreateExportInput,
  type ExportJobView,
  type ExportKind,
  type ExportListQuery,
  type MemberFilter,
  type Page,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission, can } from '../authz';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError } from '../errors';
import { ports } from '../ports';
import { enqueue } from '../queue/queues';

const EXPORT_TTL_HOURS = 24;

/** Permissions needed per export kind (all of them). Create, list and get use the same table. */
const KIND_PERMISSIONS: Record<ExportKind, Permission[]> = {
  MEMBERS: [PERMISSIONS.MEMBERS_EXPORT],
  CHARGES: [PERMISSIONS.PAYMENTS_MANAGE],
  SIGNUPS: [PERMISSIONS.SIGNUPS_READ],
  // Every entity, including the audit log and member IBANs.
  FULL: [PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.MEMBERS_EXPORT],
};

const canExport = (ctx: ServiceContext, kind: ExportKind): boolean =>
  KIND_PERMISSIONS[kind].every((permission) => can(ctx.actor, permission));

function assertExportPermission(ctx: ServiceContext, kind: ExportKind): void {
  for (const permission of KIND_PERMISSIONS[kind]) assertPermission(ctx, permission);
}

/** Kinds the caller may see jobs of; none means the caller has nothing to do here. */
function visibleKinds(ctx: ServiceContext): ExportKind[] {
  const kinds = (Object.keys(KIND_PERMISSIONS) as ExportKind[]).filter((kind) =>
    canExport(ctx, kind),
  );
  if (kinds.length === 0) {
    throw new ForbiddenError('Missing permission: members:export', 'missing_permission');
  }
  return kinds;
}

export async function createExport(
  ctx: ServiceContext,
  input: CreateExportInput,
): Promise<ExportJobView> {
  assertExportPermission(ctx, input.kind);
  if (input.kind === 'FULL') {
    const { format } = fullExportParamsSchema.parse(input.params);
    return enqueueExport(ctx, { ...input, params: { format } });
  }
  return enqueueExport(ctx, input);
}

/**
 * Members export of a selection: explicit ids, or a filter the worker compiles
 * with the same compiler the list uses. Needs `members:export`.
 */
export async function createMembersSelectionExport(
  ctx: ServiceContext,
  selection: { memberIds?: string[]; filter?: MemberFilter | null; asOf?: Date },
): Promise<ExportJobView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_EXPORT);
  return enqueueExport(ctx, {
    kind: 'MEMBERS',
    params: {
      ...(selection.memberIds ? { memberIds: selection.memberIds } : {}),
      ...(selection.filter ? { filter: selection.filter } : {}),
      ...(selection.asOf ? { asOf: selection.asOf.toISOString() } : {}),
    },
  });
}

async function enqueueExport(
  ctx: ServiceContext,
  input: CreateExportInput,
): Promise<ExportJobView> {
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const job = await uow.tx.exportJob.create({
      data: {
        tenantId: ctx.tenant.id,
        kind: input.kind,
        params: input.params as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + EXPORT_TTL_HOURS * 3_600_000),
        requestedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    uow.afterCommit(() => enqueue('exports', { tenantId: ctx.tenant.id, exportJobId: job.id }));
    return toView(job, null);
  });
}

export async function listExports(
  ctx: ServiceContext,
  query: ExportListQuery,
): Promise<Page<ExportJobView>> {
  const kinds = visibleKinds(ctx);
  const db = forTenant(ctx.tenant.id);

  const items = await db.exportJob.findMany({
    where: { kind: { in: kinds } },
    include: { file: { select: { storageKey: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  const views = await Promise.all(page.map((job) => toView(job, job.file?.storageKey ?? null)));
  return { items: views, nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function getExport(ctx: ServiceContext, exportJobId: string): Promise<ExportJobView> {
  const kinds = visibleKinds(ctx);
  const job = await forTenant(ctx.tenant.id).exportJob.findUnique({
    where: { id: exportJobId },
    include: { file: { select: { storageKey: true } } },
  });
  if (!job || !kinds.includes(job.kind as ExportKind)) throw new NotFoundError('Export');
  return toView(job, job.file?.storageKey ?? null);
}

async function toView(
  job: {
    id: string;
    kind: string;
    status: string;
    rowCount: number | null;
    error: string | null;
    expiresAt: Date | null;
    createdAt: Date;
  },
  storageKey: string | null,
): Promise<ExportJobView> {
  const downloadUrl =
    job.status === 'COMPLETED' && storageKey
      ? await ports.storage().signedUrl(storageKey, 3600)
      : null;

  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    rowCount: job.rowCount,
    error: job.error,
    downloadUrl,
    expiresAt: job.expiresAt?.toISOString() ?? null,
    createdAt: job.createdAt.toISOString(),
  };
}

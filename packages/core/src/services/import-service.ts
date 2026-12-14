import { assertNotDemo } from '../demo/guard';
import { randomUUID } from 'node:crypto';
import {
  IMPORT_PRESET_FEATURES,
  IMPORT_TARGETS,
  isColumnAsked,
  PERMISSIONS,
  importOptionsSchema,
  type ImportCommitResult,
  type ImportJobView,
  type ImportMapping,
  type ImportOptions,
  type ImportPreset,
  type ImportPresetInfo,
  type ImportReport,
  type ImportStatus,
  type Page,
  type SaveImportMappingInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { SYSTEM_ACTOR, type ServiceContext, systemContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { PRESETS, suggestMapping } from '../import/presets';
import { isXlsx, parseSpreadsheet } from '../import/parse';
import { emailsOf, loadLookups, prepareRows, type PreparedRow } from '../import/validate';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { enqueue } from '../queue/queues';
import { recordAudit } from './audit-service';
import { loadFieldPolicy } from './field-policy-service';
import { startMembership } from './billing-service';
import { assertFeature, featuresOf } from './module-service';
import {
  addMemberToGroup,
  applyCustomFields,
  applyStatusChange,
  assignDefaultRole,
  ibanColumns,
  recordStatusChange,
} from './member-service';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const CHUNK = 100;

const select = {
  id: true,
  filename: true,
  preset: true,
  status: true,
  headers: true,
  sample: true,
  mapping: true,
  options: true,
  totalRows: true,
  processedRows: true,
  report: true,
  result: true,
  error: true,
  createdAt: true,
  completedAt: true,
} satisfies Prisma.ImportJobSelect;

type Row = Prisma.ImportJobGetPayload<{ select: typeof select }>;

function toView(row: Row): ImportJobView {
  return {
    id: row.id,
    filename: row.filename,
    preset: row.preset as ImportPreset,
    status: row.status as ImportStatus,
    headers: row.headers as string[],
    sample: row.sample as string[][],
    mapping: row.mapping as ImportMapping,
    options: importOptionsSchema.parse(row.options),
    totalRows: row.totalRows,
    processedRows: row.processedRows,
    report: row.report as ImportReport | null,
    result: row.result as ImportCommitResult | null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

/** Presets, member fields and custom fields the mapping screen can offer. */
export async function getImportCatalog(ctx: ServiceContext): Promise<{
  presets: ImportPresetInfo[];
  targets: string[];
  customFields: Array<{ key: string; label: string; type: string }>;
}> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const features = await featuresOf(ctx.tenant);
  const [fields, policy] = await Promise.all([
    forTenant(ctx.tenant.id).customFieldDefinition.findMany({
      where: { archivedAt: null },
      select: { key: true, label: true, type: true },
      orderBy: { position: 'asc' },
    }),
    loadFieldPolicy(ctx.tenant.id),
  ]);
  return {
    // Presets that are release features of their own are offered only while available.
    presets: Object.values(PRESETS).filter((info) => {
      const feature = IMPORT_PRESET_FEATURES[info.preset];
      return !feature || features[feature];
    }),
    // Details the association does not collect are not offered as mapping targets.
    targets: [
      ...IMPORT_TARGETS.filter((target) => isColumnAsked(policy, target, 'create')),
      ...fields.map((f) => `custom:${f.key}`),
    ],
    customFields: fields.map((f) => ({ ...f, type: f.type as string })),
  };
}

function sanitiseFilename(name: string): string {
  return name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'import';
}

export async function createImport(
  ctx: ServiceContext,
  input: { filename: string; preset: ImportPreset; sheet?: string | undefined; body: Buffer },
): Promise<ImportJobView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  await assertNotDemo(ctx.tenant, 'file imports');
  const presetFeature = IMPORT_PRESET_FEATURES[input.preset];
  if (presetFeature) await assertFeature(ctx.tenant, presetFeature);
  if (input.body.length === 0) throw new ValidationError('The file is empty');
  if (input.body.length > MAX_IMPORT_BYTES)
    throw new ValidationError('The file is too large (10 MB max)');

  const sheet = await parseSpreadsheet(input.body, input.filename, input.sheet);
  const mapping = suggestMapping(sheet.headers, input.preset);

  const storageKey = `import/${ctx.tenant.id}/${randomUUID()}/${sanitiseFilename(input.filename)}`;
  const contentType = isXlsx(input.filename, input.body)
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'text/csv';
  await ports.storage().put({ key: storageKey, body: input.body, contentType, isPublic: false });

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const file = await uow.tx.fileObject.create({
      data: {
        tenantId: ctx.tenant.id,
        purpose: 'IMPORT',
        storageKey,
        filename: input.filename.slice(0, 255),
        contentType,
        sizeBytes: input.body.length,
        uploadedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
      select: { id: true },
    });
    const job = await uow.tx.importJob.create({
      data: {
        tenantId: ctx.tenant.id,
        fileId: file.id,
        filename: input.filename.slice(0, 255),
        preset: input.preset,
        sheet: input.sheet ?? null,
        headers: sheet.headers,
        sample: sheet.rows.slice(0, 5),
        mapping,
        options: importOptionsSchema.parse({}),
        totalRows: sheet.rows.length,
        requestedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'import.uploaded',
      entityType: 'ImportJob',
      entityId: job.id,
      after: { filename: input.filename, rows: sheet.rows.length, preset: input.preset },
    });
    return toView(job);
  });
}

export async function listImports(
  ctx: ServiceContext,
  query: { cursor?: string | undefined; limit: number },
): Promise<Page<ImportJobView>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const items = await forTenant(ctx.tenant.id).importJob.findMany({
    select,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page.map(toView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function getImport(ctx: ServiceContext, id: string): Promise<ImportJobView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const row = await forTenant(ctx.tenant.id).importJob.findFirst({ where: { id }, select });
  if (!row) throw new NotFoundError('Import');
  return toView(row);
}

export async function saveImportMapping(
  ctx: ServiceContext,
  id: string,
  input: SaveImportMappingInput,
): Promise<ImportJobView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const job = await uow.tx.importJob.findFirst({
      where: { id },
      select: { status: true, headers: true },
    });
    if (!job) throw new NotFoundError('Import');
    if (!['UPLOADED', 'VALIDATED'].includes(job.status)) {
      throw new ConflictError('import.locked', 'This import has already been committed');
    }
    const headers = new Set(job.headers as string[]);
    for (const column of Object.keys(input.mapping)) {
      if (!headers.has(column)) {
        throw new ValidationError('Unknown column', [
          { path: `mapping.${column}`, message: 'Not a column in the file' },
        ]);
      }
    }
    // Changing the mapping invalidates the dry run.
    const row = await uow.tx.importJob.update({
      where: { id },
      data: {
        mapping: input.mapping,
        options: input.options,
        status: 'UPLOADED',
        report: Prisma.DbNull,
      },
      select,
    });
    return toView(row);
  });
}

async function loadSheet(
  ctx: { tenantId: string },
  job: { fileId: string; filename: string; sheet: string | null },
) {
  const file = await forTenant(ctx.tenantId).fileObject.findFirst({
    where: { id: job.fileId },
    select: { storageKey: true, deletedAt: true },
  });
  if (!file || file.deletedAt)
    throw new ConflictError(
      'import.file_gone',
      'The uploaded file is no longer stored; upload it again',
    );
  const body = await ports.storage().get(file.storageKey);
  return parseSpreadsheet(body, job.filename, job.sheet ?? undefined);
}

function assertImportAllowed(
  ctx: ServiceContext,
  mapping: ImportMapping,
  options: ImportOptions,
): void {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  if (Object.values(mapping).includes('tier') || options.defaultTierId) {
    assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);
  }
  if (
    options.defaultGroupId ||
    options.createMissingGroups ||
    Object.values(mapping).includes('groups')
  ) {
    assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);
  }
}

/** Validates the whole file against the current mapping and stores the report. Writes no members. */
export async function dryRunImport(ctx: ServiceContext, id: string): Promise<ImportJobView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const db = forTenant(ctx.tenant.id);
  const job = await db.importJob.findFirst({
    where: { id },
    select: {
      id: true,
      fileId: true,
      filename: true,
      sheet: true,
      status: true,
      mapping: true,
      options: true,
    },
  });
  if (!job) throw new NotFoundError('Import');
  if (!['UPLOADED', 'VALIDATED'].includes(job.status)) {
    throw new ConflictError('import.locked', 'This import has already been committed');
  }
  const mapping = job.mapping as ImportMapping;
  const options = importOptionsSchema.parse(job.options);
  assertImportAllowed(ctx, mapping, options);
  await assertOptionTargets(ctx.tenant.id, options);

  const sheet = await loadSheet({ tenantId: ctx.tenant.id }, job);
  const lookups = await loadLookups(ctx.tenant.id, emailsOf(sheet, mapping));
  const { report } = prepareRows(sheet, mapping, options, lookups);

  const row = await db.importJob.update({
    where: { id },
    data: {
      status: 'VALIDATED',
      report: report as unknown as Prisma.InputJsonValue,
      totalRows: sheet.rows.length,
    },
    select,
  });
  return toView(row);
}

async function assertOptionTargets(tenantId: string, options: ImportOptions): Promise<void> {
  const db = forTenant(tenantId);
  if (options.defaultTierId) {
    const tier = await db.membershipTier.findFirst({
      where: { id: options.defaultTierId, archivedAt: null },
      select: { id: true },
    });
    if (!tier)
      throw new ValidationError('Unknown default membership type', [
        { path: 'options.defaultTierId', message: 'Not found' },
      ]);
  }
  if (options.defaultGroupId) {
    const group = await db.memberGroup.findFirst({
      where: { id: options.defaultGroupId },
      select: { id: true },
    });
    if (!group)
      throw new ValidationError('Unknown default group', [
        { path: 'options.defaultGroupId', message: 'Not found' },
      ]);
  }
}

/** Queues the commit. Requires a dry run of the current mapping with no errors, unless rows with errors may be skipped. */
export async function commitImport(
  ctx: ServiceContext,
  id: string,
  input: { skipInvalidRows: boolean },
): Promise<ImportJobView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const job = await uow.tx.importJob.findFirst({
      where: { id },
      select: { status: true, mapping: true, options: true, report: true },
    });
    if (!job) throw new NotFoundError('Import');
    if (job.status !== 'VALIDATED' || !job.report) {
      throw new ConflictError(
        'import.not_validated',
        'Run a dry run of the current mapping before committing',
      );
    }
    assertImportAllowed(ctx, job.mapping as ImportMapping, importOptionsSchema.parse(job.options));
    const report = job.report as unknown as ImportReport;
    if (report.errorRows > 0 && !input.skipInvalidRows) {
      throw new ConflictError(
        'import.has_errors',
        `${report.errorRows} rows have errors; fix the file or commit with skipInvalidRows`,
      );
    }
    const row = await uow.tx.importJob.update({
      where: { id },
      data: { status: 'QUEUED', processedRows: 0, result: Prisma.DbNull },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'import.committed',
      entityType: 'ImportJob',
      entityId: id,
      after: {
        create: report.create,
        update: report.update,
        skip: report.skip,
        errorRows: report.errorRows,
      },
    });
    uow.afterCommit(() => enqueue('imports', { tenantId: ctx.tenant.id, importJobId: id }));
    return toView(row);
  });
}

// --- Commit (runs in the worker) ----------------------------------------------

const emptyResult = (): ImportCommitResult => ({
  created: 0,
  updated: 0,
  skipped: 0,
  failed: 0,
  failures: [],
});

/**
 * Applies a queued import. Safe to retry: it resumes from `processedRows`
 * (checkpointed every chunk, together with the running totals) and every row
 * re-checks whether its email already exists, so a crashed chunk cannot create
 * duplicates.
 */
export async function runImportCommit(tenantId: string, importJobId: string): Promise<void> {
  const db = forTenant(tenantId);
  const job = await db.importJob.findFirst({
    where: { id: importJobId },
    select: {
      id: true,
      fileId: true,
      filename: true,
      sheet: true,
      status: true,
      mapping: true,
      options: true,
      processedRows: true,
      result: true,
      requestedById: true,
    },
  });
  if (!job) {
    logger.warn({ tenantId, importJobId }, 'import job vanished before running');
    return;
  }
  if (job.status === 'COMPLETED' || job.status === 'FAILED') return;
  if (job.status !== 'QUEUED' && job.status !== 'RUNNING') return;

  await db.importJob.update({
    where: { id: job.id },
    data: { status: 'RUNNING', startedAt: new Date() },
  });

  try {
    const tenant = await systemClient().tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: {
        id: true,
        slug: true,
        name: true,
        timezone: true,
        locale: true,
        currency: true,
        requiresApproval: true,
      },
    });
    const ctx: ServiceContext = {
      ...systemContext(tenant, `import:${job.id}`),
      actor: { ...SYSTEM_ACTOR, type: 'SYSTEM', label: `Import ${job.filename}` },
    };
    const mapping = job.mapping as ImportMapping;
    const options = importOptionsSchema.parse(job.options);
    const sheet = await loadSheet({ tenantId }, job);
    const lookups = await loadLookups(tenantId, emailsOf(sheet, mapping));
    const { rows, report } = prepareRows(sheet, mapping, options, lookups);
    await ensureGroups(ctx, lookups, report.groupsToCreate);

    const result: ImportCommitResult = (job.result as ImportCommitResult | null) ?? emptyResult();
    for (let start = job.processedRows; start < rows.length; start += CHUNK) {
      for (const row of rows.slice(start, start + CHUNK)) {
        if (row.action === 'error') {
          result.skipped++;
          continue;
        }
        try {
          const outcome = await commitRow(ctx, job.filename, row, options, lookups);
          result[outcome]++;
        } catch (error) {
          result.failed++;
          if (result.failures.length < 200) {
            result.failures.push({
              row: row.row,
              message: error instanceof Error ? error.message : 'unknown error',
            });
          }
        }
      }
      await db.importJob.update({
        where: { id: job.id },
        data: {
          processedRows: Math.min(start + CHUNK, rows.length),
          result: result as unknown as Prisma.InputJsonValue,
        },
      });
    }

    await db.importJob.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        processedRows: rows.length,
        result: result as unknown as Prisma.InputJsonValue,
      },
    });
    await withTenantTransaction(tenantId, (uow) =>
      recordAudit(uow, ctx, {
        action: 'import.completed',
        entityType: 'ImportJob',
        entityId: job.id,
        after: { ...result, failures: result.failures.length },
      }),
    );
    // The file holds personal data and has served its purpose.
    await discardImportFile(tenantId, job.fileId);
  } catch (error) {
    await db.importJob.update({
      where: { id: job.id },
      data: { status: 'FAILED', error: error instanceof Error ? error.message : 'unknown' },
    });
    throw error;
  }
}

async function discardImportFile(tenantId: string, fileId: string): Promise<void> {
  const db = forTenant(tenantId);
  const file = await db.fileObject.findFirst({
    where: { id: fileId },
    select: { storageKey: true },
  });
  if (!file) return;
  await ports
    .storage()
    .delete(file.storageKey)
    .catch((error: unknown) => logger.warn({ err: error }, 'could not delete import file'));
  await db.fileObject.update({ where: { id: fileId }, data: { deletedAt: new Date() } });
}

/** Creates the groups the dry run said would be created; fills `lookups.groups` with them. */
async function ensureGroups(
  ctx: ServiceContext,
  lookups: Awaited<ReturnType<typeof loadLookups>>,
  names: string[],
): Promise<void> {
  for (const name of names) {
    if (lookups.groups.has(foldName(name))) continue;
    const base =
      foldName(name)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 70) || 'group';
    let slug = base;
    for (let n = 2; lookups.groups.has(slug); n++) slug = `${base}-${n}`;
    const group = await withTenantTransaction(ctx.tenant.id, async (uow) => {
      const created = await uow.tx.memberGroup.create({
        data: { tenantId: ctx.tenant.id, name: name.slice(0, 100), slug, kind: 'TAG' },
        select: { id: true },
      });
      await recordAudit(uow, ctx, {
        action: 'group.created_by_import',
        entityType: 'MemberGroup',
        entityId: created.id,
        after: { name },
      });
      return created;
    });
    lookups.groups.set(foldName(name), group.id);
    lookups.groups.set(slug, group.id);
  }
}

async function commitRow(
  ctx: ServiceContext,
  filename: string,
  row: PreparedRow,
  options: ImportOptions,
  lookups: Awaited<ReturnType<typeof loadLookups>>,
): Promise<'created' | 'updated' | 'skipped'> {
  if (row.action === 'skip') return 'skipped';
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const existing = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: row.email } },
      select: { id: true, status: true, leftAt: true, joinedAt: true, deletedAt: true },
    });
    if (existing?.deletedAt) throw new Error('member is in the trash');
    if (existing && options.onDuplicate !== 'update') return 'skipped' as const;

    const reason = `Imported from ${filename}`;
    const status = row.status ?? options.defaultStatus;
    let memberId: string;
    let outcome: 'created' | 'updated';

    const columns = {
      ...(row.data as Record<string, never>),
      ...ibanColumns(row.iban ?? undefined),
    };

    if (!existing) {
      const current = ['ACTIVE', 'INACTIVE', 'ALUMNUS'].includes(status);
      const joinedAt = row.joinedAt ?? (current ? new Date() : null);
      const created = await uow.tx.member.create({
        data: {
          ...columns,
          tenantId: ctx.tenant.id,
          email: row.email,
          status: status as never,
          joinedAt,
          leftAt: row.leftAt,
        } as unknown as Prisma.MemberUncheckedCreateInput,
        select: { id: true },
      });
      memberId = created.id;
      outcome = 'created';
      await uow.tx.notificationPreference.create({ data: { memberId, tenantId: ctx.tenant.id } });
      // History with real dates, so `as_of` queries on migrated data make sense.
      if (joinedAt && current && status !== 'ACTIVE') {
        await recordStatusChange(uow, ctx, {
          memberId,
          from: null,
          to: 'ACTIVE',
          reason,
          effectiveAt: joinedAt,
        });
        await recordStatusChange(uow, ctx, {
          memberId,
          from: 'ACTIVE',
          to: status,
          reason,
          effectiveAt: row.leftAt ?? new Date(),
        });
      } else {
        await recordStatusChange(uow, ctx, {
          memberId,
          from: null,
          to: status,
          reason,
          effectiveAt: joinedAt ?? undefined,
        });
      }
      await assignDefaultRole(uow, ctx, memberId);
      uow.publish({ type: 'member.created', payload: { memberId, email: row.email, status } });
      await recordAudit(uow, ctx, {
        action: 'member.created_by_import',
        entityType: 'Member',
        entityId: memberId,
        after: { email: row.email, status },
      });
    } else {
      memberId = existing.id;
      outcome = 'updated';
      const patch: Record<string, unknown> = { ...columns };
      if (row.joinedAt) patch.joinedAt = row.joinedAt;
      if (row.leftAt) patch.leftAt = row.leftAt;
      await uow.tx.member.update({ where: { id: memberId }, data: patch });
      if (row.statusExplicit && status !== existing.status) {
        await applyStatusChange(uow, ctx, existing, status, {
          reason,
          effectiveAt: row.joinedAt && status === 'ACTIVE' ? row.joinedAt : undefined,
          enforceTransition: false,
        });
      }
      await recordAudit(uow, ctx, {
        action: 'member.updated_by_import',
        entityType: 'Member',
        entityId: memberId,
        after: {
          fields: Object.keys(patch).map((k) =>
            k === 'ibanEncrypted' || k === 'ibanHash' ? 'iban' : k,
          ),
        },
      });
    }

    if (Object.keys(row.customFields).length > 0)
      await applyCustomFields(uow, ctx, memberId, row.customFields);

    const names = [...row.groupNames];
    for (const name of names) {
      const id = lookups.groups.get(foldName(name));
      if (id) await addMemberToGroup(uow, ctx, memberId, id, row.joinedAt ?? new Date());
    }
    if (options.defaultGroupId)
      await addMemberToGroup(
        uow,
        ctx,
        memberId,
        options.defaultGroupId,
        row.joinedAt ?? new Date(),
      );

    if (row.tierId) {
      const live = await uow.tx.membership.findFirst({
        where: { memberId, tierId: row.tierId, status: { in: ['ACTIVE', 'PENDING', 'PAST_DUE'] } },
        select: { id: true },
      });
      if (!live) {
        // Migrated members are already paid up: start the membership without raising a charge.
        const membership = await startMembership(
          uow,
          ctx,
          memberId,
          row.tierId,
          row.joinedAt ?? new Date(),
        );
        await uow.tx.membership.update({
          where: { id: membership.id },
          data: { status: 'ACTIVE' },
        });
      }
    }

    if (row.note) {
      await uow.tx.memberNote.create({
        data: {
          tenantId: ctx.tenant.id,
          memberId,
          authorId: null,
          authorLabel: 'Import',
          body: row.note.slice(0, 5000),
        },
      });
    }
    return outcome;
  });
}

const foldName = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

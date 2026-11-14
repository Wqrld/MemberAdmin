import {
  buildFullExportArchive,
  compileMemberWhere,
  logger,
  neutraliseFormula,
  ports,
  type JobPayloads,
} from '@memberadmin/core';
import type { MemberFilter } from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';

/** Quotes a field only when it contains something that would otherwise break the row. */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'string'
        ? neutraliseFormula(value)
        : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  const lines = [header.join(','), ...rows.map((row) => row.map(csvField).join(','))];
  return lines.join('\n');
}

/** Whole register, or the selection (`memberIds` / `filter` + `asOf`) of a bulk export. */
async function buildMembersCsv(
  tenantId: string,
  params: Record<string, unknown> = {},
): Promise<{ csv: string; rowCount: number }> {
  const memberIds = Array.isArray(params.memberIds) ? (params.memberIds as string[]) : null;
  const where = await compileMemberWhere(tenantId, {
    base: { deletedAt: null },
    filters: [(params.filter as MemberFilter | undefined) ?? null],
    asOf: typeof params.asOf === 'string' ? new Date(params.asOf) : undefined,
  });
  const members = await forTenant(tenantId).member.findMany({
    where: memberIds ? { AND: [{ id: { in: memberIds } }, where] } : where,
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      status: true,
      studentNumber: true,
      institution: true,
      phone: true,
      city: true,
      country: true,
      joinedAt: true,
    },
    orderBy: { lastName: 'asc' },
  });
  const header = [
    'id',
    'email',
    'firstName',
    'lastName',
    'status',
    'studentNumber',
    'institution',
    'phone',
    'city',
    'country',
    'joinedAt',
  ];
  const rows = members.map((m) => [
    m.id,
    m.email,
    m.firstName,
    m.lastName,
    m.status,
    m.studentNumber,
    m.institution,
    m.phone,
    m.city,
    m.country,
    m.joinedAt,
  ]);
  return { csv: toCsv(header, rows), rowCount: rows.length };
}

async function buildChargesCsv(tenantId: string): Promise<{ csv: string; rowCount: number }> {
  const charges = await forTenant(tenantId).charge.findMany({
    select: {
      id: true,
      memberId: true,
      source: true,
      status: true,
      description: true,
      amountCents: true,
      paidCents: true,
      currency: true,
      dueAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const header = [
    'id',
    'memberId',
    'source',
    'status',
    'description',
    'amountCents',
    'paidCents',
    'currency',
    'dueAt',
    'createdAt',
  ];
  const rows = charges.map((c) => [
    c.id,
    c.memberId,
    c.source,
    c.status,
    c.description,
    c.amountCents,
    c.paidCents,
    c.currency,
    c.dueAt,
    c.createdAt,
  ]);
  return { csv: toCsv(header, rows), rowCount: rows.length };
}

async function buildSignupsCsv(tenantId: string): Promise<{ csv: string; rowCount: number }> {
  const signups = await forTenant(tenantId).activitySignup.findMany({
    select: {
      id: true,
      activityId: true,
      memberId: true,
      status: true,
      guestCount: true,
      registeredAt: true,
      cancelledAt: true,
      attendedAt: true,
    },
    orderBy: { registeredAt: 'desc' },
  });
  const header = [
    'id',
    'activityId',
    'memberId',
    'status',
    'guestCount',
    'registeredAt',
    'cancelledAt',
    'attendedAt',
  ];
  const rows = signups.map((s) => [
    s.id,
    s.activityId,
    s.memberId,
    s.status,
    s.guestCount,
    s.registeredAt,
    s.cancelledAt,
    s.attendedAt,
  ]);
  return { csv: toCsv(header, rows), rowCount: rows.length };
}

/** Idempotent on status: a retried job that already completed is a no-op. */
export async function processExport(payload: JobPayloads['exports']): Promise<void> {
  const db = forTenant(payload.tenantId);

  const job = await db.exportJob.findUnique({
    where: { id: payload.exportJobId },
    select: { id: true, kind: true, status: true, params: true },
  });
  if (!job) {
    logger.warn({ ...payload }, 'export job vanished before running');
    return;
  }
  if (job.status !== 'PENDING') return;

  await db.exportJob.update({
    where: { id: job.id },
    data: { status: 'RUNNING', startedAt: new Date() },
  });

  try {
    if (job.kind === 'FULL') {
      const format = (job.params as { format?: string } | null)?.format === 'xlsx' ? 'xlsx' : 'csv';
      const { zip, rowCount } = await buildFullExportArchive(payload.tenantId, format);
      const storageKey = `export/${payload.tenantId}/${job.id}.zip`;
      await ports
        .storage()
        .put({ key: storageKey, body: zip, contentType: 'application/zip', isPublic: false });
      const file = await db.fileObject.create({
        data: {
          tenantId: payload.tenantId,
          purpose: 'EXPORT',
          storageKey,
          filename: `full-export-${new Date().toISOString().slice(0, 10)}.zip`,
          contentType: 'application/zip',
          sizeBytes: zip.length,
        },
        select: { id: true },
      });
      await db.exportJob.update({
        where: { id: job.id },
        data: { status: 'COMPLETED', fileId: file.id, rowCount, completedAt: new Date() },
      });
      return;
    }
    const { csv, rowCount } =
      job.kind === 'MEMBERS'
        ? await buildMembersCsv(payload.tenantId, (job.params ?? {}) as Record<string, unknown>)
        : job.kind === 'CHARGES'
          ? await buildChargesCsv(payload.tenantId)
          : await buildSignupsCsv(payload.tenantId);

    const storageKey = `export/${payload.tenantId}/${job.id}.csv`;
    const body = Buffer.from(csv, 'utf8');
    await ports.storage().put({ key: storageKey, body, contentType: 'text/csv', isPublic: false });

    const file = await db.fileObject.create({
      data: {
        tenantId: payload.tenantId,
        purpose: 'EXPORT',
        storageKey,
        filename: `${job.kind.toLowerCase()}-export.csv`,
        contentType: 'text/csv',
        sizeBytes: body.length,
      },
      select: { id: true },
    });

    await db.exportJob.update({
      where: { id: job.id },
      data: { status: 'COMPLETED', fileId: file.id, rowCount, completedAt: new Date() },
    });
  } catch (error) {
    await db.exportJob.update({
      where: { id: job.id },
      data: { status: 'FAILED', error: error instanceof Error ? error.message : 'unknown' },
    });
    throw error;
  }
}

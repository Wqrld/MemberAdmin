import {
  PERMISSIONS,
  type CreateSponsorInput,
  type Page,
  type SponsorListQuery,
  type SponsorView,
  type UpdateSponsorInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { ports } from '../ports';
import { diffFields, recordAudit } from './audit-service';
import { discardFileInTx } from './file-service';

const sponsorSelect = {
  id: true,
  name: true,
  imageFileId: true,
  imageFile: { select: { storageKey: true } },
  targetUrl: true,
  placement: true,
  weight: true,
  startsAt: true,
  endsAt: true,
  createdAt: true,
} satisfies Prisma.SponsorSelect;

type SponsorRow = Prisma.SponsorGetPayload<{ select: typeof sponsorSelect }>;

function toView(row: SponsorRow): SponsorView {
  return {
    id: row.id,
    name: row.name,
    imageFileId: row.imageFileId,
    imageUrl: row.imageFile ? ports.storage().publicUrl(row.imageFile.storageKey) : null,
    targetUrl: row.targetUrl,
    // The column is free text; the contract only ever writes the enum values.
    placement: row.placement as SponsorView['placement'],
    weight: row.weight,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Raster formats the files route serves inline; anything else (SVG, HTML) would download instead of render. */
const SPONSOR_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** The image must be one of this tenant's own live SPONSOR uploads, not any file id a caller knows. */
async function assertSponsorImage(uow: UnitOfWork, fileId: string): Promise<void> {
  const file = await uow.tx.fileObject.findFirst({
    where: { id: fileId, deletedAt: null, purpose: 'SPONSOR', isPublic: true },
    select: { contentType: true },
  });
  if (!file) throw new ValidationError('The sponsor image was not found');
  if (!SPONSOR_IMAGE_TYPES.includes(file.contentType.toLowerCase())) {
    throw new ValidationError('Use a PNG, JPEG, WebP or GIF image');
  }
}

export async function listSponsors(
  ctx: ServiceContext,
  query: SponsorListQuery,
): Promise<Page<SponsorView>> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const db = forTenant(ctx.tenant.id);

  const items = await db.sponsor.findMany({
    where: query.placement ? { placement: query.placement } : {},
    select: sponsorSelect,
    orderBy: [{ weight: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page.map(toView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function createSponsor(
  ctx: ServiceContext,
  input: CreateSponsorInput,
): Promise<SponsorView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    if (input.imageFileId) await assertSponsorImage(uow, input.imageFileId);

    const sponsor = await uow.tx.sponsor.create({
      data: { ...input, tenantId: ctx.tenant.id },
      select: sponsorSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'sponsor.created',
      entityType: 'Sponsor',
      entityId: sponsor.id,
      after: { name: sponsor.name },
    });
    return toView(sponsor);
  });
}

export async function updateSponsor(
  ctx: ServiceContext,
  sponsorId: string,
  input: UpdateSponsorInput,
): Promise<SponsorView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.sponsor.findUnique({
      where: { id: sponsorId },
      select: sponsorSelect,
    });
    if (!before) throw new NotFoundError('Sponsor');

    // A partial update can move only one end of the window; check the result.
    const startsAt = input.startsAt === undefined ? before.startsAt : input.startsAt;
    const endsAt = input.endsAt === undefined ? before.endsAt : input.endsAt;
    if (startsAt && endsAt && endsAt < startsAt) {
      throw new ValidationError('The end date cannot be before the start date');
    }

    const imageChanged =
      input.imageFileId !== undefined && input.imageFileId !== before.imageFileId;
    if (imageChanged && input.imageFileId) await assertSponsorImage(uow, input.imageFileId);

    const { imageFile: _imageFile, ...beforeFields } = before;
    const sponsor = await uow.tx.sponsor.update({
      where: { id: sponsorId },
      data: input,
      select: sponsorSelect,
    });
    // The replaced image is orphaned; drop it so storage does not accumulate old banners.
    if (imageChanged && before.imageFileId) await discardFileInTx(uow, ctx, before.imageFileId);

    const changes = diffFields(beforeFields, input);
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'sponsor.updated',
        entityType: 'Sponsor',
        entityId: sponsorId,
        before: changes.before,
        after: changes.after,
      });
    }
    return toView(sponsor);
  });
}

export async function deleteSponsor(ctx: ServiceContext, sponsorId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const sponsor = await uow.tx.sponsor.findUnique({
      where: { id: sponsorId },
      select: { id: true, name: true, imageFileId: true },
    });
    if (!sponsor) throw new NotFoundError('Sponsor');

    await uow.tx.sponsor.delete({ where: { id: sponsorId } });
    if (sponsor.imageFileId) await discardFileInTx(uow, ctx, sponsor.imageFileId);
    await recordAudit(uow, ctx, {
      action: 'sponsor.deleted',
      entityType: 'Sponsor',
      entityId: sponsorId,
      before: { name: sponsor.name },
    });
  });
}

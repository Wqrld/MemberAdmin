import { enforceDemoUploadLimits } from '../demo/upload-limits';
import { createHash, randomUUID } from 'node:crypto';
import {
  PERMISSIONS,
  type FilePurpose,
  type FileView,
  type UploadedFile,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission, can, isSelf } from '../authz';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { ports } from '../ports';
import { recordAudit } from './audit-service';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Purposes a plain member may upload themselves; everything else needs board access. */
const SELF_SERVE_PURPOSES: FilePurpose[] = ['MEMBER_PHOTO'];

const RASTER_IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

function assertCanUpload(ctx: ServiceContext, purpose: FilePurpose): void {
  if (SELF_SERVE_PURPOSES.includes(purpose)) return;
  // Whoever writes campaigns may add images and attachments to them.
  if (purpose === 'EMAIL_ATTACHMENT' && can(ctx.actor, PERMISSIONS.COMMUNICATIONS_SEND)) return;
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
}

export async function uploadFile(
  ctx: ServiceContext,
  input: {
    purpose: FilePurpose;
    isPublic: boolean;
    filename: string;
    contentType: string;
    body: Buffer;
  },
): Promise<UploadedFile> {
  assertCanUpload(ctx, input.purpose);
  // Self-serve uploads may be public: only raster images, never HTML/SVG.
  if (
    (SELF_SERVE_PURPOSES.includes(input.purpose) ||
      // Public email files are images embedded in a campaign body.
      (input.purpose === 'EMAIL_ATTACHMENT' && input.isPublic)) &&
    !RASTER_IMAGES.includes(input.contentType.toLowerCase())
  ) {
    throw new ValidationError('Only PNG, JPEG, WebP or GIF images are accepted');
  }
  if (input.body.length === 0) throw new ValidationError('The file is empty');
  if (input.body.length > MAX_UPLOAD_BYTES) throw new ValidationError('The file is too large');
  await enforceDemoUploadLimits(ctx.tenant.id, input.contentType, input.body.length);

  const storage = ports.storage();
  const storageKey = `${input.purpose.toLowerCase()}/${randomUUID()}/${sanitiseFilename(input.filename)}`;
  const checksum = createHash('sha256').update(input.body).digest('hex');

  await storage.put({
    key: storageKey,
    body: input.body,
    contentType: input.contentType,
    isPublic: input.isPublic,
  });

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const file = await uow.tx.fileObject.create({
      data: {
        tenantId: ctx.tenant.id,
        purpose: input.purpose,
        storageKey,
        filename: input.filename.slice(0, 255),
        contentType: input.contentType,
        sizeBytes: input.body.length,
        checksum,
        isPublic: input.isPublic,
        uploadedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'file.uploaded',
      entityType: 'FileObject',
      entityId: file.id,
      after: { purpose: file.purpose, filename: file.filename, sizeBytes: file.sizeBytes },
    });

    const url = input.isPublic
      ? storage.publicUrl(storageKey)
      : await storage.signedUrl(storageKey, 3600);

    return {
      id: file.id,
      storageKey: file.storageKey,
      filename: file.filename,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      url,
    };
  });
}

export async function getFile(ctx: ServiceContext, fileId: string): Promise<FileView> {
  const file = await forTenant(ctx.tenant.id).fileObject.findFirst({
    where: { id: fileId, deletedAt: null },
    select: {
      id: true,
      purpose: true,
      filename: true,
      contentType: true,
      sizeBytes: true,
      storageKey: true,
      isPublic: true,
      uploadedById: true,
      createdAt: true,
    },
  });
  if (!file) throw new NotFoundError('File');

  if (!file.isPublic && !(file.uploadedById && isSelf(ctx.actor, file.uploadedById))) {
    assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  }

  const storage = ports.storage();
  const url = file.isPublic
    ? storage.publicUrl(file.storageKey)
    : await storage.signedUrl(file.storageKey, 3600);

  return {
    id: file.id,
    purpose: file.purpose,
    filename: file.filename,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    url,
    createdAt: file.createdAt.toISOString(),
  };
}

export async function deleteFile(ctx: ServiceContext, fileId: string): Promise<void> {
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const file = await uow.tx.fileObject.findFirst({
      where: { id: fileId, deletedAt: null },
      select: { uploadedById: true },
    });
    if (!file) throw new NotFoundError('File');
    if (!(file.uploadedById && isSelf(ctx.actor, file.uploadedById))) {
      assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
    }
    await discardFileInTx(uow, ctx, fileId);
  });
}

/**
 * Soft-deletes a file and removes its bytes after commit. No permission check:
 * callers that own the file's lifecycle (e.g. a sponsor removing its image)
 * have already authorised the surrounding change. A missing or already deleted
 * file is a no-op.
 */
export async function discardFileInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  fileId: string,
): Promise<void> {
  const file = await uow.tx.fileObject.findFirst({
    where: { id: fileId, deletedAt: null },
    select: { id: true, storageKey: true },
  });
  if (!file) return;

  await uow.tx.fileObject.update({ where: { id: fileId }, data: { deletedAt: new Date() } });
  await recordAudit(uow, ctx, {
    action: 'file.deleted',
    entityType: 'FileObject',
    entityId: fileId,
  });
  uow.afterCommit(() => ports.storage().delete(file.storageKey));
}

function sanitiseFilename(name: string): string {
  const trimmed = name.trim().slice(-150);
  const safe = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_');
  return safe || 'file';
}

/**
 * Serves a file through our own `/files` route for adapters (local disk)
 * whose signed URL points back at the API rather than the storage provider.
 * Public files skip the signature; private ones need a valid one.
 */
export async function downloadFile(
  ctx: ServiceContext,
  storageKey: string,
  signature?: { expires: number; signature: string },
): Promise<{ body: Buffer; contentType: string; filename: string }> {
  const file = await forTenant(ctx.tenant.id).fileObject.findFirst({
    where: { storageKey, deletedAt: null },
    select: { storageKey: true, contentType: true, filename: true, isPublic: true },
  });
  if (!file) throw new NotFoundError('File');

  if (!file.isPublic) {
    const storage = ports.storage();
    if (
      !signature ||
      !storage.verifySignature?.(file.storageKey, signature.expires, signature.signature)
    ) {
      throw new ForbiddenError('Invalid or expired download link');
    }
  }

  const body = await ports.storage().get(file.storageKey);
  return { body, contentType: file.contentType, filename: file.filename };
}

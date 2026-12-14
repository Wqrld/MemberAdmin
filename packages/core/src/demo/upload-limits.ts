import { forTenant } from '@memberadmin/database';
import { DemoRestrictedError, isDemoTenant } from './guard';

export const DEMO_MAX_IMAGE_BYTES = 256 * 1024;
export const DEMO_MAX_FILES = 10;

/** Demo tenants may store a handful of small images and nothing else. */
export async function enforceDemoUploadLimits(
  tenantId: string,
  contentType: string,
  size: number,
): Promise<void> {
  if (!(await isDemoTenant(tenantId))) return;
  if (!/^image\/(png|jpeg|webp|gif)$/i.test(contentType))
    throw new DemoRestrictedError('file uploads other than images');
  if (size > DEMO_MAX_IMAGE_BYTES) throw new DemoRestrictedError('images larger than 256 KB');
  const count = await forTenant(tenantId).fileObject.count({ where: { deletedAt: null } });
  if (count >= DEMO_MAX_FILES) throw new DemoRestrictedError('more than 10 uploaded files');
}

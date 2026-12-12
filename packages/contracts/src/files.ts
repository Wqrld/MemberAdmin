import { z } from 'zod';
import { paginationSchema, queryBooleanSchema } from './common';

/**
 * File uploads and CSV exports.
 *
 * Uploads are two steps: the client POSTs the bytes to `/files`, which stores
 * them and records a `FileObject`; references (branding logo, member photo,
 * sponsor image) are then set by id on the owning resource. Exports are
 * asynchronous because a member list can be large: the route creates an
 * `ExportJob` and enqueues it, the worker writes the CSV to object storage and
 * stamps a signed download URL back onto the job.
 */

export const filePurposeSchema = z.enum([
  'LOGO',
  'BANNER',
  'SPONSOR',
  'MEMBER_PHOTO',
  'EMAIL_ATTACHMENT',
  'IMPORT',
  'DOCUMENT',
  /** Expense claim receipt: private, PDF or image; members with `expenses:submit` may upload. */
  'RECEIPT',
]);
export type FilePurpose = z.infer<typeof filePurposeSchema>;

export const uploadFileSchema = z.object({
  purpose: filePurposeSchema,
  isPublic: queryBooleanSchema.default(false),
});

export interface UploadedFile {
  id: string;
  storageKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  url: string;
}

export interface FileView {
  id: string;
  purpose: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  url: string;
  createdAt: string;
}

// --- Exports -----------------------------------------------------------------

export const exportKindSchema = z.enum(['MEMBERS', 'CHARGES', 'SIGNUPS', 'FULL']);
export type ExportKind = z.infer<typeof exportKindSchema>;

export const createExportSchema = z.object({
  kind: exportKindSchema,
  /** Forwarded to the generator as filter parameters. */
  params: z.record(z.unknown()).default({}),
});
export type CreateExportInput = z.infer<typeof createExportSchema>;

export const exportListQuerySchema = paginationSchema;
export type ExportListQuery = z.infer<typeof exportListQuerySchema>;

export interface ExportJobView {
  id: string;
  kind: string;
  status: string;
  rowCount: number | null;
  error: string | null;
  /** Signed URL to download the generated file, only once COMPLETED. */
  downloadUrl: string | null;
  expiresAt: string | null;
  createdAt: string;
}

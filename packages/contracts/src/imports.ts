import { z } from 'zod';
import { paginationSchema, uuidSchema } from './common';
import { memberStatusSchema } from './member-status';

export const importPresetSchema = z.enum(['GENERIC', 'CONGRESSUS', 'CONSCRIBO']);
export type ImportPreset = z.infer<typeof importPresetSchema>;

/** Member fields a spreadsheet column can be mapped to. `custom:<key>` maps a custom field. */
export const IMPORT_TARGETS = [
  'email',
  'firstName',
  'namePrefix',
  'lastName',
  /** Single "Name" column; split into first and last name (best effort). */
  'fullName',
  'preferredName',
  'phone',
  'dateOfBirth',
  'addressLine1',
  'addressLine2',
  'postalCode',
  'city',
  'country',
  'studentNumber',
  'institution',
  'iban',
  'bic',
  'accountHolder',
  'status',
  /** Membership type, matched by name. */
  'tier',
  /** Group names separated by `;`, `,` or `|`. */
  'groups',
  'joinedAt',
  'leftAt',
  'locale',
  /** Becomes a dated note on the member. */
  'notes',
  'emergencyContactName',
  'emergencyContactPhone',
] as const;
export type ImportTarget = (typeof IMPORT_TARGETS)[number];

export const importTargetSchema = z
  .string()
  .refine(
    (v) => (IMPORT_TARGETS as readonly string[]).includes(v) || /^custom:[a-z0-9_]{1,60}$/i.test(v),
    'Unknown import target',
  );

export const importMappingSchema = z.record(z.string().max(300), importTargetSchema.nullable());
export type ImportMapping = z.infer<typeof importMappingSchema>;

export const importOptionsSchema = z.object({
  /** What to do when a row's email already belongs to a member. */
  onDuplicate: z.enum(['skip', 'update']).default('skip'),
  /** Status for rows without a (valid) status column. */
  defaultStatus: memberStatusSchema.default('ACTIVE'),
  /** Applied to rows without a tier column value. */
  defaultTierId: uuidSchema.nullish(),
  /** Added to every imported member. */
  defaultGroupId: uuidSchema.nullish(),
  createMissingGroups: z.boolean().default(false),
});
export type ImportOptions = z.infer<typeof importOptionsSchema>;

export const saveImportMappingSchema = z.object({
  mapping: importMappingSchema,
  options: importOptionsSchema.default({}),
});
export type SaveImportMappingInput = z.infer<typeof saveImportMappingSchema>;

export const importUploadQuerySchema = z.object({
  filename: z.string().trim().min(1).max(255),
  preset: importPresetSchema.default('GENERIC'),
  /** XLSX only; defaults to the first sheet. */
  sheet: z.string().trim().max(100).optional(),
});

export const importListQuerySchema = paginationSchema;

export const importStatusSchema = z.enum([
  'UPLOADED',
  'VALIDATED',
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
]);
export type ImportStatus = z.infer<typeof importStatusSchema>;

export interface ImportRowIssue {
  /** 1-based row number in the file, counting the header as row 1. */
  row: number;
  level: 'error' | 'warning';
  field: string | null;
  code: string;
  message: string;
}

export interface ImportReport {
  totalRows: number;
  create: number;
  update: number;
  skip: number;
  errorRows: number;
  warningRows: number;
  /** First 500 issues. */
  issues: ImportRowIssue[];
  issuesTruncated: boolean;
  /** Values that matched nothing, e.g. group names that do not exist (and will not be created). */
  unmatched: { tiers: string[]; groups: string[]; customFields: string[] };
  groupsToCreate: string[];
}

export interface ImportCommitResult {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  /** First 200 row failures that happened while committing. */
  failures: Array<{ row: number; message: string }>;
}

export interface ImportJobView {
  id: string;
  filename: string;
  preset: ImportPreset;
  status: ImportStatus;
  headers: string[];
  /** First 5 data rows, for the mapping screen. */
  sample: string[][];
  mapping: ImportMapping;
  options: ImportOptions;
  totalRows: number;
  processedRows: number;
  report: ImportReport | null;
  result: ImportCommitResult | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ImportPresetInfo {
  preset: ImportPreset;
  label: string;
  /** Lower-cased source header -> target, used to pre-fill the mapping. */
  columns: Record<string, string>;
  /** Free-text assumptions about the source system's export. */
  notes: string;
}

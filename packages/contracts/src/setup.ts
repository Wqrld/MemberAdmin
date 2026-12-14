import { z } from 'zod';

/**
 * First-run setup checklist. Completion is derived server-side from real data;
 * only "skipped" and "hidden" are stored.
 */

export const SETUP_STEP_KEYS = [
  'branding',
  'tiers',
  'dues',
  'billing',
  'import',
  'signupForm',
  'board',
  'dpa',
  'email',
] as const;
export const setupStepKeySchema = z.enum(SETUP_STEP_KEYS);
export type SetupStepKey = z.infer<typeof setupStepKeySchema>;

/** Steps that can be skipped ("start fresh", "not needed"). The rest stay open until done. */
export const SKIPPABLE_SETUP_STEPS: SetupStepKey[] = [
  'import',
  'board',
  'email',
  'billing',
  'dues',
];

export type SetupStepState = 'done' | 'skipped' | 'todo';

export interface SetupStepView {
  key: SetupStepKey;
  state: SetupStepState;
  skippable: boolean;
  /** Short facts for the step, e.g. the number of tiers; the SPA formats them. */
  detail?: Record<string, string | number | boolean | null>;
}

export interface SetupStatus {
  /** Only steps the caller may act on. */
  steps: SetupStepView[];
  /** done + skipped. */
  completed: number;
  total: number;
  /** Every step is done or skipped. */
  allDone: boolean;
  hidden: boolean;
  /** Nothing configured at all yet: show the welcome state. */
  brandNew: boolean;
  /** First active sign-up form, for the copy-link and embed helpers. */
  signupFormSlug: string | null;
}

export const setupStepParamSchema = z.object({ key: setupStepKeySchema });

export const patchSetupSchema = z.object({
  hidden: z.boolean(),
});
export type PatchSetupInput = z.infer<typeof patchSetupSchema>;

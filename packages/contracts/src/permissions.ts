/**
 * The permission vocabulary.
 *
 * Permissions live in code rather than in a database table: they are branch
 * conditions, so they must be versioned with the branches that read them.
 * Roles (per tenant, in the database) map to sets of these strings, and public
 * API keys are scoped with the same vocabulary.
 */
export const PERMISSIONS = {
  MEMBERS_READ: 'members:read',
  MEMBERS_WRITE: 'members:write',
  MEMBERS_APPROVE: 'members:approve',
  MEMBERS_DELETE: 'members:delete',
  MEMBERS_EXPORT: 'members:export',

  ROLES_MANAGE: 'roles:manage',
  COMMITTEES_READ: 'committees:read',
  COMMITTEES_WRITE: 'committees:write',
  GROUPS_WRITE: 'groups:write',

  ACTIVITIES_READ: 'activities:read',
  ACTIVITIES_WRITE: 'activities:write',
  ACTIVITIES_PUBLISH: 'activities:publish',
  SIGNUPS_READ: 'signups:read',
  SIGNUPS_MANAGE: 'signups:manage',

  PAYMENTS_READ: 'payments:read',
  PAYMENTS_MANAGE: 'payments:manage',
  MEMBERSHIPS_MANAGE: 'memberships:manage',
  /** Submit and follow one's own expense claims (declaraties). */
  EXPENSES_SUBMIT: 'expenses:submit',
  /** See every claim, approve/reject/return them, pay them out, manage categories. */
  EXPENSES_MANAGE: 'expenses:manage',

  COMMUNICATIONS_SEND: 'communications:send',

  SETTINGS_MANAGE: 'settings:manage',
  API_KEYS_MANAGE: 'apikeys:manage',
  WEBHOOKS_MANAGE: 'webhooks:manage',
  AUDIT_READ: 'audit:read',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: Permission[] = Object.values(PERMISSIONS);

/** Permissions a public API key may hold; deliberately narrower than a role. */
export const API_KEY_SCOPES: Permission[] = [
  PERMISSIONS.MEMBERS_READ,
  PERMISSIONS.MEMBERS_WRITE,
  PERMISSIONS.ACTIVITIES_READ,
  PERMISSIONS.ACTIVITIES_WRITE,
  PERMISSIONS.SIGNUPS_READ,
  PERMISSIONS.SIGNUPS_MANAGE,
  PERMISSIONS.PAYMENTS_READ,
  PERMISSIONS.COMMITTEES_READ,
  // Added with the full public API (B5): approvals, tier assignment and full IBANs.
  PERMISSIONS.MEMBERS_APPROVE,
  PERMISSIONS.MEMBERSHIPS_MANAGE,
  PERMISSIONS.PAYMENTS_MANAGE,
  PERMISSIONS.GROUPS_WRITE,
];

/**
 * Permissions a role-bound API key never inherits from its role, whatever the
 * role holds: configuration and credential management stay session-only.
 */
export const API_KEY_ROLE_EXCLUDED: Permission[] = [
  PERMISSIONS.ROLES_MANAGE,
  PERMISSIONS.SETTINGS_MANAGE,
  PERMISSIONS.API_KEYS_MANAGE,
  PERMISSIONS.WEBHOOKS_MANAGE,
];

export interface RolePreset {
  key: string;
  name: string;
  description: string;
  permissions: Permission[];
  isDefault?: boolean;
}

/**
 * Seeded into every new tenant. Boards can edit the permission sets afterwards;
 * `isSystem` roles cannot be deleted so that a tenant can never lock itself out.
 */
export const SYSTEM_ROLES: RolePreset[] = [
  {
    key: 'board',
    name: 'Bestuur',
    description: 'Full access to members, activities, finances and settings.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'treasurer',
    name: 'Penningmeester',
    description: 'Manages membership fees, charges and payments.',
    permissions: [
      PERMISSIONS.MEMBERS_READ,
      PERMISSIONS.MEMBERS_EXPORT,
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.PAYMENTS_MANAGE,
      PERMISSIONS.MEMBERSHIPS_MANAGE,
      PERMISSIONS.EXPENSES_SUBMIT,
      PERMISSIONS.EXPENSES_MANAGE,
      PERMISSIONS.ACTIVITIES_READ,
      PERMISSIONS.SIGNUPS_READ,
      PERMISSIONS.AUDIT_READ,
    ],
  },
  {
    key: 'trainer',
    name: 'Trainer',
    description: 'Schedules activities and manages who attends them.',
    permissions: [
      PERMISSIONS.MEMBERS_READ,
      PERMISSIONS.ACTIVITIES_READ,
      PERMISSIONS.ACTIVITIES_WRITE,
      PERMISSIONS.ACTIVITIES_PUBLISH,
      PERMISSIONS.SIGNUPS_READ,
      PERMISSIONS.SIGNUPS_MANAGE,
      PERMISSIONS.COMMITTEES_READ,
    ],
  },
  {
    key: 'member',
    name: 'Lid',
    description: 'Sees activities and manages their own profile and signups.',
    permissions: [
      PERMISSIONS.ACTIVITIES_READ,
      PERMISSIONS.COMMITTEES_READ,
      PERMISSIONS.EXPENSES_SUBMIT,
    ],
    isDefault: true,
  },
];

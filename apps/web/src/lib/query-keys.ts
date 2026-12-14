/**
 * Query keys, rooted at the tenant.
 *
 * Every key starts `['t', tenantId, …]` so cached data can never bleed between
 * associations, and so "everything about members" is one prefix to invalidate.
 */
export const queryKeys = {
  /**
   * Not tenant-rooted: the hostname fixes the association for the lifetime of
   * the page, so there is only ever one bootstrap in the cache.
   */
  bootstrap: ["bootstrap"] as const,
  /** Same page-lifetime reasoning: platform or association, decided by the hostname. */
  host: ["host"] as const,

  me: (tenantId: string) => ["t", tenantId, "me"] as const,

  tenant: (tenantId: string) => ["t", tenantId] as const,

  activities: {
    all: (tenantId: string) => ["t", tenantId, "activities"] as const,
    upcoming: (tenantId: string) =>
      ["t", tenantId, "activities", "upcoming"] as const,
    mine: (tenantId: string) => ["t", tenantId, "activities", "mine"] as const,
    /** `audience` keeps anonymous and signed-in results apart: visibility differs. */
    list: (tenantId: string, audience: string, params: object) =>
      ["t", tenantId, "activities", "list", audience, params] as const,
    detail: (tenantId: string, audience: string, id: string) =>
      ["t", tenantId, "activities", "detail", audience, id] as const,
    signups: (tenantId: string, id: string) =>
      ["t", tenantId, "activities", "signups", id] as const,
    /** What the last signup call answered (registered or waitlisted); the API cannot be asked later. */
    signupResult: (tenantId: string, id: string) =>
      ["t", tenantId, "activities", "signup-result", id] as const,
  },

  members_search: (tenantId: string, q: string) =>
    ["t", tenantId, "members", "search", q] as const,

  structure: {
    committees: (tenantId: string) => ["t", tenantId, "committees"] as const,
    groups: (tenantId: string) => ["t", tenantId, "groups"] as const,
    roles: (tenantId: string) => ["t", tenantId, "roles"] as const,
  },

  account: {
    notifications: (tenantId: string) =>
      ["t", tenantId, "account", "notifications"] as const,
  },

  billing: {
    all: (tenantId: string) => ["t", tenantId, "billing"] as const,
    myCharges: (tenantId: string) =>
      ["t", tenantId, "billing", "charges", "me"] as const,
  },

  signupForms: {
    /** Anonymous: the public page data for `/join/<slug>`. */
    public: (slug: string) => ["signup-form", slug] as const,
    admin: (tenantId: string) => ["t", tenantId, "signup-forms"] as const,
  },

  settings: {
    view: (tenantId: string) => ["t", tenantId, "settings"] as const,
    customFields: (tenantId: string) =>
      ["t", tenantId, "custom-fields"] as const,
    domains: (tenantId: string) => ["t", tenantId, "domains"] as const,
  },

  integrations: {
    apiKeys: (tenantId: string) => ["t", tenantId, "api-keys"] as const,
    webhooks: (tenantId: string) => ["t", tenantId, "webhooks"] as const,
  },

  consents: {
    mine: (tenantId: string) => ["t", tenantId, "consents", "me"] as const,
  },

  resignation: {
    mine: (tenantId: string) => ["t", tenantId, "resignation", "me"] as const,
  },

  admin: {
    attention: (tenantId: string) =>
      ["t", tenantId, "admin", "attention"] as const,
    setup: (tenantId: string) => ["t", tenantId, "admin", "setup"] as const,
  },

  members: {
    all: (tenantId: string) => ["t", tenantId, "members"] as const,
    me: (tenantId: string) => ["t", tenantId, "members", "me"] as const,
  },
} as const

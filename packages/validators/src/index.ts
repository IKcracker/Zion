import { z } from "zod";

/**
 * Request schemas shared by the API (authoritative validation) and the web forms (early feedback).
 * Field names are camelCase; the API maps them to snake_case columns.
 */

export const ORG_ROLES = ["owner", "admin", "manager", "developer", "support", "viewer"] as const;
export const INVITABLE_ROLES = ["admin", "manager", "developer", "support", "viewer"] as const;
export const CLIENT_STATUSES = ["active", "inactive", "archived"] as const;
export const PROJECT_STATUSES = [
  "planning",
  "implementation",
  "internal_testing",
  "uat",
  "live",
  "ongoing_support",
  "on_hold",
  "cancelled",
  "completed",
  "archived",
] as const;
export const PROJECT_HEALTH = ["unknown", "on_track", "at_risk", "off_track"] as const;
export const ENVIRONMENT_KINDS = [
  "development",
  "testing",
  "uat",
  "production",
  "sandbox",
] as const;

export const orgRoleSchema = z.enum(ORG_ROLES);
export const idSchema = z.uuid();

const trimmed = (max: number) => z.string().trim().max(max);
/** Optional text: "" and null clear the value. */
const optionalText = (max: number) =>
  z.preprocess((v) => (v === "" ? null : v), trimmed(max).nullable().optional());
const optionalUrl = z.preprocess(
  (v) => (v === "" ? null : v),
  z
    .url({ protocol: /^https?$/ })
    .max(500)
    .nullable()
    .optional(),
);
const optionalEmail = z.preprocess(
  (v) => (v === "" ? null : v),
  z.email().max(254).nullable().optional(),
);
const optionalDate = z.preprocess((v) => (v === "" ? null : v), z.iso.date().nullable().optional());
const optionalId = z.preprocess((v) => (v === "" ? null : v), idSchema.nullable().optional());

export const orgSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/, "3–48 lowercase letters, digits or hyphens");
export const clientSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "Lowercase letters, digits or hyphens");
export const projectCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,15}$/, "2–16 uppercase letters, digits or hyphens");

/** "Acme Corp." → "acme-corp" */
export function slugify(value: string, max = 48): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

// ── Organisations ──────────────────────────────────────────────
export const createOrganisationSchema = z.object({
  name: trimmed(100).min(2),
  slug: orgSlugSchema,
});
export const updateOrganisationSchema = z
  .object({
    name: trimmed(100).min(2),
    logoUrl: optionalUrl,
    industry: optionalText(100),
    companySize: optionalText(50),
    country: optionalText(100),
    timezone: trimmed(64).min(1),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/),
    retentionDays: z.coerce.number().int().min(30).max(3650),
  })
  .partial();

// ── Members and invitations ────────────────────────────────────
export const updateMemberSchema = z.object({
  role: orgRoleSchema.optional(),
  status: z.enum(["active", "suspended"]).optional(),
});
export const createInvitationSchema = z.object({
  email: z.email().trim().toLowerCase().max(254),
  role: z.enum(INVITABLE_ROLES),
});
export const acceptInvitationSchema = z.object({ token: z.string().min(32).max(128) });
export const assignMemberSchema = z.object({ userId: idSchema });

// ── Clients ────────────────────────────────────────────────────
const clientFields = {
  name: trimmed(120).min(1),
  description: trimmed(2000),
  industry: trimmed(100),
  website: optionalUrl,
  primaryContact: optionalText(120),
  contactEmail: optionalEmail,
  accountManagerId: optionalId,
};
export const createClientSchema = z.object({
  organisationId: idSchema,
  ...clientFields,
  slug: clientSlugSchema.optional(),
  description: clientFields.description.default(""),
  industry: clientFields.industry.default(""),
});
export const updateClientSchema = z
  .object({ ...clientFields, slug: clientSlugSchema, status: z.enum(CLIENT_STATUSES) })
  .partial();

// ── Projects ───────────────────────────────────────────────────
const projectFields = {
  name: trimmed(120).min(1),
  description: trimmed(4000),
  type: trimmed(100),
  implementationScope: trimmed(4000),
  startDate: optionalDate,
  targetDate: optionalDate,
  managerId: optionalId,
};
const datesInOrder = (v: { startDate?: string | null; targetDate?: string | null }) =>
  !v.startDate || !v.targetDate || v.targetDate >= v.startDate;
const dateOrderIssue = {
  message: "Target date must be on or after the start date",
  path: ["targetDate"],
};

export const createProjectSchema = z
  .object({
    organisationId: idSchema,
    clientId: idSchema,
    code: projectCodeSchema,
    ...projectFields,
    description: projectFields.description.default(""),
    type: projectFields.type.default(""),
    implementationScope: projectFields.implementationScope.default(""),
  })
  .refine(datesInOrder, dateOrderIssue);
export const updateProjectSchema = z
  .object({
    ...projectFields,
    code: projectCodeSchema,
    status: z.enum(PROJECT_STATUSES),
    health: z.enum(PROJECT_HEALTH),
    techStack: z.array(trimmed(40).min(1)).max(30),
    aiInstructions: trimmed(20000),
    businessRules: trimmed(20000),
  })
  .partial()
  .refine(datesInOrder, dateOrderIssue);

// ── Environments ───────────────────────────────────────────────
export const createEnvironmentSchema = z.object({
  name: trimmed(60).min(1),
  kind: z.enum(ENVIRONMENT_KINDS),
  description: trimmed(1000).default(""),
  baseUrl: optionalUrl,
  restricted: z.boolean().default(false),
});
export const updateEnvironmentSchema = z
  .object({
    name: trimmed(60).min(1),
    description: trimmed(1000),
    baseUrl: optionalUrl,
    restricted: z.boolean(),
    productionWritesEnabled: z.boolean(),
  })
  .partial();

// ── Queries and profile ────────────────────────────────────────
export const organisationScopeQuery = z.object({ organisationId: idSchema });
export const listProjectsQuery = organisationScopeQuery.extend({ clientId: idSchema.optional() });
export const listAuditQuery = organisationScopeQuery.extend({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});
export const updateProfileSchema = z.object({ fullName: optionalText(120) });

export type CreateOrganisationInput = z.infer<typeof createOrganisationSchema>;
export type CreateClientInput = z.infer<typeof createClientSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

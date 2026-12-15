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
    defaultAiModelId: idSchema.nullable(),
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

// ── MCP (Phase 2) ──────────────────────────────────────────────
// Mirrors the Postgres enums in 20261215120000_mcp_infrastructure.sql and @zion/security.
export const MCP_AUTH_TYPES = ["none", "bearer", "api_key"] as const;
export const MCP_OPERATION_TYPES = ["read", "write", "delete", "execute"] as const;
export const MCP_RISK_LEVELS = ["low", "medium", "high", "critical"] as const;
export const MCP_POLICY_MODES = ["default", "allow", "approval", "deny"] as const;
export const MCP_SCOPES = ["tools:list", "tools:read", "actions:propose"] as const;
export const MCP_EXECUTION_STATUSES = [
  "denied",
  "awaiting_approval",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "executed",
  "failed",
  "cancelled",
] as const;

const secretSchema = z.string().min(1, "Enter the secret").max(8192);
const headerNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,64}$/, "Letters, digits and hyphens only");
const reservedHeaders = new Set(["host", "content-length", "content-type", "cookie", "connection"]);

/** Credential input: write-only. The API encrypts it and never returns it. */
export const credentialInputSchema = z
  .discriminatedUnion("authType", [
    z.object({ authType: z.literal("none") }),
    z.object({ authType: z.literal("bearer"), secret: secretSchema }),
    z.object({
      authType: z.literal("api_key"),
      secret: secretSchema,
      headerName: headerNameSchema,
    }),
  ])
  .refine((v) => v.authType !== "api_key" || !reservedHeaders.has(v.headerName.toLowerCase()), {
    message: "This header cannot carry a credential",
    path: ["headerName"],
  });

const mcpUrlSchema = z.url({ protocol: /^https?$/ }).max(2048);

export const createMcpConnectionSchema = z.object({
  environmentId: idSchema,
  name: trimmed(120).min(1),
  namespace: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,23}$/, "2–24 lowercase letters, digits or underscores")
    .optional(),
  description: trimmed(2000).default(""),
  url: mcpUrlSchema,
  credential: credentialInputSchema,
  timeoutMs: z.coerce.number().int().min(1000).max(60000).default(15000),
  rateLimitPerMinute: z.coerce.number().int().min(1).max(600).default(60),
});
export const updateMcpConnectionSchema = z
  .object({
    name: trimmed(120).min(1),
    description: trimmed(2000),
    url: mcpUrlSchema,
    timeoutMs: z.coerce.number().int().min(1000).max(60000),
    rateLimitPerMinute: z.coerce.number().int().min(1).max(600),
  })
  .partial();

export const updateToolPolicySchema = z
  .object({
    reviewStatus: z.enum(["approved", "rejected"]),
    enabled: z.boolean(),
    riskLevel: z.enum(MCP_RISK_LEVELS),
    operationType: z.enum(MCP_OPERATION_TYPES),
    approvalRequired: z.boolean(),
    policyMode: z.enum(MCP_POLICY_MODES),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const executeToolSchema = z.object({
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export const rejectApprovalSchema = z.object({ reason: optionalText(1000) });

export const createMcpTokenSchema = z.object({
  environmentId: idSchema,
  name: trimmed(120).min(1),
  scopes: z.array(z.enum(MCP_SCOPES)).min(1).max(3),
  expiresInDays: z.coerce.number().int().min(1).max(90).default(30),
});

export const listExecutionsQuery = organisationScopeQuery.extend({
  connectionId: idSchema.optional(),
  toolId: idSchema.optional(),
  status: z.enum(MCP_EXECUTION_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
});
export const listApprovalsQuery = organisationScopeQuery.extend({
  status: z.enum(APPROVAL_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const listMcpConnectionsQuery = organisationScopeQuery.extend({
  projectId: idSchema.optional(),
});

export type CreateMcpConnectionInput = z.infer<typeof createMcpConnectionSchema>;

// ───────────────────────────── AI workspace (Phase 3) ─────────────────────────────

export const AI_PROVIDER_KINDS = ["anthropic", "openai", "simulated"] as const;
export const AI_CONVERSATION_VISIBILITIES = ["private", "project"] as const;
export const AI_ATTACHMENT_MAX_BYTES = 200 * 1024;
export const AI_ATTACHMENTS_MAX_TOTAL_BYTES = 512 * 1024;

const apiKey = z
  .string()
  .trim()
  .min(8, "Enter the provider's API key.")
  .max(500)
  .regex(/^[\x21-\x7e]+$/, "API keys contain no spaces or special characters.");
const price = z.coerce.number().min(0).max(10_000);

export const createAiProviderSchema = z
  .object({
    organisationId: idSchema,
    kind: z.enum(AI_PROVIDER_KINDS),
    name: z.string().trim().min(1).max(80),
    apiKey: apiKey.optional(),
  })
  .refine((v) => v.kind === "simulated" || v.apiKey, {
    message: "An API key is required.",
    path: ["apiKey"],
  });
export const updateAiProviderSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    status: z.enum(["active", "disabled"]).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update.");
export const aiProviderKeySchema = z.object({ apiKey });

export const updateAiModelSchema = z
  .object({
    enabled: z.boolean().optional(),
    isDefault: z.literal(true).optional(),
    inputPrice: price.optional(),
    outputPrice: price.optional(),
    cacheReadPrice: price.nullable().optional(),
    cacheWritePrice: price.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update.");

export const aiSettingsSchema = z.object({
  organisationId: idSchema,
  aiInstructions: z.string().max(20_000),
});

export const createConversationSchema = z.object({
  environmentId: idSchema.nullable().optional(),
  modelId: idSchema.optional(),
  title: z.string().trim().min(1).max(200).optional(),
  visibility: z.enum(AI_CONVERSATION_VISIBILITIES).default("private"),
  toolsEnabled: z.boolean().default(true),
});
export const updateConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    modelId: idSchema.optional(),
    visibility: z.enum(AI_CONVERSATION_VISIBILITIES).optional(),
    environmentId: idSchema.nullable().optional(),
    toolsEnabled: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update.");
export const listConversationsQuery = organisationScopeQuery.extend({
  projectId: idSchema.optional(),
  archived: z.enum(["true", "false"]).default("false"),
});

/** Text attachments only; images, PDFs and office files arrive with the knowledge engine. */
export const AI_ATTACHMENT_MEDIA_TYPE =
  /^(text\/[a-z0-9.+-]+|application\/(json|xml|x-yaml|yaml|x-sh|javascript|typescript|sql|x-ndjson))$/;
const attachmentSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mediaType: z.string().regex(AI_ATTACHMENT_MEDIA_TYPE, "Only text files can be attached."),
  content: z
    .string()
    .refine(
      (s) => new TextEncoder().encode(s).length <= AI_ATTACHMENT_MAX_BYTES,
      "Each file is limited to 200 KB.",
    )
    .refine((s) => !s.includes("\u0000"), "Binary files cannot be attached."),
});
export const sendMessageSchema = z
  .object({
    text: z.string().trim().min(1, "Write a message.").max(50_000),
    attachments: z.array(attachmentSchema).max(5).default([]),
  })
  .refine(
    (v) =>
      v.attachments.reduce((n, a) => n + new TextEncoder().encode(a.content).length, 0) <=
      AI_ATTACHMENTS_MAX_TOTAL_BYTES,
    { message: "Attachments are limited to 512 KB in total.", path: ["attachments"] },
  );

export const usageQuery = organisationScopeQuery.extend({ projectId: idSchema.optional() });
export const usageLimitSchema = z.object({
  organisationId: idSchema,
  projectId: idSchema.nullable().default(null),
  monthlyCostUsd: z.coerce.number().positive().max(1_000_000),
  warnPercent: z.coerce.number().int().min(1).max(100).default(80),
});

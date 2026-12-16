/**
 * External ticketing and repository integrations (Phase 5): webhook verification and parsing,
 * routing, and REST clients for Zoho Desk and GitHub. Fixed official hosts only (D-042).
 */
export * from "./github";
export * from "./http";
export * from "./webhooks";
export * from "./zoho";

export const INTEGRATION_KINDS = ["webhook", "zoho_desk", "github"] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];

export const integrationContext = (organisationId: string, integrationId: string, field: string) =>
  `integration:${organisationId}:${integrationId}:${field}`;

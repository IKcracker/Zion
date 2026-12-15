import type { OrgRole } from "@zion/auth/permissions";

/** Response shapes of the Zion API (camelCase, as serialised by apps/api). */

export interface OrganisationSummary {
  id: string;
  name: string;
  slug: string;
  status: string;
  role: OrgRole;
}

export interface Organisation extends OrganisationSummary {
  logoUrl: string | null;
  industry: string | null;
  companySize: string | null;
  country: string | null;
  timezone: string;
  currency: string;
  plan: string;
  retentionDays: number;
  createdAt: string;
}

export interface Me {
  profile: { id: string; email: string; fullName: string | null; avatarUrl: string | null };
  organisations: OrganisationSummary[];
}

export interface Member {
  userId: string;
  role: OrgRole;
  status: "active" | "suspended";
  email: string;
  fullName: string | null;
  createdAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
  createdAt: string;
}

export interface Client {
  id: string;
  organisationId: string;
  name: string;
  slug: string;
  description: string;
  industry: string;
  website: string | null;
  primaryContact: string | null;
  contactEmail: string | null;
  accountManagerId: string | null;
  status: "active" | "inactive" | "archived";
  createdAt: string;
  projectCount?: number;
  viewerRole?: OrgRole;
}

export interface Project {
  id: string;
  organisationId: string;
  clientId: string;
  clientName?: string;
  name: string;
  code: string;
  description: string;
  type: string;
  implementationScope: string;
  status: string;
  health: "unknown" | "on_track" | "at_risk" | "off_track";
  startDate: string | null;
  targetDate: string | null;
  managerId: string | null;
  techStack: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends Project {
  client: { id: string; name: string; slug: string };
  viewerRole: OrgRole;
  viewerCanManage: boolean;
}

export interface Environment {
  id: string;
  projectId: string;
  name: string;
  kind: "development" | "testing" | "uat" | "production" | "sandbox";
  description: string;
  baseUrl: string | null;
  restricted: boolean;
  productionWritesEnabled: boolean;
}

export interface AssignedMember {
  userId: string;
  email: string;
  fullName: string | null;
  role?: OrgRole;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  projectId: string | null;
  metadata: Record<string, unknown>;
  requestId: string | null;
  createdAt: string;
  actorId: string | null;
  actorEmail: string | null;
  actorName: string | null;
}

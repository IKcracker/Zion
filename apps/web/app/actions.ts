"use server";

/**
 * Workspace Server Actions. Each one is a thin, validated proxy to the Zion API, which re-checks
 * authentication, permissions and tenant scope (identifiers from the form are never trusted).
 */
import {
  assignMemberSchema,
  createClientSchema,
  createEnvironmentSchema,
  createInvitationSchema,
  createOrganisationSchema,
  createProjectSchema,
  updateClientSchema,
  updateEnvironmentSchema,
  updateMemberSchema,
  updateOrganisationSchema,
  updateProfileSchema,
  updateProjectSchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { checkbox, formObject, runAction } from "@/lib/actions";
import { api } from "@/lib/api";
import { siteUrl } from "@/lib/env";

type State = ActionState | undefined;
const enc = encodeURIComponent;

// ── Organisations ────────────────────────────────────────────────
export async function createOrganisation(_: State, form: FormData): Promise<ActionState> {
  let slug = "";
  const result = await runAction(async () => {
    const input = createOrganisationSchema.parse(formObject(form, ["name", "slug"]));
    slug = (await api<{ slug: string }>("POST", "/organisations", input)).data.slug;
  });
  if (result.ok) redirect(`/w/${slug}`);
  return result;
}

export async function updateOrganisation(orgId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateOrganisationSchema.parse(
      formObject(form, [
        "name",
        "industry",
        "companySize",
        "country",
        "timezone",
        "currency",
        "retentionDays",
      ]),
    );
    await api("PATCH", `/organisations/${enc(orgId)}`, input);
  }, "Organisation settings saved.");
}

export async function acceptInvitation(token: string): Promise<ActionState> {
  let slug = "";
  const result = await runAction(async () => {
    slug = (await api<{ slug: string }>("POST", "/invitations/accept", { token })).data.slug;
  });
  if (result.ok) redirect(`/w/${slug}`);
  return result;
}

// ── Members and invitations ──────────────────────────────────────
export async function inviteMember(orgId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = createInvitationSchema.parse(formObject(form, ["email", "role"]));
    const { data } = await api<{ acceptPath: string }>(
      "POST",
      `/organisations/${enc(orgId)}/invitations`,
      input,
    );
    // The token is shown once; only its hash is stored.
    return { value: `${siteUrl()}${data.acceptPath}` };
  }, "Invitation created. Share the link below with the invitee — it is shown only once.");
}

export async function revokeInvitation(orgId: string, invitationId: string) {
  return runAction(
    () => api("DELETE", `/organisations/${enc(orgId)}/invitations/${enc(invitationId)}`),
    "Invitation revoked.",
  );
}

export async function updateMember(orgId: string, userId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateMemberSchema.parse(formObject(form, ["role", "status"]));
    await api("PATCH", `/organisations/${enc(orgId)}/members/${enc(userId)}`, input);
  }, "Member updated.");
}

export async function removeMember(orgId: string, userId: string) {
  return runAction(
    () => api("DELETE", `/organisations/${enc(orgId)}/members/${enc(userId)}`),
    "Member removed.",
  );
}

export async function leaveOrganisation(orgId: string, userId: string) {
  const result = await runAction(() =>
    api("DELETE", `/organisations/${enc(orgId)}/members/${enc(userId)}`),
  );
  if (result.ok) redirect("/workspaces");
  return result;
}

// ── Clients ──────────────────────────────────────────────────────
const CLIENT_FIELDS = [
  "name",
  "slug",
  "description",
  "industry",
  "website",
  "primaryContact",
  "contactEmail",
  "accountManagerId",
] as const;

export async function createClient(orgId: string, orgSlug: string, _: State, form: FormData) {
  let id = "";
  const result = await runAction(async () => {
    const raw = formObject(form, CLIENT_FIELDS);
    const input = createClientSchema.parse({
      ...raw,
      slug: raw.slug || undefined,
      organisationId: orgId,
    });
    id = (await api<{ id: string }>("POST", "/clients", input)).data.id;
  });
  if (result.ok) redirect(`/w/${orgSlug}/clients/${id}`);
  return result;
}

export async function updateClient(clientId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateClientSchema.parse(formObject(form, [...CLIENT_FIELDS, "status"]));
    await api("PATCH", `/clients/${enc(clientId)}`, input);
  }, "Client saved.");
}

export async function addClientMember(clientId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = assignMemberSchema.parse(formObject(form, ["userId"]));
    await api("POST", `/clients/${enc(clientId)}/members`, input);
  }, "Member added to client.");
}

export async function removeClientMember(clientId: string, userId: string) {
  return runAction(
    () => api("DELETE", `/clients/${enc(clientId)}/members/${enc(userId)}`),
    "Member removed from client.",
  );
}

// ── Projects ─────────────────────────────────────────────────────
const PROJECT_FIELDS = [
  "name",
  "description",
  "type",
  "implementationScope",
  "startDate",
  "targetDate",
  "managerId",
] as const;

export async function createProject(orgId: string, orgSlug: string, _: State, form: FormData) {
  let id = "";
  const result = await runAction(async () => {
    const input = createProjectSchema.parse({
      ...formObject(form, [...PROJECT_FIELDS, "clientId", "code"]),
      organisationId: orgId,
    });
    id = (await api<{ id: string }>("POST", "/projects", input)).data.id;
  });
  if (result.ok) redirect(`/w/${orgSlug}/projects/${id}`);
  return result;
}

export async function updateProject(projectId: string, _: State, form: FormData) {
  return runAction(async () => {
    const raw = formObject(form, [...PROJECT_FIELDS, "code", "status", "health", "techStack"]);
    const input = updateProjectSchema.parse({
      ...raw,
      techStack:
        raw.techStack === undefined
          ? undefined
          : raw.techStack
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean),
    });
    await api("PATCH", `/projects/${enc(projectId)}`, input);
  }, "Project saved.");
}

export async function addProjectMember(projectId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = assignMemberSchema.parse(formObject(form, ["userId"]));
    await api("POST", `/projects/${enc(projectId)}/members`, input);
  }, "Member assigned.");
}

export async function removeProjectMember(projectId: string, userId: string) {
  return runAction(
    () => api("DELETE", `/projects/${enc(projectId)}/members/${enc(userId)}`),
    "Member unassigned.",
  );
}

// ── Environments ─────────────────────────────────────────────────
export async function createEnvironment(projectId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = createEnvironmentSchema.parse({
      ...formObject(form, ["name", "kind", "description", "baseUrl"]),
      restricted: checkbox(form, "restricted"),
    });
    await api("POST", `/projects/${enc(projectId)}/environments`, input);
  }, "Environment created.");
}

export async function updateEnvironment(environmentId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateEnvironmentSchema.parse({
      ...formObject(form, ["name", "description", "baseUrl"]),
      ...(form.has("protection")
        ? {
            restricted: checkbox(form, "restricted"),
            productionWritesEnabled: checkbox(form, "productionWritesEnabled"),
          }
        : {}),
    });
    await api("PATCH", `/environments/${enc(environmentId)}`, input);
  }, "Environment saved.");
}

export async function deleteEnvironment(environmentId: string) {
  return runAction(
    () => api("DELETE", `/environments/${enc(environmentId)}`),
    "Environment deleted.",
  );
}

export async function addEnvironmentMember(environmentId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = assignMemberSchema.parse(formObject(form, ["userId"]));
    await api("POST", `/environments/${enc(environmentId)}/members`, input);
  }, "Access granted.");
}

export async function removeEnvironmentMember(environmentId: string, userId: string) {
  return runAction(
    () => api("DELETE", `/environments/${enc(environmentId)}/members/${enc(userId)}`),
    "Access removed.",
  );
}

// ── Account ──────────────────────────────────────────────────────
export async function updateProfile(_: State, form: FormData) {
  return runAction(async () => {
    const input = updateProfileSchema.parse(formObject(form, ["fullName"]));
    await api("PATCH", "/me", input);
  }, "Profile saved.");
}

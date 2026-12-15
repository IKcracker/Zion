import { can } from "@zion/auth/permissions";
import { INVITABLE_ROLES, ORG_ROLES } from "@zion/validators";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select } from "@zion/ui/components/form";
import { Alert, EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import { Suspense } from "react";
import {
  inviteMember,
  leaveOrganisation,
  removeMember,
  revokeInvitation,
  updateMember,
} from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { getMe, getWorkspace } from "@/lib/data";
import { displayName, formatDate, ROLE_LABEL } from "@/lib/format";
import type { Invitation, Member } from "@/lib/types";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage({ params }: PageProps<"/w/[orgSlug]/team">) {
  return (
    <>
      <PageHeader title="Team" description="Members of this organisation and their roles." />
      <Suspense fallback={<ListSkeleton rows={5} />}>
        <Team params={params} />
      </Suspense>
    </>
  );
}

async function Team({ params }: Pick<PageProps<"/w/[orgSlug]/team">, "params">) {
  const { orgSlug } = await params;
  const [org, me] = await Promise.all([getWorkspace(orgSlug), getMe()]);
  const canManage = can(org.role, "members.manage");
  const [members, invitations] = await Promise.all([
    apiGet<Member[]>(`/organisations/${org.id}/members`),
    canManage ? apiGet<Invitation[]>(`/organisations/${org.id}/invitations`) : Promise.resolve([]),
  ]);
  const roleChoices =
    org.role === "owner" ? ORG_ROLES : ORG_ROLES.filter((r) => r !== "owner" && r !== "admin");

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Members ({members.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {members.map((member) => {
              const isSelf = member.userId === me.profile.id;
              const editable =
                canManage &&
                !isSelf &&
                (org.role === "owner" || !["owner", "admin"].includes(member.role));
              return (
                <li
                  key={member.userId}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {displayName(member)}{" "}
                      {isSelf && <span className="text-muted-foreground">(you)</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {member.email} · joined {formatDate(member.createdAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {member.status === "suspended" && (
                      <StatusBadge tone="warning">Suspended</StatusBadge>
                    )}
                    {editable ? (
                      <>
                        <ActionForm
                          inline
                          action={updateMember.bind(null, org.id, member.userId)}
                          submitLabel="Save"
                          size="sm"
                          variant="outline"
                        >
                          <Select
                            name="role"
                            defaultValue={member.role}
                            aria-label="Role"
                            className="w-40"
                          >
                            {roleChoices.map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABEL[role]}
                              </option>
                            ))}
                          </Select>
                          <Select
                            name="status"
                            defaultValue={member.status}
                            aria-label="Status"
                            className="w-32"
                          >
                            <option value="active">Active</option>
                            <option value="suspended">Suspended</option>
                          </Select>
                        </ActionForm>
                        <ActionForm
                          inline
                          action={removeMember.bind(null, org.id, member.userId)}
                          submitLabel="Remove"
                          size="sm"
                          variant="ghost"
                          confirm={`Remove ${displayName(member)} from ${org.name}?`}
                        />
                      </>
                    ) : (
                      <StatusBadge tone={member.role === "owner" ? "info" : "neutral"}>
                        {ROLE_LABEL[member.role] ?? member.role}
                      </StatusBadge>
                    )}
                    {isSelf && member.role !== "owner" && (
                      <ActionForm
                        inline
                        action={leaveOrganisation.bind(null, org.id, member.userId)}
                        submitLabel="Leave"
                        size="sm"
                        variant="ghost"
                        confirm={`Leave ${org.name}? You will lose access immediately.`}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Invitations</CardTitle>
            <CardDescription>
              Invitations expire after 7 days and can only be accepted by the invited email address.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ActionForm
              action={inviteMember.bind(null, org.id)}
              submitLabel="Create invitation"
              resetOnSuccess
              renderValue={(link) => (
                <Alert tone="info">
                  <p className="mb-1 font-medium">Invitation link</p>
                  <code className="block break-all text-xs">{link}</code>
                </Alert>
              )}
            >
              <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
                <Field label="Email" htmlFor="invite-email">
                  <Input id="invite-email" name="email" type="email" required />
                </Field>
                <Field label="Role" htmlFor="invite-role">
                  <Select id="invite-role" name="role" defaultValue="developer">
                    {INVITABLE_ROLES.filter((role) => org.role === "owner" || role !== "admin").map(
                      (role) => (
                        <option key={role} value={role}>
                          {ROLE_LABEL[role]}
                        </option>
                      ),
                    )}
                  </Select>
                </Field>
              </div>
            </ActionForm>
            {invitations.length === 0 ? (
              <EmptyState title="No pending invitations" />
            ) : (
              <ul className="divide-y divide-border">
                {invitations.map((invite) => (
                  <li
                    key={invite.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div>
                      <p className="text-sm">{invite.email}</p>
                      <p className="text-xs text-muted-foreground">
                        {ROLE_LABEL[invite.role]} · expires {formatDate(invite.expiresAt)}
                      </p>
                    </div>
                    <ActionForm
                      inline
                      action={revokeInvitation.bind(null, org.id, invite.id)}
                      submitLabel="Revoke"
                      size="sm"
                      variant="ghost"
                    />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : (
        <p className="text-xs text-muted-foreground">
          Only owners and admins can invite or manage members.
        </p>
      )}
    </div>
  );
}

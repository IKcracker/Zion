import type { Queryable } from "@zion/database";

/**
 * In-app notifications (ZION-098, D-058). Written by the worker; muted kinds are skipped; the
 * dedup key keeps a retried job from notifying twice.
 */
export const NOTIFICATION_KINDS = [
  "approval.requested",
  "run.failed",
  "run.completed",
  "workflow.message",
  "billing.notice",
  "report.ready",
  "export.ready",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationInput {
  organisationId: string;
  projectId: string | null;
  userIds: (string | null | undefined)[];
  kind: NotificationKind;
  title: string;
  body?: string;
  /** Path inside the workspace, e.g. "agent-runs/<id>". */
  link?: string;
  dedupKey: string;
}

export async function notify(db: Queryable, input: NotificationInput): Promise<number> {
  const users = [...new Set(input.userIds.filter((u): u is string => !!u))];
  let sent = 0;
  for (const userId of users) {
    const { rows } = await db.query(
      `insert into public.notifications (organisation_id, user_id, project_id, kind, title, body, link, dedup_key)
       select $1, $2, $3, $4, $5, $6, $7, $8
       where exists (select 1 from public.organisation_members m
                     where m.organisation_id = $1 and m.user_id = $2 and m.status = 'active')
         and not exists (select 1 from public.notification_preferences p
                         where p.user_id = $2 and p.organisation_id = $1 and p.kind = $4 and p.muted)
       on conflict (user_id, dedup_key) do nothing
       returning id`,
      [
        input.organisationId,
        userId,
        input.projectId,
        input.kind,
        input.title.slice(0, 200),
        (input.body ?? "").slice(0, 2000),
        input.link ?? null,
        input.dedupKey.slice(0, 300),
      ],
    );
    sent += rows.length;
  }
  return sent;
}

/**
 * Owners and admins, plus managers who can reach the project (mirrors `project_row_visible` for
 * each member, since the worker has no session).
 */
export async function projectApprovers(db: Queryable, projectId: string): Promise<string[]> {
  const { rows } = await db.query<{ userId: string }>(
    `select m.user_id as "userId" from public.projects p
     join public.organisation_members m on m.organisation_id = p.organisation_id and m.status = 'active'
     where p.id = $1 and (m.role in ('owner', 'admin') or (m.role = 'manager' and (
       exists (select 1 from public.project_members pm where pm.project_id = p.id and pm.user_id = m.user_id)
       or exists (select 1 from public.client_members cm where cm.client_id = p.client_id and cm.user_id = m.user_id))))`,
    [projectId],
  );
  return rows.map((r) => r.userId);
}

/** Project managers in the same sense as `can_manage_project` (for "notify project managers"). */
export async function projectManagers(db: Queryable, projectId: string): Promise<string[]> {
  const { rows } = await db.query<{ userId: string }>(
    `select m.user_id as "userId" from public.projects p
     join public.organisation_members m on m.organisation_id = p.organisation_id and m.status = 'active'
     where p.id = $1 and (m.role in ('owner', 'admin')
       or (m.role = 'manager' and (
         exists (select 1 from public.project_members pm where pm.project_id = p.id and pm.user_id = m.user_id)
         or exists (select 1 from public.client_members cm where cm.client_id = p.client_id and cm.user_id = m.user_id)))
       or (m.role = 'developer' and exists (
         select 1 from public.project_members pm where pm.project_id = p.id and pm.user_id = m.user_id)))`,
    [projectId],
  );
  return rows.map((r) => r.userId);
}

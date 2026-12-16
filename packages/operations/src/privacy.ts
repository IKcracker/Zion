import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { notify } from "@zion/agents";
import type { PrivilegedDatabase, Queryable } from "@zion/database";

/**
 * Data export, deletion and retention (ZION-110, D-063, D-064).
 *
 * Exports read only the public schema: credentials, provider keys and webhook secrets live in the
 * private schema and are never exported. Token hashes and derived search data are left out.
 */
const SKIPPED_TABLES = new Set(["knowledge_embeddings", "knowledge_chunks", "event_outbox"]);
const SKIPPED_COLUMNS = new Set(["token_hash", "external_token", "embedding", "content_tsv"]);
const MAX_ROWS_PER_TABLE = 100_000;
const MAX_BYTES = 200 * 1024 * 1024;
export const EXPORT_TTL_DAYS = 7;

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier ${name}`);
  return `"${name}"`;
};

/** Public tables with a given column, and their exportable columns. */
async function tablesWith(db: Queryable, column: string) {
  const { rows } = await db.query<{ table: string; columns: string[] }>(
    `select c.table_name as table,
       array_agg(c.column_name::text order by c.ordinal_position) as columns
     from information_schema.columns c
     join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
       and c.data_type not in ('bytea', 'USER-DEFINED', 'tsvector')
       and c.table_name in (select table_name from information_schema.columns
                            where table_schema = 'public' and column_name = $1)
     group by c.table_name order by c.table_name`,
    [column],
  );
  return rows
    .filter((r) => !SKIPPED_TABLES.has(r.table))
    .map((r) => ({ table: r.table, columns: r.columns.filter((c) => !SKIPPED_COLUMNS.has(c)) }));
}

/**
 * Rows matching each filter. `organisations`, when given, limits rows that belong to an
 * organisation to those organisations (account exports: only where the person is still a member).
 */
async function dump(
  db: Queryable,
  filters: { column: string; value: string }[],
  organisations?: string[],
) {
  const tables: Record<string, unknown[]> = {};
  for (const { column, value } of filters) {
    for (const t of await tablesWith(db, column)) {
      // The organisations table is scoped by its own id. Rows whose organisation has since been
      // deleted (organisation_id null) are the person's own and stay in.
      const scope = !organisations
        ? ""
        : t.table === "organisations"
          ? " and id = any($2::uuid[])"
          : t.columns.includes("organisation_id")
            ? " and (organisation_id is null or organisation_id = any($2::uuid[]))"
            : "";
      const { rows } = await db.query(
        `select ${t.columns.map(ident).join(", ")} from public.${ident(t.table)}
         where ${ident(column)} = $1${scope}
         limit ${MAX_ROWS_PER_TABLE}`,
        scope ? [value, organisations] : [value],
      );
      if (rows.length === 0) continue;
      const key = filters.length > 1 ? `${t.table}.by_${column}` : t.table;
      tables[key] = rows;
    }
  }
  return tables;
}

/**
 * Builds one queued export (maintenance queue). Claimed by status, so a repeated job does nothing.
 * `redelivered` (the queue started this job before, e.g. its worker died mid-build) may also take
 * over an export left `running`: the queue hands a job to one worker at a time.
 */
export async function buildExport(
  db: PrivilegedDatabase,
  exportId: string,
  options: { redelivered?: boolean } = {},
) {
  const claimed = (
    await db.query<{
      id: string;
      scope: "organisation" | "account";
      organisationId: string | null;
      requestedBy: string;
    }>(
      `update public.data_exports set status = 'running'
       where id = $1 and (status = 'queued' or ($2 and status = 'running'))
       returning id, scope, organisation_id as "organisationId", requested_by as "requestedBy"`,
      [exportId, options.redelivered ?? false],
    )
  ).rows[0];
  if (!claimed) return { status: "skipped" as const };
  try {
    let content: Record<string, unknown>;
    if (claimed.scope === "organisation") {
      const org = (
        await db.query(
          `select id, name, slug, industry, company_size, country, timezone, currency, plan, status,
             retention_days, created_at from public.organisations where id = $1`,
          [claimed.organisationId],
        )
      ).rows[0];
      const members = await db.query(
        `select p.id, p.email, p.full_name from public.profiles p
         join public.organisation_members m on m.user_id = p.id where m.organisation_id = $1`,
        [claimed.organisationId],
      );
      content = {
        organisation: org,
        people: members.rows,
        tables: await dump(db, [{ column: "organisation_id", value: claimed.organisationId! }]),
      };
    } else {
      const profile = (
        await db.query(
          "select id, email, full_name, created_at from public.profiles where id = $1",
          [claimed.requestedBy],
        )
      ).rows[0];
      // Records kept by an organisation the person has left belong to that organisation (W-3).
      const memberships = (
        await db.query<{ organisationId: string }>(
          `select organisation_id as "organisationId" from public.organisation_members
           where user_id = $1 and status = 'active'`,
          [claimed.requestedBy],
        )
      ).rows.map((r) => r.organisationId);
      const messages = await db.query(
        `select m.id, m.conversation_id, m.role, m.parts, m.created_at from public.ai_messages m
         join public.ai_conversations c on c.id = m.conversation_id
         where c.created_by = $1 and c.organisation_id = any($2::uuid[])
         order by m.created_at limit ${MAX_ROWS_PER_TABLE}`,
        [claimed.requestedBy, memberships],
      );
      content = {
        profile,
        tables: {
          ...(await dump(
            db,
            [
              { column: "user_id", value: claimed.requestedBy },
              { column: "created_by", value: claimed.requestedBy },
              { column: "actor_id", value: claimed.requestedBy },
            ],
            memberships,
          )),
          ai_messages_in_my_conversations: messages.rows,
        },
      };
    }
    const json = JSON.stringify({
      format: "zion-export",
      version: 1,
      scope: claimed.scope,
      generatedAt: new Date().toISOString(),
      note: "Credentials, API keys and webhook secrets are never exported.",
      ...content,
    });
    if (json.length > MAX_BYTES) throw new Error("The export is larger than 200 MB.");
    const file = gzipSync(json);
    await db.transaction(async (tx) => {
      await tx.query(
        `insert into private.data_export_files (export_id, content) values ($1, $2)
         on conflict (export_id) do update set content = excluded.content`,
        [claimed.id, file],
      );
      await tx.query(
        `update public.data_exports set status = 'ready', size_bytes = $2, sha256 = $3,
           expires_at = now() + make_interval(days => $4), completed_at = now() where id = $1`,
        [claimed.id, file.length, createHash("sha256").update(file).digest("hex"), EXPORT_TTL_DAYS],
      );
    });
    if (claimed.organisationId) {
      await notify(db, {
        organisationId: claimed.organisationId,
        projectId: null,
        userIds: [claimed.requestedBy],
        kind: "export.ready",
        title: "Your data export is ready",
        body: `It can be downloaded for ${EXPORT_TTL_DAYS} days.`,
        link: "settings/data",
        dedupKey: `export:${claimed.id}`,
      });
    }
    return { status: "ready" as const, bytes: file.length };
  } catch (error) {
    await db.query(
      "update public.data_exports set status = 'failed', error = $2, completed_at = now() where id = $1 and status = 'running'",
      [claimed.id, (error instanceof Error ? error.message : "Export failed.").slice(0, 500)],
    );
    return { status: "failed" as const };
  }
}

/** Organisations past their deletion date are deleted with everything they own (cascade). */
export async function purgeOrganisations(db: PrivilegedDatabase) {
  const { rows } = await db.query<{ id: string }>(
    `select id from public.organisations where deletion_scheduled_for <= now() order by deletion_scheduled_for limit 10`,
  );
  let purged = 0;
  for (const { id } of rows) {
    await db.transaction(async (tx) => {
      const deleted = await tx.query(
        "delete from public.organisations where id = $1 and deletion_scheduled_for <= now() returning id",
        [id],
      );
      if (deleted.rows.length === 0) return;
      purged++;
      await tx.query(
        `insert into public.audit_logs (organisation_id, action, target_type, target_id, metadata)
         values ($1, 'organisation.purged', 'organisations', $1, '{}')`,
        [id],
      );
    });
  }
  return purged;
}

export class AccountDeletionError extends Error {
  override name = "AccountDeletionError";
}

/**
 * Deletes a person's account. Refused while they are the only owner of an organisation: they must
 * transfer ownership first, or wait until a scheduled organisation deletion has run.
 */
export async function deleteAccount(db: PrivilegedDatabase, userId: string) {
  const blocking = await db.query<{ name: string }>(
    `select o.name from public.organisation_members m join public.organisations o on o.id = m.organisation_id
     where m.user_id = $1 and m.role = 'owner' and m.status = 'active'
       and not exists (select 1 from public.organisation_members x where x.organisation_id = m.organisation_id
         and x.role = 'owner' and x.status = 'active' and x.user_id <> $1)`,
    [userId],
  );
  if (blocking.rows.length > 0) {
    throw new AccountDeletionError(
      `You are the only owner of ${blocking.rows.map((r) => r.name).join(", ")}. Transfer ownership first, or delete the account after a scheduled organisation deletion has run.`,
    );
  }
  await db.transaction(async (tx) => {
    const orgs = await tx.query<{ organisationId: string }>(
      `select organisation_id as "organisationId" from public.organisation_members where user_id = $1`,
      [userId],
    );
    for (const { organisationId } of orgs.rows) {
      await tx.query(
        `insert into public.audit_logs (organisation_id, action, target_type, target_id, metadata)
         values ($1, 'member.account_deleted', 'profiles', $2, '{}')`,
        [organisationId, userId],
      );
    }
    await tx.query("delete from auth.users where id = $1", [userId]);
  });
}

/** Retention, expired exports, stuck exports and scheduled organisation deletions. */
export async function maintenanceTick(db: PrivilegedDatabase) {
  const retention = (await db.query<{ r: unknown }>("select private.apply_retention() as r"))
    .rows[0]?.r;
  const expired = await db.query(
    `update public.data_exports set status = 'expired' where status = 'ready' and expires_at <= now() returning id`,
  );
  await db.query(
    `delete from private.data_export_files f using public.data_exports e
     where e.id = f.export_id and e.status = 'expired'`,
  );
  // Exports whose queue job was lost (queue unavailable when requested, or flushed) are built here.
  const orphaned = await db.query<{ id: string }>(
    `select id from public.data_exports where status = 'queued' and created_at < now() - interval '10 minutes'
     order by created_at limit 5`,
  );
  let recoveredExports = 0;
  for (const { id } of orphaned.rows) {
    if ((await buildExport(db, id)).status === "ready") recoveredExports++;
  }
  const stuck = await db.query(
    `update public.data_exports set status = 'failed', error = 'The export did not finish.'
     where status in ('queued', 'running') and created_at < now() - interval '2 hours' returning id`,
  );
  const purged = await purgeOrganisations(db);
  return {
    retention,
    expiredExports: expired.rows.length,
    recoveredExports,
    failedExports: stuck.rows.length,
    purgedOrganisations: purged,
  };
}

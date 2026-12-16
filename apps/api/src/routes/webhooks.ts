import { createHash } from "node:crypto";

import type { Queryable } from "@zion/database";
import { HttpError, ok } from "@zion/http";
import {
  matchRoute,
  parseGenericWebhook,
  parseGitHubWebhook,
  parseZohoWebhook,
  verifyGenericWebhook,
  verifyGitHubWebhook,
  verifyZohoWebhook,
  WebhookError,
  githubConfigSchema,
  zohoConfigSchema,
  type RouteRule,
  type WebhookEvent,
} from "@zion/integrations";
import {
  INTEGRATION_COLUMNS,
  integrationSecret,
  SupportError,
  type IntegrationRow,
  type SupportJob,
} from "@zion/support";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { WebhookDeps } from "../lib/context";

/** Ticket webhook ingestion (ZION-071, ZION-072, D-043). Public: the signature is the credential. */
const BODY_LIMIT = 1024 * 1024;
const params = z.object({ id: z.uuid() });

interface Integration extends IntegrationRow {
  clientId: string | null;
  runAs: string | null;
  autoInvestigate: boolean;
}

type Outcome = "accepted" | "duplicate" | "ignored" | "unmatched";

const header = (request: FastifyRequest, name: string) => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const unauthorised = () =>
  new HttpError(401, "UNAUTHENTICATED", "The webhook signature could not be verified.");

export async function webhookRoutes(app: FastifyInstance, deps: WebhookDeps) {
  // Signatures cover the exact bytes received, so this scope keeps the raw body.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    "*",
    { parseAs: "buffer", bodyLimit: BODY_LIMIT },
    (_request, body, done) => done(null, body),
  );

  const privileged = () => {
    if (!deps.privileged)
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "The database is not configured.", {
        retryable: true,
      });
    return deps.privileged;
  };

  const load = async (id: string) => {
    const { rows } = await privileged().query<Integration>(
      `select ${INTEGRATION_COLUMNS}, i.client_id as "clientId", i.run_as as "runAs",
         i.auto_investigate as "autoInvestigate"
       from public.integrations i where i.id = $1 and i.status <> 'disabled'`,
      [id],
    );
    const integration = rows[0];
    if (!integration) throw new HttpError(404, "NOT_FOUND", "Unknown webhook.");
    return integration;
  };

  const secret = async (integration: Integration) => {
    try {
      return await integrationSecret(
        { privileged: privileged(), vault: deps.vault },
        integration,
        "webhook_secret",
      );
    } catch (error) {
      if (error instanceof SupportError) throw unauthorised();
      throw error;
    }
  };

  /** Zoho validates a new webhook with a GET (and a POST without events): both must answer 200. */
  app.get("/webhooks/:id", async (request) => {
    const { id } = params.parse(request.params);
    await load(id);
    return ok(request, { ready: true });
  });

  app.post("/webhooks/:id", async (request, reply) => {
    const { id } = params.parse(request.params);
    const integration = await load(id);
    const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const json = () => {
      try {
        return JSON.parse(body.toString("utf8")) as unknown;
      } catch {
        throw new HttpError(400, "BAD_REQUEST", "The payload is not JSON.");
      }
    };

    // A draft integration answers set-up checks (Zoho validation, GitHub ping) and stores nothing.
    if (integration.status !== "active")
      return ok(request, { processed: 0, reason: "The integration is not active." });

    let events: { deliveryId: string; event: WebhookEvent }[];
    try {
      if (integration.kind === "github") {
        verifyGitHubWebhook({
          secret: await secret(integration),
          body,
          signature: header(request, "x-hub-signature-256"),
        });
        const name = header(request, "x-github-event");
        if (name === "ping") return ok(request, { processed: 0 });
        const config = githubConfigSchema.parse(integration.config);
        events = [
          {
            deliveryId: header(request, "x-github-delivery") ?? sha256(body),
            event: parseGitHubWebhook(name, json(), { label: config.issueLabel }),
          },
        ];
      } else if (integration.kind === "zoho_desk") {
        const token = header(request, "x-zdesk-jwt");
        // Validation requests carry no events; there is nothing to verify or store.
        if (!token && (body.length === 0 || isEmptyList(body)))
          return ok(request, { processed: 0 });
        const config = zohoConfigSchema.parse(integration.config);
        if (!config.webhookId) throw new WebhookError("The webhook ID is not configured.");
        await verifyZohoWebhook({
          token,
          dataCentre: config.dataCentre,
          orgId: config.orgId,
          webhookId: config.webhookId,
          http: deps.support.http,
        });
        events = parseZohoWebhook(json());
      } else {
        verifyGenericWebhook({
          secret: await secret(integration),
          body,
          signature: header(request, "x-zion-signature"),
          timestamp: header(request, "x-zion-timestamp"),
        });
        events = [
          {
            deliveryId: header(request, "x-zion-delivery") ?? sha256(body),
            event: parseGenericWebhook(header(request, "x-zion-event"), json()),
          },
        ];
      }
    } catch (error) {
      if (error instanceof WebhookError) {
        // Signature failures say nothing more; a verified sender gets the parsing error.
        if (
          /signature|token|issuer|audience|algorithm|key|webhook id|timestamp/i.test(error.message)
        ) {
          request.log.warn({ integrationId: id, reason: error.message }, "webhook rejected");
          throw unauthorised();
        }
        throw new HttpError(400, "BAD_REQUEST", error.message);
      }
      throw error;
    }

    const jobs: SupportJob[] = [];
    const outcomes: Outcome[] = [];
    for (const { deliveryId, event } of events) {
      outcomes.push(
        await privileged().transaction((tx) => ingest(tx, integration, deliveryId, event, jobs)),
      );
    }
    await privileged().query(
      "update public.integrations set last_event_at = now(), last_error = null where id = $1",
      [id],
    );
    for (const job of jobs) {
      await deps.support
        .enqueue(job)
        .catch((error: Error) =>
          request.log.warn({ job: job.name, err: error.message }, "support job not queued"),
        );
    }
    const count = (o: Outcome) => outcomes.filter((x) => x === o).length;
    return reply.code(200).send(
      ok(request, {
        processed: outcomes.length,
        accepted: count("accepted"),
        unmatched: count("unmatched"),
        duplicate: count("duplicate"),
        ignored: count("ignored"),
      }),
    );
  });
}

/** One delivery, one transaction: dedupe, then create or update the ticket. */
async function ingest(
  tx: Queryable,
  integration: Integration,
  deliveryId: string,
  event: WebhookEvent,
  jobs: SupportJob[],
): Promise<Outcome> {
  const eventName =
    event.kind === "ticket"
      ? "ticket"
      : event.kind === "status"
        ? `status:${event.status}`
        : event.reason;
  const { rows: delivered } = await tx.query<{ id: string }>(
    `insert into public.webhook_deliveries (organisation_id, integration_id, delivery_id, event, status)
     values ($1, $2, $3, $4, 'ignored') on conflict (integration_id, delivery_id) do nothing returning id`,
    [integration.organisationId, integration.id, deliveryId, eventName.slice(0, 100)],
  );
  const delivery = delivered[0];
  if (!delivery) return "duplicate";
  const settle = async (status: Outcome, ticketId: string | null = null) => {
    await tx.query(
      "update public.webhook_deliveries set status = $2, ticket_id = $3 where id = $1",
      [delivery.id, status, ticketId],
    );
    return status;
  };

  if (event.kind === "ignore") return settle("ignored");

  if (event.kind === "status") {
    const { rows } = await tx.query<{ id: string }>(
      `update public.support_tickets set status = $3::text::public.ticket_status
       where integration_id = $1 and external_id = $2 and organisation_id = $4
         and status::text <> $3 returning id`,
      [
        integration.id,
        event.externalId,
        event.status === "closed" ? "closed" : "open",
        integration.organisationId,
      ],
    );
    return settle(rows[0] ? "accepted" : "ignored", rows[0]?.id ?? null);
  }

  const ticket = event.ticket;
  const { rows: existing } = await tx.query<{ id: string }>(
    "select id from public.support_tickets where integration_id = $1 and external_id = $2",
    [integration.id, ticket.externalId],
  );
  if (existing[0]) return settle("duplicate", existing[0].id);

  // Routing (ZION-072): explicit rules, then a project code, then the GitHub repository's project.
  const { rows: rules } = await tx.query<RouteRule>(
    `select id, match_field as "matchField", match_value as "matchValue", project_id as "projectId",
       environment_id as "environmentId"
     from public.integration_routes where integration_id = $1 order by position`,
    [integration.id],
  );
  const { rows: projects } = await tx.query<{ id: string; code: string }>(
    `select id, upper(code) as code from public.projects
     where organisation_id = $1 and ($2::uuid is null or client_id = $2) and status <> 'archived'`,
    [integration.organisationId, integration.clientId],
  );
  const route =
    matchRoute(rules, ticket, new Map(projects.map((p) => [p.code, p.id]))) ??
    (integration.kind === "github" && integration.projectId
      ? { projectId: integration.projectId, environmentId: null }
      : null);

  const source =
    integration.kind === "zoho_desk"
      ? "zoho_desk"
      : integration.kind === "github"
        ? "github"
        : "webhook";
  const { rows: created } = await tx.query<{ id: string }>(
    `insert into public.support_tickets (organisation_id, project_id, environment_id, source, integration_id, external_id,
       external_number, external_url, subject, description, priority, reporter_name, reporter_email, source_fields, reported_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, coalesce($15::timestamptz, now()))
     returning id`,
    [
      integration.organisationId,
      route?.projectId ?? null,
      route?.environmentId ?? null,
      source,
      integration.id,
      ticket.externalId,
      ticket.externalNumber ?? null,
      safeUrl(ticket.externalUrl),
      ticket.subject,
      ticket.description,
      ticket.priority ?? "medium",
      ticket.reporterName?.slice(0, 200) ?? null,
      ticket.reporterEmail?.slice(0, 320) ?? null,
      JSON.stringify(ticket.fields),
      validDate(ticket.reportedAt),
    ],
  );
  const ticketId = created[0]!.id;
  if (!route) return settle("unmatched", ticketId);

  // Automatic work runs as the configured person, never as the integration (D-044).
  if (integration.runAs) {
    jobs.push({ name: "ticket.classify", id: ticketId, actorId: integration.runAs });
    if (integration.autoInvestigate) {
      const { rows: investigation } = await tx.query<{ id: string }>(
        `insert into public.investigations (organisation_id, project_id, environment_id, ticket_id, kind, title,
           trigger_type, requested_by) values ($1, $2, $3, $4, 'ticket', $5, 'automatic', $6) returning id`,
        [
          integration.organisationId,
          route.projectId,
          route.environmentId,
          ticketId,
          ticket.subject,
          integration.runAs,
        ],
      );
      jobs.push({ name: "investigation.run", id: investigation[0]!.id });
    }
  }
  return settle("accepted", ticketId);
}

const sha256 = (body: Buffer) => createHash("sha256").update(body).digest("hex");

function isEmptyList(body: Buffer) {
  try {
    const parsed: unknown = JSON.parse(body.toString("utf8"));
    return Array.isArray(parsed)
      ? parsed.length === 0
      : !parsed || Object.keys(parsed).length === 0;
  } catch {
    return false;
  }
}

/** Only http(s) links are kept; they are rendered as links later. */
function safeUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString().slice(0, 2000)
      : null;
  } catch {
    return null;
  }
}

function validDate(value: string | undefined) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

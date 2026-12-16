import { createSign, generateKeyPairSync } from "node:crypto";

import { describe, expect, it } from "vitest";

import { applyChange, checkRepositoryPath } from "./github";
import {
  matchRoute,
  parseZohoWebhook,
  signGenericWebhook,
  verifyGenericWebhook,
  verifyGitHubWebhook,
  verifyZohoWebhook,
  type NormalisedTicket,
} from "./webhooks";

describe("webhook signatures", () => {
  it("accepts GitHub's published test vector and nothing else", () => {
    // https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
    const input = {
      secret: "It's a Secret to Everybody",
      body: Buffer.from("Hello, World!"),
      signature: "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
    };
    expect(() => verifyGitHubWebhook(input)).not.toThrow();
    expect(() => verifyGitHubWebhook({ ...input, body: Buffer.from("Hello, World?") })).toThrow(
      "Bad signature",
    );
    expect(() => verifyGitHubWebhook({ ...input, signature: undefined })).toThrow(
      "Missing signature",
    );
  });

  it("binds generic signatures to the timestamp", () => {
    const body = Buffer.from('{"id":"1","subject":"x"}');
    const signature = signGenericWebhook("s3cret", "1000", body);
    expect(() =>
      verifyGenericWebhook({
        secret: "s3cret",
        body,
        signature,
        timestamp: "1000",
        nowSeconds: 1100,
      }),
    ).not.toThrow();
    expect(() =>
      verifyGenericWebhook({
        secret: "s3cret",
        body,
        signature,
        timestamp: "1001",
        nowSeconds: 1100,
      }),
    ).toThrow("Bad signature");
    expect(() =>
      verifyGenericWebhook({
        secret: "s3cret",
        body,
        signature,
        timestamp: "1000",
        nowSeconds: 1400,
      }),
    ).toThrow("Stale");
  });

  it("verifies Zoho's RS256 token against the published keys, issuer and audience", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
    let fetched = 0;
    const http = {
      fetch: (async (url: string | URL | Request) => {
        fetched++;
        expect(String(url)).toBe("https://desk.zoho.eu/.well-known/jwks.json");
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }) as typeof fetch,
    };
    const now = 2_000_000_000;
    const token = (claims: object, kid = "k1") => {
      const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
      const unsigned = `${part({ alg: "RS256", typ: "JWT", kid })}.${part(claims)}`;
      const signature = createSign("RSA-SHA256")
        .update(unsigned)
        .sign(privateKey)
        .toString("base64url");
      return `${unsigned}.${signature}`;
    };
    const good = { iss: "orgId:123", aud: "webhookId:456", iat: now, exp: now + 300 };
    const check = (t: string) =>
      verifyZohoWebhook({
        token: t,
        dataCentre: "eu",
        orgId: "123",
        webhookId: "456",
        nowSeconds: now,
        http,
      });
    await expect(check(token(good))).resolves.toBeUndefined();
    await expect(check(token({ ...good, exp: (now + 300) * 1000 }))).resolves.toBeUndefined(); // milliseconds
    await expect(check(token({ ...good, iss: "orgId:999" }))).rejects.toThrow("issuer");
    await expect(check(token({ ...good, aud: "webhookId:1" }))).rejects.toThrow("audience");
    await expect(check(token({ ...good, exp: now - 3600 }))).rejects.toThrow("Expired");
    await expect(check(`${token(good).slice(0, -4)}AAAA`)).rejects.toThrow("Bad signature");
    expect(fetched).toBe(1); // keys are cached
  });
});

describe("ticket routing and parsing", () => {
  const ticket = (fields: Partial<NormalisedTicket>): NormalisedTicket => ({
    externalId: "1",
    subject: "s",
    description: "",
    fields: {},
    ...fields,
  });

  it("routes by the first matching rule, then an explicit project code, else triage", () => {
    const rules = [
      {
        id: "r1",
        matchField: "email_domain" as const,
        matchValue: "client-a.test",
        projectId: "A",
        environmentId: null,
      },
      {
        id: "r2",
        matchField: "label" as const,
        matchValue: "billing",
        projectId: "B",
        environmentId: "env",
      },
    ];
    const codes = new Map([["PRJ", "P"]]);
    expect(
      matchRoute(
        rules,
        ticket({ reporterEmail: "x@Client-A.test", fields: { labels: ["billing"] } }),
        codes,
      )?.projectId,
    ).toBe("A");
    expect(matchRoute(rules, ticket({ fields: { labels: ["Billing"] } }), codes)).toEqual({
      projectId: "B",
      environmentId: "env",
    });
    expect(matchRoute(rules, ticket({ fields: { projectCode: "prj" } }), codes)?.projectId).toBe(
      "P",
    );
    expect(matchRoute(rules, ticket({ reporterEmail: "x@other.test" }), codes)).toBeNull();
  });

  it("turns Zoho Ticket_Add events into plain-text tickets", () => {
    const [event, other] = parseZohoWebhook([
      {
        eventType: "Ticket_Add",
        eventTime: "1700000000000",
        payload: {
          id: "77",
          ticketNumber: "101",
          subject: "Login fails",
          description: "<p>It <b>fails</b>&amp; stops</p>",
          priority: "High",
          email: "a@b.test",
        },
      },
      { eventType: "Ticket_Update", payload: { id: "78" } },
    ]);
    expect(event!.event).toMatchObject({
      kind: "ticket",
      ticket: {
        externalId: "77",
        subject: "Login fails",
        priority: "high",
        reporterEmail: "a@b.test",
      },
    });
    expect(event!.event.kind === "ticket" && event!.event.ticket.description).not.toContain("<");
    expect(other!.event.kind).toBe("ignore");
  });
});

describe("repository changes", () => {
  it("applies a snippet only when it occurs exactly once, keeping CRLF files intact", () => {
    expect(applyChange("a\nb\nc\n", "b", "B")).toBe("a\nB\nc\n");
    expect(applyChange("a\r\nb\r\n", "a\nb", "x\ny")).toBe("x\r\ny\r\n");
    expect(() => applyChange("b b", "b", "B")).toThrow("more than once");
    expect(() => applyChange("a", "z", "Z")).toThrow("no longer matches");
    expect(applyChange(null, "", "new")).toBe("new");
    expect(() => applyChange("exists", "", "new")).toThrow("already exists");
  });

  it("refuses traversal and CI workflow paths", () => {
    expect(checkRepositoryPath("./src/a.ts")).toBe("src/a.ts");
    for (const bad of ["../etc/passwd", "/abs", "src//a", "a\\b", ".github/workflows/ci.yml"]) {
      expect(() => checkRepositoryPath(bad)).toThrow();
    }
  });
});

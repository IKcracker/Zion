import { createGuardedFetch, evaluateToolPolicy, type EgressPolicy } from "@zion/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { classifyTool, namespaceTools } from "./classify";
import { callRemoteTool, discoverServer, probeServer } from "./remote";
import { startSyntheticServer, type SyntheticServerHandle } from "./synthetic";

let server: SyntheticServerHandle;
let allowed: EgressPolicy;

beforeAll(async () => {
  server = await startSyntheticServer({ token: "test-upstream-token" });
  allowed = {
    allowedPrivateHosts: [new URL(server.url).host],
    maxResponseBytes: 1024 * 1024,
  };
});
afterAll(() => server.close());

const endpoint = () => ({
  url: server.url,
  headers: { authorization: "Bearer test-upstream-token" },
  timeoutMs: 5000,
});

describe("remote MCP client against the synthetic server", () => {
  it("initialises, discovers tools and calls a read tool", async () => {
    const fetch = createGuardedFetch(allowed);
    const probe = await probeServer(endpoint(), fetch);
    expect(probe.serverName).toBe("zion-synthetic");
    expect(probe.protocolVersion).toBeTruthy();

    const discovered = await discoverServer(endpoint(), fetch);
    expect(discovered.tools.map((t) => t.name).sort()).toEqual([
      "delete_record",
      "get_record",
      "search_records",
      "update_record",
    ]);
    const result = await callRemoteTool(endpoint(), fetch, "get_record", { id: "rec_002" });
    expect(result.structuredContent).toMatchObject({ name: "Globex" });
  });

  it("rejects wrong credentials, private destinations and redirects", async () => {
    const fetch = createGuardedFetch(allowed);
    await expect(
      probeServer({ ...endpoint(), headers: { authorization: "Bearer wrong" } }, fetch),
    ).rejects.toMatchObject({ code: "MCP_CONNECTION_FAILED" });

    const strict = createGuardedFetch({ allowedPrivateHosts: [], maxResponseBytes: 1024 });
    await expect(probeServer(endpoint(), strict)).rejects.toMatchObject({ code: "EGRESS_BLOCKED" });
    for (const url of [
      "https://127.0.0.1/mcp",
      "https://[::1]/mcp",
      "https://169.254.169.254/x",
      "https://intranet/mcp",
    ]) {
      await expect(probeServer({ ...endpoint(), url }, strict)).rejects.toMatchObject({
        code: "EGRESS_BLOCKED",
      });
    }
    await expect(fetch(server.url.replace("/mcp", "/redirect"), { method: "GET" })).rejects.toThrow(
      /redirect/,
    );
  });
});

describe("classification and policy", () => {
  it("classifies synthetic tools and namespaces them stably", () => {
    expect(classifyTool({ name: "get_record", annotations: { readOnlyHint: true } })).toEqual({
      operationType: "read",
      riskLevel: "low",
    });
    expect(classifyTool({ name: "update_record" }).operationType).toBe("write");
    // Upstream claims "read-only" cannot downgrade a delete.
    expect(
      classifyTool({ name: "delete_record", annotations: { readOnlyHint: true } }).operationType,
    ).toBe("delete");
    expect(classifyTool({ name: "run_shell" }).riskLevel).toBe("critical");
    const names = namespaceTools("zoho_crm", ["getRecord", "get-record", "x".repeat(80)]);
    expect(names.get("get-record")).toBe("zoho_crm__get_record");
    expect(names.get("getRecord")).toMatch(/^zoho_crm__get_record_[0-9a-f]{6}$/);
    expect(names.get("x".repeat(80))!.length).toBeLessThanOrEqual(64);
  });

  it("applies the environment matrix", () => {
    const base = {
      role: "developer" as const,
      connectionStatus: "active",
      environment: { kind: "development", productionWritesEnabled: false },
      tool: {
        enabled: true,
        reviewStatus: "approved" as const,
        removed: false,
        riskLevel: "low" as const,
        operationType: "read" as const,
        approvalRequired: false,
        policyMode: "default" as const,
      },
    };
    const decide = (patch: object, tool: object = {}) =>
      evaluateToolPolicy({ ...base, ...patch, tool: { ...base.tool, ...tool } }).outcome;
    expect(decide({})).toBe("allow");
    expect(decide({ role: "viewer" })).toBe("deny");
    expect(decide({}, { operationType: "write", riskLevel: "medium" })).toBe("approval");
    expect(decide({}, { reviewStatus: "changed" })).toBe("deny");
    expect(decide({}, { enabled: false })).toBe("deny");
    expect(decide({ scopes: ["tools:list"] })).toBe("deny");
    const prod = { environment: { kind: "production", productionWritesEnabled: false } };
    expect(decide(prod)).toBe("allow");
    expect(decide(prod, { operationType: "write" })).toBe("deny");
    expect(decide(prod, { operationType: "delete" })).toBe("deny");
    expect(decide({}, { riskLevel: "critical" })).toBe("deny");
    expect(decide({}, { operationType: "delete", riskLevel: "high" })).toBe("deny");
    expect(decide({}, { operationType: "delete", policyMode: "approval" })).toBe("approval");
    // "allow" never relaxes production or deletes.
    expect(
      decide(
        { environment: { kind: "production", productionWritesEnabled: true } },
        { operationType: "write", policyMode: "allow" },
      ),
    ).toBe("approval");
    expect(decide({}, { operationType: "write", riskLevel: "medium", policyMode: "allow" })).toBe(
      "allow",
    );
  });
});

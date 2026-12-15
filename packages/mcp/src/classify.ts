import { canonicalJson, sha256Hex, type OperationType, type RiskLevel } from "@zion/security";
import type { Tool } from "./remote";

/**
 * Tool namespacing and Zion-owned risk classification (ZION-031/032, blueprint §20).
 * Upstream annotations are hints from an untrusted server: they can only make a tool look more
 * dangerous, never less. Admins review and can adjust every classification before enabling.
 */

/** Provider-compatible tool names: lower-case letters, digits, underscores; at most 64 chars. */
export const TOOL_NAME_MAX = 64;
export const NAMESPACE_PATTERN = /^[a-z][a-z0-9_]{1,23}$/;

export function sanitizeName(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_{2,}/g, "_");
}

/** Namespace derived from a connection name, e.g. "Zoho CRM" → "zoho_crm". */
export function namespaceFrom(name: string): string {
  const base = sanitizeName(name).slice(0, 24).replace(/_+$/, "");
  const withLetter = /^[a-z]/.test(base) ? base : `m_${base}`;
  return withLetter.length >= 2 ? withLetter.slice(0, 24) : "mcp";
}

/**
 * Stable namespaced names for one connection's tools: `<namespace>__<tool>`. Over-long names are
 * truncated with a short hash suffix; collisions after sanitising are disambiguated the same way,
 * deterministically by original name, so names stay stable across rediscovery.
 */
export function namespaceTools(
  namespace: string,
  toolNames: readonly string[],
): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Set<string>();
  const suffix = (name: string) => sha256Hex(name).slice(0, 6);
  for (const name of [...toolNames].sort()) {
    const prefix = `${namespace}__`;
    let local = sanitizeName(name) || "tool";
    let full = `${prefix}${local}`;
    if (full.length > TOOL_NAME_MAX || used.has(full)) {
      local = `${local.slice(0, TOOL_NAME_MAX - prefix.length - 7)}_${suffix(name)}`;
      full = `${prefix}${local}`;
    }
    used.add(full);
    result.set(name, full);
  }
  return result;
}

const DELETE_VERBS = ["delete", "remove", "destroy", "drop", "purge", "truncate", "erase", "wipe"];
const EXECUTE_VERBS = [
  "execute",
  "exec",
  "run",
  "shell",
  "eval",
  "deploy",
  "invoke",
  "trigger",
  "command",
  "script",
  "sudo",
];
const WRITE_VERBS = [
  "create",
  "update",
  "write",
  "set",
  "put",
  "post",
  "patch",
  "send",
  "insert",
  "upsert",
  "modify",
  "edit",
  "add",
  "assign",
  "close",
  "merge",
  "move",
  "rename",
  "upload",
  "publish",
  "approve",
  "cancel",
  "reply",
  "comment",
  "archive",
  "restore",
  "import",
  "sync",
  "enable",
  "disable",
];
const READ_VERBS = [
  "get",
  "list",
  "search",
  "read",
  "fetch",
  "find",
  "query",
  "describe",
  "show",
  "count",
  "lookup",
  "view",
  "check",
  "status",
  "health",
  "ping",
  "echo",
  "export",
  "download",
];
/** Names touching these subjects are blocked outright until an admin reclassifies them. */
const CRITICAL_SUBJECTS = [
  "shell",
  "sudo",
  "eval",
  "credential",
  "credentials",
  "secret",
  "secrets",
  "password",
  "passwords",
];
/** Names touching these subjects are raised one risk level. */
const SENSITIVE_SUBJECTS = [
  "admin",
  "payment",
  "payments",
  "billing",
  "financial",
  "invoice",
  "refund",
  "sql",
  "token",
  "tokens",
  "permission",
  "permissions",
  "user",
  "users",
  "email",
];

const RISK_ORDER: RiskLevel[] = ["low", "medium", "high", "critical"];
const raise = (level: RiskLevel, steps = 1): RiskLevel =>
  RISK_ORDER[Math.min(RISK_ORDER.indexOf(level) + steps, RISK_ORDER.length - 1)]!;

export interface Classification {
  operationType: OperationType;
  riskLevel: RiskLevel;
}

export function classifyTool(tool: Pick<Tool, "name" | "annotations">): Classification {
  const words = sanitizeName(tool.name).split("_");
  const has = (list: string[]) => words.some((w) => list.includes(w));

  let operationType: OperationType = has(DELETE_VERBS)
    ? "delete"
    : has(EXECUTE_VERBS)
      ? "execute"
      : has(WRITE_VERBS)
        ? "write"
        : has(READ_VERBS)
          ? "read"
          : "write"; // unknown verbs are treated as changes until reviewed

  const hints = tool.annotations;
  if (hints?.destructiveHint === true) operationType = "delete";
  else if (hints?.readOnlyHint === false && operationType === "read") operationType = "write";

  let riskLevel: RiskLevel =
    operationType === "read" ? "low" : operationType === "write" ? "medium" : "high";
  if (has(SENSITIVE_SUBJECTS)) riskLevel = raise(riskLevel);
  if (has(CRITICAL_SUBJECTS)) riskLevel = "critical";
  if (hints?.openWorldHint === true && operationType !== "read") riskLevel = raise(riskLevel);
  return { operationType, riskLevel };
}

/**
 * Hash of everything that changes what a tool does or how a model is told to use it. A changed
 * hash on rediscovery sends the tool back to review (blueprint §20: significant schema changes
 * trigger review).
 */
export function toolSchemaHash(tool: Tool): string {
  return sha256Hex(
    canonicalJson({
      name: tool.name,
      description: tool.description ?? null,
      inputSchema: tool.inputSchema ?? null,
      outputSchema: tool.outputSchema ?? null,
      annotations: tool.annotations ?? null,
    }),
  );
}

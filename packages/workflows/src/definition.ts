import { TEMPLATE_REF, triggerSchema, valueAt } from "@zion/agents";
import { z } from "zod";

/**
 * Workflow definitions (ZION-092, ZION-094, D-055): a DAG of typed nodes joined by edges. A
 * condition's outgoing edges carry `branch: "true" | "false"`. Templates ({{trigger.x}},
 * {{steps.<node>.<field>}}) insert values as text; they are never executed.
 */
export const NODE_TYPES = [
  "trigger",
  "agent",
  "investigate",
  "tool",
  "knowledge",
  "transform",
  "condition",
  "approval",
  "update_ticket",
  "create_task",
  "notify",
  "wait",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Node types that change Zion records: they must sit behind an approval on every path. */
export const GUARDED_TYPES: readonly NodeType[] = ["update_ticket", "create_task"];
/** Node types that may be retried automatically after a failure (ZION-097). */
export const RETRYABLE_TYPES: readonly NodeType[] = ["agent", "investigate", "tool", "knowledge"];

export const CONDITION_OPERATORS = [
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "greater_than",
  "less_than",
  "is_empty",
  "is_not_empty",
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const TICKET_STATUSES = [
  "open",
  "investigating",
  "awaiting_review",
  "awaiting_customer",
  "in_progress",
  "resolved",
  "closed",
] as const;
const PRIORITY = z.enum(["low", "medium", "high", "urgent"]);

const nodeId = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/, "Node ids use lowercase letters, digits and _ (max 40).");
const base = {
  id: nodeId,
  label: z.string().max(80).optional(),
  position: z
    .object({ x: z.number().min(-5000).max(5000), y: z.number().min(-5000).max(5000) })
    .optional(),
  retries: z.number().int().min(0).max(3).default(0),
};
const tpl = (max: number) => z.string().max(max);

export const workflowNodeSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("trigger"), config: triggerSchema }),
  z.object({
    ...base,
    type: z.literal("agent"),
    config: z.object({ agentId: z.uuid(), input: tpl(4000).default("") }),
  }),
  z.object({
    ...base,
    type: z.literal("investigate"),
    config: z.object({ ticket: tpl(200).default("{{trigger.ticketId}}") }),
  }),
  z.object({
    ...base,
    type: z.literal("tool"),
    config: z.object({
      toolId: z.uuid(),
      arguments: z.record(z.string().max(100), z.unknown()).default({}),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("knowledge"),
    config: z.object({ query: tpl(500).min(1), limit: z.number().int().min(1).max(10).default(5) }),
  }),
  z.object({
    ...base,
    type: z.literal("transform"),
    config: z.object({
      values: z
        .record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), tpl(4000))
        .refine((v) => Object.keys(v).length <= 20, "At most 20 values."),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("condition"),
    config: z.object({
      left: tpl(500).min(1),
      operator: z.enum(CONDITION_OPERATORS),
      right: tpl(500).default(""),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("approval"),
    config: z.object({
      summary: tpl(500).min(1),
      details: tpl(4000).default(""),
      expiresHours: z.number().int().min(1).max(168).default(24),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("update_ticket"),
    config: z
      .object({
        ticket: tpl(200).default("{{trigger.ticketId}}"),
        status: z.enum(TICKET_STATUSES).optional(),
        priority: PRIORITY.optional(),
        comment: tpl(4000).default(""),
      })
      .refine(
        (c) => c.status || c.priority || c.comment.trim(),
        "Change something: status, priority or a comment.",
      ),
  }),
  z.object({
    ...base,
    type: z.literal("create_task"),
    config: z.object({
      title: tpl(300).min(1),
      description: tpl(8000).default(""),
      priority: PRIORITY.default("medium"),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("notify"),
    config: z.object({
      recipients: z.enum(["run_as", "project_managers", "approvers"]),
      title: tpl(200).min(1),
      message: tpl(2000).default(""),
    }),
  }),
  z.object({
    ...base,
    type: z.literal("wait"),
    config: z.object({ minutes: z.number().int().min(1).max(10_080) }),
  }),
]);
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowEdgeSchema = z.object({
  from: nodeId,
  to: nodeId,
  branch: z.enum(["true", "false"]).optional(),
});
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowDefinitionSchema = z.object({
  nodes: z.array(workflowNodeSchema).max(50),
  edges: z.array(workflowEdgeSchema).max(100),
});
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

export const EMPTY_DEFINITION: WorkflowDefinition = {
  nodes: [
    {
      id: "start",
      type: "trigger",
      label: "Start",
      retries: 0,
      config: { kind: "manual" },
      position: { x: 0, y: 0 },
    },
  ],
  edges: [],
};

// ───────────────────────────── Graph checks ─────────────────────────────

export function incoming(def: WorkflowDefinition, id: string) {
  return def.edges.filter((e) => e.to === id);
}

/** Topological order (Kahn); null when the graph has a cycle. */
export function topoOrder(def: WorkflowDefinition): WorkflowNode[] | null {
  const indegree = new Map(def.nodes.map((n) => [n.id, 0]));
  for (const e of def.edges) indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
  const queue = def.nodes.filter((n) => indegree.get(n.id) === 0);
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const order: WorkflowNode[] = [];
  while (queue.length > 0) {
    const node = queue.shift()!;
    order.push(node);
    for (const e of def.edges.filter((x) => x.from === node.id)) {
      const left = (indegree.get(e.to) ?? 0) - 1;
      indegree.set(e.to, left);
      if (left === 0 && byId.has(e.to)) queue.push(byId.get(e.to)!);
    }
  }
  return order.length === def.nodes.length ? order : null;
}

function reachable(def: WorkflowDefinition, from: string, skip: (id: string) => boolean) {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const e of def.edges) {
      if (e.from === id && !seen.has(e.to) && !skip(e.to)) {
        seen.add(e.to);
        stack.push(e.to);
      }
    }
  }
  return seen;
}

/** Nodes that run before `id` on some path (its ancestors). */
export function ancestors(def: WorkflowDefinition, id: string): Set<string> {
  const result = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const e of def.edges) {
      if (e.to === current && !result.has(e.from)) {
        result.add(e.from);
        stack.push(e.from);
      }
    }
  }
  return result;
}

function templateRefs(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    for (const m of value.matchAll(TEMPLATE_REF)) out.push(m[1]!);
  } else if (Array.isArray(value)) {
    for (const v of value) templateRefs(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) templateRefs(v, out);
  }
  return out;
}

export interface Validation {
  definition: WorkflowDefinition | null;
  problems: string[];
}

/** Zod first, then the graph rules a publishable workflow must meet (D-055). */
export function validateDefinition(input: unknown): Validation {
  const parsed = workflowDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      definition: null,
      problems: parsed.error.issues
        .slice(0, 10)
        .map((i) => `${i.path.join(".") || "definition"}: ${i.message}`),
    };
  }
  const def = parsed.data;
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const n of def.nodes) {
    if (ids.has(n.id)) problems.push(`Two nodes are called "${n.id}".`);
    ids.add(n.id);
  }
  const triggers = def.nodes.filter((n) => n.type === "trigger");
  if (triggers.length !== 1) problems.push("A workflow needs exactly one trigger.");
  const seenEdges = new Set<string>();
  for (const e of def.edges) {
    if (!ids.has(e.from) || !ids.has(e.to))
      problems.push(`Edge ${e.from} → ${e.to} names a missing node.`);
    if (e.from === e.to) problems.push(`Node "${e.from}" cannot connect to itself.`);
    const key = `${e.from}>${e.to}`;
    if (seenEdges.has(key)) problems.push(`Nodes "${e.from}" and "${e.to}" are connected twice.`);
    seenEdges.add(key);
  }
  if (problems.length > 0) return { definition: def, problems };

  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  for (const e of def.edges) {
    const from = byId.get(e.from)!;
    if (from.type === "condition" && !e.branch) {
      problems.push(
        `The edge from condition "${e.from}" to "${e.to}" needs a branch (true or false).`,
      );
    }
    if (from.type !== "condition" && e.branch) {
      problems.push(`Only conditions have branches (edge "${e.from}" → "${e.to}").`);
    }
  }
  const trigger = triggers[0]!;
  if (incoming(def, trigger.id).length > 0) problems.push("Nothing can lead into the trigger.");
  const order = topoOrder(def);
  if (!order) problems.push("The workflow has a loop. Workflows run each step at most once.");
  const fromTrigger = reachable(def, trigger.id, () => false);
  for (const n of def.nodes) {
    if (!fromTrigger.has(n.id))
      problems.push(`"${n.label ?? n.id}" is not connected to the trigger.`);
  }
  // Record changes must be unreachable once approval nodes are taken out (D-055).
  const withoutApprovals = reachable(def, trigger.id, (id) => byId.get(id)?.type === "approval");
  for (const n of def.nodes) {
    if (GUARDED_TYPES.includes(n.type) && withoutApprovals.has(n.id)) {
      problems.push(
        `"${n.label ?? n.id}" changes records, so every path to it needs an approval step first.`,
      );
    }
  }
  if (order) {
    for (const n of def.nodes) {
      const before = ancestors(def, n.id);
      for (const ref of templateRefs(n.config)) {
        const [root, step] = ref.split(".");
        if (root === "trigger" || root === "run") continue;
        if (root !== "steps" || !step) {
          problems.push(
            `"${n.label ?? n.id}" uses {{${ref}}}: start references with trigger. or steps.`,
          );
        } else if (!before.has(step)) {
          problems.push(
            `"${n.label ?? n.id}" uses {{${ref}}}, but "${step}" does not run before it.`,
          );
        }
      }
    }
  }
  return { definition: def, problems: [...new Set(problems)].slice(0, 20) };
}

// ───────────────────────────── Conditions ─────────────────────────────

/** The value a condition compares: a single {{ref}} keeps its type; anything else is text. */
export function resolveOperand(template: string, context: unknown): unknown {
  const single = /^\s*\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}\s*$/.exec(template);
  if (single) return valueAt(context, single[1]!);
  return template.replace(TEMPLATE_REF, (_, path: string) => {
    const v = valueAt(context, path);
    return v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
  });
}

const isEmpty = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" && Object.keys(v as object).length === 0);

export function evaluateCondition(
  left: unknown,
  operator: ConditionOperator,
  right: string,
): boolean {
  const text =
    typeof left === "string"
      ? left
      : left === undefined || left === null
        ? ""
        : JSON.stringify(left);
  switch (operator) {
    case "equals":
      return text.trim().toLowerCase() === right.trim().toLowerCase();
    case "not_equals":
      return text.trim().toLowerCase() !== right.trim().toLowerCase();
    case "contains":
      return text.toLowerCase().includes(right.toLowerCase());
    case "not_contains":
      return !text.toLowerCase().includes(right.toLowerCase());
    case "greater_than":
    case "less_than": {
      const a = typeof left === "number" ? left : Number(text);
      const b = Number(right);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      return operator === "greater_than" ? a > b : a < b;
    }
    case "is_empty":
      return isEmpty(left);
    case "is_not_empty":
      return !isEmpty(left);
  }
}

/**
 * Starter for the blueprint §42 example: new ticket → support agent investigates → enough
 * evidence? → approval → update ticket; otherwise ask the project managers for information.
 */
export function supportTriageExample(agentId: string): WorkflowDefinition {
  return {
    nodes: [
      {
        id: "new_ticket",
        type: "trigger",
        label: "New ticket",
        retries: 0,
        config: { kind: "event", event: "ticket.created", filters: {}, input: "" },
        position: { x: 0, y: 0 },
      },
      {
        id: "investigate",
        type: "agent",
        label: "Support agent investigates",
        retries: 1,
        config: {
          agentId,
          input: "Ticket #{{trigger.number}}: {{trigger.subject}}\n\n{{trigger.description}}",
        },
        position: { x: 0, y: 120 },
      },
      {
        id: "enough_evidence",
        type: "condition",
        label: "Sufficient evidence?",
        retries: 0,
        config: { left: "{{steps.investigate.outcome}}", operator: "equals", right: "success" },
        position: { x: 0, y: 240 },
      },
      {
        id: "review",
        type: "approval",
        label: "Human approval",
        retries: 0,
        config: {
          summary: "Apply the support agent's proposal to ticket #{{trigger.number}}?",
          details: "{{steps.investigate.summary}}",
          expiresHours: 24,
        },
        position: { x: -180, y: 360 },
      },
      {
        id: "update",
        type: "update_ticket",
        label: "Update ticket",
        retries: 0,
        config: {
          ticket: "{{trigger.ticketId}}",
          status: "in_progress",
          comment: "Approved proposal: {{steps.investigate.summary}}",
        },
        position: { x: -180, y: 480 },
      },
      {
        id: "ask_for_info",
        type: "notify",
        label: "Request more information",
        retries: 0,
        config: {
          recipients: "project_managers",
          title: "Ticket #{{trigger.number}} needs more information",
          message: "{{steps.investigate.summary}}",
        },
        position: { x: 180, y: 360 },
      },
    ],
    edges: [
      { from: "new_ticket", to: "investigate" },
      { from: "investigate", to: "enough_evidence" },
      { from: "enough_evidence", to: "review", branch: "true" },
      { from: "review", to: "update" },
      { from: "enough_evidence", to: "ask_for_info", branch: "false" },
    ],
  };
}

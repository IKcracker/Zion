"use client";

import { Button } from "@zion/ui/components/button";
import { Alert } from "@zion/ui/components/states";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { cn } from "@zion/ui/lib/utils";
import { useMemo, useRef, useState, useTransition, type PointerEvent } from "react";
import { saveWorkflowDefinition } from "@/app/automation-actions";
import type {
  EventTypeOption,
  WorkflowDefinitionData,
  WorkflowEdgeData,
  WorkflowNodeData,
} from "@/lib/types";

/**
 * Visual workflow editor (ZION-093). Nodes are dragged on an SVG canvas and connected by edges;
 * a condition's edges carry a true/false branch. The draft is validated by the API on save
 * (one trigger, no cycles, guarded actions behind an approval, template references) and again
 * when publishing.
 */
type Config = Record<string, unknown>;
interface Props {
  workflowId: string;
  initial: WorkflowDefinitionData;
  initialProblems: string[];
  agents: { id: string; name: string; currentVersion: number }[];
  tools: { id: string; namespacedName: string; operationType: string; environmentName: string }[];
  eventTypes: EventTypeOption[];
  canEdit: boolean;
}

const W = 184;
const H = 56;
const TYPES: { type: string; label: string; hint: string }[] = [
  { type: "trigger", label: "Trigger", hint: "How runs start" },
  { type: "agent", label: "Run agent", hint: "Runs a published agent and waits for its result" },
  {
    type: "investigate",
    label: "Investigate ticket",
    hint: "Starts an evidence-based investigation",
  },
  { type: "tool", label: "MCP tool", hint: "Calls a reviewed tool through the policy engine" },
  { type: "knowledge", label: "Search knowledge", hint: "Retrieves project documentation" },
  { type: "transform", label: "Set values", hint: "Builds values from templates" },
  { type: "condition", label: "Condition", hint: "Branches on a value" },
  { type: "approval", label: "Human approval", hint: "Pauses until someone else approves" },
  { type: "update_ticket", label: "Update ticket", hint: "Changes status/priority or comments" },
  { type: "create_task", label: "Create task", hint: "Adds a ticket for the team" },
  { type: "notify", label: "Notify", hint: "In-app notification" },
  { type: "wait", label: "Wait", hint: "Pauses for a number of minutes" },
];
const TYPE_LABEL = Object.fromEntries(TYPES.map((t) => [t.type, t.label]));
const RETRYABLE = new Set(["agent", "investigate", "tool", "knowledge"]);
const GUARDED = new Set(["update_ticket", "create_task"]);
const OPERATORS = [
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "greater_than",
  "less_than",
  "is_empty",
  "is_not_empty",
];
const TICKET_STATUSES = [
  "open",
  "investigating",
  "awaiting_review",
  "awaiting_customer",
  "in_progress",
  "resolved",
  "closed",
];
const PRIORITIES = ["low", "medium", "high", "urgent"];

function defaults(type: string, props: Props): Config {
  switch (type) {
    case "trigger":
      return { kind: "manual" };
    case "agent":
      return { agentId: props.agents[0]?.id ?? "", input: "" };
    case "investigate":
      return { ticket: "{{trigger.ticketId}}" };
    case "tool":
      return { toolId: props.tools[0]?.id ?? "", arguments: {} };
    case "knowledge":
      return { query: "", limit: 5 };
    case "transform":
      return { values: {} };
    case "condition":
      return { left: "", operator: "equals", right: "" };
    case "approval":
      return { summary: "Approve the next step?", details: "", expiresHours: 24 };
    case "update_ticket":
      return { ticket: "{{trigger.ticketId}}", comment: "" };
    case "create_task":
      return { title: "", description: "", priority: "medium" };
    case "notify":
      return { recipients: "project_managers", title: "", message: "" };
    default:
      return { minutes: 60 };
  }
}

/** Gives nodes without a position a layered layout (by distance from the trigger). */
function layout(def: WorkflowDefinitionData): WorkflowDefinitionData {
  if (def.nodes.every((n) => n.position)) return def;
  const level = new Map<string, number>();
  const trigger = def.nodes.find((n) => n.type === "trigger");
  const queue = trigger ? [trigger.id] : [];
  if (trigger) level.set(trigger.id, 0);
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of def.edges.filter((x) => x.from === id)) {
      if (!level.has(e.to)) {
        level.set(e.to, level.get(id)! + 1);
        queue.push(e.to);
      }
    }
  }
  const perLevel = new Map<number, number>();
  return {
    ...def,
    nodes: def.nodes.map((n) => {
      if (n.position) return n;
      const l = level.get(n.id) ?? 0;
      const i = perLevel.get(l) ?? 0;
      perLevel.set(l, i + 1);
      return { ...n, position: { x: i * (W + 40), y: l * (H + 60) } };
    }),
  };
}

export function WorkflowEditor(props: Props) {
  const { canEdit } = props;
  const [def, setDef] = useState(() => layout(props.initial));
  const [selected, setSelected] = useState<{ node: string } | { edge: number } | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [branch, setBranch] = useState<"true" | "false">("true");
  const [addType, setAddType] = useState("agent");
  const [problems, setProblems] = useState(props.initialProblems);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, startTransition] = useTransition();
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);

  const byId = useMemo(() => new Map(def.nodes.map((n) => [n.id, n])), [def.nodes]);
  const selectedNode = selected && "node" in selected ? byId.get(selected.node) : undefined;
  const selectedEdge = selected && "edge" in selected ? def.edges[selected.edge] : undefined;

  const change = (next: WorkflowDefinitionData) => {
    setDef(next);
    setDirty(true);
    setMessage(null);
  };
  const patchNode = (id: string, patch: Partial<WorkflowNodeData>) =>
    change({ ...def, nodes: def.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  const patchConfig = (id: string, patch: Config) => {
    const node = byId.get(id);
    if (node) patchNode(id, { config: { ...node.config, ...patch } });
  };

  const bounds = useMemo(() => {
    const xs = def.nodes.map((n) => n.position?.x ?? 0);
    const ys = def.nodes.map((n) => n.position?.y ?? 0);
    const minX = Math.min(0, ...xs) - 40;
    const minY = Math.min(0, ...ys) - 40;
    const maxX = Math.max(600, ...xs.map((x) => x + W)) + 40;
    const maxY = Math.max(360, ...ys.map((y) => y + H)) + 40;
    return { minX, minY, width: maxX - minX, height: maxY - minY };
  }, [def.nodes]);

  const toSvg = (event: PointerEvent) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return { x: 0, y: 0 };
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };

  function addNode() {
    if (addType === "trigger" && def.nodes.some((n) => n.type === "trigger")) {
      setMessage({ ok: false, text: "A workflow has exactly one trigger." });
      return;
    }
    let n = 1;
    while (byId.has(`${addType}_${n}`)) n++;
    const id = `${addType}_${n}`;
    const anchor = selectedNode?.position ?? { x: 0, y: bounds.minY + bounds.height - 40 };
    const node: WorkflowNodeData = {
      id,
      type: addType,
      label: TYPE_LABEL[addType],
      retries: 0,
      position: { x: anchor.x, y: anchor.y + H + 60 },
      config: defaults(addType, props),
    };
    const edges =
      selectedNode && selectedNode.type !== "condition" && addType !== "trigger"
        ? [...def.edges, { from: selectedNode.id, to: id }]
        : def.edges;
    change({ nodes: [...def.nodes, node], edges });
    setSelected({ node: id });
  }

  function connect(to: string) {
    const from = connectFrom!;
    setConnectFrom(null);
    if (from === to) return;
    const target = byId.get(to);
    if (target?.type === "trigger") {
      setMessage({ ok: false, text: "Nothing can lead into the trigger." });
      return;
    }
    const isCondition = byId.get(from)?.type === "condition";
    const edge: WorkflowEdgeData = isCondition ? { from, to, branch } : { from, to };
    if (def.edges.some((e) => e.from === from && e.to === to)) return;
    change({ ...def, edges: [...def.edges, edge] });
  }

  function remove() {
    if (selectedNode) {
      change({
        nodes: def.nodes.filter((n) => n.id !== selectedNode.id),
        edges: def.edges.filter((e) => e.from !== selectedNode.id && e.to !== selectedNode.id),
      });
    } else if (selected && "edge" in selected) {
      change({ ...def, edges: def.edges.filter((_, i) => i !== selected.edge) });
    }
    setSelected(null);
  }

  function save() {
    startTransition(async () => {
      const result = await saveWorkflowDefinition(props.workflowId, def);
      if (result.ok) {
        setDirty(false);
        setProblems(result.problems ?? []);
        setMessage({
          ok: true,
          text: result.problems?.length
            ? "Draft saved. Fix the problems below before publishing."
            : "Draft saved.",
        });
      } else {
        setMessage({
          ok: false,
          text: [result.error, ...(result.fieldErrors ?? []).map((f) => `${f.path}: ${f.message}`)]
            .filter(Boolean)
            .join(" "),
        });
      }
    });
  }

  return (
    <div className="grid gap-4">
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Add step" htmlFor="addType">
            <Select
              id="addType"
              value={addType}
              onChange={(e) => setAddType(e.target.value)}
              className="w-52"
            >
              {TYPES.map((t) => (
                <option key={t.type} value={t.type} title={t.hint}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="button" variant="outline" onClick={addNode}>
            Add{selectedNode && selectedNode.type !== "condition" ? " after selected" : ""}
          </Button>
          {selectedNode && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setConnectFrom(connectFrom ? null : selectedNode.id)}
            >
              {connectFrom ? "Cancel connecting" : "Connect to…"}
            </Button>
          )}
          {selectedNode?.type === "condition" && (
            <Select
              aria-label="Branch"
              value={branch}
              onChange={(e) => setBranch(e.target.value as "true" | "false")}
              className="w-28"
            >
              <option value="true">If true</option>
              <option value="false">If false</option>
            </Select>
          )}
          {selected && (
            <Button type="button" variant="outline" onClick={remove}>
              Delete {selectedNode ? "step" : "connection"}
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" onClick={save} disabled={pending || !dirty}>
            {pending ? "Saving…" : dirty ? "Save draft" : "Saved"}
          </Button>
        </div>
      )}
      {connectFrom && (
        <Alert tone="info">
          Click the step that should follow “{byId.get(connectFrom)?.label ?? connectFrom}”.
        </Alert>
      )}
      {message && <Alert tone={message.ok ? "success" : undefined}>{message.text}</Alert>}

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="overflow-auto rounded-lg border border-border bg-muted/20">
          <svg
            ref={svgRef}
            role="application"
            aria-label="Workflow canvas"
            viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
            width={bounds.width}
            height={bounds.height}
            className="min-w-full touch-none select-none"
            onPointerMove={(event) => {
              const d = drag.current;
              if (!d || !canEdit) return;
              const p = toSvg(event);
              const x = Math.round(p.x - d.dx);
              const y = Math.round(p.y - d.dy);
              d.moved = true;
              setDef((cur) => ({
                ...cur,
                nodes: cur.nodes.map((n) => (n.id === d.id ? { ...n, position: { x, y } } : n)),
              }));
            }}
            onPointerUp={() => {
              if (drag.current?.moved) setDirty(true);
              drag.current = null;
            }}
            onPointerLeave={() => (drag.current = null)}
            onClick={(event) => {
              if (event.target === svgRef.current) setSelected(null);
            }}
          >
            <defs>
              <marker
                id="arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M0,0 L10,5 L0,10 z" className="fill-muted-foreground" />
              </marker>
            </defs>
            {def.edges.map((edge, i) => {
              const a = byId.get(edge.from)?.position;
              const b = byId.get(edge.to)?.position;
              if (!a || !b) return null;
              const x1 = a.x + W / 2;
              const y1 = a.y + H;
              const x2 = b.x + W / 2;
              const y2 = b.y;
              const mid = (y1 + y2) / 2;
              const active = selected && "edge" in selected && selected.edge === i;
              return (
                <g
                  key={`${edge.from}-${edge.to}-${i}`}
                  onClick={() => setSelected({ edge: i })}
                  className="cursor-pointer"
                >
                  <path
                    d={`M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`}
                    className="fill-none stroke-transparent"
                    strokeWidth={12}
                  />
                  <path
                    d={`M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`}
                    className={cn(
                      "fill-none",
                      active ? "stroke-primary" : "stroke-muted-foreground",
                    )}
                    strokeWidth={active ? 2.5 : 1.5}
                    markerEnd="url(#arrow)"
                  />
                  {edge.branch && (
                    <text
                      x={(x1 + x2) / 2 + 6}
                      y={mid - 4}
                      className="fill-muted-foreground text-[11px]"
                    >
                      {edge.branch === "true" ? "yes" : "no"}
                    </text>
                  )}
                </g>
              );
            })}
            {def.nodes.map((node) => {
              const p = node.position ?? { x: 0, y: 0 };
              const active = selectedNode?.id === node.id;
              return (
                <g
                  key={node.id}
                  transform={`translate(${p.x},${p.y})`}
                  className={cn(canEdit ? "cursor-grab" : "cursor-pointer")}
                  onPointerDown={(event) => {
                    const point = toSvg(event);
                    drag.current = {
                      id: node.id,
                      dx: point.x - p.x,
                      dy: point.y - p.y,
                      moved: false,
                    };
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (connectFrom) connect(node.id);
                    else setSelected({ node: node.id });
                  }}
                >
                  <rect
                    width={W}
                    height={H}
                    rx={8}
                    className={cn(
                      "fill-surface",
                      active
                        ? "stroke-primary"
                        : GUARDED.has(node.type) || node.type === "approval"
                          ? "stroke-warning"
                          : "stroke-border",
                    )}
                    strokeWidth={active ? 2.5 : 1.5}
                  />
                  <text
                    x={12}
                    y={22}
                    className="fill-muted-foreground text-[10px] uppercase tracking-wide"
                  >
                    {TYPE_LABEL[node.type] ?? node.type}
                  </text>
                  <text x={12} y={41} className="fill-foreground text-[13px] font-medium">
                    {(node.label || node.id).slice(0, 24)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="grid content-start gap-4 rounded-lg border border-border p-4">
          {selectedNode ? (
            <NodePanel
              key={selectedNode.id}
              node={selectedNode}
              props={props}
              disabled={!canEdit}
              onLabel={(label) => patchNode(selectedNode.id, { label })}
              onRetries={(retries) => patchNode(selectedNode.id, { retries })}
              onConfig={(patch) => patchConfig(selectedNode.id, patch)}
            />
          ) : selectedEdge ? (
            <div className="grid gap-2 text-sm">
              <p className="font-medium">Connection</p>
              <p>
                {byId.get(selectedEdge.from)?.label ?? selectedEdge.from} →{" "}
                {byId.get(selectedEdge.to)?.label ?? selectedEdge.to}
                {selectedEdge.branch && ` (if ${selectedEdge.branch})`}
              </p>
            </div>
          ) : (
            <div className="grid gap-2 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">Select a step to edit it</p>
              <p>
                Drag steps to arrange them. Templates use{" "}
                <code className="text-xs">{"{{trigger.field}}"}</code>,{" "}
                <code className="text-xs">{"{{steps.<step id>.field}}"}</code> and{" "}
                <code className="text-xs">{"{{run.id}}"}</code>. Ticket updates and new tasks must
                come after a human approval.
              </p>
            </div>
          )}
          {problems.length > 0 && (
            <div className="grid gap-1 text-sm">
              <p className="font-medium text-destructive">Before publishing</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function JsonField({
  label,
  value,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  value: unknown;
  onChange: (value: Config) => void;
  disabled: boolean;
  hint?: string;
}) {
  const [text, setText] = useState(JSON.stringify(value ?? {}, null, 2));
  const [error, setError] = useState<string | null>(null);
  return (
    <Field label={label} htmlFor={`json-${label}`} hint={error ?? hint}>
      <Textarea
        id={`json-${label}`}
        rows={5}
        className="font-mono text-xs"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          try {
            const parsed = JSON.parse(text || "{}") as unknown;
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
              throw new Error();
            setError(null);
            onChange(parsed as Config);
          } catch {
            setError("Enter a JSON object.");
          }
        }}
      />
    </Field>
  );
}

function NodePanel({
  node,
  props,
  disabled,
  onLabel,
  onRetries,
  onConfig,
}: {
  node: WorkflowNodeData;
  props: Props;
  disabled: boolean;
  onLabel: (label: string) => void;
  onRetries: (retries: number) => void;
  onConfig: (patch: Config) => void;
}) {
  const c = node.config;
  const str = (key: string) => (typeof c[key] === "string" ? (c[key] as string) : "");
  const text = (
    key: string,
    label: string,
    opts: { rows?: number; hint?: string; max?: number } = {},
  ) =>
    opts.rows ? (
      <Field label={label} htmlFor={`${node.id}-${key}`} hint={opts.hint}>
        <Textarea
          id={`${node.id}-${key}`}
          rows={opts.rows}
          maxLength={opts.max ?? 4000}
          value={str(key)}
          disabled={disabled}
          onChange={(e) => onConfig({ [key]: e.target.value })}
        />
      </Field>
    ) : (
      <Field label={label} htmlFor={`${node.id}-${key}`} hint={opts.hint}>
        <Input
          id={`${node.id}-${key}`}
          maxLength={opts.max ?? 500}
          value={str(key)}
          disabled={disabled}
          onChange={(e) => onConfig({ [key]: e.target.value })}
        />
      </Field>
    );
  const select = (
    key: string,
    label: string,
    options: { value: string; label: string }[],
    allowEmpty?: string,
  ) => (
    <Field label={label} htmlFor={`${node.id}-${key}`}>
      <Select
        id={`${node.id}-${key}`}
        value={str(key)}
        disabled={disabled}
        onChange={(e) => onConfig({ [key]: e.target.value || undefined })}
      >
        {allowEmpty !== undefined && <option value="">{allowEmpty}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  const number = (key: string, label: string, min: number, max: number) => (
    <Field label={label} htmlFor={`${node.id}-${key}`}>
      <Input
        id={`${node.id}-${key}`}
        type="number"
        min={min}
        max={max}
        value={Number(c[key] ?? min)}
        disabled={disabled}
        onChange={(e) => onConfig({ [key]: Number(e.target.value) })}
      />
    </Field>
  );
  const opts = (values: string[]) => values.map((v) => ({ value: v, label: v.replace(/_/g, " ") }));

  return (
    <div className="grid gap-3">
      <div>
        <p className="text-xs uppercase tracking-wide text-muted-foreground">
          {TYPE_LABEL[node.type]}
        </p>
        <p className="font-mono text-xs text-muted-foreground">id: {node.id}</p>
      </div>
      <Field label="Label" htmlFor={`${node.id}-label`}>
        <Input
          id={`${node.id}-label`}
          maxLength={80}
          value={node.label ?? ""}
          disabled={disabled}
          onChange={(e) => onLabel(e.target.value)}
        />
      </Field>
      {RETRYABLE.has(node.type) && (
        <Field
          label="Automatic retries"
          htmlFor={`${node.id}-retries`}
          hint="0–3, with backoff, for transient failures."
        >
          <Input
            id={`${node.id}-retries`}
            type="number"
            min={0}
            max={3}
            value={node.retries ?? 0}
            disabled={disabled}
            onChange={(e) => onRetries(Number(e.target.value))}
          />
        </Field>
      )}

      {node.type === "trigger" && (
        <TriggerConfig
          config={c}
          eventTypes={props.eventTypes}
          disabled={disabled}
          onConfig={onConfig}
        />
      )}
      {node.type === "agent" && (
        <>
          {select(
            "agentId",
            "Agent",
            props.agents.map((a) => ({
              value: a.id,
              label: `${a.name}${a.currentVersion ? ` (v${a.currentVersion})` : " (unpublished)"}`,
            })),
            "Choose an agent",
          )}
          {text("input", "Task", {
            rows: 4,
            hint: "Template; the agent treats it as untrusted data.",
          })}
        </>
      )}
      {node.type === "investigate" &&
        text("ticket", "Ticket id", { hint: "Usually {{trigger.ticketId}}." })}
      {node.type === "tool" && (
        <>
          {select(
            "toolId",
            "Tool",
            props.tools.map((t) => ({
              value: t.id,
              label: `${t.namespacedName} · ${t.environmentName} (${t.operationType})`,
            })),
            "Choose a tool",
          )}
          <JsonField
            label="Arguments"
            value={c.arguments}
            disabled={disabled}
            hint="JSON object; string values may use templates. Changes may pause for approval."
            onChange={(v) => onConfig({ arguments: v })}
          />
        </>
      )}
      {node.type === "knowledge" && (
        <>
          {text("query", "Search for", { rows: 2, max: 500 })}
          {number("limit", "Excerpts", 1, 10)}
        </>
      )}
      {node.type === "transform" && (
        <JsonField
          label="Values"
          value={c.values}
          disabled={disabled}
          hint='e.g. {"summary": "{{steps.investigate.summary}}"}'
          onChange={(v) => onConfig({ values: v })}
        />
      )}
      {node.type === "condition" && (
        <>
          {text("left", "Value", { hint: "e.g. {{steps.investigate.outcome}}" })}
          {select("operator", "Operator", opts(OPERATORS))}
          {!["is_empty", "is_not_empty"].includes(str("operator")) && text("right", "Compare with")}
          <p className="text-xs text-muted-foreground">
            Connect with “If true” and “If false” branches.
          </p>
        </>
      )}
      {node.type === "approval" && (
        <>
          {text("summary", "What to approve", { rows: 2, max: 500 })}
          {text("details", "Details", { rows: 4 })}
          {number("expiresHours", "Expires after (hours)", 1, 168)}
          <p className="text-xs text-muted-foreground">
            The person the workflow runs as, and whoever started it, cannot approve.
          </p>
        </>
      )}
      {node.type === "update_ticket" && (
        <>
          {text("ticket", "Ticket id")}
          {select("status", "New status", opts(TICKET_STATUSES), "Keep")}
          {select("priority", "New priority", opts(PRIORITIES), "Keep")}
          {text("comment", "Internal comment", { rows: 3 })}
        </>
      )}
      {node.type === "create_task" && (
        <>
          {text("title", "Title", { max: 300 })}
          {text("description", "Description", { rows: 4, max: 8000 })}
          {select("priority", "Priority", opts(PRIORITIES))}
        </>
      )}
      {node.type === "notify" && (
        <>
          {select("recipients", "Who", [
            { value: "project_managers", label: "Project managers" },
            { value: "approvers", label: "Approvers" },
            { value: "run_as", label: "The person it runs as" },
          ])}
          {text("title", "Title", { max: 200 })}
          {text("message", "Message", { rows: 3, max: 2000 })}
        </>
      )}
      {node.type === "wait" && number("minutes", "Minutes", 1, 10080)}
    </div>
  );
}

function TriggerConfig({
  config,
  eventTypes,
  disabled,
  onConfig,
}: {
  config: Config;
  eventTypes: EventTypeOption[];
  disabled: boolean;
  onConfig: (patch: Config) => void;
}) {
  const kind = String(config.kind ?? "manual");
  const schedule = (config.schedule ?? { type: "interval", minutes: 60 }) as {
    type: string;
    minutes?: number;
    time?: string;
    days?: number[];
    timezone?: string;
  };
  const event = String(config.event ?? eventTypes[0]?.id ?? "");
  const filters = (config.filters ?? {}) as Record<string, string>;
  const setKind = (next: string) =>
    onConfig(
      next === "schedule"
        ? {
            kind: next,
            schedule: { type: "interval", minutes: 60 },
            event: undefined,
            filters: undefined,
            input: "",
          }
        : next === "event"
          ? { kind: next, event, filters: {}, schedule: undefined, input: "" }
          : {
              kind: next,
              schedule: undefined,
              event: undefined,
              filters: undefined,
              input: undefined,
            },
    );
  return (
    <div className="grid gap-3">
      <Field label="Starts" htmlFor="wf-trigger-kind">
        <Select
          id="wf-trigger-kind"
          value={kind}
          disabled={disabled}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="manual">Manually</option>
          <option value="schedule">On a schedule</option>
          <option value="event">When an event happens</option>
        </Select>
      </Field>
      {kind === "schedule" && (
        <>
          <Field label="Schedule" htmlFor="wf-schedule-type">
            <Select
              id="wf-schedule-type"
              value={schedule.type}
              disabled={disabled}
              onChange={(e) =>
                onConfig({
                  schedule:
                    e.target.value === "weekly"
                      ? { type: "weekly", time: "08:00", days: [1, 2, 3, 4, 5], timezone: "UTC" }
                      : { type: "interval", minutes: 60 },
                })
              }
            >
              <option value="interval">Every N minutes</option>
              <option value="weekly">Weekly at a time</option>
            </Select>
          </Field>
          {schedule.type === "interval" ? (
            <Field label="Minutes" htmlFor="wf-minutes" hint="15 to 10080.">
              <Input
                id="wf-minutes"
                type="number"
                min={15}
                max={10080}
                value={schedule.minutes ?? 60}
                disabled={disabled}
                onChange={(e) =>
                  onConfig({ schedule: { type: "interval", minutes: Number(e.target.value) } })
                }
              />
            </Field>
          ) : (
            <>
              <Field label="Time" htmlFor="wf-time">
                <Input
                  id="wf-time"
                  type="time"
                  value={schedule.time ?? "08:00"}
                  disabled={disabled}
                  onChange={(e) => onConfig({ schedule: { ...schedule, time: e.target.value } })}
                />
              </Field>
              <Field label="Time zone" htmlFor="wf-tz">
                <Input
                  id="wf-tz"
                  value={schedule.timezone ?? "UTC"}
                  disabled={disabled}
                  onChange={(e) =>
                    onConfig({ schedule: { ...schedule, timezone: e.target.value } })
                  }
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
                  <label key={day} className="flex items-center gap-1 text-xs">
                    <Checkbox
                      checked={schedule.days?.includes(i) ?? false}
                      disabled={disabled}
                      onChange={(e) => {
                        const days = new Set(schedule.days ?? []);
                        if (e.target.checked) days.add(i);
                        else days.delete(i);
                        onConfig({ schedule: { ...schedule, days: [...days].sort() } });
                      }}
                    />
                    {day}
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {kind === "event" && (
        <>
          <Field label="Event" htmlFor="wf-event">
            <Select
              id="wf-event"
              value={event}
              disabled={disabled}
              onChange={(e) => onConfig({ event: e.target.value, filters: {} })}
            >
              {eventTypes.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </Select>
          </Field>
          {(eventTypes.find((e) => e.id === event)?.filters ?? []).map((key) => (
            <Field
              key={key}
              label={`Only when ${key} is`}
              htmlFor={`wf-filter-${key}`}
              hint="Optional; comma-separated alternatives."
            >
              <Input
                id={`wf-filter-${key}`}
                value={filters[key] ?? ""}
                disabled={disabled}
                onChange={(e) => {
                  const next = { ...filters, [key]: e.target.value };
                  if (!e.target.value.trim()) delete next[key];
                  onConfig({ filters: next });
                }}
              />
            </Field>
          ))}
          <p className="text-xs text-muted-foreground">
            Event fields are available as <code>{"{{trigger.<field>}}"}</code>.
          </p>
        </>
      )}
    </div>
  );
}

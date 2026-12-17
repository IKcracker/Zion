"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@zion/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@zion/ui/components/popover";
import { cn } from "@zion/ui/lib/utils";
import { Check, ChevronsUpDown, FolderKanban, Layers, Lock, Search, Settings2 } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import {
  decodeScope,
  encodeScope,
  ENVIRONMENT_DOT,
  ENVIRONMENT_KIND_LABEL,
  scopeCookieName,
} from "@/lib/scope-shared";
import type { Environment } from "@/lib/types";

export interface ScopeProject {
  id: string;
  code: string;
  name: string;
  clientName: string;
}
export type ScopeEnvironment = Pick<
  Environment,
  "id" | "projectId" | "name" | "kind" | "restricted"
>;

// The cookie is the scope's single source of truth in the browser. Writes notify every switcher
// on the page (header and mobile menu) through this store.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function readCookie(name: string) {
  const prefix = `${name}=`;
  const found = document.cookie.split("; ").find((part) => part.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : "";
}
function writeCookie(name: string, value: string) {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = value
    ? `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax${secure}`
    : `${name}=; path=/; max-age=0; samesite=lax${secure}`;
  for (const listener of listeners) listener();
}

function useScope(organisationId: string, initial: string) {
  const name = scopeCookieName(organisationId);
  const raw = useSyncExternalStore(
    subscribe,
    () => readCookie(name),
    () => initial,
  );
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const set = (projectId: string | null, environmentId: string | null, href?: string) => {
    writeCookie(name, encodeScope(projectId, environmentId));
    // Pages read the scope on the server, so they render again with it.
    startTransition(() => (href ? router.push(href) : router.refresh()));
  };
  return { stored: decodeScope(raw), set, pending, name };
}

/**
 * The header's project and environment switchers (docs/UI_UX_SPECIFICATION.md §2). On a project
 * page the page's project is the scope; elsewhere the person's last choice is. Lists of project
 * work filter to the scope and say so (`ScopeNotice`); new-item forms start from it.
 */
export function ScopeSwitcher({
  orgSlug,
  organisationId,
  projects,
  environments,
  initial,
  stacked = false,
}: {
  orgSlug: string;
  organisationId: string;
  projects: ScopeProject[];
  environments: ScopeEnvironment[];
  /** The cookie's value when the page was rendered, so the first paint matches the server. */
  initial: string;
  /** Full-width rows for the mobile menu instead of header buttons. */
  stacked?: boolean;
}) {
  const { stored, set, pending, name } = useScope(organisationId, initial);
  const params = useParams();
  const urlParam = typeof params.projectId === "string" ? params.projectId : null;
  const pathname = usePathname();
  const base = `/w/${orgSlug}`;

  const urlProject = urlParam && projects.some((p) => p.id === urlParam) ? urlParam : null;
  const projectId =
    urlProject ?? (projects.some((p) => p.id === stored.projectId) ? stored.projectId : null);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const projectEnvironments = environments.filter((env) => env.projectId === projectId);
  const environment =
    stored.projectId === projectId
      ? (projectEnvironments.find((env) => env.id === stored.environmentId) ?? null)
      : null;

  // Opening a project page makes it the working project, as in Vercel and Linear, so the lists
  // you go to next show it. Nothing to re-render: this header already shows the page's project.
  useEffect(() => {
    if (urlProject && readCookie(name).split(".")[0] !== urlProject) writeCookie(name, urlProject);
  }, [urlProject, name]);

  const chooseProject = (next: string | null) => {
    if (next === projectId) return;
    if (urlProject) {
      // On a project page, stay on the same page of the other project (or go to the list).
      const href = next
        ? pathname.replace(`/projects/${urlProject}`, `/projects/${next}`)
        : `${base}/projects`;
      set(next, null, href);
    } else {
      set(next, null);
    }
  };

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1 transition-opacity",
        stacked && "flex-col items-stretch gap-1.5",
        pending && "opacity-60",
      )}
      aria-busy={pending || undefined}
    >
      <ProjectPicker
        projects={projects}
        project={project}
        onChoose={chooseProject}
        base={base}
        stacked={stacked}
      />
      {project && (
        <>
          {!stacked && (
            <span aria-hidden className="text-faint">
              /
            </span>
          )}
          <EnvironmentPicker
            project={project}
            environments={projectEnvironments}
            environment={environment}
            onChoose={(next) => set(project.id, next)}
            base={base}
            stacked={stacked}
          />
        </>
      )}
    </div>
  );
}

const triggerClass =
  "inline-flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-muted";

function ClientMark({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded border border-border bg-surface text-[10px] font-semibold text-muted-foreground"
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function ProjectPicker({
  projects,
  project,
  onChoose,
  base,
  stacked,
}: {
  projects: ScopeProject[];
  project: ScopeProject | null;
  onChoose: (id: string | null) => void;
  base: string;
  stacked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();

  // Options in display order: "All projects", then projects grouped by client.
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = projects.filter(
      (p) =>
        !needle ||
        p.name.toLowerCase().includes(needle) ||
        p.code.toLowerCase().includes(needle) ||
        p.clientName.toLowerCase().includes(needle),
    );
    const byClient = new Map<string, ScopeProject[]>();
    for (const p of matches) byClient.set(p.clientName, [...(byClient.get(p.clientName) ?? []), p]);
    return [...byClient.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [projects, query]);
  const options: (string | null)[] = [
    ...(query.trim() ? [] : [null]),
    ...groups.flatMap(([, list]) => list.map((p) => p.id)),
  ];
  const activeIndex = Math.min(active, Math.max(options.length - 1, 0));
  const optionId = (id: string | null) => `${listId}-${id ?? "all"}`;

  useEffect(() => {
    if (!open) return;
    const id = options[activeIndex];
    if (id === undefined) return;
    document.getElementById(optionId(id))?.scrollIntoView({ block: "nearest" });
  });

  const choose = (id: string | null) => {
    setOpen(false);
    setQuery("");
    onChoose(id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = options.length - 1;
    if (event.key === "ArrowDown") setActive(activeIndex >= last ? 0 : activeIndex + 1);
    else if (event.key === "ArrowUp") setActive(activeIndex <= 0 ? last : activeIndex - 1);
    else if (event.key === "Home") setActive(0);
    else if (event.key === "End") setActive(last);
    else if (event.key === "Enter") {
      const id = options[activeIndex];
      if (id !== undefined) choose(id);
    } else return;
    event.preventDefault();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // The query is cleared on close, so `options` is the full list when it opens again.
        if (next) setActive(project ? Math.max(options.indexOf(project.id), 0) : 0);
        else setQuery("");
      }}
    >
      <PopoverTrigger
        className={cn(triggerClass, stacked ? "w-full border border-border" : "max-w-56")}
      >
        {project ? (
          <ClientMark name={project.clientName} />
        ) : (
          <Layers aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="sr-only">Project: </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-left",
            project ? "font-medium" : "text-muted-foreground",
          )}
        >
          {project?.name ?? "All projects"}
        </span>
        <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <input
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              options[activeIndex] !== undefined ? optionId(options[activeIndex]!) : undefined
            }
            aria-label="Find a project"
            placeholder="Find a project…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label="Projects"
          className="max-h-80 overflow-y-auto p-1"
        >
          {!query.trim() && (
            <Option
              id={optionId(null)}
              active={options[activeIndex] === null}
              selected={!project}
              onHover={() => setActive(0)}
              onChoose={() => choose(null)}
            >
              <Layers aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                All projects
                <span className="block text-xs text-muted-foreground">
                  Show every project&apos;s work
                </span>
              </span>
            </Option>
          )}
          {groups.map(([client, list]) => (
            <div key={client} role="group" aria-label={client}>
              <div
                aria-hidden
                className="px-2 pt-2.5 pb-1 text-xs font-medium text-muted-foreground"
              >
                {client}
              </div>
              {list.map((p) => (
                <Option
                  key={p.id}
                  id={optionId(p.id)}
                  active={options[activeIndex] === p.id}
                  selected={project?.id === p.id}
                  onHover={() => setActive(options.indexOf(p.id))}
                  onChoose={() => choose(p.id)}
                >
                  <ClientMark name={client} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                </Option>
              ))}
            </div>
          ))}
          {options.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              {projects.length === 0 ? "No projects you can see yet." : "No projects match."}
            </p>
          )}
        </div>
        <div className="grid border-t border-border p-1">
          {project && (
            <FooterLink href={`${base}/projects/${project.id}`} onNavigate={() => setOpen(false)}>
              <FolderKanban aria-hidden />
              Open {project.name}
            </FooterLink>
          )}
          <FooterLink href={`${base}/projects`} onNavigate={() => setOpen(false)}>
            <Settings2 aria-hidden />
            Manage projects
          </FooterLink>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Option({
  id,
  active,
  selected,
  onHover,
  onChoose,
  children,
}: {
  id: string;
  active: boolean;
  selected: boolean;
  onHover: () => void;
  onChoose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-active={active || undefined}
      onMouseMove={onHover}
      // Keep focus in the search box; the click still chooses.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onChoose}
      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm data-active:bg-muted"
    >
      {children}
      {selected && <span className="sr-only">(current)</span>}
      <Check
        aria-hidden
        className={cn("size-4 shrink-0 text-foreground", !selected && "invisible")}
      />
    </div>
  );
}

function FooterLink({
  href,
  onNavigate,
  children,
}: {
  href: string;
  onNavigate: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0"
    >
      {children}
    </Link>
  );
}

function EnvironmentPicker({
  project,
  environments,
  environment,
  onChoose,
  base,
  stacked,
}: {
  project: ScopeProject;
  environments: ScopeEnvironment[];
  environment: ScopeEnvironment | null;
  onChoose: (id: string | null) => void;
  base: string;
  stacked: boolean;
}) {
  const production = environment?.kind === "production";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          triggerClass,
          stacked ? "w-full border border-border" : "max-w-44",
          // Production is never mistaken for anything else (brief §20).
          production &&
            "border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15 data-[state=open]:bg-destructive/15",
        )}
      >
        <span className="sr-only">Environment: </span>
        {environment ? (
          <span
            aria-hidden
            className={cn("size-2 shrink-0 rounded-full", ENVIRONMENT_DOT[environment.kind])}
          />
        ) : (
          <span aria-hidden className="size-2 shrink-0 rounded-full border border-faint" />
        )}
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-left",
            !environment && "text-muted-foreground",
          )}
        >
          {environment?.name ?? "All environments"}
        </span>
        <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>
          Environments in <span className="font-mono">{project.code}</span>
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onChoose(null)}>
          <span aria-hidden className="size-2 shrink-0 rounded-full border border-faint" />
          <span className="flex-1">All environments</span>
          <Check aria-hidden className={cn(environment && "invisible")} />
        </DropdownMenuItem>
        {environments.length > 0 && <DropdownMenuSeparator />}
        {environments.map((env) => {
          const kind = ENVIRONMENT_KIND_LABEL[env.kind];
          return (
            <DropdownMenuItem key={env.id} onSelect={() => onChoose(env.id)}>
              <span
                aria-hidden
                className={cn("size-2 shrink-0 rounded-full", ENVIRONMENT_DOT[env.kind])}
              />
              <span className="min-w-0 flex-1 truncate">
                {env.name}
                {env.name.toLowerCase() !== kind.toLowerCase() && (
                  <span className="text-muted-foreground"> · {kind}</span>
                )}
              </span>
              {env.restricted && (
                <>
                  <Lock aria-hidden />
                  <span className="sr-only">(restricted)</span>
                </>
              )}
              <Check aria-hidden className={cn(environment?.id !== env.id && "invisible")} />
            </DropdownMenuItem>
          );
        })}
        {environments.length === 0 && (
          <DropdownMenuItem disabled>No environments you can see</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`${base}/projects/${project.id}#environments`}>
            <Settings2 aria-hidden />
            Manage environments
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Show everything": clears the scope for this organisation and renders the page again. */
export function ClearScopeButton({
  organisationId,
  className,
  children,
}: {
  organisationId: string;
  className?: string;
  children: ReactNode;
}) {
  const { set, pending } = useScope(organisationId, "");
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => set(null, null)}
      className={cn(
        "rounded font-medium text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60",
        className,
      )}
    >
      {children}
    </button>
  );
}

import { Checkbox, Field, Input, Textarea } from "@zion/ui/components/form";
import { StatusBadge } from "@zion/ui/components/status-badge";
import {
  addEnvironmentMember,
  deleteEnvironment,
  removeEnvironmentMember,
  updateEnvironment,
} from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { MemberAssignments } from "@/components/member-assignments";
import { label } from "@/lib/format";
import type { AssignedMember, Environment, Member } from "@/lib/types";

export function EnvironmentCard({
  environment,
  canManage,
  isAdmin,
  envMembers,
  orgMembers,
}: {
  environment: Environment;
  canManage: boolean;
  isAdmin: boolean;
  envMembers: AssignedMember[] | null;
  orgMembers: Member[];
}) {
  const isProduction = environment.kind === "production";
  return (
    <li className="rounded-lg border border-border">
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{environment.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {environment.baseUrl ?? "No base URL"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <StatusBadge tone={isProduction ? "warning" : "info"}>
              {label(environment.kind)}
            </StatusBadge>
            {environment.restricted && <StatusBadge tone="warning">Restricted</StatusBadge>}
            {isProduction && (
              <StatusBadge tone={environment.productionWritesEnabled ? "error" : "success"}>
                {environment.productionWritesEnabled ? "Writes enabled" : "Read-only"}
              </StatusBadge>
            )}
          </div>
        </summary>
        <div className="grid gap-4 border-t border-border p-4">
          {environment.description && (
            <p className="text-sm text-muted-foreground">{environment.description}</p>
          )}
          {canManage ? (
            <ActionForm
              action={updateEnvironment.bind(null, environment.id)}
              submitLabel="Save environment"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" htmlFor={`env-name-${environment.id}`}>
                  <Input
                    id={`env-name-${environment.id}`}
                    name="name"
                    defaultValue={environment.name}
                    required
                    maxLength={60}
                  />
                </Field>
                <Field label="Base URL" htmlFor={`env-url-${environment.id}`}>
                  <Input
                    id={`env-url-${environment.id}`}
                    name="baseUrl"
                    type="url"
                    defaultValue={environment.baseUrl ?? ""}
                  />
                </Field>
              </div>
              <Field label="Description" htmlFor={`env-desc-${environment.id}`}>
                <Textarea
                  id={`env-desc-${environment.id}`}
                  name="description"
                  defaultValue={environment.description}
                  maxLength={1000}
                />
              </Field>
              {isAdmin && (
                <fieldset className="grid gap-2 rounded-md border border-border p-3">
                  <legend className="px-1 text-xs font-medium text-muted-foreground">
                    Protection (owners and admins only)
                  </legend>
                  <input type="hidden" name="protection" value="1" />
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      name="restricted"
                      defaultChecked={environment.restricted}
                      disabled={isProduction}
                    />
                    Restricted — only assigned members can see it
                  </label>
                  {isProduction && (
                    <>
                      <input type="hidden" name="restricted" value="on" />
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          name="productionWritesEnabled"
                          defaultChecked={environment.productionWritesEnabled}
                        />
                        Allow production writes (still subject to approval policies)
                      </label>
                    </>
                  )}
                </fieldset>
              )}
            </ActionForm>
          ) : (
            <p className="text-xs text-muted-foreground">
              You can view this environment but not change it.
            </p>
          )}
          {environment.restricted && envMembers && (
            <div className="grid gap-2">
              <p className="text-sm font-medium">People with access</p>
              <MemberAssignments
                assigned={envMembers}
                candidates={orgMembers}
                canManage={canManage}
                addAction={addEnvironmentMember.bind(null, environment.id)}
                removeAction={(userId) =>
                  removeEnvironmentMember.bind(null, environment.id, userId)
                }
                emptyText="Owners and admins always have access. Assign others explicitly."
              />
            </div>
          )}
          {isAdmin && !isProduction && (
            <div className="flex justify-end">
              <ActionForm
                inline
                action={deleteEnvironment.bind(null, environment.id)}
                submitLabel="Delete environment"
                variant="destructive"
                size="sm"
                confirm={`Delete the ${environment.name} environment? This cannot be undone.`}
              />
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

import { Select } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { ActionForm } from "@/components/action-form";
import type { FormAction } from "@/lib/action-state";
import { displayName, ROLE_LABEL } from "@/lib/format";
import type { AssignedMember, Member } from "@/lib/types";

/**
 * Assigned-member list with add/remove controls. Controls render only when `canManage`;
 * the API enforces the same rule.
 */
export function MemberAssignments({
  assigned,
  candidates,
  canManage,
  addAction,
  removeAction,
  emptyText,
}: {
  assigned: AssignedMember[];
  candidates: Member[];
  canManage: boolean;
  addAction: FormAction;
  removeAction: (userId: string) => FormAction;
  emptyText: string;
}) {
  const assignedIds = new Set(assigned.map((m) => m.userId));
  const available = candidates.filter((m) => m.status === "active" && !assignedIds.has(m.userId));
  return (
    <div className="grid gap-4">
      {assigned.length === 0 ? (
        <EmptyState title="Nobody assigned" description={emptyText} />
      ) : (
        <ul className="divide-y divide-border">
          {assigned.map((member) => (
            <li
              key={member.userId}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{displayName(member)}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {member.email}
                  {member.role ? ` · ${ROLE_LABEL[member.role] ?? member.role}` : ""}
                </p>
              </div>
              {canManage && (
                <ActionForm
                  inline
                  action={removeAction(member.userId)}
                  submitLabel="Remove"
                  variant="ghost"
                  size="sm"
                  confirm={`Remove ${displayName(member)}?`}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage &&
        (available.length > 0 ? (
          <ActionForm inline action={addAction} submitLabel="Assign" size="sm" variant="outline">
            <Select name="userId" aria-label="Member to assign" required className="max-w-xs">
              {available.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {displayName(member)} ({ROLE_LABEL[member.role] ?? member.role})
                </option>
              ))}
            </Select>
          </ActionForm>
        ) : (
          <p className="text-xs text-muted-foreground">Every active member is already assigned.</p>
        ))}
    </div>
  );
}

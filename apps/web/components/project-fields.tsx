import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import type { Member, Project } from "@/lib/types";

/** Shared create/edit fields for projects. */
export function ProjectFields({
  members,
  project,
  withCode,
}: {
  members: Member[];
  project?: Project;
  withCode?: boolean;
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="p-name">
          <Input id="p-name" name="name" defaultValue={project?.name} required maxLength={120} />
        </Field>
        {(withCode || project) && (
          <Field
            label="Code"
            htmlFor="p-code"
            hint="2–16 letters, digits or hyphens, e.g. CRM-UPG."
          >
            <Input
              id="p-code"
              name="code"
              defaultValue={project?.code}
              required
              pattern="[A-Za-z0-9][A-Za-z0-9\-]{1,15}"
              className="uppercase"
            />
          </Field>
        )}
        <Field label="Type" htmlFor="p-type">
          <Input
            id="p-type"
            name="type"
            defaultValue={project?.type}
            placeholder="e.g. ERP implementation"
            maxLength={100}
          />
        </Field>
        <Field label="Project manager" htmlFor="p-manager">
          <Select id="p-manager" name="managerId" defaultValue={project?.managerId ?? ""}>
            <option value="">None</option>
            {members
              .filter((m) => m.status === "active")
              .map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.fullName || member.email}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Start date" htmlFor="p-start">
          <Input
            id="p-start"
            name="startDate"
            type="date"
            defaultValue={project?.startDate ?? ""}
          />
        </Field>
        <Field label="Target date" htmlFor="p-target">
          <Input
            id="p-target"
            name="targetDate"
            type="date"
            defaultValue={project?.targetDate ?? ""}
          />
        </Field>
      </div>
      <Field label="Description" htmlFor="p-description">
        <Textarea
          id="p-description"
          name="description"
          defaultValue={project?.description}
          maxLength={4000}
        />
      </Field>
      <Field label="Implementation scope" htmlFor="p-scope">
        <Textarea
          id="p-scope"
          name="implementationScope"
          defaultValue={project?.implementationScope}
          maxLength={4000}
        />
      </Field>
    </>
  );
}

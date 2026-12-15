"use client";

import { Select } from "@zion/ui/components/form";
import { useRouter } from "next/navigation";

export function OrgSwitcher({
  current,
  organisations,
}: {
  current: string;
  organisations: { slug: string; name: string }[];
}) {
  const router = useRouter();
  return (
    <Select
      aria-label="Switch organisation"
      value={current}
      onChange={(event) => {
        const slug = event.target.value;
        router.push(slug === "__all" ? "/workspaces" : `/w/${slug}`);
      }}
    >
      {organisations.map((org) => (
        <option key={org.slug} value={org.slug}>
          {org.name}
        </option>
      ))}
      <option value="__all">All workspaces…</option>
    </Select>
  );
}

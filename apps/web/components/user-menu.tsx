import { getMe } from "@/lib/data";
import { displayName } from "@/lib/format";
import { UserMenuDropdown } from "./user-menu-dropdown";

/** Up to two letters for the avatar: "Uma Reviewer" → "UR", "ops@example.com" → "O". */
function initials(name: string) {
  const [first = "", second = ""] = name
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  return ((first[0] ?? "?") + (second[0] ?? "")).toUpperCase();
}

/** Signed-in identity + account menu. Reads the session, so it must render inside <Suspense>. */
export async function UserMenu() {
  const { profile } = await getMe();
  const name = displayName(profile);
  return <UserMenuDropdown name={name} email={profile.email} initials={initials(name)} />;
}

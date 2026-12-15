import { Button } from "@zion/ui/components/button";
import Link from "next/link";
import { signOut } from "@/app/(auth)/actions";
import { getMe } from "@/lib/data";
import { displayName } from "@/lib/format";

/** Signed-in identity + sign out. Reads the session, so it must render inside <Suspense>. */
export async function UserMenu() {
  const { profile } = await getMe();
  return (
    <div className="flex items-center gap-3">
      <Link
        href="/account"
        className="max-w-48 truncate text-sm text-muted-foreground hover:text-foreground"
        title={profile.email}
      >
        {displayName(profile)}
      </Link>
      <form action={signOut}>
        <Button type="submit" variant="outline" size="sm">
          Sign out
        </Button>
      </form>
    </div>
  );
}

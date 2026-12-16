import Link from "next/link";
import { Logo } from "@/components/logo";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main
      id="main"
      className="flex flex-1 flex-col items-center justify-center gap-6 bg-[radial-gradient(ellipse_at_top,color-mix(in_srgb,var(--primary)_10%,transparent),transparent_60%)] px-4 py-12"
    >
      <Link href="/" aria-label="Zion home" className="rounded-sm text-lg">
        <Logo />
      </Link>
      <div className="w-full max-w-sm">{children}</div>
      <nav aria-label="Legal" className="flex gap-4 text-xs text-muted-foreground">
        <Link className="hover:text-foreground" href="/privacy">
          Privacy
        </Link>
        <Link className="hover:text-foreground" href="/terms">
          Terms
        </Link>
        <Link className="hover:text-foreground" href="/status">
          Status
        </Link>
      </nav>
    </main>
  );
}

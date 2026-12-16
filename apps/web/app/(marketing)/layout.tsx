import { Button } from "@zion/ui/components/button";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { NavLink } from "@/components/nav-link";

const NAV = [
  { href: "/features", label: "Features" },
  { href: "/integrations", label: "Integrations" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
];

const FOOTER = [
  {
    title: "Product",
    links: [
      { href: "/features", label: "Features" },
      { href: "/integrations", label: "Integrations" },
      { href: "/pricing", label: "Pricing" },
      { href: "/status", label: "Status" },
    ],
  },
  {
    title: "Resources",
    links: [
      { href: "/docs", label: "Documentation" },
      { href: "/docs/getting-started", label: "Getting started" },
      { href: "/docs/security", label: "Security and privacy" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy policy" },
      { href: "/terms", label: "Terms of service" },
    ],
  },
];

/** Public site shell (ZION-106): static, so every marketing page prerenders. */
export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      {/* Stays in reach while reading: the trial and sign-in are never a scroll away. */}
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/75 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-8 px-6">
          <Link href="/" aria-label="Zion home" className="rounded-sm text-lg">
            <Logo />
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-1 text-sm md:flex">
            {NAV.map((item) => (
              <NavLink
                key={item.href}
                href={item.href}
                className="rounded-md px-3 py-1.5 hover:bg-muted"
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link href="/workspaces">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/register">Start free trial</Link>
            </Button>
          </div>
        </div>
        <nav
          aria-label="Main (mobile)"
          className="flex gap-1 overflow-x-auto px-4 pb-2 text-sm md:hidden"
        >
          {NAV.map((item) => (
            <NavLink key={item.href} href={item.href} className="rounded-md px-3 py-2">
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <div className="flex flex-1 flex-col">{children}</div>
      <footer className="border-t border-border bg-surface/60">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div className="grid content-start gap-3">
            <Logo />
            <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
              AI infrastructure for every client project: MCP, knowledge, support and automation in
              one isolated workspace.
            </p>
          </div>
          {FOOTER.map((group) => (
            <div key={group.title}>
              <p className="text-sm font-semibold">{group.title}</p>
              <ul className="mt-3 grid gap-2 text-sm">
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      className="text-muted-foreground transition-colors hover:text-foreground"
                      href={link.href}
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-border">
          <p className="mx-auto w-full max-w-6xl px-6 py-5 text-xs text-muted-foreground">
            © {COPYRIGHT_YEAR} Zion. Your data stays yours: export or delete it at any time.
          </p>
        </div>
      </footer>
    </div>
  );
}

/** Fixed at build time so the shell stays static (no clock read during render). */
const COPYRIGHT_YEAR = 2026;

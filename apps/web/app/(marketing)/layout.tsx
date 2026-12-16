import { Button } from "@zion/ui/components/button";
import Link from "next/link";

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
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-6 py-3">
          <Link href="/" className="text-lg font-semibold tracking-tight">
            Zion
          </Link>
          <nav aria-label="Main" className="hidden gap-5 text-sm sm:flex">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-muted-foreground hover:text-foreground"
              >
                {item.label}
              </Link>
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
          className="flex gap-4 overflow-x-auto px-6 pb-3 text-sm sm:hidden"
        >
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="text-muted-foreground">
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      <div className="flex flex-1 flex-col">{children}</div>
      <footer className="border-t border-border bg-surface">
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-6 py-10 sm:grid-cols-4">
          <div>
            <p className="font-semibold">Zion</p>
            <p className="mt-1 text-sm text-muted-foreground">
              AI infrastructure for every project.
            </p>
          </div>
          {FOOTER.map((group) => (
            <div key={group.title}>
              <p className="text-sm font-medium">{group.title}</p>
              <ul className="mt-2 grid gap-1.5 text-sm">
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link className="text-muted-foreground hover:text-foreground" href={link.href}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}

import { Card, CardDescription, CardHeader, CardTitle } from "@zion/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Integrations",
  description: "AI providers, MCP servers and ticketing systems Zion connects to.",
};

const SECTIONS = [
  {
    title: "AI providers",
    items: [
      {
        name: "OpenAI",
        body: "Bring your own API key; choose which models each organisation may use.",
      },
      { name: "Anthropic", body: "Claude models with the same policy, budget and audit path." },
    ],
  },
  {
    title: "MCP",
    items: [
      {
        name: "Any MCP server (Streamable HTTP)",
        body: "Register remote MCP servers with no authentication, a bearer token or an API key. Outbound destinations are restricted.",
      },
      {
        name: "Your own MCP clients",
        body: "Connect desktop assistants and IDEs to the Zion gateway with a project-scoped, revocable token.",
      },
    ],
  },
  {
    title: "Ticketing and code",
    items: [
      {
        name: "GitHub",
        body: "Issues become tickets; approved code proposals open draft pull requests.",
      },
      {
        name: "Zoho Desk",
        body: "New tickets arrive by webhook; approved replies are posted back.",
      },
      {
        name: "Signed webhook",
        body: "Send tickets from any system with an HMAC-signed JSON request.",
      },
    ],
  },
];

export default function IntegrationsPage() {
  return (
    <main id="main" className="flex-1">
      <PageHero
        eyebrow="Integrations"
        title="Connect any system your clients already use"
        description={
          <>
            Zion works with the systems you already use instead of replacing them. Every connection
            is scoped to a project environment and every call goes through the same policy engine.
          </>
        }
      />
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16">
        {SECTIONS.map((section) => (
          <section key={section.title} className="grid gap-4">
            <h2 className="text-xl font-semibold">{section.title}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {section.items.map((item) => (
                <Card key={item.name}>
                  <CardHeader>
                    <CardTitle>{item.name}</CardTitle>
                    <CardDescription>{item.body}</CardDescription>
                  </CardHeader>
                </Card>
              ))}
            </div>
          </section>
        ))}
        <p className="text-sm text-muted-foreground">
          Setting one up? See{" "}
          <Link className="link" href="/docs/mcp">
            Connecting MCP servers
          </Link>{" "}
          and{" "}
          <Link className="link" href="/docs/support">
            Support and debugging
          </Link>
          .
        </p>
      </div>
    </main>
  );
}

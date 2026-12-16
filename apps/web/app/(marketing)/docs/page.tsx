import { Card, CardDescription, CardHeader, CardTitle } from "@zion/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { DOC_SECTIONS, DOCS } from "@/lib/docs";
import { PageHero } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Documentation",
  description: "Guides for setting up and running Zion.",
};

export default function DocsIndex() {
  return (
    <main id="main" className="flex-1">
      <PageHero
        eyebrow="Documentation"
        title="Learn how Zion works"
        description={
          <>
            New to Zion? Start with{" "}
            <Link className="link" href="/docs/getting-started">
              Getting started
            </Link>
            ; your workspace dashboard tracks the same steps.
          </>
        }
      />
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16">
        {DOC_SECTIONS.map((section) => (
          <section key={section} className="grid gap-4">
            <h2 className="text-xl font-semibold">{section}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {DOCS.filter((d) => d.section === section).map((doc) => (
                <Link key={doc.slug} href={`/docs/${doc.slug}`} className="group">
                  <Card className="h-full transition-colors group-hover:border-primary/40">
                    <CardHeader>
                      <CardTitle>{doc.title}</CardTitle>
                      <CardDescription>{doc.summary}</CardDescription>
                    </CardHeader>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

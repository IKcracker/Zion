import { Card, CardDescription, CardHeader, CardTitle } from "@zion/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { DOC_SECTIONS, DOCS } from "@/lib/docs";

export const metadata: Metadata = {
  title: "Documentation",
  description: "Guides for setting up and running Zion.",
};

export default function DocsIndex() {
  return (
    <main className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16">
      <div className="grid gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">Documentation</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          New to Zion? Start with{" "}
          <Link className="text-primary hover:underline" href="/docs/getting-started">
            Getting started
          </Link>
          ; your workspace dashboard tracks the same steps.
        </p>
      </div>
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
    </main>
  );
}

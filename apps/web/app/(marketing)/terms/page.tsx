import { Alert } from "@zion/ui/components/states";
import type { Metadata } from "next";
import { DocMarkdown } from "@/components/doc-markdown";
import { LEGAL_REVIEW_NOTICE, LEGAL_UPDATED, TERMS } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The terms for using Zion.",
};

export default function Page() {
  return (
    <main id="main" className="mx-auto w-full max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Terms of service</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated {LEGAL_UPDATED}</p>
      <Alert tone="info" className="mt-6">
        {LEGAL_REVIEW_NOTICE}
      </Alert>
      <DocMarkdown>{TERMS}</DocMarkdown>
    </main>
  );
}

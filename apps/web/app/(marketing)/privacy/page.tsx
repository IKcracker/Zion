import { Alert } from "@zion/ui/components/states";
import type { Metadata } from "next";
import { DocMarkdown } from "@/components/doc-markdown";
import { LEGAL_REVIEW_NOTICE, LEGAL_UPDATED, PRIVACY_POLICY } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Zion handles personal information.",
};

export default function Page() {
  return (
    <main id="main" className="mx-auto w-full max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Privacy policy</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated {LEGAL_UPDATED}</p>
      <Alert tone="info" className="mt-6">
        {LEGAL_REVIEW_NOTICE}
      </Alert>
      <DocMarkdown>{PRIVACY_POLICY}</DocMarkdown>
    </main>
  );
}

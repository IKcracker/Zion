import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DocMarkdown } from "@/components/doc-markdown";
import { DOCS, docBySlug } from "@/lib/docs";

type Props = PageProps<"/docs/[slug]">;

export function generateStaticParams() {
  return DOCS.map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = docBySlug((await params).slug);
  return doc ? { title: doc.title, description: doc.summary } : {};
}

export default async function DocPage({ params }: Props) {
  const doc = docBySlug((await params).slug);
  if (!doc) notFound();
  const index = DOCS.indexOf(doc);
  const next = DOCS[index + 1];
  return (
    <main
      id="main"
      className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-12 md:grid-cols-[14rem_1fr]"
    >
      <nav aria-label="Documentation" className="hidden md:block">
        <ul className="sticky top-6 grid gap-1 text-sm">
          {DOCS.map((d) => (
            <li key={d.slug}>
              <Link
                href={`/docs/${d.slug}`}
                aria-current={d.slug === doc.slug ? "page" : undefined}
                className={
                  d.slug === doc.slug
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }
              >
                {d.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-wider text-primary">{doc.section}</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">{doc.title}</h1>
        <p className="mt-2 text-lg text-muted-foreground">{doc.summary}</p>
        <DocMarkdown>{doc.body}</DocMarkdown>
        {next && (
          <p className="mt-10 border-t border-border pt-4 text-sm">
            Next:{" "}
            <Link className="link" href={`/docs/${next.slug}`}>
              {next.title}
            </Link>
          </p>
        )}
      </article>
    </main>
  );
}

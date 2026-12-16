import Link from "next/link";
import { scrollRegion } from "@zion/ui/lib/utils";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders Zion's own documentation and legal pages (trusted, in-repo Markdown). AI and user
 * content uses components/markdown.tsx instead, which treats links as untrusted.
 */
function dom<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

const components: Components = {
  h2: (props) => <h2 className="mt-8 mb-3 text-xl font-semibold tracking-tight" {...dom(props)} />,
  h3: (props) => <h3 className="mt-6 mb-2 text-base font-semibold" {...dom(props)} />,
  p: (props) => <p className="my-3 leading-relaxed" {...dom(props)} />,
  ul: (props) => <ul className="my-3 grid list-disc gap-1.5 pl-5" {...dom(props)} />,
  ol: (props) => <ol className="my-3 grid list-decimal gap-1.5 pl-5" {...dom(props)} />,
  a: ({ href = "", children }) =>
    href.startsWith("/") ? (
      <Link href={href} className="text-primary underline underline-offset-2">
        {children}
      </Link>
    ) : (
      <a
        href={href}
        rel="noopener noreferrer"
        className="text-primary underline underline-offset-2"
      >
        {children}
      </a>
    ),
  table: (props) => (
    <div className="my-4 overflow-x-auto" {...scrollRegion("Table")}>
      <table className="w-full min-w-120 text-sm" {...dom(props)} />
    </div>
  ),
  thead: (props) => (
    <thead
      className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground"
      {...dom(props)}
    />
  ),
  tbody: (props) => <tbody className="divide-y divide-border" {...dom(props)} />,
  th: (props) => <th className="py-2 pr-4 font-medium" {...dom(props)} />,
  td: (props) => <td className="py-2 pr-4 align-top" {...dom(props)} />,
  code: (props) => (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...dom(props)} />
  ),
};

export function DocMarkdown({ children }: { children: string }) {
  return (
    <div className="text-[0.95rem]">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}

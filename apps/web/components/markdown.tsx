"use client";

import ReactMarkdown, { type Components } from "react-markdown";
import { scrollRegion } from "@zion/ui/lib/utils";
import remarkGfm from "remark-gfm";

/** Drops react-markdown's AST node so it is not spread onto DOM elements. */
function dom<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

const components: Components = {
  p: (props) => <p className="my-2 first:mt-0 last:mb-0" {...dom(props)} />,
  a: (props) => (
    <a
      {...dom(props)}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-primary underline underline-offset-2"
    />
  ),
  ul: (props) => <ul className="my-2 list-disc pl-5" {...dom(props)} />,
  ol: (props) => <ol className="my-2 list-decimal pl-5" {...dom(props)} />,
  li: (props) => <li className="my-0.5" {...dom(props)} />,
  h1: (props) => <h3 className="mt-4 mb-2 text-base font-semibold" {...dom(props)} />,
  h2: (props) => <h3 className="mt-4 mb-2 text-base font-semibold" {...dom(props)} />,
  h3: (props) => <h4 className="mt-3 mb-1.5 text-sm font-semibold" {...dom(props)} />,
  blockquote: (props) => (
    <blockquote
      className="my-2 border-l-2 border-border pl-3 text-muted-foreground"
      {...dom(props)}
    />
  ),
  code: (props) =>
    props.className ? (
      <code {...dom(props)} className={`${props.className} font-mono text-xs`} />
    ) : (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...dom(props)} />
    ),
  pre: (props) => (
    <pre
      className="my-2 overflow-x-auto rounded-md border border-border bg-muted p-3 text-xs leading-relaxed"
      {...scrollRegion("Code")}
      {...dom(props)}
    />
  ),
  table: (props) => (
    <div className="my-2 overflow-x-auto" {...scrollRegion("Table")}>
      <table className="w-full border-collapse text-xs" {...dom(props)} />
    </div>
  ),
  th: (props) => (
    <th className="border border-border bg-muted px-2 py-1 text-left font-medium" {...dom(props)} />
  ),
  td: (props) => <td className="border border-border px-2 py-1 align-top" {...dom(props)} />,
  hr: () => <hr className="my-3 border-border" />,
  img: ({ alt }) => (
    <span className="text-muted-foreground">[image: {alt || "no description"}]</span>
  ),
};

/**
 * Renders model output. react-markdown never renders raw HTML and its default URL transform drops
 * unsafe protocols (javascript:, data:), so model text cannot inject markup or script. Links open
 * in a new tab without a referrer, because their targets come from untrusted output. Images are
 * shown as text and never loaded: a remote image URL in model output could leak conversation data.
 */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="text-sm leading-relaxed wrap-break-word">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}

import { cn } from "@zion/ui/lib/utils";
import type { ReactNode } from "react";

/** Small label above a heading: tells the reader which part of the product a section is about. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "inline-flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-primary uppercase",
        className,
      )}
    >
      {children}
    </p>
  );
}

/** Heading block for a marketing section, centred or left-aligned. */
export function SectionHeader({
  eyebrow,
  title,
  description,
  align = "center",
  id,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  align?: "center" | "left";
  id?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-3",
        align === "center" ? "mx-auto max-w-2xl justify-items-center text-center" : "max-w-2xl",
      )}
    >
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h2 id={id} className="text-3xl font-semibold tracking-tight sm:text-4xl">
        {title}
      </h2>
      {description && (
        <p className="text-base leading-relaxed text-muted-foreground sm:text-lg">{description}</p>
      )}
    </div>
  );
}

/**
 * The top of every secondary marketing page (features, integrations, pricing, docs, legal): the
 * same glow, grid and type scale as the home page, so the site reads as one product.
 */
export function PageHero({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="relative isolate overflow-hidden border-b border-border">
      <div aria-hidden className="absolute inset-0 -z-10 bg-glow" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-grid" />
      <div className="mx-auto grid w-full max-w-6xl justify-items-center gap-4 px-6 py-16 text-center sm:py-20">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h1 className="text-gradient max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          {title}
        </h1>
        {description && (
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            {description}
          </p>
        )}
        {children}
      </div>
    </section>
  );
}

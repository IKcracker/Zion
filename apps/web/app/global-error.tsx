"use client";

import "./globals.css";

/** Replaces the root layout when it fails; it renders its own document (ZION-118). */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center p-6 font-sans">
        <title>Zion is unavailable</title>
        <main id="main" className="max-w-md space-y-3 text-center">
          <h1 className="text-lg font-semibold">Zion could not load</h1>
          <p className="text-sm text-muted-foreground">
            Something went wrong on our side. Try again in a moment.
            {error.digest && <span className="block text-xs">Reference: {error.digest}</span>}
          </p>
          <button
            type="button"
            className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
            onClick={() => retry()}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}

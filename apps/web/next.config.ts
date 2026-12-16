import type { NextConfig } from "next";

/**
 * Content-Security-Policy (ZION-119, D-071). Cache Components serve prerendered shells, which a
 * per-request nonce cannot reach, so inline scripts stay allowed ('unsafe-inline'); everything
 * else is locked to this origin: no outside scripts, frames, plugins, base-URI changes or form
 * targets (except the payment provider's hosted checkout), and the browser only talks to Zion.
 * Development adds 'unsafe-eval' for React's debugging.
 */
const isDev = process.env.NODE_ENV === "development";
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://checkout.paystack.com",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

/** Security headers for every response (ZION-111, ZION-119). */
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
  // The setup guide is the onboarding entry point (ZION-108).
  redirects: async () => [
    { source: "/onboarding", destination: "/docs/getting-started", permanent: false },
  ],
  experimental: {
    agentFeedback: true,
    // Knowledge uploads (10 MB files) go through Server Actions and the auth proxy.
    serverActions: { bodySizeLimit: "11mb" },
    proxyClientMaxBodySize: "11mb",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
